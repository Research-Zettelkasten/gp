-- Run in the synthetic customer/collections database.
alter table public.app_users add column if not exists archived_at timestamptz;
do $$begin if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role;end if;end$$;
\ir ../supabase/migrations/20261202202302_reconciliation_review_workspaces.sql
\ir ../supabase/migrations/20261202202927_reconciliation_review_search.sql
\ir ../supabase/migrations/20261202203742_callback_current_invoice_candidates.sql
\ir ../supabase/migrations/20261202205840_corroborate_reversed_customer_names.sql
\ir ../supabase/migrations/20261202214608_callback_board_invoice_matches.sql
\ir ../supabase/migrations/20261202214621_report_payment_settlements.sql
\ir ../supabase/migrations/20261202215217_protect_confirmed_payment_reimports.sql
\ir ../supabase/migrations/20261202215825_link_invoiced_callback_workflow.sql
\ir ../supabase/migrations/20261202220227_carry_latest_report_decisions.sql

select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
select public.gp_collections_begin_snapshot('qbo','paid.csv','2026-11-28','invoice_verification','partial',md5('qa-paid')||md5('qa-paid'),1) as inv \gset
insert into public.collection_source_rows(import_id,source,external_key,case_key,customer_name,normalized_customer,invoice_number,transaction_type,transaction_date,original_amount,open_balance,raw)
 values(:'inv','qbo','q710','INV|SAMPLE CUSTOMER|INV710','Sample Customer','SAMPLE CUSTOMER','INV710','invoice','2026-11-27',100,0,'{"balance_present":true}');
-- Verification history may include a zero row without a pre-existing case.
update public.collection_imports set completed_at=now(),status='complete',row_count=1 where id=:'inv';
select public.gp_collections_begin_snapshot('glassquest','baseline.xlsx','2026-11-27','legacy_baseline','unknown',md5('qa-quest')||md5('qa-quest'),5) as old \gset
insert into public.collection_source_rows(import_id,source,external_key,case_key,customer_name,normalized_customer,invoice_number,transaction_type,transaction_date,original_amount,open_balance,raw)
 values(:'old','glassquest','g710','GQ|INV710','Unidentified legacy account','UNIDENTIFIED','INV710','invoice','2026-11-27',100,100,'{"balance_present":true,"customer_missing":true}');
insert into public.collection_source_rows(import_id,source,external_key,case_key,customer_name,normalized_customer,invoice_number,transaction_type,transaction_date,original_amount,open_balance,raw)
 select :'old','glassquest',doc,'GQ|'||doc,'Unnamed','UNNAMED',doc,'invoice','2026-11-01',100,75,'{"customer_missing":true,"balance_present":true}' from (values('INV901'),('INV902'),('INV903'),('INV904')) s(doc);
select public.gp_collections_commit_snapshot(:'old');
insert into public.gp_report_batches(as_of,label,published_at) values('2026-11-28','First fixture',now()-interval '1 hour') returning id as batch \gset
insert into public.gp_report_review_items(batch_id,section,source_key,origin,doc,customer,doc_date,original,balance,qbo_balance,finding,priority)
 values(:'batch','ar','row1','Quest','INV710','Sample Customer','2026-11-27',100,100,0,'QBO zero; Quest positive',1) returning id as item \gset
set role authenticated;
select public.gp_record_report_decision(:item,0,'verified','Compared the reports');
select pg_temp.check_that((select status='open' from public.collection_cases where case_key='GQ|INV710'),'confirming a finding preserves the active case');
select public.gp_settle_report_payment(:item,1,'Receipt verified in QuickBooks') as closed \gset
select pg_temp.check_that((select status='reconciled' and confirmed_payment_as_of='2026-11-28' from public.collection_cases where id=:'closed'),'payment moves case out of active totals');
select pg_temp.check_that((select legacy_linked_to=:'closed' from public.collection_cases where case_key='GQ|INV710'),'legacy amount counted only once');
select pg_temp.check_that(public.gp_settle_report_payment(:item,1,'Repeated submit')=:'closed','safe to retry');
select pg_temp.check_that((select count(*)=1 from public.gp_report_payment_receipts where case_id=:'closed'),'single durable receipt');
select public.gp_import_quote_callbacks('[{"quote_number":70101,"customer_name":"Sample Customer","quote_date":"11/27/2026","total":100,"parts":[]},{"quote_number":70102,"customer_name":"Sample Customer","quote_date":"2026-11-26","total":101,"parts":[]},{"quote_number":70103,"customer_name":"Sample Customer","quote_date":"2026-11-27","total":105,"parts":[]},{"quote_number":70104,"customer_name":"Someone Else","quote_date":"2026-11-27","total":100,"parts":[]}]','fixture quotes');
select pg_temp.check_that((select count(*)=2 and count(*) filter(where quote_number=70101 and (candidates->0->>'difference')::numeric=0)=1
 and count(*) filter(where quote_number=70102 and (candidates->0->>'difference')::numeric=1)=1
 from public.gp_callback_board_matches(array[70101,70102,70103,70104]::bigint[])),'exact and near quotes flagged, different customer/amount excluded');
