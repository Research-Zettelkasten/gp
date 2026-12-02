lock table public.gp_leave_allowances,public.gp_leave_requests in access exclusive mode;
drop policy gp_leave_allow_read on public.gp_leave_allowances;
drop policy gp_leave_req_read on public.gp_leave_requests;
drop policy gp_leave_req_insert on public.gp_leave_requests;
drop policy gp_leave_req_update on public.gp_leave_requests;
alter table public.gp_leave_allowances disable trigger gp_leave_allow_guard;
alter table public.gp_leave_allowances disable trigger gp_leave_allow_audit;
alter table public.gp_leave_requests disable trigger gp_leave_req_guard;
alter table public.gp_leave_requests disable trigger gp_leave_req_audit;
alter table public.gp_leave_allowances drop constraint gp_leave_allowances_pkey;
alter table public.gp_leave_allowances drop constraint gp_leave_allowances_employee_id_fkey;
alter table public.gp_leave_requests drop constraint gp_leave_requests_employee_id_fkey;
drop index public.gp_leave_employee_date;
drop index public.gp_leave_one_live_day_type;
alter table public.gp_leave_allowances rename column employee_id to legacy_auth_user_id;
alter table public.gp_leave_requests rename column employee_id to legacy_auth_user_id;
alter table public.gp_leave_allowances alter column legacy_auth_user_id drop not null;
alter table public.gp_leave_requests alter column legacy_auth_user_id drop not null;
alter table public.gp_leave_allowances add column employee_id bigint references public.app_users(id) on delete restrict;
alter table public.gp_leave_requests add column employee_id bigint references public.app_users(id) on delete restrict;
update public.gp_leave_allowances l set employee_id=u.id from public.app_users u where u.auth_user_id=l.legacy_auth_user_id;
update public.gp_leave_requests l set employee_id=u.id from public.app_users u where u.auth_user_id=l.legacy_auth_user_id;
alter table public.gp_leave_allowances alter column employee_id set not null;
alter table public.gp_leave_requests alter column employee_id set not null;
alter table public.gp_leave_allowances add primary key(employee_id,leave_year,leave_type);
create index gp_leave_employee_date on public.gp_leave_requests(employee_id,leave_date);
create unique index gp_leave_one_live_day_type on public.gp_leave_requests(employee_id,leave_date,leave_type) where status in ('pending','approved');
create policy gp_leave_allow_read on public.gp_leave_allowances for select to authenticated using ((select private.gp_is_active_user()) and (employee_id in (select id from public.app_users where auth_user_id=(select auth.uid()) and active is true and archived_at is null) or (select private.gp_is_admin())));
create policy gp_leave_req_read on public.gp_leave_requests for select to authenticated using ((select private.gp_is_active_user()) and (employee_id in (select id from public.app_users where auth_user_id=(select auth.uid()) and active is true and archived_at is null) or (select private.gp_is_admin())));
create policy gp_leave_req_insert on public.gp_leave_requests for insert to authenticated with check ((select private.gp_is_admin()) or ((select private.gp_is_active_user()) and employee_id in (select id from public.app_users where auth_user_id=(select auth.uid()) and active is true and archived_at is null) and status='pending'));
create policy gp_leave_req_update on public.gp_leave_requests for update to authenticated using ((select private.gp_is_admin()) or ((select private.gp_is_active_user()) and employee_id in (select id from public.app_users where auth_user_id=(select auth.uid()) and active is true and archived_at is null) and status='pending')) with check ((select private.gp_is_admin()) or ((select private.gp_is_active_user()) and employee_id in (select id from public.app_users where auth_user_id=(select auth.uid()) and active is true and archived_at is null) and status='cancelled'));
create or replace function private.gp_leave_allow_guard() returns trigger language plpgsql security invoker set search_path='' as $$
declare used numeric;
begin
 if auth.uid() is null or not private.gp_is_admin() then raise exception 'Administrator access required'; end if;
 if tg_op='UPDATE' and (new.employee_id,new.leave_year,new.leave_type) is distinct from (old.employee_id,old.leave_year,old.leave_type) then raise exception 'Allowance identity cannot be changed'; end if;
 if not exists(select 1 from public.app_users where id=new.employee_id and active is true and archived_at is null) then raise exception 'Choose an active linked employee'; end if;
 select coalesce(sum(hours),0) into used from public.gp_leave_requests where employee_id=new.employee_id and leave_date>=make_date(new.leave_year,1,1) and leave_date<make_date(new.leave_year+1,1,1) and leave_type=new.leave_type and status='approved';
 if new.hours<used then raise exception 'Allowance cannot be below approved hours (%)',used; end if;
 new.updated_by:=auth.uid();new.updated_at:=clock_timestamp();return new;
