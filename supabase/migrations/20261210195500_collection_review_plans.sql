alter table public.gp_collection_account_review_events
 add column owner_id uuid references auth.users(id),add column follow_up_on date,
 add column plan_set boolean not null default false;
alter table public.gp_collection_account_review_events drop constraint gp_collection_account_review_events_action_check;
alter table public.gp_collection_account_review_events add check(action in ('note','queue','complete','plan'));

create or replace view public.gp_collection_account_review_state with (security_invoker=true) as
 select distinct on (account_key) account_key,case_id,customer_name,note_id,note,created_at,in_review,owner_id,follow_up_on
 from (
  select coalesce('id:'||c.customer_id::text,'name:'||upper(btrim(c.customer_name))) as account_key,
   c.id as case_id,c.customer_name,n.id as note_id,n.note,n.created_at,e.in_review,e.owner_id,e.follow_up_on
  from public.gp_collection_account_review_events e
  join public.collection_cases c on c.id=e.case_id
  join public.collection_account_notes n on n.id=e.note_id
  where not c.legacy_unmatched and c.legacy_linked_to is null
 ) history order by account_key,note_id desc;
create function public.gp_collection_plan_account(p_case_id uuid,p_action text,p_note text,
 p_expected_note bigint,p_request_id uuid,p_owner uuid,p_follow_up date,p_set_plan boolean) returns bigint
language plpgsql security definer set search_path='' as $$
declare
 c public.collection_cases%rowtype;
 current_review public.gp_collection_account_review_state%rowtype;
 previous record;
 k text;
 note_id bigint;
 actor uuid:=auth.uid();
 who text; body text:=btrim(coalesce(p_note,''));
begin
 if actor is null or not private.gp_has_permission('collections') then raise exception 'Collections permission required'; end if;
 if p_action is null or p_action not in ('note','queue','complete','plan') or p_request_id is null then raise exception 'Choose an account action'; end if;
 if length(body)>8000 or (p_action<>'plan' and body='') then raise exception 'Enter an internal note of up to 8,000 characters'; end if;
 if p_set_plan is null or (p_set_plan and p_action not in ('queue','plan')) or (not p_set_plan and (p_action='plan' or p_owner is not null or p_follow_up is not null)) then raise exception 'Choose a valid plan action';end if;
 select * into c from public.collection_cases where id=p_case_id for share;
 if not found or c.legacy_unmatched or c.legacy_linked_to is not null or nullif(btrim(c.customer_name),'') is null then raise exception 'Choose a named customer account'; end if;
 k:=coalesce('id:'||c.customer_id::text,'name:'||upper(btrim(c.customer_name)));
 perform pg_advisory_xact_lock(hashtextextended('collections-account:'||k,0));
 select e.case_id,e.action,n.id,n.recorded_by,n.note,e.owner_id,e.follow_up_on,e.plan_set into previous
 from public.gp_collection_account_review_events e join public.collection_account_notes n on n.id=e.note_id where e.request_id=p_request_id;
 if found then
  if previous.case_id=p_case_id and previous.action=p_action and previous.recorded_by=actor and (previous.note=body or (p_action='plan' and body='')) and previous.plan_set=p_set_plan and (not p_set_plan or (previous.owner_id is not distinct from p_owner and previous.follow_up_on is not distinct from p_follow_up)) then return previous.id; end if;
  raise exception 'This request was already used';
 end if;
 select * into current_review from public.gp_collection_account_review_state where account_key=k;
 if current_review.note_id is distinct from p_expected_note then raise exception 'Another employee updated this account. Reload its review before saving' using errcode='40001'; end if;
 if p_action in ('plan','complete') and not coalesce(current_review.in_review,false) then raise exception 'This account is outside the review queue'; end if;
 if p_owner is not null and p_set_plan then
  select u.employee_name into who from public.app_users u where u.auth_user_id=p_owner and u.active and (u.perm_collections or u.perm_admin);
  if who is null and p_owner is distinct from current_review.owner_id then raise exception 'Choose an active Collections employee';end if;
 end if;
 if body='' then body:='Owner: '||coalesce(who,case when p_owner is null then 'Unassigned' else 'Previous owner' end)||'. Follow-up: '||coalesce(p_follow_up::text,'No date set')||'.';end if;
 insert into public.collection_account_notes(normalized_customer,customer_name,category,subject,note,recorded_by)
 values(c.normalized_customer,c.customer_name,case when p_action='note' then 'general' else 'followup' end,
  case p_action when 'queue' then 'Account queued for A/R review' when 'complete' then 'Account review completed' when 'plan' then 'Account review plan updated' else 'Internal account note' end,
  body,actor) returning id into note_id;
 -- Preserve the exact registry link selected by staff, including verified aliases.
 update public.collection_account_notes set customer_id=c.customer_id,customer_link_method=c.customer_link_method where id=note_id;
 insert into public.gp_collection_account_review_events(request_id,case_id,note_id,action,in_review,owner_id,follow_up_on,plan_set)
 values(p_request_id,c.id,note_id,p_action,case p_action when 'queue' then true when 'complete' then false else coalesce(current_review.in_review,false) end,
  case when p_action='complete' then null when p_set_plan then p_owner else current_review.owner_id end,
  case when p_action='complete' then null when p_set_plan then p_follow_up else current_review.follow_up_on end,p_set_plan);
 return note_id;