reset role;
insert into public.gp_report_review_items(batch_id,section,source_key,origin,doc,customer,doc_date,original,finding,priority,details)
values(:'batch','jobs','job-70101','Mainstreet quote','70101','Sample Customer','2026-11-27',100,'Possible matching invoice',1,
 '{"candidates":[{"id":"invoice-1","doc":"INV710","source":"QBO invoice","date":"2026-11-27"}]}') returning id as job_id \gset
set role authenticated;
select pg_temp.expect_error($q$select public.gp_acquire_invoiced_quote(70101,'INV999','2026-11-27',100)$q$,'evidence changed');
select public.gp_acquire_invoiced_quote(70101,'INV710','2026-11-27',100);
select public.gp_acquire_invoiced_quote(70101,'INV710','2026-11-27',100);
select pg_temp.check_that((select status='acquired' and call_data->'invoice_match'->>'document'='INV710' from public.outstanding_quotes where quote_number=70101),'callback removed from active work with invoice attached');
select pg_temp.check_that((select count(*)=1 from public.gp_report_decisions where item_id=:job_id and candidate='invoice-1' and outcome='verified'),'one matching report decision, including after retry');
reset role;
insert into public.gp_report_batches(as_of,label,published_at) values('2026-11-29','Repeat fixture',now()) returning id as batch2 \gset
insert into public.gp_report_review_items(batch_id,section,source_key,origin,doc,customer,doc_date,original,balance,qbo_balance,finding,priority,details)
 select :'batch2',section,'new-row',origin,doc,customer,doc_date,original,balance,qbo_balance,finding,priority,'{"Quest aging row":290}' from public.gp_report_review_items where id=:item returning id as repeat_id \gset
select pg_temp.check_that((select paid_case_id=:'closed' and outcome='verified' from public.gp_report_queue where id=:repeat_id),'reordered duplicate paid invoice stays out of unreviewed queue');
select public.gp_collections_begin_snapshot('qbo','stale-aging.csv','2026-11-29','open_invoices','partial',md5('qa-aging')||md5('qa-aging'),1) as aging \gset
insert into public.collection_source_rows(import_id,source,external_key,case_key,customer_name,normalized_customer,invoice_number,transaction_type,transaction_date,original_amount,open_balance,raw)
 values(:'aging','qbo','aging-710','INV|SAMPLE CUSTOMER|INV710','Sample Customer','SAMPLE CUSTOMER','INV710','invoice','2026-11-27',100,100,'{"balance_present":true}');
select public.gp_collections_commit_snapshot(:'aging');
select pg_temp.check_that((select status='reconciled' from public.collection_cases where id=:'closed'),'aging alone cannot reopen a confirmed payment');
select public.gp_collections_begin_snapshot('qbo','reversal.csv','2026-11-30','invoice_verification','partial',md5('qa-reversal')||md5('qa-reversal'),1) as reversal \gset
insert into public.collection_source_rows(import_id,source,external_key,case_key,customer_name,normalized_customer,invoice_number,transaction_type,transaction_date,original_amount,open_balance,raw)
 values(:'reversal','qbo','reversal-710','INV|SAMPLE CUSTOMER|INV710','Sample Customer','SAMPLE CUSTOMER','INV710','invoice','2026-11-27',100,25,'{"balance_present":true}');
select public.gp_collections_commit_snapshot(:'reversal');
select pg_temp.check_that((select status='open' from public.collection_cases where id=:'closed'),'later positive invoice verification is surfaced');
update public.gp_report_review_items set details='{}' where id=:repeat_id;
select pg_temp.check_that((select paid_case_id is null and outcome='pending' from public.gp_report_queue where id=:repeat_id),'reopened invoice is eligible for review');
set role authenticated;
select pg_temp.expect_error(format('select public.gp_settle_report_payment(%s,0,%L)',:repeat_id,'Stale report'), 'zero balance');
reset role;
select set_config('request.jwt.claim.sub','33333333-3333-4333-8333-333333333333',false);
set role authenticated;
select pg_temp.expect_error(format('select public.gp_settle_report_payment(%s,0,%L)',:repeat_id,'Blocked'), 'Collections permission required');
select pg_temp.check_that((select count(*)=1 from public.gp_callback_board_matches(array[70101]::bigint[])),'quote-only staff can review a quote invoice match');
reset role;
select set_config('request.jwt.claim.sub','44444444-4444-4444-8444-444444444444',false);
set role authenticated;
select pg_temp.expect_error('select public.gp_callback_board_matches(array[70101]::bigint[])','Quote Callback permission required');
reset role;

\ir quest-invoice-identity.sql
