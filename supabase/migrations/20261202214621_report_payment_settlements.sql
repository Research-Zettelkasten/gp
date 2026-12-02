-- Stable payment receipt for an invoice, independent of upload file or spreadsheet row.
create table public.gp_report_payment_receipts (
 case_id uuid not null references public.collection_cases(id),
 item_id bigint not null references public.gp_report_review_items(id),
 decision_revision integer not null,
 doc text not null, customer text not null, doc_date date not null, original numeric not null,
 evidence_import_id uuid not null references public.collection_imports(id),
 recorded_at timestamptz not null default now(),
 primary key(item_id,decision_revision),
 foreign key(item_id,decision_revision) references public.gp_report_decisions(item_id,revision)
);
create index gp_paid_report_identity on public.gp_report_payment_receipts(doc,customer,doc_date,original);
alter table public.gp_report_payment_receipts enable row level security;
revoke all on public.gp_report_payment_receipts from public,anon,authenticated;
grant select on public.gp_report_payment_receipts to authenticated;
create policy gp_paid_receipt_read on public.gp_report_payment_receipts for select to authenticated using ((select private.gp_has_permission('collections')));
create index gp_report_prior_identity on public.gp_report_review_items(section,doc,doc_date,original)
 where section in ('ar','jobs','conflicts');

create function private.gp_report_shows_paid(i public.gp_report_review_items)
returns boolean language sql immutable set search_path='' as $$
 select i.section='ar' and i.balance>0 and
 ((i.finding='QBO zero; Quest positive' and i.qbo_balance=0) or
  (i.details->>'Identity cross-check'='Reversed name with matching invoice, date and original amount'
   and (i.details->>'QBO balance on name-order match') ~ '^0([.]0+)?$'))
$$;
revoke all on function private.gp_report_shows_paid(public.gp_report_review_items) from public,anon;
grant execute on function private.gp_report_shows_paid(public.gp_report_review_items) to authenticated;

-- Reuse decisions on identical evidence across batches. A changed balance or finding is a fresh review.
create or replace view public.gp_report_queue with (security_invoker=true) as
 select i.*,coalesce(d.revision,0) as revision,
 coalesce(d.outcome,case when paid.case_id is not null then 'verified' end,old.outcome,'pending') as outcome,
 lower(i.customer||' '||i.doc||' '||coalesce(i.details->>'Quest customer ID','')) as lookup_text,
 paid.case_id as paid_case_id,coalesce(d.item_id,paid.item_id,old.item_id) as decision_source_item_id,
 coalesce(private.gp_report_shows_paid(i),false) as payment_candidate
 from public.gp_report_review_items i
 left join lateral (select x.* from public.gp_report_decisions x where x.item_id=i.id order by revision desc limit 1) d on true
 left join lateral (
  select s.case_id,s.item_id from public.gp_report_payment_receipts s join public.collection_cases c on c.id=s.case_id
  where private.gp_report_shows_paid(i) and s.doc=upper(btrim(i.doc)) and s.customer=upper(btrim(i.customer))
    and s.doc_date=i.doc_date and s.original=i.original and c.status='reconciled'
  order by s.recorded_at desc limit 1
 ) paid on true
 left join lateral (
  select x.item_id,x.outcome from public.gp_report_review_items p
  join public.gp_report_batches b on b.id=p.batch_id join public.gp_report_batches current_batch on current_batch.id=i.batch_id
  join public.gp_report_decisions x on x.item_id=p.id
  where d.item_id is null and paid.item_id is null and i.section in ('ar','jobs','conflicts') and p.section=i.section
    and p.doc=i.doc and p.doc_date=i.doc_date and p.original=i.original and p.customer=i.customer and p.origin=i.origin
    and p.balance is not distinct from i.balance and p.qbo_balance is not distinct from i.qbo_balance
    and p.finding=i.finding and p.details=i.details
    and b.published_at<current_batch.published_at
    and not exists(select 1 from public.gp_report_payment_receipts s where s.item_id=x.item_id and s.decision_revision=x.revision)
  order by x.recorded_at desc,x.revision desc limit 1
 ) old on true;

-- The operator confirms payment explicitly. Linking a previously unnamed legacy case follows the existing admin rule.
create function private.gp_settle_report_payment(p_item bigint,p_revision integer,p_note text)
returns uuid language plpgsql security definer set search_path='' as $$
declare item public.gp_report_review_items%rowtype; evidence record; legacy public.collection_cases%rowtype;
 target public.collection_cases%rowtype; rev integer; batch_day date; matches integer; previous uuid;
