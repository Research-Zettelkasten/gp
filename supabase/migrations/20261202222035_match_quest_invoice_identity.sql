-- Resolve the unnamed aging export against the named invoice listing before comparing QBO.
create index gp_quest_identity_history on public.gp_report_review_items(batch_id,doc,doc_date,original)
 where section='history';
create index gp_qbo_identity_number on public.collection_source_rows(invoice_number,transaction_date,original_amount)
 where source='qbo' and transaction_type='invoice';

create view public.gp_quest_invoice_identity with (security_invoker=true) as
with latest as materialized (
 select b.id from public.gp_report_batches b
 where b.published_at is not null and exists(select 1 from public.gp_report_review_items i where i.batch_id=b.id and i.section='history')
 order by b.as_of desc,b.published_at desc,b.id desc limit 1
), compared as (
 select c.id legacy_id,c.legacy_linked_to,c.invoice_number,c.invoice_date,r.original_amount,
  h.n history_count,h.item_id history_item_id,h.customer quest_customer,h.account quest_account,
  q.n qbo_count,q.row_id qbo_row_id,qr.customer_name qbo_customer,qr.case_key qbo_key,
  (h.n=1 and q.n=1 and q.same_identity and (
    upper(btrim(h.customer))=upper(btrim(qr.customer_name))
    or private.gp_reversed_report_name(h.customer)=lower(btrim(qr.customer_name))
    or private.gp_reversed_report_name(qr.customer_name)=lower(btrim(h.customer)))) corroborated
 from public.collection_cases c
 join public.collection_source_rows r on r.import_id=c.glassquest_import_id and r.case_key=c.case_key
  and r.source='glassquest' and r.transaction_type='invoice' and r.transaction_date=c.invoice_date
 left join lateral (
  select count(distinct (upper(btrim(i.customer)),i.details->>'Quest customer ID')) n,
   min(i.id) item_id,min(i.customer) customer,min(i.details->>'Quest customer ID') account
  from public.gp_report_review_items i join latest b on b.id=i.batch_id where i.section='history'
   and i.doc=c.invoice_number and i.doc_date=c.invoice_date and i.original=r.original_amount
 ) h on true
 left join lateral (
  select count(distinct (s.case_key,upper(btrim(s.customer_name)))) filter(where s.transaction_date=c.invoice_date and s.original_amount=r.original_amount) n,
   (array_agg(s.id order by b.report_as_of desc nulls last,b.completed_at desc,b.id desc,s.id desc)
    filter(where s.transaction_date=c.invoice_date and s.original_amount=r.original_amount))[1] row_id,
   bool_and(s.transaction_date is not distinct from c.invoice_date and s.original_amount=r.original_amount) same_identity
  from public.collection_source_rows s join public.collection_imports b on b.id=s.import_id and b.status='complete'
  where s.source='qbo' and s.transaction_type='invoice' and s.invoice_number=c.invoice_number
 ) q on true
 left join public.collection_source_rows qr on qr.id=q.row_id
 where c.legacy_unmatched and r.original_amount>0
)
select legacy_id,legacy_linked_to,invoice_number,invoice_date,original_amount,
 case when history_count=1 then history_item_id end history_item_id,
 case when history_count=1 then quest_customer end quest_customer,
 case when history_count=1 then quest_account end quest_account,
 case when qbo_count=1 then qbo_row_id end qbo_row_id,
 case when qbo_count=1 then qbo_customer end qbo_customer,
 case when qbo_count=1 then qbo_key end qbo_key,
 case when corroborated and nullif(btrim(quest_customer),'') is not null and nullif(btrim(quest_account),'') is not null then 'matched'
      when history_count>1 or qbo_count>1 or (history_count=1 and qbo_count=1) then 'review'
      when history_count=1 then 'quest_only' when qbo_count=1 then 'qbo_only' else 'unidentified' end match_kind
from compared;
revoke all on public.gp_quest_invoice_identity from public,anon,authenticated;
grant select on public.gp_quest_invoice_identity to authenticated;

