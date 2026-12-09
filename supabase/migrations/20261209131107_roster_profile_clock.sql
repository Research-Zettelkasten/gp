-- A roster-only shift has a profile ID and no Auth owner. Existing signed-in
-- shifts keep their UUID. The derived key keeps clock operations, locks and
-- payroll retries scoped to one employee, including after a later login claim.
alter table public.active_time_sessions
  add column profile_id bigint references public.app_users(id),
  add column clock_key text generated always as (coalesce(auth_user_id::text, 'profile:' || profile_id::text)) stored,
  add check (profile_id is null or auth_user_id is null);

alter table public.time_logs
  add column profile_id bigint references public.app_users(id),
  add column clock_key text generated always as (coalesce(auth_user_id::text, 'profile:' || profile_id::text)) stored,
  add check (profile_id is null or auth_user_id is null);

alter table public.gp_shift_close_reviews
  add column profile_id bigint references public.app_users(id),
  add column clock_key text generated always as (coalesce(auth_user_id::text, 'profile:' || profile_id::text)) stored,
  add check (profile_id is null or auth_user_id is null);

alter table public.gp_shift_close_reviews alter column auth_user_id drop not null, add check (num_nonnulls(auth_user_id,profile_id) = 1);

create unique index gp_active_clock_key on public.active_time_sessions(clock_key);

create unique index gp_profile_clock_completion on public.time_logs(clock_key,session_started_at_ms) where session_started_at_ms is not null;

create index gp_clock_timecard_day on public.time_logs(clock_key,work_date);

create unique index gp_profile_clock_review on public.gp_shift_close_reviews(profile_id,session_started_at_ms) where profile_id is not null;

CREATE OR REPLACE FUNCTION public.gp_set_active_time_owner()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.app_users%rowtype;
begin
  if auth.uid() is null then return new; end if;
  if new.profile_id is not null then
    if not private.gp_is_admin() or new.auth_user_id is not null then
      raise exception 'Administrator access required for a roster-only shift.' using errcode='42501';
    end if;
    if tg_op = 'INSERT' then
      select * into strict p from public.app_users where id = new.profile_id
        and active is true and archived_at is null and auth_user_id is null
        and (perm_time is true or perm_admin is true);
      new.employee_pin := p.pin_code;
      new.employee_name := p.employee_name;
      new.department := p.department;
    elsif new.profile_id is distinct from old.profile_id then
      raise exception 'The roster profile on a live shift cannot change.';
    end if;
    return new;
  end if;
  if private.gp_is_admin() then
    if new.auth_user_id is not null then
      select * into p from public.app_users u where u.auth_user_id = new.auth_user_id and u.active limit 1;
    elsif new.employee_pin is not null then
      select * into p from public.app_users u where u.pin_code = new.employee_pin and u.active limit 1;
    end if;
    if found then
      new.auth_user_id := p.auth_user_id; new.employee_pin := p.pin_code; new.employee_name := p.employee_name; new.department := p.department;
      return new;
    end if;
  end if;

  if tg_op = 'UPDATE' and old.auth_user_id is null and new.auth_user_id = auth.uid() then
    return new;
  end if;

  select * into p from public.app_users u where u.auth_user_id = auth.uid() and u.active limit 1;
  if not found then raise exception 'Active employee profile required.'; end if;
  if not (p.perm_time or p.perm_admin) then raise exception 'Time permission required.'; end if;
  new.auth_user_id := auth.uid(); new.employee_pin := p.pin_code; new.employee_name := p.employee_name; new.department := p.department;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.gp_set_time_owner()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.app_users%rowtype;
begin
  if auth.uid() is null then return new; end if;
  if new.profile_id is not null then
    if private.gp_is_admin() is not true or new.auth_user_id is not null then
      raise exception 'Administrator access required for a roster-only timecard.' using errcode='42501';
    end if;
    return new;
  end if;
  if private.gp_is_admin() then
    if new.auth_user_id is null and new.employee_name is not null then
      select * into p from public.app_users u where u.active and lower(btrim(u.employee_name)) = lower(btrim(new.employee_name)) limit 1;
      if found then new.auth_user_id := p.auth_user_id; new.department := coalesce(new.department, p.department); end if;
    end if;
  else
    if tg_op = 'UPDATE' and old.auth_user_id is null and new.auth_user_id = auth.uid() then return new; end if;
    select * into p from public.app_users u where u.auth_user_id = auth.uid() and u.active limit 1;
    if not found or p.perm_time is not true then raise exception 'Time permission required.'; end if;
    new.auth_user_id := auth.uid(); new.employee_name := p.employee_name; new.department := p.department;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.gp_admin_start_profile_shift(p_profile_id bigint, p_work_date date, p_clock_in time without time zone, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_actor public.app_users%rowtype;
  v_target public.app_users%rowtype;
  v_session public.active_time_sessions%rowtype;
  v_now timestamptz := clock_timestamp();
  v_start timestamptz;
  v_due timestamptz;
  v_reason text := btrim(coalesce(p_reason,''));
begin
  select * into v_actor from public.app_users where auth_user_id=auth.uid() and active is true and archived_at is null and perm_admin is true;
  if not found then raise exception 'Only an active administrator can clock in an employee.' using errcode='42501'; end if;
  if length(v_reason)<1 or length(v_reason)>500 then raise exception 'Enter an audit reason (1–500 characters).'; end if;
  select * into v_target from public.app_users where id=p_profile_id and active is true and archived_at is null and (perm_time is true or perm_admin is true) for share;
  if not found then raise exception 'Select an active employee with time-clock access.'; end if;
  if exists (
    select 1 from public.app_users u where u.id <> v_target.id and u.active is true and u.archived_at is null
      and lower(btrim(u.employee_name)) = lower(btrim(v_target.employee_name))
  ) then raise exception 'Multiple active profiles share this name. Update the roster to distinguish them before clocking in.'; end if;
  if p_work_date is null or p_clock_in is null then raise exception 'Enter a work date and clock-in time.'; end if;
  v_start := (p_work_date + p_clock_in) at time zone 'America/New_York';
  v_due := (p_work_date+1 + case when p_clock_in>time '18:00' then time '07:30' else time '00:01' end) at time zone 'America/New_York';
  if v_start>v_now then raise exception 'Clock-in cannot be in the future (Eastern time).'; end if;
  if v_now>=v_due or v_now-v_start>=interval '24 hours' then raise exception 'This shift is past its automatic clock-out deadline. Enter a completed shift instead.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gp-shift:'||coalesce(v_target.auth_user_id::text,'profile:'||v_target.id::text),0));
  if exists(select 1 from public.active_time_sessions where profile_id=v_target.id or auth_user_id=v_target.auth_user_id or employee_pin=v_target.pin_code) then raise exception 'This employee is already clocked in. No changes were made.'; end if;
  if exists(select 1 from public.time_logs where (profile_id=v_target.id or auth_user_id=v_target.auth_user_id or (auth_user_id is null and profile_id is null and lower(btrim(employee_name))=lower(btrim(v_target.employee_name)))) and work_date=p_work_date and regexp_replace(lower(btrim(clock_in)),'[[:space:]]','','g') in (to_char(p_clock_in,'HH24:MI'),lower(to_char(p_clock_in,'HH12:MIAM')))) then raise exception 'A completed timecard already has this start time. Review that timecard first.'; end if;
  perform set_config('gp.approved_clock_in','yes',true);
  insert into public.active_time_sessions(profile_id,auth_user_id,employee_pin,employee_name,department,started_at,started_at_ms,approved_clock_in_at,clock_in_location,clock_in_coords,break_minutes)
  values(case when v_target.auth_user_id is null then v_target.id end,v_target.auth_user_id,v_target.pin_code,v_target.employee_name,v_target.department,v_now,floor(extract(epoch from v_now)*1000),v_start,'Administrator clock-in (location not captured)',null,0)
  returning * into v_session;
  insert into public.audit_logs(actor_user_id,supervisor_name,action_type,details,"timestamp")
  values(auth.uid(),v_actor.employee_name,'TIME_CLOCK_IN',jsonb_build_object('employee_name',v_target.employee_name,'department',v_target.department,'profile_id',v_target.id,'auth_user_id',v_target.auth_user_id,'started_at_ms',v_session.started_at_ms,'started_at',v_session.started_at,'approved_clock_in_at',v_start,'administrator_clock_in',true,'reason',v_reason)::text,clock_timestamp());
  return jsonb_build_object('ok',true,'started_at_ms',v_session.started_at_ms,'approved_clock_in_at',v_start);
