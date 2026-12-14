-- 0048_expiry_tracker.sql
-- Expiry tracker: work pass expiry per foreign employee, plus company licences
-- and certificates. Contract end dates come from contracts.end_date (no change).

alter table employees
  add column work_pass_number text,
  add column work_pass_expiry date;

create table company_expiries (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  reference text,
  expiry_date date not null,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table company_expiries enable row level security;

-- Manager-only: internal compliance tracking.
create policy company_expiries_manager_all on company_expiries
  for all using (is_manager()) with check (is_manager());

create trigger company_expiries_set_updated_at
  before update on company_expiries
  for each row execute function set_updated_at();

-- Starting list, read from the certificates on file (2026-12-14).
insert into company_expiries (name, reference, expiry_date, notes) values
  ('BCA registration — FM02 L1', null, '2028-10-01',
   'Housekeeping, Cleansing, Desilting & Conservancy Service'),
  ('NEA Cleaning Business Licence (Class 2)', 'NEA261272/4077R/C2/R02', '2028-11-06', null),
  ('bizSAFE Level 3', null, '2026-07-19',
   'Certificate on file issued 20/07/2023. Update the date once renewed.'),
  ('ISO 14001:2015 (QSCert)', 'E-11783/23', '2026-09-28',
   'Update the date once recertified.');
