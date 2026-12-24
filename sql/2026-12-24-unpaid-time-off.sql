-- Extend request types only. Vacation and sick allotments remain paid balances.
alter table public.gp_leave_requests
  drop constraint gp_leave_requests_leave_type_check,
  add constraint gp_leave_requests_leave_type_check
    check (leave_type in ('vacation','sick','unpaid'));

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
  if tg_op='INSERT' and exists(
   select 1 from public.gp_leave_requests r
   where r.employee_id=new.employee_id and r.leave_date=new.leave_date
     and r.status in ('pending','approved')
   having (new.leave_type='unpaid' or bool_or(r.leave_type='unpaid'))
      and coalesce(sum(r.hours),0)+new.hours>24
  ) then raise exception 'Total time off cannot exceed 24 hours on one date'; end if;
  -- Unpaid leave uses the same ownership, review, audit and active-employee rules.
  if new.leave_type='unpaid' then return new; end if;
  select e.hours,e.effective_date into allowance,eligibility from public.gp_leave_entitlements(yr) e where e.employee_id=new.employee_id and e.leave_type=new.leave_type;
  if not found or eligibility is null then raise exception 'Enter a hire date or assign an annual allowance first'; end if;
  if new.leave_date<eligibility then raise exception 'Leave is not available until %',eligibility; end if;
  if allowance<=0 then raise exception 'No leave allowance available for this year'; end if;
 end if;
 if new.status='approved' or (tg_op='INSERT' and new.status='pending') then
  select coalesce(sum(hours),0) into used from public.gp_leave_requests where employee_id=new.employee_id and leave_date>=make_date(yr,1,1) and leave_date<make_date(yr+1,1,1) and leave_type=new.leave_type and status='approved' and id<>new.id;
  if used+new.hours>allowance then raise exception 'Only % paid hours available. Review the request and submit uncovered hours as unpaid.',allowance-used; end if;
 end if;
 return new;
end $$;
