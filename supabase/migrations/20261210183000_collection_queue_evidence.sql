-- The queue needs every aging ledger entry. A verification invoice is useful
-- there only if it could match a case. The payment report still reads full snapshots.
create view public.gp_collection_queue_evidence with (security_invoker=true) as
select s.id,s.import_id,s.source,s.case_key,s.customer_name,s.customer_id,s.customer_identity_verified,
       s.invoice_number,s.transaction_date,s.due_date,s.days_past_due,s.transaction_type,
       s.original_amount,s.open_balance,s.raw->>'edi_status' as edi_status,
       s.raw->'balance_present' as balance_present
from public.collection_source_rows s
join public.collection_imports i on i.id=s.import_id
where i.status='complete' and (
 i.source<>'qbo' or i.report_kind is distinct from 'invoice_verification' or
 (s.transaction_type='invoice' and (
   exists(select 1 from public.collection_cases c where c.case_key=s.case_key)
   or exists(select 1 from public.collection_cases c where c.customer_id=s.customer_id and c.invoice_date=s.transaction_date)
  ))
);
revoke all on public.gp_collection_queue_evidence from public,anon,authenticated;
grant select on public.gp_collection_queue_evidence to authenticated;
notify pgrst,'reload schema';