end;
$function$;

revoke all on function public.gp_admin_start_profile_shift(bigint,date,time,text) from public, anon, authenticated;

grant execute on function public.gp_admin_start_profile_shift(bigint,date,time,text) to authenticated;

CREATE OR REPLACE FUNCTION private.gp_clock_saved_candidates(p_clock_key text, p_start_ms bigint, p_start timestamp with time zone)
 RETURNS SETOF time_logs
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
 select t.* from public.time_logs t where (t.clock_key=p_clock_key or (
   t.clock_key is null and exists (
     select 1 from public.app_users u where 'profile:'||u.id::text=p_clock_key
       and lower(btrim(u.employee_name))=lower(btrim(t.employee_name))
       and not exists (select 1 from public.app_users other where other.id<>u.id
         and lower(btrim(other.employee_name))=lower(btrim(u.employee_name)))
   )
 )) and (
 t.session_started_at_ms=p_start_ms or (t.session_started_at_ms is null and t.work_date=(p_start at time zone 'America/New_York')::date
 and private.gp_punch_minutes(t.clock_in)=extract(hour from p_start at time zone 'America/New_York')::integer*60+extract(minute from p_start at time zone 'America/New_York')::integer)) order by t.id;
$function$;

revoke all on function private.gp_clock_saved_candidates(text,bigint,timestamptz) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.gp_finish_active_shift_by_key(p_expected_start_ms bigint, p_clock_key text DEFAULT NULL::uuid, p_ended_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_reason text DEFAULT ''::text, p_no_lunch_reason text DEFAULT ''::text, p_close_lunch boolean DEFAULT false, p_location text DEFAULT ''::text, p_coords text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := (select auth.uid());
  v_target text;
  v_actor public.app_users%rowtype;
  v_session public.active_time_sessions%rowtype;
  v_saved public.time_logs%rowtype;
  v_admin_action boolean := p_clock_key is not null;
  v_start timestamptz;
  v_end timestamptz;
  v_lunch_end timestamptz;
  v_start_local timestamp;
  v_end_local timestamp;
  v_gross integer;
  v_break integer := 0;
  v_hours numeric;
  v_reason text := btrim(coalesce(p_reason,''));
  v_no_lunch text := btrim(coalesce(p_no_lunch_reason,''));
  v_notes text;
begin
  if v_uid is null then raise exception 'Sign in before clocking out.' using errcode='42501'; end if;
  select u.* into v_actor from public.app_users u
    where u.auth_user_id=v_uid and u.active is true
      and (to_jsonb(u)->>'archived_at') is null;
  if not found then raise exception 'An active employee account is required.' using errcode='42501'; end if;
  if v_admin_action then
    if v_actor.perm_admin is distinct from true then
      raise exception 'Only an active administrator can clock out another employee.' using errcode='42501';
    end if;
    if length(v_reason)<10 or length(v_reason)>500 then
      raise exception 'Enter an administrator audit reason of 10–500 characters.';
    end if;
  elsif v_actor.perm_time is distinct from true and v_actor.perm_admin is distinct from true then
    raise exception 'Time-clock permission is required.' using errcode='42501';
  end if;
  if not v_admin_action and (p_ended_at is not null or p_close_lunch) then
    raise exception 'Employee clock-out uses server time and requires a completed lunch.';
  end if;
  if p_expected_start_ms is null or p_expected_start_ms<=0 then
    raise exception 'Refresh the employee active shift before clocking out.';
  end if;
  if length(v_no_lunch)>1000 or length(coalesce(p_location,''))>500 or length(coalesce(p_coords,''))>100 then
    raise exception 'One or more clock-out fields are too long.';
  end if;
  v_target := coalesce(p_clock_key,v_uid::text);

  -- Both employee and manager requests serialize on the same account and then
  -- lock the precise active session; lunch RPCs also lock this row when updating.
  perform pg_advisory_xact_lock(hashtextextended('gp-shift:'||v_target::text,0));
  select s.* into v_session from public.active_time_sessions s
    where s.clock_key=v_target for update;
  if not found then
    select t.* into v_saved from public.time_logs t
      where t.clock_key=v_target and t.session_started_at_ms=p_expected_start_ms;
    if found then
      return jsonb_build_object('ok',true,'already_closed',true,'shift_id',v_saved.id::text,
        'decimal_hours',v_saved.decimal_hours::numeric,'ended_at',v_saved.session_ended_at);
    end if;
    raise exception 'This employee is no longer clocked in. Refresh the active shifts.';
  end if;
  if v_session.started_at_ms is distinct from p_expected_start_ms then
    raise exception 'A different shift is now active. Refresh and review that shift before continuing.';
  end if;
  v_start := coalesce(v_session.approved_clock_in_at,v_session.started_at);
  v_end := coalesce(p_ended_at,clock_timestamp());
  if v_session.started_at is null or abs(extract(epoch from v_session.started_at)*1000-v_session.started_at_ms)>1000 then
    raise exception 'The active shift start needs administrator review.';
  end if;
  if v_end>clock_timestamp() or v_end<=v_start or v_end-v_start>=interval '24 hours' then
    raise exception 'Clock-out must follow clock-in, cannot be in the future, and must be within 24 hours. Choose the actual end time for an older shift.';
  end if;
  v_start_local := v_start at time zone 'America/New_York';
  v_end_local := v_end at time zone 'America/New_York';
  v_gross := (extract(epoch from (date_trunc('minute',v_end)-date_trunc('minute',v_start)))/60)::integer;
  if v_gross<1 then raise exception 'The shift must contain at least one full payroll minute.'; end if;

  -- A legacy client may have saved a timecard before failing its separate
  -- session delete. Stop for review rather than insert that payroll row again.
  if exists (select 1 from private.gp_clock_saved_candidates(v_target,p_expected_start_ms,v_start)) then
    raise exception 'An older client may already have saved this shift. Review its existing timecard before ending the active session; no duplicate was created.';
  end if;

  if v_session.lunch_out_at is not null then
    v_lunch_end := v_session.lunch_in_at;
    if v_lunch_end is null then
      if not v_admin_action or not coalesce(p_close_lunch,false) then
        raise exception 'Lunch is still in progress. Return from lunch or explicitly confirm an administrator lunch close.';
      end if;
      v_lunch_end := v_end;
    end if;
    if v_session.lunch_out_at<v_start or v_lunch_end>v_end
       or v_lunch_end<=v_session.lunch_out_at then
      raise exception 'The lunch punches must fall within the recorded shift.';
    end if;
    v_break := (extract(epoch from (date_trunc('minute',v_lunch_end)-date_trunc('minute',v_session.lunch_out_at)))/60)::integer;
    if v_break<1 then raise exception 'Review this lunch: it must contain at least one payroll minute.'; end if;
    v_no_lunch := '';
  else
    if v_session.lunch_in_at is not null then raise exception 'Lunch punches need administrator review.'; end if;
    if coalesce(v_session.break_minutes,0)>0 then
      raise exception 'Legacy break minutes lack exact lunch punches. Review and complete this shift through the timecard editor.';
    end if;
    if v_admin_action then v_no_lunch := 'Administrator clock-out without recorded lunch: '||v_reason; end if;
    if length(v_no_lunch)<10 then raise exception 'Enter a no-lunch explanation of at least 10 characters.'; end if;
  end if;
  if v_break>=v_gross then raise exception 'The shift must contain paid work time after lunch.'; end if;
  v_hours := round((v_gross-v_break)::numeric/60,2);
  v_notes := case when v_admin_action then '[ADMIN CLOCK OUT by '||v_actor.employee_name||'] '||v_reason
    else 'Employee clock-out' end;

  perform set_config('gp.verified_shift_completion','yes',true);
  perform set_config('gp.approved_clock_in','yes',true);
  insert into public.time_logs (
    auth_user_id,profile_id,employee_name,department,work_date,clock_in,clock_out,
    break_minutes,decimal_hours,lunch_out_time,lunch_in_time,lunch_out_at,lunch_in_at,
    no_lunch_reason,lunch_review_status,clock_in_location,clock_in_coords,
    clock_out_location,clock_out_coords,notes,session_started_at_ms,
    session_ended_at,clocked_out_by,admin_clock_out_reason,approved_clock_in_at,clock_in_correction_id
  ) values (
    v_session.auth_user_id,v_session.profile_id,v_session.employee_name,v_session.department,v_start_local::date,
    to_char(v_start_local,'HH24:MI'),to_char(v_end_local,'HH24:MI'),v_break,v_hours,
    case when v_session.lunch_out_at is not null then to_char(v_session.lunch_out_at at time zone 'America/New_York','HH24:MI') end,
    case when v_lunch_end is not null then to_char(v_lunch_end at time zone 'America/New_York','HH24:MI') end,
    v_session.lunch_out_at,v_lunch_end,nullif(v_no_lunch,''),
    case when v_session.lunch_out_at is null then 'pending' else 'not_required' end,
    v_session.clock_in_location,v_session.clock_in_coords,
    case when v_admin_action then 'Administrator clock-out (location not captured)' else nullif(p_location,'') end,
    case when v_admin_action then null else nullif(p_coords,'') end,
    v_notes,p_expected_start_ms,v_end,v_uid,case when v_admin_action then v_reason end,v_session.approved_clock_in_at,v_session.clock_in_correction_id
  ) returning * into v_saved;
  -- Existing manual-lunch triggers still run. If they disagree (for example
  -- during a daylight-saving clock change), keep the shift active for review.
  if v_saved.decimal_hours::numeric is distinct from v_hours or v_saved.break_minutes is distinct from v_break then
    raise exception 'The existing lunch rules changed the calculated duration. Review this shift in the timecard editor; its active punch was preserved.';
  end if;
  insert into public.audit_logs(actor_user_id,supervisor_name,action_type,details,"timestamp")
  values(v_uid,v_actor.employee_name,'TIME_CLOCK_OUT',jsonb_build_object(
    'employee_name',v_session.employee_name,'department',v_session.department,
    'auth_user_id',v_session.auth_user_id,'profile_id',v_session.profile_id,'started_at_ms',p_expected_start_ms,
    'ended_at',v_end,'ended_at_ms',floor(extract(epoch from v_end)*1000),
    'decimal_hours',v_saved.decimal_hours::numeric,'break_minutes',v_saved.break_minutes,
    'administrator_clock_out',v_admin_action,'reason',case when v_admin_action then v_reason end,
    'lunch_closed_at_clock_out',v_session.lunch_out_at is not null and v_session.lunch_in_at is null,
    'shift_id',v_saved.id
  )::text,clock_timestamp());
  delete from public.active_time_sessions
    where clock_key=v_target and started_at_ms=p_expected_start_ms;
  return jsonb_build_object('ok',true,'already_closed',false,'shift_id',v_saved.id::text,
    'decimal_hours',v_saved.decimal_hours::numeric,'ended_at',v_end,'work_date',v_saved.work_date);
end
$function$;

revoke all on function private.gp_finish_active_shift_by_key(bigint,text,timestamptz,text,text,boolean,text,text) from public, anon, authenticated;

grant execute on function private.gp_finish_active_shift_by_key(bigint,text,timestamptz,text,text,boolean,text,text) to authenticated;

create or replace function public.gp_finish_active_shift(p_expected_start_ms bigint, p_employee_id uuid DEFAULT NULL, p_ended_at timestamptz DEFAULT NULL, p_reason text DEFAULT '', p_no_lunch_reason text DEFAULT '', p_close_lunch boolean DEFAULT false, p_location text DEFAULT '', p_coords text DEFAULT '')
returns jsonb language sql security invoker set search_path = '' as $$
  select private.gp_finish_active_shift_by_key(p_expected_start_ms, p_employee_id::text, p_ended_at, p_reason, p_no_lunch_reason, p_close_lunch, p_location, p_coords);
$$;

revoke all on function public.gp_finish_active_shift(bigint,uuid,timestamptz,text,text,boolean,text,text) from public, anon, authenticated;

grant execute on function public.gp_finish_active_shift(bigint,uuid,timestamptz,text,text,boolean,text,text) to authenticated;

create or replace function public.gp_finish_active_shift_for_profile(p_expected_start_ms bigint, p_profile_id bigint DEFAULT NULL, p_ended_at timestamptz DEFAULT NULL, p_reason text DEFAULT '', p_no_lunch_reason text DEFAULT '', p_close_lunch boolean DEFAULT false, p_location text DEFAULT '', p_coords text DEFAULT '')
returns jsonb language sql security invoker set search_path = '' as $$
  select private.gp_finish_active_shift_by_key(p_expected_start_ms, concat('profile:', p_profile_id::text), p_ended_at, p_reason, p_no_lunch_reason, p_close_lunch, p_location, p_coords);
$$;

revoke all on function public.gp_finish_active_shift_for_profile(bigint,bigint,timestamptz,text,text,boolean,text,text) from public, anon, authenticated;

grant execute on function public.gp_finish_active_shift_for_profile(bigint,bigint,timestamptz,text,text,boolean,text,text) to authenticated;

CREATE OR REPLACE FUNCTION private.gp_saved_timecards_for_session_by_key(p_clock_key text, p_expected_start_ms bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$declare s public.active_time_sessions%rowtype;begin
 if not private.gp_is_admin() then raise exception 'Active administrator permission required';end if;
 select * into s from public.active_time_sessions where clock_key=p_clock_key and started_at_ms=p_expected_start_ms;
 if not found then return '[]'::jsonb;end if;
 return coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'work_date',t.work_date,'clock_in',t.clock_in,'clock_out',t.clock_out,'decimal_hours',t.decimal_hours,'break_minutes',t.break_minutes,'lunch_review_status',t.lunch_review_status,'notes',t.notes)) from private.gp_clock_saved_candidates(p_clock_key,p_expected_start_ms,coalesce(s.approved_clock_in_at,s.started_at)) t),'[]'::jsonb);
