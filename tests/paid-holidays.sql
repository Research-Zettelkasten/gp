-- Run in an empty test database with psql -v ON_ERROR_STOP=1 -f tests/paid-holidays.sql.
begin;
create schema auth;
create schema private;
do $$ begin
 if not exists(select from pg_roles where rolname='authenticated') then create role authenticated; end if;
 if not exists(select from pg_roles where rolname='anon') then create role anon; end if;
end $$;
create table auth.users(id uuid primary key);
create table public.app_users(id bigint primary key, auth_user_id uuid, employee_name text, active boolean, archived_at timestamptz, perm_admin boolean);
create table public.audit_logs(actor_user_id uuid, supervisor_name text, action_type text, details text, "timestamp" text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create function private.gp_is_admin() returns boolean language sql stable as $$ select exists(select from public.app_users where auth_user_id=auth.uid() and active and perm_admin) $$;
create function private.gp_is_active_user() returns boolean language sql stable as $$ select exists(select from public.app_users where auth_user_id=auth.uid() and active and archived_at is null) $$;
grant usage on schema auth,private to authenticated;
grant select on public.app_users to authenticated;
grant insert on public.audit_logs to authenticated;
\ir ../sql/2026-12-02-annual-leave.sql
\ir ../sql/2026-12-02-leave-employee-profiles.sql
\ir ../sql/2026-12-02-leave-service-eligibility.sql
\ir ../sql/2026-12-24-unpaid-time-off.sql
\ir ../sql/2026-12-29-paid-holidays.sql

insert into public.app_users(id,employee_name,active,perm_admin,hire_date,auth_user_id) values
 (1,'Manager',true,true,null,'11111111-1111-4111-8111-111111111111'),
 (2,'Three months',true,false,'2098-11-30','22222222-2222-4222-8222-222222222222'),
 (3,'One day short',true,false,'2098-12-01',null),
 (4,'Inactive',false,false,'2090-01-01',null),
 (5,'Missing date',true,false,null,null),
 (6,'Long service',true,false,'2001-01-01',null);
update public.app_users set archived_at=now() where id=4;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
set role authenticated;
do $$ begin
 assert public.gp_set_paid_holiday('2099-02-28',true)=2;
 assert public.gp_set_paid_holiday('2099-02-28',true)=0;
 assert public.gp_set_paid_holiday('2005-12-25',true)=1;
 assert (select sum(hours)=16 from public.gp_time_off_entries where leave_date='2099-02-28' and decision_note='Holiday');
end $$;
reset role;
update public.app_users set hire_date='2098-11-29' where id=5;
update public.app_users set active=false where id=6;
do $$ begin
 assert (select array_agg(employee_id order by employee_id)=array[2,5]::bigint[] from public.gp_holiday_credits where holiday_date='2099-02-28');
 assert (select count(*)=1 from public.gp_holiday_credits where holiday_date='2005-12-25' and employee_id=6);
end $$;
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
set role authenticated;
do $$ begin
 assert (select count(*)=1 and min(employee_id)=2 and min(hours)=8 from public.gp_time_off_entries);
 begin
   perform public.gp_set_paid_holiday('2099-02-28',false);
   raise exception 'Employee was able to remove a holiday';
 exception when raise_exception then
   if sqlerrm <> 'Administrator access required' then raise; end if;
 end;
end $$;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
insert into public.gp_leave_requests(employee_id,leave_date,leave_type,hours,status,decision_note)
 values(2,'2099-02-28','unpaid',2,'approved','Existing time off');
do $$ begin
 assert public.gp_set_paid_holiday('2099-02-28',false)=2;
 assert public.gp_set_paid_holiday('2099-02-28',false)=0;
 assert (select count(*)=1 and min(leave_type)='unpaid' from public.gp_time_off_entries where leave_date='2099-02-28');
end $$;
reset role;
do $$ begin assert (select count(*)=3 from public.audit_logs where action_type like 'HOLIDAY_%'); end $$;
rollback;
