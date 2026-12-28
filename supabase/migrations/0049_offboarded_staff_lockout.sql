-- 0049: Lock offboarded (inactive) staff out of the app.
--
-- Before this, check_employee_phone and the RLS helpers ignored
-- employees.status, so ex-staff could still log in and kept their sessions.
--
-- 1. current_employee_id() returns null unless the linked employee is active.
--    Every employee-side RLS policy goes through it, so ex-staff see nothing
--    even with a still-valid access token.
-- 2. check_employee_phone only accepts active employees (login screen).
-- 3. link_profile_to_employee only links active employees, and fixes a typo
--    (full_name = v_em) that made it error on every login.
-- 4. The payslip storage policy that read profiles.employee_id directly now
--    uses current_employee_id().
-- 5. Marking an employee inactive signs them out everywhere (deletes their
--    auth sessions; refresh tokens cascade).
-- 6. One-off: sign out ex-staff who are still logged in.

create or replace function public.current_employee_id()
returns uuid
language sql
stable security definer
set search_path to 'public'
as $$
  select p.employee_id
  from profiles p
  join employees e on e.id = p.employee_id
  where p.id = auth.uid() and e.status = 'active';
$$;

create or replace function public.check_employee_phone(p_phone text)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_clean text;
begin
  v_clean := ltrim(p_phone, '+');

  -- Registered, currently employed staff
  if exists (
    select 1 from employees
    where (mobile_number = v_clean or mobile_number = '+' || v_clean)
      and status = 'active'
  ) then
    return true;
  end if;

  -- Pending managers (whitelisted but not yet logged in)
  if exists (
    select 1 from pending_manager_phones
    where phone = v_clean or phone = '+' || v_clean
  ) then
    return true;
  end if;

  -- Active managers (already in auth.users with manager role)
  if exists (
    select 1 from auth.users u
    join profiles p on p.id = u.id
    where (u.phone = v_clean or u.phone = '+' || v_clean)
      and p.role = 'manager'
  ) then
    return true;
  end if;

  return false;
end;
$$;

create or replace function public.link_profile_to_employee()
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_phone text;
  v_emp_id uuid;
  v_emp_name text;
begin
  select phone into v_phone from auth.users where id = auth.uid();
  v_phone := ltrim(v_phone, '+');

  select id, full_name into v_emp_id, v_emp_name
  from employees
  where (mobile_number = v_phone or mobile_number = '+' || v_phone)
    and status = 'active'
  limit 1;

  if v_emp_id is not null then
    update profiles
    set employee_id = v_emp_id, full_name = v_emp_name
    where id = auth.uid() and employee_id is null;
  end if;
end;
$$;

drop policy if exists "Employees can read own payslips" on storage.objects;
create policy "Employees can read own payslips" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'payslips'
    and (
      is_manager()
      or (storage.foldername(name))[1] = current_employee_id()::text
    )
  );

create or replace function public.employees_sign_out_on_offboard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  delete from auth.sessions
  where user_id in (select id from profiles where employee_id = new.id);
  return new;
end;
$$;

revoke execute on function public.employees_sign_out_on_offboard() from public, anon, authenticated;

drop trigger if exists employees_sign_out_on_offboard on employees;
create trigger employees_sign_out_on_offboard
  after update of status on employees
  for each row
  when (old.status = 'active' and new.status <> 'active')
  execute function public.employees_sign_out_on_offboard();

-- One-off: sign out ex-staff who are still logged in.
delete from auth.sessions
where user_id in (
  select p.id from profiles p
  join employees e on e.id = p.employee_id
  where e.status <> 'active'
);