begin
 if auth.uid() is null or not private.gp_has_permission('collections') then raise exception 'Collections permission required'; end if;
 if length(btrim(coalesce(p_note,''))) not between 4 and 2000 then raise exception 'Enter the payment evidence (4–2,000 characters)'; end if;
 perform pg_advisory_xact_lock(hashtextextended('gp-collections-import',0));
 select i.* into item from public.gp_report_review_items i join public.gp_report_batches b on b.id=i.batch_id
 where i.id=p_item and b.published_at is not null for update of i;
 if not found or private.gp_report_shows_paid(item) is not true then raise exception 'This finding does not verify payment eligibility'; end if;
 select b.as_of into batch_day from public.gp_report_batches b where b.id=item.batch_id;
 select s.case_id into previous from public.gp_report_payment_receipts s join public.collection_cases c on c.id=s.case_id
 where s.doc=upper(btrim(item.doc)) and s.customer=upper(btrim(item.customer)) and s.doc_date=item.doc_date
 and s.original=item.original and c.status='reconciled' order by s.recorded_at desc limit 1;
 if previous is not null then return previous; end if;
 -- Require exactly one native customer/document identity with matching date and original amount.
 select count(distinct r.case_key) into matches from public.collection_source_rows r join public.collection_imports b on b.id=r.import_id
 where r.source='qbo' and b.status='complete' and r.transaction_type='invoice' and upper(btrim(r.invoice_number))=upper(btrim(item.doc))
 and r.transaction_date=item.doc_date and r.original_amount=item.original;
 if matches<>1 then raise exception 'Invoice identity is missing or ambiguous. Review the collection case.'; end if;
 select r.*,b.report_as_of,b.report_kind into evidence from public.collection_source_rows r join public.collection_imports b on b.id=r.import_id
 where r.source='qbo' and b.status='complete' and r.transaction_type='invoice' and upper(btrim(r.invoice_number))=upper(btrim(item.doc))
 and r.transaction_date=item.doc_date and r.original_amount=item.original
 order by b.report_as_of desc nulls last,b.completed_at desc,b.id desc limit 1;
 if evidence.open_balance is distinct from 0 or evidence.report_kind<>'invoice_verification' or evidence.report_as_of<batch_day
 or evidence.report_as_of is null or evidence.raw->>'balance_present' is distinct from 'true' or not (
 upper(btrim(evidence.customer_name))=upper(btrim(item.customer))
 or coalesce(private.gp_reversed_report_name(evidence.customer_name)=lower(btrim(item.customer)),false)
 or coalesce(private.gp_reversed_report_name(item.customer)=lower(btrim(evidence.customer_name)),false))
 then raise exception 'The current invoice evidence does not verify this customer and a zero balance'; end if;
 if exists(select 1 from public.collection_source_rows r join public.collection_imports b on b.id=r.import_id
   where b.status='complete' and b.report_as_of>=evidence.report_as_of and r.transaction_type='invoice' and r.case_key=evidence.case_key
   and (r.open_balance<>0 or r.transaction_date is distinct from item.doc_date or r.original_amount is distinct from item.original))
 then raise exception 'Another current report conflicts with this payment. Review the collection case.'; end if;
 select * into legacy from public.collection_cases c where c.case_key='GQ|'||upper(btrim(item.doc)) for update;
 select * into target from public.collection_cases c where c.case_key=evidence.case_key for update;
 if legacy.id is not null then
  if legacy.invoice_date is distinct from item.doc_date or not exists(
   select 1 from public.collection_source_rows r where r.import_id=legacy.glassquest_import_id and r.case_key=legacy.case_key
   and r.transaction_type='invoice' and r.transaction_date=item.doc_date and r.original_amount=item.original)
   then raise exception 'The original GlassQuest case does not match this invoice'; end if;
  if legacy.legacy_linked_to is not null and legacy.legacy_linked_to is distinct from target.id then raise exception 'Legacy invoice is linked to a different case'; end if;
  if legacy.legacy_linked_to is null then
   if not private.gp_is_admin() then raise exception 'An administrator must verify the original GlassQuest customer link first'; end if;
   if legacy.status not in ('open','contacted','promise') or (legacy.needs_qbo_update and legacy.qbo_confirmed_at is null)
    or (legacy.needs_mainstreet_update and legacy.mainstreet_confirmed_at is null) then raise exception 'Review the legacy case and its outstanding work first'; end if;
   if target.id is null then
    insert into public.collection_cases(case_key,customer_name,normalized_customer,invoice_number,invoice_date,qbo_import_id,qbo_balance)
    values(evidence.case_key,evidence.customer_name,evidence.normalized_customer,evidence.invoice_number,item.doc_date,evidence.import_id,0)
    returning * into target;
   end if;
   perform public.gp_collections_link_quest(legacy.id,target.id,null,p_note);
  end if;
 end if;
 if target.id is null or target.invoice_date is distinct from item.doc_date or target.legacy_linked_to is not null
 or target.status='disputed' then raise exception 'A uniquely matched, undisputed collection case is required'; end if;
 rev:=private.gp_record_report_decision(p_item,p_revision,'verified',p_note,null);
 if target.status<>'reconciled' then perform public.gp_collections_clear_verified(target.id,p_note); end if;
 insert into public.gp_report_payment_receipts(case_id,item_id,decision_revision,doc,customer,doc_date,original,evidence_import_id)
 values(target.id,item.id,rev,upper(btrim(item.doc)),upper(btrim(item.customer)),item.doc_date,item.original,evidence.import_id);
 return target.id;
end $$;
create function public.gp_settle_report_payment(p_item bigint,p_revision integer,p_note text)
returns uuid language sql security invoker set search_path='' as $$select private.gp_settle_report_payment(p_item,p_revision,p_note)$$;
revoke all on function private.gp_settle_report_payment(bigint,integer,text),public.gp_settle_report_payment(bigint,integer,text) from public,anon;
grant execute on function private.gp_settle_report_payment(bigint,integer,text),public.gp_settle_report_payment(bigint,integer,text) to authenticated;
notify pgrst,'reload schema';
