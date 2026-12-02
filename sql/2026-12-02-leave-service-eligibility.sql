alter table public.app_users add column hire_date date, add column leave_day_hours numeric(4,2) not null default 8 check(leave_day_hours>0 and leave_day_hours<=24);
alter table public.gp_leave_allowances add column effective_date date;
alter table public.gp_leave_allowances add constraint gp_leave_effective_year check(effective_date is null or (effective_date>=make_date(leave_year,1,1) and effective_date<make_date(leave_year+1,1,1)));
create function public.gp_leave_entitlements(p_year integer)
returns table(employee_id bigint,leave_year integer,leave_type text,hours numeric,effective_date date,source text,reason text)
language sql stable security invoker set search_path='' as $$
select u.id,p_year,k.kind,
case when a.employee_id is not null then a.hours
     when u.hire_date is null or d.eligible>make_date(p_year,12,31) then 0::numeric
     else u.leave_day_hours*case when k.kind='vacation' then 5 else 2 end end,
coalesce(a.effective_date,case when d.eligible is not null then greatest(make_date(p_year,1,1),d.eligible) when a.employee_id is not null then make_date(p_year,1,1) end),
case when a.employee_id is not null then 'manual' when u.hire_date is null then 'missing_hire_date' else 'policy' end,
a.reason
from public.app_users u cross join (values ('vacation'::text),('sick'::text)) k(kind)
cross join lateral (select ((u.hire_date + case when k.kind='vacation' then interval '1 year' else interval '3 years' end)::date+1) eligible) d
left join public.gp_leave_allowances a on a.employee_id=u.id and a.leave_year=p_year and a.leave_type=k.kind
where p_year between 2000 and 2100 and u.active is true and u.archived_at is null and (u.auth_user_id=auth.uid() or private.gp_is_admin());
$$;
revoke all on function public.gp_leave_entitlements(integer) from public,anon;
grant execute on function public.gp_leave_entitlements(integer) to authenticated;
create or replace function private.gp_leave_allow_guard() returns trigger language plpgsql security invoker set search_path='' as $$
declare used numeric;
begin
 if auth.uid() is null or not private.gp_is_admin() then raise exception 'Administrator access required'; end if;
 if tg_op='UPDATE' and (new.employee_id,new.leave_year,new.leave_type) is distinct from (old.employee_id,old.leave_year,old.leave_type) then raise exception 'Allowance identity cannot be changed'; end if;
 if not exists(select 1 from public.app_users where id=new.employee_id and active is true and archived_at is null) then raise exception 'Choose an active employee'; end if;
 perform pg_advisory_xact_lock(hashtextextended('gp-leave:'||new.employee_id::text,0));
 select coalesce(sum(hours),0) into used from public.gp_leave_requests where employee_id=new.employee_id and leave_date>=make_date(new.leave_year,1,1) and leave_date<make_date(new.leave_year+1,1,1) and leave_type=new.leave_type and status='approved';
 if new.hours<used then raise exception 'Allowance cannot be below approved hours (%)',used; end if;
 if exists(select 1 from public.gp_leave_requests where employee_id=new.employee_id and leave_type=new.leave_type and leave_date>=make_date(new.leave_year,1,1) and leave_date<coalesce(new.effective_date,make_date(new.leave_year,1,1)) and status='approved') then raise exception 'Activation date cannot invalidate approved leave'; end if;
 new.updated_by:=auth.uid();new.updated_at:=clock_timestamp();return new;
end $$;
create or replace function private.gp_leave_req_guard() returns trigger language plpgsql security invoker set search_path='' as $$
declare admin boolean:=private.gp_is_admin(); allowance numeric; eligibility date; used numeric; yr integer:=extract(year from new.leave_date);
begin
 if auth.uid() is null or not private.gp_is_active_user() then raise exception 'Active login required'; end if;
 if tg_op='INSERT' then
  if not admin and (not exists(select 1 from public.app_users where id=new.employee_id and auth_user_id=auth.uid() and active is true and archived_at is null) or new.status<>'pending') then raise exception 'Only your own pending requests may be submitted'; end if;
  if new.status not in ('pending','approved') then raise exception 'Invalid new request status'; end if;
  if not exists(select 1 from public.app_users where id=new.employee_id and active is true and archived_at is null) then raise exception 'Choose an active employee'; end if;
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
 if new.status in ('pending','approved') then
  if not exists(select 1 from public.app_users where id=new.employee_id and active is true and archived_at is null) then raise exception 'Choose an active employee'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gp-leave:'||new.employee_id::text,0));
  select e.hours,e.effective_date into allowance,eligibility from public.gp_leave_entitlements(yr) e where e.employee_id=new.employee_id and e.leave_type=new.leave_type;
  if not found or eligibility is null then raise exception 'Enter a hire date or assign an annual allowance first'; end if;
  if new.leave_date<eligibility then raise exception 'Leave is not available until %',eligibility; end if;
  if allowance<=0 then raise exception 'No leave allowance available for this year'; end if;
 end if;
 if new.status='approved' then
  select coalesce(sum(hours),0) into used from public.gp_leave_requests where employee_id=new.employee_id and leave_date>=make_date(yr,1,1) and leave_date<make_date(yr+1,1,1) and leave_type=new.leave_type and status='approved' and id<>new.id;
  if used+new.hours>allowance then raise exception 'Insufficient annual balance: % hours available',allowance-used; end if;
 end if;
 return new;
end $$;


create or replace function private.gp_leave_audit() returns trigger language plpgsql security invoker set search_path='' as $$
declare actor text; details jsonb; action text;
begin
 select employee_name into actor from public.app_users where auth_user_id=auth.uid();
 if tg_table_name='gp_leave_allowances' then
  action:='LEAVE_ALLOWANCE';details:=jsonb_build_object('employee_id',new.employee_id,'year',new.leave_year,'type',new.leave_type,'hours',new.hours,'effective_date',new.effective_date,'reason',new.reason);
  if tg_op='UPDATE' then details:=details||jsonb_build_object('previous_hours',old.hours,'previous_effective_date',old.effective_date); end if;
 else
  action:='LEAVE_'||upper(new.status);details:=jsonb_build_object('request_id',new.id,'employee_id',new.employee_id,'date',new.leave_date,'type',new.leave_type,'hours',new.hours,'status',new.status);
 end if;
 insert into public.audit_logs(actor_user_id,supervisor_name,action_type,details,"timestamp") values(auth.uid(),coalesce(actor,'Employee'),action,details::text,clock_timestamp()::text);
 return new;
end $$;
