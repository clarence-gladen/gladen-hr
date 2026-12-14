-- 0047_security_hardening.sql
-- Security review 2026-12-14. Closes privilege-escalation and data-exposure holes:
--   C1  set_user_role had no manager check and was callable without logging in.
--   C2  employees could change their own profiles.role / profiles.employee_id.
--   H1  overtime_records was writable by every signed-in user (and feeds payroll).
--   H3  get_manager_phones had no manager check.
--   M   get_employee_nric had no manager check; anyone could insert notifications;
--       SECURITY DEFINER functions were executable by anon; mutable search_paths.
--   L   leftover leave_balances_backup_20261006 table.

-- ---------------------------------------------------------------------------
-- C1: set_user_role — managers only, and only known roles.
-- ---------------------------------------------------------------------------
create or replace function public.set_user_role(p_phone text, p_role text)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_user_id uuid;
  v_clean text;
begin
  if not is_manager() then
    raise exception 'Not authorized';
  end if;
  if p_role not in ('manager', 'employee') then
    raise exception 'Invalid role';
  end if;
  v_clean := ltrim(p_phone, '+');
  select id into v_user_id from auth.users
    where phone = v_clean or phone = '+' || v_clean;
  if v_user_id is null then
    if p_role = 'manager' then
      insert into pending_manager_phones (phone) values (v_clean)
        on conflict (phone) do nothing;
      return 'pending';
    else
      delete from pending_manager_phones where phone = v_clean or phone = '+' || v_clean;
      return 'ok';
    end if;
  end if;
  insert into profiles (id, role) values (v_user_id, p_role::user_role)
    on conflict (id) do update set role = p_role::user_role;
  delete from pending_manager_phones where phone = v_clean or phone = '+' || v_clean;
  return 'ok';
end;
$$;

-- ---------------------------------------------------------------------------
-- C2: non-managers cannot set role / employee_id on profiles via the API.
-- SECURITY DEFINER functions (handle_new_user, link_profile_to_employee,
-- set_user_role, remove_manager_access) run as the owner, so they are unaffected.
-- ---------------------------------------------------------------------------
create or replace function public.profiles_guard_privileged_columns()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if current_user not in ('authenticated', 'anon') or is_manager() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.role := 'employee';
    new.employee_id := null;
  elsif new.role is distinct from old.role
     or new.employee_id is distinct from old.employee_id then
    raise exception 'Not authorized to change role or employee link';
  end if;
  return new;
end;
$$;

drop trigger if exists profiles_guard_privileged_columns on public.profiles;
create trigger profiles_guard_privileged_columns
  before insert or update on public.profiles
  for each row execute function public.profiles_guard_privileged_columns();

-- ---------------------------------------------------------------------------
-- H1: overtime_records — managers only (only the manager portal uses it).
-- ---------------------------------------------------------------------------
drop policy if exists "Authenticated users can manage overtime records" on public.overtime_records;
create policy overtime_records_manager_all on public.overtime_records
  for all using (is_manager()) with check (is_manager());

-- ---------------------------------------------------------------------------
-- H3: get_manager_phones — managers only.
-- ---------------------------------------------------------------------------
create or replace function public.get_manager_phones()
returns table(phone text, user_id uuid, status text)
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not is_manager() then
    raise exception 'Not authorized';
  end if;
  return query
    select u.phone::text, u.id, 'active'::text
    from auth.users u join profiles p on p.id = u.id
    where p.role = 'manager' and u.phone is not null
    union all
    select pm.phone, null::uuid, 'pending'::text
    from pending_manager_phones pm;
end;
$$;

-- ---------------------------------------------------------------------------
-- M: get_employee_nric — managers only.
-- ---------------------------------------------------------------------------
create or replace function public.get_employee_nric(p_employee_id uuid, p_secret text)
returns text
language plpgsql
stable
security definer
set search_path to 'public', 'extensions'
as $$
begin
  if not is_manager() then
    raise exception 'Not authorized';
  end if;
  return (select pgp_sym_decrypt(nric_encrypted, p_secret)
          from employees where id = p_employee_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- M: notifications — drop the "anyone can insert anything" policy. Managers keep
-- notifications_manager_insert; leave-flow triggers are SECURITY DEFINER.
-- ---------------------------------------------------------------------------
drop policy if exists "Authenticated users can insert notifications" on public.notifications;

-- ---------------------------------------------------------------------------
-- M: function EXECUTE — nothing callable while logged out except the login
-- phone check. Signed-in users keep what they had (minus trigger functions,
-- which are never meant to be called directly).
-- ---------------------------------------------------------------------------
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig,
           has_function_privilege('authenticated', p.oid, 'execute') as auth_ok,
           p.prorettype = 'trigger'::regtype as is_trigger
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f'
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    if f.is_trigger then
      execute format('revoke execute on function %s from authenticated', f.sig);
    elsif f.auth_ok then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end;
$$;

grant execute on function public.check_employee_phone(text) to anon;

alter default privileges for role postgres in schema public
  revoke execute on functions from public, anon;

-- ---------------------------------------------------------------------------
-- M: pin search_path on functions that lacked it.
-- ---------------------------------------------------------------------------
alter function public.set_updated_at() set search_path = public;
alter function public.is_manager() set search_path = public;
alter function public.current_employee_id() set search_path = public;
alter function public.is_supervisor() set search_path = public;
alter function public.salary_advance_outstanding(uuid) set search_path = public;
alter function public.count_working_days_for_recalc(date, date, integer, integer, text[]) set search_path = public;
alter function public.encrypt_nric(text, text) set search_path = public, extensions;
alter function public.decrypt_nric(bytea, text) set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- L: leftover backup table from the 2026-10-06 leave-balance fix.
-- ---------------------------------------------------------------------------
drop table if exists public.leave_balances_backup_20261006;
