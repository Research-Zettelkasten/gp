-- Management designates a date once. Holiday pay is independent of punches and leave balances.
create table public.gp_paid_holidays (
  holiday_date date primary key check (holiday_date between date '2000-01-01' and date '2100-12-31'),
  created_by uuid not null,
  created_at timestamptz not null default now()
);
create table public.gp_holiday_credits (
  id uuid primary key default gen_random_uuid(),
  holiday_date date not null references public.gp_paid_holidays on delete cascade,
  employee_id bigint not null references public.app_users(id),
  unique (holiday_date, employee_id)
);
create index gp_holiday_employee_date on public.gp_holiday_credits(employee_id, holiday_date);
alter table public.gp_paid_holidays enable row level security;
alter table public.gp_holiday_credits enable row level security;
revoke all on public.gp_paid_holidays, public.gp_holiday_credits from public, anon, authenticated;
grant select on public.gp_paid_holidays, public.gp_holiday_credits to authenticated;

create policy gp_holidays_read on public.gp_paid_holidays for select to authenticated
  using ((select private.gp_is_admin()));
create policy gp_holiday_credits_read on public.gp_holiday_credits for select to authenticated
  using ((select private.gp_is_admin()) or employee_id in (
    select id from public.app_users where auth_user_id=(select auth.uid()) and active and archived_at is null
  ));

create view public.gp_time_off_entries with (security_invoker=true) as
 select id, employee_id, leave_date, leave_type, hours, status, employee_note, decision_note
 from public.gp_leave_requests
 union all
 select id, employee_id, holiday_date, 'holiday', 8::numeric, 'approved', '', 'Holiday'
 from public.gp_holiday_credits;
revoke all on public.gp_time_off_entries from public, anon, authenticated;
grant select on public.gp_time_off_entries to authenticated;

create function private.gp_set_paid_holiday(p_date date, p_enabled boolean)
returns integer language plpgsql security definer set search_path='' as $$
declare actor text; affected integer; prior boolean;
begin
  select employee_name into actor from public.app_users
    where auth_user_id=auth.uid() and active and archived_at is null and perm_admin;
  if not found then raise exception 'Administrator access required'; end if;
  if p_date is null or p_enabled is null or p_date not between date '2000-01-01' and date '2100-12-31' then
    raise exception 'Choose a valid holiday date';
  end if;
  -- Synchronize designation with roster changes and other managers setting this date.
  lock table public.app_users in share mode;
  perform pg_advisory_xact_lock(hashtextextended('gp-holiday:' || p_date::text,0));
  select exists(select from public.gp_paid_holidays where holiday_date=p_date) into prior;
  if p_enabled then
    insert into public.gp_paid_holidays(holiday_date,created_by) values(p_date,auth.uid()) on conflict do nothing;
    insert into public.gp_holiday_credits(holiday_date,employee_id)
      select p_date,id from public.app_users
      where active and archived_at is null and (hire_date + interval '3 months')::date <= p_date
      on conflict (holiday_date,employee_id) do nothing;
    get diagnostics affected = row_count;
  else
    select count(*) into affected from public.gp_holiday_credits where holiday_date=p_date;
    delete from public.gp_paid_holidays where holiday_date=p_date;
  end if;
  if prior is distinct from p_enabled or affected>0 then
    insert into public.audit_logs(actor_user_id,supervisor_name,action_type,details,"timestamp")
    values(auth.uid(),actor,case when p_enabled then 'HOLIDAY_APPLIED' else 'HOLIDAY_REMOVED' end,
      jsonb_build_object('date',p_date,'employees',affected,'hours_per_employee',8)::text,clock_timestamp()::text);
  end if;
  return affected;
end $$;
revoke all on function private.gp_set_paid_holiday(date,boolean) from public,anon,authenticated;
grant execute on function private.gp_set_paid_holiday(date,boolean) to authenticated;
create function public.gp_set_paid_holiday(p_date date,p_enabled boolean)
returns integer language sql security invoker set search_path='' as $$
  select private.gp_set_paid_holiday(p_date,p_enabled);
$$;
revoke all on function public.gp_set_paid_holiday(date,boolean) from public,anon,authenticated;
grant execute on function public.gp_set_paid_holiday(date,boolean) to authenticated;

-- A roster change updates scheduled holiday pay. Earlier payroll stays on record.
create function private.gp_sync_employee_holidays() returns trigger
language plpgsql security definer set search_path='' as $$
declare work_day date := (now() at time zone 'America/New_York')::date;
        eligible_from date := (new.hire_date + interval '3 months')::date;
begin
  delete from public.gp_holiday_credits where employee_id=new.id and holiday_date>=work_day
    and (new.active is not true or new.archived_at is not null or eligible_from is null or holiday_date<eligible_from);
  if new.active and new.archived_at is null and eligible_from is not null then
    insert into public.gp_holiday_credits(holiday_date,employee_id)
      select holiday_date,new.id from public.gp_paid_holidays where holiday_date>=greatest(work_day,eligible_from)
      on conflict (holiday_date,employee_id) do nothing;
  end if;
  return new;
end $$;
revoke all on function private.gp_sync_employee_holidays() from public,anon,authenticated;
create trigger gp_sync_employee_holidays_insert after insert on public.app_users
for each row execute function private.gp_sync_employee_holidays();
create trigger gp_sync_employee_holidays_update after update of hire_date,active,archived_at on public.app_users
for each row when ((old.hire_date,old.active,old.archived_at) is distinct from (new.hire_date,new.active,new.archived_at))
execute function private.gp_sync_employee_holidays();
