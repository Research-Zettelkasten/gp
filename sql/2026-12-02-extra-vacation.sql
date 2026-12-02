create or replace function public.gp_grant_extra_vacation(p_employee_id bigint,p_year integer,p_hours numeric,p_reason text,p_expected_total numeric)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare e record; v_reason text:=btrim(coalesce(p_reason,'')); v_total numeric;
begin
 if auth.uid() is null or not private.gp_is_admin() then raise exception 'Administrator access required' using errcode='42501'; end if;
 if p_year is null or p_year not between 2000 and 2100 or p_hours is null or p_hours<=0 or p_hours>8784 or p_hours<>round(p_hours,2) or length(v_reason) not between 1 and 500 then raise exception 'Enter a valid year, positive extra hours and an audit reason'; end if;
 perform pg_advisory_xact_lock(hashtextextended('gp-leave:'||p_employee_id::text,0));
 select * into e from public.gp_leave_entitlements(p_year) where employee_id=p_employee_id and leave_type='vacation';
 if not found then raise exception 'Select an active employee'; end if;
 if e.effective_date is null or e.effective_date>make_date(p_year,12,31) then raise exception 'No eligible vacation date in this year. Set an explicit annual allotment and activation date first if an exception is intended.'; end if;
 if p_expected_total is distinct from e.hours then raise exception 'Vacation allotment has changed. Refresh the balance before granting additional hours.'; end if;
 v_total:=e.hours+p_hours;
 if v_total>8784 then raise exception 'Annual allowance exceeds the permitted maximum'; end if;
 insert into public.gp_leave_allowances(employee_id,leave_year,leave_type,hours,effective_date,reason)
 values(p_employee_id,p_year,'vacation',v_total,e.effective_date,v_reason)
 on conflict(employee_id,leave_year,leave_type) do update set hours=excluded.hours,effective_date=excluded.effective_date,reason=excluded.reason;
 insert into public.audit_logs(actor_user_id,supervisor_name,action_type,details,"timestamp")
 select auth.uid(),u.employee_name,'LEAVE_VACATION_BONUS',jsonb_build_object('employee_id',p_employee_id,'year',p_year,'added_hours',p_hours,'previous_hours',e.hours,'new_hours',v_total,'effective_date',e.effective_date,'reason',v_reason)::text,clock_timestamp()::text
 from public.app_users u where u.auth_user_id=auth.uid() and u.active is true and u.archived_at is null;
 return jsonb_build_object('ok',true,'previous_hours',e.hours,'added_hours',p_hours,'new_hours',v_total,'effective_date',e.effective_date);
end $$;
revoke all on function public.gp_grant_extra_vacation(bigint,integer,numeric,text,numeric) from public,anon;
grant execute on function public.gp_grant_extra_vacation(bigint,integer,numeric,text,numeric) to authenticated;