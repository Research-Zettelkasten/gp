-- Only the most recent decision on earlier evidence can be carried forward.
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
  join lateral (select entry.* from public.gp_report_decisions entry where entry.item_id=p.id order by entry.revision desc limit 1) x on true
  where d.item_id is null and paid.item_id is null and i.section in ('ar','jobs','conflicts') and p.section=i.section
    and p.doc=i.doc and p.doc_date=i.doc_date and p.original=i.original and p.customer=i.customer and p.origin=i.origin
    and p.balance is not distinct from i.balance and p.qbo_balance is not distinct from i.qbo_balance
    and p.finding=i.finding and p.details=i.details
    and b.published_at<current_batch.published_at
    and not exists(select 1 from public.gp_report_payment_receipts s where s.item_id=x.item_id and s.decision_revision=x.revision)
  order by x.recorded_at desc,x.revision desc limit 1
 ) old on true;

notify pgrst,'reload schema';
