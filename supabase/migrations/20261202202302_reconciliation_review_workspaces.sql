-- Supabase migration. Only schema and access rules belong in source control.
create table public.gp_report_batches (
 id uuid primary key default gen_random_uuid(),
 as_of date not null, label text not null, published_at timestamptz,
 created_at timestamptz not null default now()
);
create table public.gp_report_review_items (
 id bigint generated always as identity primary key,
 batch_id uuid not null references public.gp_report_batches(id),
 section text not null check (section in ('ar','history','jobs','applications','conflicts')),
 source_key text not null, origin text not null, doc text not null,
 customer text not null, doc_date date, original numeric, balance numeric, qbo_balance numeric,
 finding text not null, priority smallint not null default 9,
 details jsonb not null default '{}',
 unique(batch_id,section,source_key)
);
create index gp_report_queue_order on public.gp_report_review_items(batch_id,section,priority,id);
create index gp_report_lookup_doc on public.gp_report_review_items(batch_id,doc);
create index gp_report_lookup_customer on public.gp_report_review_items(batch_id,lower(customer) text_pattern_ops);
create table public.gp_report_decisions (
 item_id bigint not null references public.gp_report_review_items(id), revision integer not null check(revision>0),
 outcome text not null check(outcome in ('verified','dismissed','follow_up','reopened')),
 note text not null check(length(btrim(note)) between 1 and 2000), candidate text,
 actor uuid not null, actor_name text not null, recorded_at timestamptz not null default now(),
 primary key(item_id,revision)
);
alter table public.gp_report_batches enable row level security;
alter table public.gp_report_review_items enable row level security;
alter table public.gp_report_decisions enable row level security;
revoke all on public.gp_report_batches, public.gp_report_review_items, public.gp_report_decisions from public, anon, authenticated;
grant select on public.gp_report_batches, public.gp_report_review_items, public.gp_report_decisions to authenticated;
create policy report_batch_read on public.gp_report_batches for select to authenticated using (
 published_at is not null and ((select private.gp_has_permission('quotes')) or (select private.gp_has_permission('collections')))
);
create policy report_item_read on public.gp_report_review_items for select to authenticated using (
 exists(select 1 from public.gp_report_batches b where b.id=batch_id)
 and case when section='jobs' then (select private.gp_has_permission('quotes')) else (select private.gp_has_permission('collections')) end
);
create policy report_decision_read on public.gp_report_decisions for select to authenticated using (
 exists(select 1 from public.gp_report_review_items i where i.id=item_id)
);
create view public.gp_report_queue with (security_invoker=true) as
 select i.*,coalesce(d.revision,0) as revision,coalesce(d.outcome,'pending') as outcome
 from public.gp_report_review_items i
 left join lateral (select revision,outcome from public.gp_report_decisions d where d.item_id=i.id order by revision desc limit 1) d on true;
revoke all on public.gp_report_queue from public, anon, authenticated;
grant select on public.gp_report_queue to authenticated;

create function private.gp_record_report_decision(p_item bigint, p_revision integer, p_outcome text, p_note text, p_candidate text)
returns integer language plpgsql security definer set search_path='' as $$
declare item public.gp_report_review_items%rowtype; last_revision integer; staff text;
begin
 if auth.uid() is null then raise exception 'Sign in required'; end if;
 select i.* into item from public.gp_report_review_items i join public.gp_report_batches b on b.id=i.batch_id
 where i.id=p_item and b.published_at is not null and i.section in ('ar','jobs','conflicts')
 and private.gp_has_permission(case when i.section='jobs' then 'quotes' else 'collections' end)
 for update of i;
 if not found then raise exception 'Review item unavailable'; end if;
 if p_outcome is null or p_outcome not in ('verified','dismissed','follow_up','reopened')
 or nullif(btrim(p_note),'') is null or length(btrim(p_note))>2000 then raise exception 'Choose an outcome and enter an evidence note (up to 2,000 characters)'; end if;
 if item.section='jobs' and p_outcome='verified' and (p_candidate is null or not exists(
   select 1 from jsonb_array_elements(coalesce(item.details->'candidates','[]')) c where c->>'id'=p_candidate
 )) then raise exception 'Choose a listed candidate before confirming the job match'; end if;
 select coalesce(max(revision),0) into last_revision from public.gp_report_decisions where item_id=p_item;
 if last_revision is distinct from p_revision then raise exception 'Another reviewer changed this item. Refresh the decision history.'; end if;
 select employee_name into staff from public.app_users where auth_user_id=auth.uid() and active and archived_at is null;
 if staff is null then raise exception 'Active staff account required'; end if;
 insert into public.gp_report_decisions(item_id, revision, outcome, note, candidate, actor, actor_name)
 values (p_item,last_revision+1,p_outcome,btrim(p_note),case when item.section='jobs' and p_outcome='verified' then p_candidate end,auth.uid(),staff);
 return last_revision+1;
end $$;
revoke all on function private.gp_record_report_decision(bigint,integer,text,text,text) from public, anon;
grant execute on function private.gp_record_report_decision(bigint,integer,text,text,text) to authenticated;
create function public.gp_record_report_decision(p_item bigint,p_revision integer,p_outcome text,p_note text,p_candidate text default null)
returns integer language sql security invoker set search_path='' as $$
 select private.gp_record_report_decision(p_item,p_revision,p_outcome,p_note,p_candidate)
$$;
revoke all on function public.gp_record_report_decision(bigint,integer,text,text,text) from public, anon;
grant execute on function public.gp_record_report_decision(bigint,integer,text,text,text) to authenticated;

-- Staff imports continue to require their signed-in owner. An independently
-- published system batch has explicit provenance without attributing it to a staff member.
alter table public.collection_imports add column report_batch_id uuid references public.gp_report_batches(id),
 alter column imported_by drop not null,
 add constraint gp_collection_import_actor check (
 (imported_by is not null and report_batch_id is null) or
 (imported_by is null and report_batch_id is not null and source='qbo')
 );
create unique index gp_collection_batch_kind on public.collection_imports(report_batch_id,report_kind) where report_batch_id is not null;
notify pgrst,'reload schema';