-- Preserve the exact proof behind each automatic link, independent of subsequent report batches.
create table public.gp_quest_identity_links (
 legacy_id uuid primary key references public.collection_cases(id),
 target_id uuid not null unique references public.collection_cases(id),
 history_item_id bigint not null references public.gp_report_review_items(id),
 qbo_row_id bigint not null references public.collection_source_rows(id),
 linked_at timestamptz not null default now()
);
alter table public.gp_quest_identity_links enable row level security;
revoke all on public.gp_quest_identity_links from public,anon,authenticated;
grant select on public.gp_quest_identity_links to authenticated;
create policy read_quest_identity_links on public.gp_quest_identity_links for select to authenticated using ((select private.gp_has_permission('collections')));

create function private.gp_connect_quest_invoice_identities() returns void
language plpgsql security definer set search_path='' as $$
declare m record; legacy public.collection_cases%rowtype; target public.collection_cases%rowtype;
begin
 perform pg_advisory_xact_lock(hashtextextended('gp-collections-import',0));
 for m in select e.*,s.import_id,s.normalized_customer,s.open_balance from public.gp_quest_invoice_identity e
   join public.collection_source_rows s on s.id=e.qbo_row_id
   where e.legacy_linked_to is null and e.match_kind='matched' order by e.legacy_id
 loop
  select * into legacy from public.collection_cases where id=m.legacy_id for update;
  if legacy.legacy_linked_to is not null or legacy.status<>'open' or legacy.assigned_to is not null or legacy.next_follow_up is not null
    or legacy.needs_mainstreet_update or legacy.needs_qbo_update or legacy.last_activity_at is not null
    or exists(select 1 from public.collection_actions a where a.case_id=legacy.id) then continue; end if;
  insert into public.collection_cases(case_key,customer_name,normalized_customer,invoice_number,invoice_date,qbo_import_id,qbo_balance)
   values(m.qbo_key,m.qbo_customer,m.normalized_customer,m.invoice_number,m.invoice_date,m.import_id,m.open_balance)
   on conflict(case_key) do nothing;
  select * into target from public.collection_cases where case_key=m.qbo_key for update;
  if target.invoice_date is distinct from m.invoice_date or target.legacy_unmatched or target.legacy_linked_to is not null
    or target.glassquest_import_id is not null or target.status not in ('open','contacted','promise')
    or exists(select 1 from public.collection_source_rows s where s.import_id=target.mainstreet_import_id and s.case_key=target.case_key
      and s.transaction_type='invoice' and (s.original_amount<>m.original_amount or s.transaction_date is distinct from m.invoice_date))
   then continue; end if;
  update public.collection_cases set glassquest_import_id=legacy.glassquest_import_id,glassquest_balance=legacy.glassquest_balance,
    glassquest_case_key=legacy.case_key,updated_at=now() where id=target.id;
  update public.collection_cases set legacy_linked_to=target.id,updated_at=now() where id=legacy.id;
  insert into public.gp_quest_identity_links(legacy_id,target_id,history_item_id,qbo_row_id) values(legacy.id,target.id,m.history_item_id,m.qbo_row_id);
 end loop;
end $$;
revoke all on function private.gp_connect_quest_invoice_identities() from public,anon,authenticated;

create function private.gp_refresh_quest_identity() returns trigger language plpgsql security definer set search_path='' as $$
begin perform private.gp_connect_quest_invoice_identities(); return new; end $$;
revoke all on function private.gp_refresh_quest_identity() from public,anon,authenticated;
create trigger gp_quest_identity_on_import after update of status on public.collection_imports for each row
 when (old.status is distinct from new.status and new.status='complete' and new.source in ('qbo','glassquest','mainstreet'))
 execute function private.gp_refresh_quest_identity();
create trigger gp_quest_identity_on_publish after update of published_at on public.gp_report_batches for each row
 when (new.published_at is not null and old.published_at is distinct from new.published_at) execute function private.gp_refresh_quest_identity();
select private.gp_connect_quest_invoice_identities();
notify pgrst,'reload schema';