end $$;
create or replace function private.gp_leave_req_guard() returns trigger language plpgsql security invoker set search_path='' as $$
declare admin boolean:=private.gp_is_admin(); allowance numeric; used numeric; yr integer:=extract(year from new.leave_date);
begin
 if auth.uid() is null or not private.gp_is_active_user() then raise exception 'Active login required'; end if;
 if tg_op='INSERT' then
  if not admin and (not exists(select 1 from public.app_users where id=new.employee_id and auth_user_id=auth.uid() and active is true and archived_at is null) or new.status<>'pending') then raise exception 'Only your own pending requests may be submitted'; end if;
  if new.status not in ('pending','approved') then raise exception 'Invalid new request status'; end if;
  if not exists(select 1 from public.app_users where id=new.employee_id and active is true and archived_at is null) then raise exception 'Choose an active linked employee'; end if;
  new.created_by:=auth.uid();new.created_at:=clock_timestamp();
 else
  if (new.id,new.employee_id,new.leave_date,new.leave_type,new.hours,new.employee_note,new.created_by,new.created_at) is distinct from (old.id,old.employee_id,old.leave_date,old.leave_type,old.hours,old.employee_note,old.created_by,old.created_at) then raise exception 'Request details cannot be edited; cancel and submit a replacement'; end if;
  if not ((old.status='pending' and new.status in ('approved','denied','cancelled')) or (old.status='approved' and new.status='cancelled' and admin)) then raise exception 'Invalid status transition'; end if;
  if not admin and (not exists(select 1 from public.app_users where id=old.employee_id and auth_user_id=auth.uid() and active is true and archived_at is null) or new.status<>'cancelled') then raise exception 'Only administrators can review requests'; end if;
 end if;
 if new.status='pending' then
  new.decision_note:='';new.reviewed_by:=null;new.reviewed_at:=null;
 else
  if admin and length(btrim(new.decision_note))=0 then raise exception 'Enter an administrator reason'; end if;
  if not admin then new.decision_note:='Cancelled by employee'; end if;
  new.reviewed_by:=auth.uid();new.reviewed_at:=clock_timestamp();
 end if;
 if new.status='approved' then
  select hours into allowance from public.gp_leave_allowances where employee_id=new.employee_id and leave_year=yr and leave_type=new.leave_type for update;
  if not found then raise exception 'Set the annual allowance before approving leave'; end if;
  select coalesce(sum(hours),0) into used from public.gp_leave_requests where employee_id=new.employee_id and leave_date>=make_date(yr,1,1) and leave_date<make_date(yr+1,1,1) and leave_type=new.leave_type and status='approved' and id<>new.id;
  if used+new.hours>allowance then raise exception 'Insufficient annual balance: % hours available',allowance-used; end if;
 end if;
 return new;
end $$;

alter table public.gp_leave_allowances enable trigger gp_leave_allow_guard;
alter table public.gp_leave_allowances enable trigger gp_leave_allow_audit;
alter table public.gp_leave_requests enable trigger gp_leave_req_guard;
alter table public.gp_leave_requests enable trigger gp_leave_req_audit;