end$function$;

revoke all on function private.gp_saved_timecards_for_session_by_key(text,bigint) from public, anon, authenticated;

grant execute on function private.gp_saved_timecards_for_session_by_key(text,bigint) to authenticated;

create or replace function public.gp_saved_timecards_for_session(p_employee_id uuid, p_expected_start_ms bigint)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.gp_saved_timecards_for_session_by_key(p_employee_id::text, p_expected_start_ms);
$$;

revoke all on function public.gp_saved_timecards_for_session(uuid,bigint) from public, anon, authenticated;

grant execute on function public.gp_saved_timecards_for_session(uuid,bigint) to authenticated;

create or replace function public.gp_saved_timecards_for_session_for_profile(p_profile_id bigint, p_expected_start_ms bigint)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.gp_saved_timecards_for_session_by_key(concat('profile:', p_profile_id::text), p_expected_start_ms);
$$;

revoke all on function public.gp_saved_timecards_for_session_for_profile(bigint,bigint) from public, anon, authenticated;

grant execute on function public.gp_saved_timecards_for_session_for_profile(bigint,bigint) to authenticated;

CREATE OR REPLACE FUNCTION private.gp_clear_saved_active_shift_by_key(p_clock_key text, p_expected_start_ms bigint, p_time_log_id bigint, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.active_time_sessions%rowtype;t public.time_logs%rowtype;e timestamptz;begin
 if not private.gp_is_admin() then raise exception 'Active administrator permission required';end if;
 if length(btrim(coalesce(p_reason,''))) not between 10 and 500 then raise exception 'Enter an audit reason of 10–500 characters.';end if;
 perform pg_advisory_xact_lock(hashtextextended('gp-shift:'||p_clock_key::text,0));
 select * into s from public.active_time_sessions where clock_key=p_clock_key for update;
 if not found then
  if exists(select 1 from public.time_logs where id=p_time_log_id and clock_key=p_clock_key and session_started_at_ms=p_expected_start_ms) then return jsonb_build_object('ok',true,'already_closed',true,'reused_timecard',true,'shift_id',p_time_log_id);end if;
  raise exception 'This shift already ended. Refresh active shifts.';
 end if;
 if s.started_at_ms is distinct from p_expected_start_ms then raise exception 'A different shift is now active. Refresh before continuing.';end if;
 select * into t from public.time_logs where id=p_time_log_id and id in(select id from private.gp_clock_saved_candidates(p_clock_key,p_expected_start_ms,coalesce(s.approved_clock_in_at,s.started_at))) for update;
 if not found then raise exception 'The selected timecard no longer matches this active shift.';end if;
 e:=private.gp_saved_shift_end(t,coalesce(s.approved_clock_in_at,s.started_at));
 perform set_config('gp.verified_shift_completion','yes',true);
 update public.time_logs set profile_id=s.profile_id,session_started_at_ms=p_expected_start_ms,session_ended_at=e,clocked_out_by=auth.uid(),admin_clock_out_reason=btrim(p_reason) where id=t.id;
 insert into public.audit_logs(actor_user_id,supervisor_name,action_type,details,"timestamp") values(auth.uid(),(select employee_name from public.app_users where auth_user_id=auth.uid()),'TIME_STALE_CLOCK_CLEARED',jsonb_build_object('employee_name',s.employee_name,'auth_user_id',s.auth_user_id,'profile_id',s.profile_id,'started_at_ms',p_expected_start_ms,'shift_id',t.id,'reason',btrim(p_reason),'existing_timecard_preserved',true,'active_snapshot',to_jsonb(s))::text,clock_timestamp());
 delete from public.active_time_sessions where clock_key=p_clock_key and started_at_ms=p_expected_start_ms;
 return jsonb_build_object('ok',true,'already_closed',false,'reused_timecard',true,'shift_id',t.id,'decimal_hours',t.decimal_hours::numeric,'ended_at',e);
end$function$;

revoke all on function private.gp_clear_saved_active_shift_by_key(text,bigint,bigint,text) from public, anon, authenticated;

grant execute on function private.gp_clear_saved_active_shift_by_key(text,bigint,bigint,text) to authenticated;

create or replace function public.gp_clear_saved_active_shift(p_employee_id uuid, p_expected_start_ms bigint, p_time_log_id bigint, p_reason text)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.gp_clear_saved_active_shift_by_key(p_employee_id::text, p_expected_start_ms, p_time_log_id, p_reason);
$$;

revoke all on function public.gp_clear_saved_active_shift(uuid,bigint,bigint,text) from public, anon, authenticated;

grant execute on function public.gp_clear_saved_active_shift(uuid,bigint,bigint,text) to authenticated;

create or replace function public.gp_clear_saved_active_shift_for_profile(p_profile_id bigint, p_expected_start_ms bigint, p_time_log_id bigint, p_reason text)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.gp_clear_saved_active_shift_by_key(concat('profile:', p_profile_id::text), p_expected_start_ms, p_time_log_id, p_reason);
$$;

revoke all on function public.gp_clear_saved_active_shift_for_profile(bigint,bigint,bigint,text) from public, anon, authenticated;

grant execute on function public.gp_clear_saved_active_shift_for_profile(bigint,bigint,bigint,text) to authenticated;

CREATE OR REPLACE FUNCTION private.gp_admin_correct_live_lunch_by_key(p_clock_key text, p_expected_start_ms bigint, p_expected_approved_start timestamp with time zone, p_expected_lunch_out timestamp with time zone, p_expected_lunch_back timestamp with time zone, p_expected_break_minutes integer, p_lunch_out timestamp with time zone, p_lunch_back timestamp with time zone, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  shift_row public.active_time_sessions%rowtype;
  shift_start timestamptz;
  checked_at timestamptz;
  unpaid_minutes integer := 0;
  reason text := btrim(coalesce(p_reason, ''));
begin
  if not private.gp_is_admin() then raise exception 'Active administrator permission required.'; end if;
  if p_clock_key is null or p_expected_start_ms is null then raise exception 'Choose a confirmed active shift.'; end if;
  if length(reason) not between 10 and 1000 then raise exception 'Enter an audit reason of 10–1000 characters.'; end if;

  perform pg_advisory_xact_lock(hashtextextended('gp-shift:' || p_clock_key::text, 0));
  select * into shift_row from public.active_time_sessions where clock_key = p_clock_key for update;
  if not found or shift_row.started_at_ms is distinct from p_expected_start_ms then
    raise exception 'This live shift changed or ended. Reopen the correction to review the latest punches.';
  end if;
  if shift_row.approved_clock_in_at is distinct from p_expected_approved_start
    or shift_row.lunch_out_at is distinct from p_expected_lunch_out
    or shift_row.lunch_in_at is distinct from p_expected_lunch_back
    or shift_row.break_minutes is distinct from p_expected_break_minutes then
    raise exception 'The clock-in or lunch punches changed while you were editing. Reopen the correction to review them.';
  end if;
  if exists (select 1 from private.gp_clock_saved_candidates(p_clock_key, p_expected_start_ms, coalesce(shift_row.approved_clock_in_at,shift_row.started_at))) then
    raise exception 'A timecard already matches this shift. Use Clock Out to clear the leftover live clock, then correct lunch with Edit Punch.';
  end if;

  shift_start := coalesce(shift_row.approved_clock_in_at, shift_row.started_at, to_timestamp(shift_row.started_at_ms / 1000.0));
  checked_at := clock_timestamp();
  if p_lunch_out is not null and (p_lunch_out < shift_start or p_lunch_out > checked_at) then
    raise exception 'Lunch Out must be within the active shift and cannot be in the future.';
  end if;
  if p_lunch_back is not null then
    if p_lunch_out is null or p_lunch_back <= p_lunch_out or p_lunch_back > checked_at then
      raise exception 'Lunch Back must be after Lunch Out and cannot be in the future.';
    end if;
    unpaid_minutes := (extract(epoch from (date_trunc('minute', p_lunch_back) - date_trunc('minute', p_lunch_out))) / 60)::integer;
    if unpaid_minutes < 1 then raise exception 'Lunch must contain at least one payroll minute.'; end if;
  end if;

  if shift_row.lunch_out_at is not distinct from p_lunch_out
    and shift_row.lunch_in_at is not distinct from p_lunch_back
    and shift_row.break_minutes is not distinct from unpaid_minutes then
    return jsonb_build_object('ok', true, 'unchanged', true, 'break_minutes', unpaid_minutes);
  end if;

  update public.active_time_sessions
     set lunch_out_at = p_lunch_out, lunch_in_at = p_lunch_back,
         break_minutes = unpaid_minutes, updated_at = checked_at
   where clock_key = p_clock_key;

  insert into public.audit_logs(actor_user_id, supervisor_name, action_type, details, "timestamp")
  values (auth.uid(), (select employee_name from public.app_users where auth_user_id = auth.uid()),
    'TIME_LUNCH_ADMIN_CORRECT', jsonb_build_object(
      'employee_name', shift_row.employee_name, 'auth_user_id', shift_row.auth_user_id, 'profile_id', shift_row.profile_id,
      'session_started_at_ms', shift_row.started_at_ms, 'reason', reason,
      'previous', jsonb_build_object('lunch_out_at', shift_row.lunch_out_at,
        'lunch_in_at', shift_row.lunch_in_at, 'break_minutes', shift_row.break_minutes),
      'corrected', jsonb_build_object('lunch_out_at', p_lunch_out,
        'lunch_in_at', p_lunch_back, 'break_minutes', unpaid_minutes)
    )::text, checked_at);

  return jsonb_build_object('ok', true, 'break_minutes', unpaid_minutes);
end $function$;

revoke all on function private.gp_admin_correct_live_lunch_by_key(text,bigint,timestamptz,timestamptz,timestamptz,integer,timestamptz,timestamptz,text) from public, anon, authenticated;

grant execute on function private.gp_admin_correct_live_lunch_by_key(text,bigint,timestamptz,timestamptz,timestamptz,integer,timestamptz,timestamptz,text) to authenticated;

create or replace function public.gp_admin_correct_live_lunch(p_employee_id uuid, p_expected_start_ms bigint, p_expected_approved_start timestamptz, p_expected_lunch_out timestamptz, p_expected_lunch_back timestamptz, p_expected_break_minutes integer, p_lunch_out timestamptz, p_lunch_back timestamptz, p_reason text)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.gp_admin_correct_live_lunch_by_key(p_employee_id::text, p_expected_start_ms, p_expected_approved_start, p_expected_lunch_out, p_expected_lunch_back, p_expected_break_minutes, p_lunch_out, p_lunch_back, p_reason);
$$;

revoke all on function public.gp_admin_correct_live_lunch(uuid,bigint,timestamptz,timestamptz,timestamptz,integer,timestamptz,timestamptz,text) from public, anon, authenticated;

grant execute on function public.gp_admin_correct_live_lunch(uuid,bigint,timestamptz,timestamptz,timestamptz,integer,timestamptz,timestamptz,text) to authenticated;

create or replace function public.gp_admin_correct_live_lunch_for_profile(p_profile_id bigint, p_expected_start_ms bigint, p_expected_approved_start timestamptz, p_expected_lunch_out timestamptz, p_expected_lunch_back timestamptz, p_expected_break_minutes integer, p_lunch_out timestamptz, p_lunch_back timestamptz, p_reason text)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.gp_admin_correct_live_lunch_by_key(concat('profile:', p_profile_id::text), p_expected_start_ms, p_expected_approved_start, p_expected_lunch_out, p_expected_lunch_back, p_expected_break_minutes, p_lunch_out, p_lunch_back, p_reason);
$$;

revoke all on function public.gp_admin_correct_live_lunch_for_profile(bigint,bigint,timestamptz,timestamptz,timestamptz,integer,timestamptz,timestamptz,text) from public, anon, authenticated;

grant execute on function public.gp_admin_correct_live_lunch_for_profile(bigint,bigint,timestamptz,timestamptz,timestamptz,integer,timestamptz,timestamptz,text) to authenticated;

create function public.gp_admin_correct_live_clock_in_for_profile(p_profile_id bigint,p_expected_start_ms bigint,p_requested_at timestamptz,p_reason text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  s public.active_time_sessions%rowtype;
  actor public.app_users%rowtype;
  reason text := btrim(coalesce(p_reason,''));
begin
  select * into actor from public.app_users where auth_user_id=auth.uid() and active is true and archived_at is null and perm_admin is true;
  if not found then raise exception 'Active administrator permission required.' using errcode='42501'; end if;
  if length(reason) not between 10 and 1000 then raise exception 'Explain the actual start in 10–1000 characters.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gp-shift:profile:'||p_profile_id::text,0));
  select * into s from public.active_time_sessions where profile_id=p_profile_id for update;
  if not found or s.started_at_ms is distinct from p_expected_start_ms then raise exception 'This shift changed or ended. Refresh before continuing.'; end if;
  if p_requested_at is null or p_requested_at>clock_timestamp() or abs(extract(epoch from(p_requested_at-s.started_at)))>86400
    or p_requested_at>s.lunch_out_at then raise exception 'Choose a clock-in within 24 hours of the recorded punch, before lunch and before the current time.'; end if;
  if jsonb_array_length(public.gp_saved_timecards_for_session_for_profile(s.profile_id,s.started_at_ms))>0 then
    raise exception 'A timecard already matches this clock. Review the saved timecard first.';
  end if;
  perform set_config('gp.approved_clock_in','yes',true);
  update public.active_time_sessions set approved_clock_in_at=p_requested_at where profile_id=s.profile_id;
  insert into public.audit_logs(actor_user_id,supervisor_name,action_type,details,"timestamp")
  values(auth.uid(),actor.employee_name,'TIME_CLOCK_IN_ADMIN_CORRECT',jsonb_build_object('profile_id',s.profile_id,'employee_name',s.employee_name,'started_at_ms',s.started_at_ms,'previous_start',coalesce(s.approved_clock_in_at,s.started_at),'approved_clock_in_at',p_requested_at,'reason',reason)::text,clock_timestamp());
  return jsonb_build_object('applied_to','active_shift','approved_clock_in_at',p_requested_at);
end $$;

revoke all on function public.gp_admin_correct_live_clock_in_for_profile(bigint,bigint,timestamptz,text) from public, anon, authenticated;

grant execute on function public.gp_admin_correct_live_clock_in_for_profile(bigint,bigint,timestamptz,text) to authenticated;

CREATE OR REPLACE FUNCTION private.gp_auto_finish_clock(p_key text, p_start_ms bigint)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.active_time_sessions%rowtype;t public.time_logs%rowtype;p record;ids jsonb;cnt integer;row_id bigint;
 v_start timestamptz;e timestamptz;l_end timestamptz;gross integer;brk integer:=0;hrs numeric;why text;failure text;new_card boolean:=false;
begin
 perform pg_advisory_xact_lock(hashtextextended('gp-shift:'||p_key::text,0));
 select * into s from public.active_time_sessions where clock_key=p_key for update;
 if not found or s.started_at_ms is distinct from p_start_ms then return false;end if;
 v_start:=coalesce(s.approved_clock_in_at,s.started_at);
 select * into p from private.gp_shift_policy(v_start);
 if p.due_at is null or p.due_at>clock_timestamp() then return false;end if;
 e:=p.ended_at;
 select count(*),coalesce(jsonb_agg(id),'[]'::jsonb) into cnt,ids from private.gp_clock_saved_candidates(p_key,p_start_ms,v_start);
 why:=case when p.emergency then 'Emergency shift automatically ended at 7:30 AM Eastern the next day; manager review required.' else 'Missed 12:01 AM Eastern cutoff: default clock-out recorded as 5:00 PM on the clock-in date; manager review required.' end;
 begin
  if abs(extract(epoch from s.started_at)*1000-s.started_at_ms)>1000 then raise exception 'Active start timestamp and session identifier disagree.';end if;
  if cnt>1 then raise exception 'Multiple existing timecards match; select the correct timecard in the review queue.';end if;
  perform set_config('gp.verified_shift_completion','yes',true);perform set_config('gp.approved_clock_in','yes',true);
  perform set_config('gp.verified_auto_clock_out','yes',true);
  if cnt=1 then
   select * into t from public.time_logs where id in(select id from private.gp_clock_saved_candidates(p_key,p_start_ms,v_start)) for update;
   e:=private.gp_saved_shift_end(t,v_start);row_id:=t.id;
   update public.time_logs set profile_id=s.profile_id,session_started_at_ms=p_start_ms,session_ended_at=e,clock_out_review_status='pending' where id=t.id;
   why:=why||' An existing completed timecard was retained without changing its punches or hours.';
  else
   if e<=v_start then raise exception 'The 5:00 PM default is at or before clock-in; an actual end time is required.';end if;
   gross:=(extract(epoch from (date_trunc('minute',e)-date_trunc('minute',v_start)))/60)::integer;
   if s.lunch_out_at is not null then
    l_end:=coalesce(s.lunch_in_at,e);
    if s.lunch_out_at<v_start or l_end>e or l_end<=s.lunch_out_at then raise exception 'Lunch punches extend beyond the default end; review actual punches.';end if;
    brk:=(extract(epoch from(date_trunc('minute',l_end)-date_trunc('minute',s.lunch_out_at)))/60)::integer;
    if brk<1 then raise exception 'Lunch duration needs review.';end if;
   elsif s.lunch_in_at is not null or coalesce(s.break_minutes,0)>0 then raise exception 'Legacy lunch information needs exact punch review.';end if;
   if gross<=brk then raise exception 'Default shift has no positive paid time.';end if;
   hrs:=round((gross-brk)::numeric/60,2);
   insert into public.time_logs(auth_user_id,profile_id,employee_name,department,work_date,clock_in,clock_out,break_minutes,decimal_hours,lunch_out_time,lunch_in_time,lunch_out_at,lunch_in_at,no_lunch_reason,lunch_review_status,clock_in_location,clock_in_coords,clock_out_location,notes,session_started_at_ms,session_ended_at,auto_clocked_out,clock_out_review_status,approved_clock_in_at,clock_in_correction_id)
   values(s.auth_user_id,s.profile_id,s.employee_name,s.department,(v_start at time zone 'America/New_York')::date,to_char(v_start at time zone 'America/New_York','HH24:MI'),to_char(e at time zone 'America/New_York','HH24:MI'),brk,hrs,
   case when s.lunch_out_at is not null then to_char(s.lunch_out_at at time zone 'America/New_York','HH24:MI') end,case when l_end is not null then to_char(l_end at time zone 'America/New_York','HH24:MI') end,s.lunch_out_at,l_end,
   case when s.lunch_out_at is null then 'Automatic missed clock-out: no lunch punches; manager must verify.' end,case when s.lunch_out_at is null then 'pending' else 'not_required' end,s.clock_in_location,s.clock_in_coords,'Automatic clock-out; location not captured',why,p_start_ms,e,true,'pending',s.approved_clock_in_at,s.clock_in_correction_id) returning id into row_id;
   if (select decimal_hours::numeric<>hrs or break_minutes<>brk from public.time_logs where id=row_id) then raise exception 'Existing lunch calculation disagrees with elapsed payroll minutes.';end if;
   new_card:=true;
  end if;
 exception when others then failure:=sqlerrm;row_id:=null;new_card:=false;why:=why||' No new payroll timecard was created: '||failure;
 end;
 insert into public.gp_shift_close_reviews(auth_user_id,profile_id,session_started_at_ms,employee_name,due_at,default_ended_at,emergency,time_log_id,reason,session_snapshot,candidate_time_log_ids)
 values(s.auth_user_id,s.profile_id,p_start_ms,s.employee_name,p.due_at,p.ended_at,p.emergency,row_id,why,to_jsonb(s)||jsonb_build_object('effective_started_at',v_start),ids);
 insert into public.audit_logs(actor_user_id,supervisor_name,action_type,details,"timestamp") values(null,'GLASSPRO automatic timekeeping','TIME_AUTO_CLOCK_OUT',jsonb_build_object('employee_name',s.employee_name,'auth_user_id',s.auth_user_id,'profile_id',s.profile_id,'started_at_ms',p_start_ms,'due_at',p.due_at,'default_ended_at',p.ended_at,'recorded_ended_at',case when row_id is not null then e end,'shift_id',row_id,'created_timecard',new_card,'review_required',true,'reason',why)::text,clock_timestamp());
 delete from public.active_time_sessions where clock_key=p_key and started_at_ms=p_start_ms;
 return true;
end$function$;

revoke all on function private.gp_auto_finish_clock(text,bigint) from public, anon, authenticated;

create or replace function private.gp_auto_finish_shift(p_user uuid,p_start_ms bigint)
returns boolean language sql security definer set search_path = '' as $$
  select private.gp_auto_finish_clock(p_user::text,p_start_ms);
$$;

CREATE OR REPLACE FUNCTION public.gp_auto_clock_out_due()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$declare s record;n integer:=0;begin
 for s in select a.clock_key,a.started_at_ms from public.active_time_sessions a cross join lateral private.gp_shift_policy(coalesce(a.approved_clock_in_at,a.started_at)) p where p.due_at<=clock_timestamp() order by a.started_at limit 500 loop
  if private.gp_auto_finish_clock(s.clock_key,s.started_at_ms) then n:=n+1;end if;
 end loop;return n;
end$function$;

CREATE OR REPLACE FUNCTION public.gp_review_auto_clock_out(p_review_id bigint, p_note text, p_time_log_id bigint DEFAULT NULL::bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$declare r public.gp_shift_close_reviews%rowtype;t public.time_logs%rowtype;e timestamptz;v_start timestamptz;begin
 if not private.gp_is_admin() then raise exception 'Active administrator permission required';end if;
 if length(btrim(coalesce(p_note,''))) not between 10 and 1000 then raise exception 'Explain the reviewed punches in 10–1000 characters.';end if;
 select * into r from public.gp_shift_close_reviews where id=p_review_id for update;
 if not found then raise exception 'Review record not found.';end if;
 if r.status='approved' then return;end if;
 perform pg_advisory_xact_lock(hashtextextended('gp-shift:'||r.clock_key,0));
 select * into t from public.time_logs where id=coalesce(p_time_log_id,r.time_log_id) and (clock_key=r.clock_key or (r.profile_id is not null and id in (
    select c.id from private.gp_clock_saved_candidates(r.clock_key,r.session_started_at_ms,
      coalesce((r.session_snapshot->>'effective_started_at')::timestamptz,(r.session_snapshot->>'started_at')::timestamptz)) c))) for update;
 if not found then raise exception 'Save or select the corrected timecard before approving this review.';end if;
 v_start:=coalesce(t.approved_clock_in_at,(r.session_snapshot->>'effective_started_at')::timestamptz,(r.session_snapshot->>'started_at')::timestamptz);
 if t.work_date<>(v_start at time zone 'America/New_York')::date or private.gp_punch_minutes(t.clock_in) is distinct from private.gp_punch_minutes(to_char(v_start at time zone 'America/New_York','HH24:MI')) or (t.session_started_at_ms is not null and t.session_started_at_ms<>r.session_started_at_ms) then raise exception 'Selected timecard does not match the original shift.';end if;
 e:=private.gp_saved_shift_end(t,v_start);
 perform set_config('gp.verified_shift_completion','yes',true);perform set_config('gp.verified_auto_clock_out','yes',true);
 update public.time_logs set profile_id=r.profile_id,session_started_at_ms=r.session_started_at_ms,session_ended_at=e,clock_out_review_status='approved' where id=t.id;
 update public.gp_shift_close_reviews set status='approved',time_log_id=t.id,reviewed_by=auth.uid(),reviewed_at=clock_timestamp(),review_note=btrim(p_note) where id=r.id;
 insert into public.audit_logs(actor_user_id,supervisor_name,action_type,details,"timestamp") values(auth.uid(),(select employee_name from public.app_users where auth_user_id=auth.uid()),'TIME_AUTO_CLOCK_OUT_REVIEW',jsonb_build_object('review_id',r.id,'shift_id',t.id,'note',btrim(p_note))::text,clock_timestamp());
end$function$;

CREATE OR REPLACE FUNCTION public.gp_missed_clock_out_candidates(p_review_id bigint)
 RETURNS TABLE(id bigint, work_date date, clock_in text, clock_out text, decimal_hours numeric, break_minutes integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  review public.gp_shift_close_reviews%rowtype;
  shift_start timestamptz;
begin
  if private.gp_is_admin() is not true then raise exception 'Active administrator permission required.'; end if;
  select * into review from public.gp_shift_close_reviews where gp_shift_close_reviews.id = p_review_id;
  if not found or review.status <> 'pending' then raise exception 'This review is no longer pending. Refresh the queue.'; end if;
  shift_start := coalesce((review.session_snapshot->>'effective_started_at')::timestamptz,
    (review.session_snapshot->>'approved_clock_in_at')::timestamptz, (review.session_snapshot->>'started_at')::timestamptz);
  return query select t.id, t.work_date, t.clock_in::text, t.clock_out::text,
    case when t.decimal_hours::text ~ '^[0-9]+(\.[0-9]+)?$' then t.decimal_hours::numeric end, t.break_minutes
    from private.gp_clock_saved_candidates(review.clock_key, review.session_started_at_ms, shift_start) t;
end $function$;

CREATE OR REPLACE FUNCTION public.gp_resolve_missed_clock_out(p_review_id bigint, p_ended_at timestamp with time zone, p_lunch_out timestamp with time zone, p_lunch_back timestamp with time zone, p_no_lunch boolean, p_note text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  review public.gp_shift_close_reviews%rowtype;
  shift_start timestamptz;
  lunch_out timestamptz;
  note text := btrim(coalesce(p_note,''));
  gross integer;
  unpaid integer := 0;
  hours numeric;
  card_id bigint;
  manager text;
begin
  if private.gp_is_admin() is not true then raise exception 'Active administrator permission required.'; end if;
  if length(note) not between 10 and 1000 then raise exception 'Enter a manager note of 10–1000 characters.'; end if;
  -- Existing review approval also locks the review row before taking the shift lock.
  select * into review from public.gp_shift_close_reviews where id = p_review_id for update;
  if not found then raise exception 'Review record not found. Refresh the queue.'; end if;
  if review.status = 'approved' then return review.time_log_id; end if;
  if review.time_log_id is not null then raise exception 'A timecard is already linked. Review that timecard instead.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gp-shift:' || review.clock_key, 0));
  shift_start := coalesce((review.session_snapshot->>'effective_started_at')::timestamptz,
    (review.session_snapshot->>'approved_clock_in_at')::timestamptz, (review.session_snapshot->>'started_at')::timestamptz);
  if shift_start is null then raise exception 'Original clock-in is missing. Ask a manager to verify the shift record.'; end if;
  if exists (select 1 from public.active_time_sessions where clock_key = review.clock_key
      and started_at_ms = review.session_started_at_ms) then
    raise exception 'This shift is still active. End the live shift before reviewing it.';
  end if;
  if exists (select 1 from private.gp_clock_saved_candidates(review.clock_key, review.session_started_at_ms, shift_start)) then
    raise exception 'A matching timecard is already saved. Refresh the timecard choices and select it.';
  end if;
  if p_ended_at is null or p_ended_at <= shift_start or p_ended_at > clock_timestamp()
    or p_ended_at - shift_start >= interval '24 hours' then
    raise exception 'Enter the actual clock-out within 24 hours of clock-in and before the current time.';
  end if;
  gross := extract(epoch from (date_trunc('minute',p_ended_at) - date_trunc('minute',shift_start))) / 60;
  if p_no_lunch is true then
    if p_lunch_out is not null or p_lunch_back is not null then
      raise exception 'Clear the two lunch times before confirming no unpaid lunch.';
    end if;
  elsif p_no_lunch is false then
    if p_lunch_out is null or p_lunch_back is null or p_lunch_out < date_trunc('minute',shift_start)
      or p_lunch_back > p_ended_at or p_lunch_back <= greatest(p_lunch_out,shift_start) then
      raise exception 'Enter both actual lunch times. Lunch Back must follow Lunch Out and fall within the shift.';
    end if;
    lunch_out := greatest(p_lunch_out,shift_start);
    unpaid := extract(epoch from (date_trunc('minute',p_lunch_back) - date_trunc('minute',lunch_out))) / 60;
    if unpaid < 1 then raise exception 'The two lunch times must include at least one payroll minute.'; end if;
  else
    raise exception 'Choose actual lunch times or explicitly confirm no unpaid lunch.';
  end if;
  if gross <= unpaid then raise exception 'The shift must have paid time remaining after lunch.'; end if;
  hours := round((gross-unpaid)::numeric / 60,2);
  select employee_name into manager from public.app_users where auth_user_id = auth.uid();

  perform set_config('gp.verified_shift_completion','yes',true);
  perform set_config('gp.verified_auto_clock_out','yes',true);
  perform set_config('gp.approved_clock_in','yes',true);
  insert into public.time_logs(auth_user_id,profile_id,employee_name,department,work_date,clock_in,clock_out,
    break_minutes,decimal_hours,lunch_out_time,lunch_in_time,lunch_out_at,lunch_in_at,no_lunch_reason,
    lunch_review_status,lunch_review_note,clock_in_location,clock_in_coords,clock_out_location,notes,
    session_started_at_ms,session_ended_at,auto_clocked_out,clock_out_review_status,
    clocked_out_by,admin_clock_out_reason,approved_clock_in_at,clock_in_correction_id)
  values(review.auth_user_id,review.profile_id,review.employee_name,review.session_snapshot->>'department',
    (shift_start at time zone 'America/New_York')::date,
    to_char(shift_start at time zone 'America/New_York','HH24:MI'),
    to_char(p_ended_at at time zone 'America/New_York','HH24:MI'),unpaid,hours,
    to_char(lunch_out at time zone 'America/New_York','HH24:MI'),
    to_char(p_lunch_back at time zone 'America/New_York','HH24:MI'),lunch_out,p_lunch_back,
    case when p_no_lunch then note end,case when p_no_lunch then 'approved' else 'not_required' end,
    case when p_no_lunch then note end,review.session_snapshot->>'clock_in_location',
    review.session_snapshot->>'clock_in_coords','Manager verified clock-out; location not captured',
    '[ADMIN CLOCK OUT by ' || manager || '] ' || note,
    review.session_started_at_ms,p_ended_at,true,'approved',auth.uid(),left(note,500),
    (review.session_snapshot->>'approved_clock_in_at')::timestamptz,
    (review.session_snapshot->>'clock_in_correction_id')::bigint)
  returning id into card_id;
  if exists(select 1 from public.time_logs where id = card_id
    and (decimal_hours::numeric is distinct from hours or break_minutes is distinct from unpaid)) then
    raise exception 'Saved totals disagree with elapsed minutes. Check the punch times before retrying.';
  end if;
  update public.gp_shift_close_reviews set status = 'approved', time_log_id = card_id,
    reviewed_by = auth.uid(), reviewed_at = clock_timestamp(), review_note = note where id = p_review_id;
  insert into public.audit_logs(actor_user_id,supervisor_name,action_type,details,"timestamp")
  values(auth.uid(),manager,'TIME_AUTO_CLOCK_OUT_REVIEW',jsonb_build_object(
    'review_id',p_review_id,'shift_id',card_id,'note',note,'actual_clock_out',p_ended_at,
    'lunch_out',lunch_out,'lunch_back',p_lunch_back,'no_lunch_confirmed',p_no_lunch,
    'break_minutes',unpaid,'decimal_hours',hours)::text,clock_timestamp());
  return card_id;
end $function$;