end $$;

revoke all on function public.gp_collection_plan_account(uuid,text,text,bigint,uuid,uuid,date,boolean) from public,anon;
grant execute on function public.gp_collection_plan_account(uuid,text,text,bigint,uuid,uuid,date,boolean) to authenticated;
create or replace function public.gp_collection_review_account(p_case_id uuid,p_action text,p_note text,p_expected_note bigint,p_request_id uuid)
returns bigint language sql security invoker set search_path='' as $$
 select public.gp_collection_plan_account(p_case_id,p_action,p_note,p_expected_note,p_request_id,null,null,false);
$$;

-- A private bookmark per authenticated reviewer. A stale tab cannot overwrite a newer position.
create table public.gp_collection_review_bookmarks(
 user_id uuid primary key references auth.users(id) on delete cascade,
 captured_at timestamptz not null,
 position jsonb not null check(jsonb_typeof(position)='object' and octet_length(position::text)<=8192)
);
alter table public.gp_collection_review_bookmarks enable row level security;
revoke all on public.gp_collection_review_bookmarks from public,anon,authenticated;
grant select on public.gp_collection_review_bookmarks to authenticated;
create policy gp_review_bookmark_read on public.gp_collection_review_bookmarks for select to authenticated
 using(user_id=(select auth.uid()) and (select private.gp_has_permission('collections')));
create function public.gp_save_collection_bookmark(p_position jsonb,p_captured_at timestamptz)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.gp_has_permission('collections') then raise exception 'Collections permission required';end if;
 if p_position is null or p_position->>'version' is distinct from '1' or p_captured_at is null then raise exception 'Invalid queue position';end if;
 insert into public.gp_collection_review_bookmarks as b(user_id,captured_at,position) values(auth.uid(),least(p_captured_at,clock_timestamp()),p_position)
 on conflict(user_id) do update set captured_at=excluded.captured_at,position=excluded.position where excluded.captured_at>=b.captured_at;
end $$;
revoke all on function public.gp_save_collection_bookmark(jsonb,timestamptz) from public,anon;
grant execute on function public.gp_save_collection_bookmark(jsonb,timestamptz) to authenticated;

-- Previously supplied exports can be compared without importing them into the live ledger.
create table public.gp_collection_comparison_files(
 id uuid primary key default gen_random_uuid(),source text not null check(source in ('mainstreet','qbo')),
 file_name text not null,file_sha256 text not null unique,received_on date not null,report_as_of date,
 row_count integer not null,rows jsonb not null check(jsonb_typeof(rows)='array' and jsonb_array_length(rows)=row_count)
);
alter table public.gp_collection_comparison_files enable row level security;
revoke all on public.gp_collection_comparison_files from public,anon,authenticated;
grant select on public.gp_collection_comparison_files to authenticated;
create policy gp_comparison_file_read on public.gp_collection_comparison_files for select to authenticated using((select private.gp_has_permission('collections')));
notify pgrst,'reload schema';
