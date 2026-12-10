-- Keep workflow changes and their internal account notes in one transaction.
create table public.gp_collection_account_review_events (
 request_id uuid primary key,
 case_id uuid not null references public.collection_cases(id),
 note_id bigint not null unique references public.collection_account_notes(id),
 action text not null check (action in ('note','queue','complete')),
 in_review boolean not null
);
alter table public.gp_collection_account_review_events enable row level security;
revoke all on public.gp_collection_account_review_events from public,anon,authenticated;
grant select on public.gp_collection_account_review_events to authenticated;
create policy gp_account_review_read on public.gp_collection_account_review_events
 for select to authenticated using ((select private.gp_has_permission('collections')));

create view public.gp_collection_account_review_state with (security_invoker=true) as
 select distinct on (account_key) account_key,case_id,customer_name,note_id,note,created_at,in_review
 from (
  select coalesce('id:'||c.customer_id::text,'name:'||upper(btrim(c.customer_name))) as account_key,
   c.id as case_id,c.customer_name,n.id as note_id,n.note,n.created_at,e.in_review
  from public.gp_collection_account_review_events e
  join public.collection_cases c on c.id=e.case_id
  join public.collection_account_notes n on n.id=e.note_id
  where not c.legacy_unmatched and c.legacy_linked_to is null
 ) history order by account_key,note_id desc;
revoke all on public.gp_collection_account_review_state from public,anon,authenticated;
grant select on public.gp_collection_account_review_state to authenticated;

create function public.gp_collection_review_account(p_case_id uuid,p_action text,p_note text,
 p_expected_note bigint,p_request_id uuid) returns bigint
language plpgsql security definer set search_path='' as $$
declare
 c public.collection_cases%rowtype;
 current_review public.gp_collection_account_review_state%rowtype;
 previous record;
 k text;
 note_id bigint;
 actor uuid:=auth.uid();
begin
 if actor is null or not private.gp_has_permission('collections') then raise exception 'Collections permission required'; end if;
 if p_action is null or p_action not in ('note','queue','complete') or p_request_id is null then raise exception 'Choose an account action'; end if;
 if length(btrim(coalesce(p_note,''))) not between 1 and 8000 then raise exception 'Enter an internal note of up to 8,000 characters'; end if;
 select * into c from public.collection_cases where id=p_case_id for share;
 if not found or c.legacy_unmatched or c.legacy_linked_to is not null or nullif(btrim(c.customer_name),'') is null then raise exception 'Choose a named customer account'; end if;
 k:=coalesce('id:'||c.customer_id::text,'name:'||upper(btrim(c.customer_name)));
 perform pg_advisory_xact_lock(hashtextextended('collections-account:'||k,0));
 select e.case_id,e.action,n.id,n.recorded_by,n.note into previous
 from public.gp_collection_account_review_events e join public.collection_account_notes n on n.id=e.note_id where e.request_id=p_request_id;
 if found then
  if previous.case_id=p_case_id and previous.action=p_action and previous.recorded_by=actor and previous.note=btrim(p_note) then return previous.id; end if;
  raise exception 'This request was already used';
 end if;
 select * into current_review from public.gp_collection_account_review_state where account_key=k;
 if current_review.note_id is distinct from p_expected_note then raise exception 'Another employee updated this account. Reload its review before saving' using errcode='40001'; end if;
 if p_action='complete' and not coalesce(current_review.in_review,false) then raise exception 'This account is outside the review queue'; end if;
 insert into public.collection_account_notes(normalized_customer,customer_name,category,subject,note,recorded_by)
 values(c.normalized_customer,c.customer_name,case when p_action='note' then 'general' else 'followup' end,
  case p_action when 'queue' then 'Account queued for A/R review' when 'complete' then 'Account review completed' else 'Internal account note' end,
  btrim(p_note),actor) returning id into note_id;
 -- Preserve the exact registry link selected by staff, including verified aliases.
 update public.collection_account_notes set customer_id=c.customer_id,customer_link_method=c.customer_link_method where id=note_id;
 insert into public.gp_collection_account_review_events(request_id,case_id,note_id,action,in_review)
 values(p_request_id,c.id,note_id,p_action,case p_action when 'queue' then true when 'complete' then false else coalesce(current_review.in_review,false) end);
 return note_id;
end $$;
revoke all on function public.gp_collection_review_account(uuid,text,text,bigint,uuid) from public,anon;
grant execute on function public.gp_collection_review_account(uuid,text,text,bigint,uuid) to authenticated;
notify pgrst,'reload schema';
do $$
begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime' and not puballtables) then
  alter publication supabase_realtime add table public.gp_collection_account_review_events;
 end if;
end $$;
