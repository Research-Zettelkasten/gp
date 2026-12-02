create table public.gp_leave_allowances (
 employee_id uuid not null references auth.users(id) on delete restrict,
 leave_year integer not null check (leave_year between 2000 and 2100),
 leave_type text not null check (leave_type in ('vacation','sick')),
 hours numeric(7,2) not null check (hours between 0 and 8784),
 reason text not null check (length(btrim(reason)) between 1 and 500),
 updated_by uuid not null default auth.uid(),
 updated_at timestamptz not null default now(),
 primary key(employee_id,leave_year,leave_type)
);
create table public.gp_leave_requests (
 id uuid primary key default gen_random_uuid(),
 employee_id uuid not null references auth.users(id) on delete restrict,
 leave_date date not null check (leave_date between date '2000-01-01' and date '2100-12-31'),
 leave_type text not null check (leave_type in ('vacation','sick')),
 hours numeric(5,2) not null check (hours > 0 and hours <= 24),
 status text not null default 'pending' check(status in ('pending','approved','denied','cancelled')),
 employee_note text not null default '' check(length(employee_note)<=500),
 decision_note text not null default '' check(length(decision_note)<=500),
 created_by uuid not null default auth.uid(),
 created_at timestamptz not null default now(),
 reviewed_by uuid,
 reviewed_at timestamptz
);
create index gp_leave_employee_date on public.gp_leave_requests(employee_id,leave_date);
create unique index gp_leave_one_live_day_type on public.gp_leave_requests(employee_id,leave_date,leave_type) where status in ('pending','approved');
alter table public.gp_leave_allowances enable row level security;
alter table public.gp_leave_requests enable row level security;
revoke all on public.gp_leave_allowances,public.gp_leave_requests from public,anon,authenticated;
grant select,insert,update on public.gp_leave_allowances,public.gp_leave_requests to authenticated;
create policy gp_leave_allow_read on public.gp_leave_allowances for select to authenticated using ((select private.gp_is_active_user()) and (employee_id=(select auth.uid()) or (select private.gp_is_admin())));
create policy gp_leave_allow_admin_insert on public.gp_leave_allowances for insert to authenticated with check ((select private.gp_is_admin()));
create policy gp_leave_allow_admin_update on public.gp_leave_allowances for update to authenticated using ((select private.gp_is_admin())) with check ((select private.gp_is_admin()));
create policy gp_leave_req_read on public.gp_leave_requests for select to authenticated using ((select private.gp_is_active_user()) and (employee_id=(select auth.uid()) or (select private.gp_is_admin())));
create policy gp_leave_req_insert on public.gp_leave_requests for insert to authenticated with check ((select private.gp_is_admin()) or ((select private.gp_is_active_user()) and employee_id=(select auth.uid()) and status='pending'));
create policy gp_leave_req_update on public.gp_leave_requests for update to authenticated using ((select private.gp_is_admin()) or ((select private.gp_is_active_user()) and employee_id=(select auth.uid()) and status='pending')) with check ((select private.gp_is_admin()) or ((select private.gp_is_active_user()) and employee_id=(select auth.uid()) and status='cancelled'));
create function private.gp_leave_allow_guard() returns trigger language plpgsql security invoker set search_path='' as $$
declare used numeric;
begin
 if auth.uid() is null or not private.gp_is_admin() then raise exception 'Administrator access required'; end if;
 if tg_op='UPDATE' and (new.employee_id,new.leave_year,new.leave_type) is distinct from (old.employee_id,old.leave_year,old.leave_type) then raise exception 'Allowance identity cannot be changed'; end if;
 if not exists(select 1 from public.app_users where auth_user_id=new.employee_id and active is true and archived_at is null) then raise exception 'Choose an active linked employee'; end if;
 select coalesce(sum(hours),0) into used from public.gp_leave_requests where employee_id=new.employee_id and leave_date>=make_date(new.leave_year,1,1) and leave_date<make_date(new.leave_year+1,1,1) and leave_type=new.leave_type and status='approved';
 if new.hours<used then raise exception 'Allowance cannot be below approved hours (%)',used; end if;
 new.updated_by:=auth.uid();new.updated_at:=clock_timestamp();return new;
end $$;
create function private.gp_leave_req_guard() returns trigger language plpgsql security invoker set search_path='' as $$
declare admin boolean:=private.gp_is_admin(); allowance numeric; used numeric; yr integer:=extract(year from new.leave_date);
begin
 if auth.uid() is null or not private.gp_is_active_user() then raise exception 'Active login required'; end if;
 if tg_op='INSERT' then
  if not admin and (new.employee_id<>auth.uid() or new.status<>'pending') then raise exception 'Only your own pending requests may be submitted'; end if;
  if new.status not in ('pending','approved') then raise exception 'Invalid new request status'; end if;
  if not exists(select 1 from public.app_users where auth_user_id=new.employee_id and active is true and archived_at is null) then raise exception 'Choose an active linked employee'; end if;
  new.created_by:=auth.uid();new.created_at:=clock_timestamp();
 else
  if (new.id,new.employee_id,new.leave_date,new.leave_type,new.hours,new.employee_note,new.created_by,new.created_at) is distinct from (old.id,old.employee_id,old.leave_date,old.leave_type,old.hours,old.employee_note,old.created_by,old.created_at) then raise exception 'Request details cannot be edited; cancel and submit a replacement'; end if;
  if not ((old.status='pending' and new.status in ('approved','denied','cancelled')) or (old.status='approved' and new.status='cancelled' and admin)) then raise exception 'Invalid status transition'; end if;
  if not admin and (old.employee_id<>auth.uid() or new.status<>'cancelled') then raise exception 'Only administrators can review requests'; end if;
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
create function private.gp_leave_audit() returns trigger language plpgsql security invoker set search_path='' as $$
declare actor text; details jsonb; action text;
begin
 select employee_name into actor from public.app_users where auth_user_id=auth.uid();
 if tg_table_name='gp_leave_allowances' then
  action:='LEAVE_ALLOWANCE';details:=jsonb_build_object('employee_id',new.employee_id,'year',new.leave_year,'type',new.leave_type,'hours',new.hours,'reason',new.reason);
  if tg_op='UPDATE' then details:=details||jsonb_build_object('previous_hours',old.hours); end if;
 else
  action:='LEAVE_'||upper(new.status);details:=jsonb_build_object('request_id',new.id,'employee_id',new.employee_id,'date',new.leave_date,'type',new.leave_type,'hours',new.hours,'status',new.status);
 end if;
 insert into public.audit_logs(actor_user_id,supervisor_name,action_type,details,"timestamp") values(auth.uid(),coalesce(actor,'Employee'),action,details::text,clock_timestamp()::text);
 return new;
end $$;
create trigger gp_leave_allow_guard before insert or update on public.gp_leave_allowances for each row execute function private.gp_leave_allow_guard();
create trigger gp_leave_req_guard before insert or update on public.gp_leave_requests for each row execute function private.gp_leave_req_guard();
create trigger gp_leave_allow_audit after insert or update on public.gp_leave_allowances for each row execute function private.gp_leave_audit();
create trigger gp_leave_req_audit after insert or update on public.gp_leave_requests for each row execute function private.gp_leave_audit();
