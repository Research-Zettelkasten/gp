-- Synthetic historical invoice identifiers can be reused by another customer.
\ir ../supabase/migrations/20261202222035_match_quest_invoice_identity.sql
reset role;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
insert into public.collection_imports(source,file_name,imported_by,status,completed_at,report_as_of,report_kind,report_scope)
 values('qbo','test identity invoice list',auth.uid(),'staging',now(),'2026-12-02','invoice_verification','partial') returning id as qverify \gset
insert into public.collection_source_rows(import_id,source,external_key,case_key,customer_name,normalized_customer,invoice_number,transaction_type,transaction_date,original_amount,open_balance,raw)
 select :'qverify','qbo',doc,'INV|'||name||'|'||doc,name,name,doc,'invoice',day,100,0,'{"balance_present":true}'
 from (values('INV901','ALPHA',date '2026-11-01'),('INV902','BETA-2',date '2026-11-01'),('INV903','GAMMA',date '2026-11-01'),('INV904','DELTA',date '2026-11-02')) s(doc,name,day);
update public.collection_imports set status='complete',row_count=4 where id=:'qverify';
insert into public.gp_report_batches(as_of,label) values('2026-12-02','Synthetic identity tests') returning id as match_batch \gset
insert into public.gp_report_review_items(batch_id,section,source_key,origin,doc,customer,doc_date,original,finding,details)
 select :'match_batch','history',doc||account,'Quest',doc,name,'2026-11-01',original,'Test',jsonb_build_object('Quest customer ID',account)
 from (values('INV901','21','ALPHA',100),('INV901','22','OTHER CUSTOMER',0),
 ('INV902','23','BETA',100),('INV903','24','GAMMA',100),('INV903','25','ANOTHER CUSTOMER',100),('INV904','26','DELTA',100)) s(doc,account,name,original);
update public.gp_report_batches set published_at=now() where id=:'match_batch';
select private.gp_connect_quest_invoice_identities();
select pg_temp.check_that((select count(*)=1 from public.gp_quest_identity_links l join public.collection_cases c on c.id=l.target_id where c.invoice_number like 'INV90%'),'one identity linked across repeated passes');
select pg_temp.check_that((select count(*)=1 from public.collection_cases where invoice_number='INV901' and legacy_linked_to is null and status='open' and customer_name='ALPHA' and glassquest_balance=75 and qbo_balance=0),'same-number zero-value invoice excluded and payment review preserved');
select pg_temp.check_that((select count(*)=2 from public.gp_quest_invoice_identity where invoice_number in ('INV902','INV903') and match_kind='review' and legacy_linked_to is null),'different account and tied customer IDs require review');
select pg_temp.check_that((select match_kind='quest_only' and legacy_linked_to is null from public.gp_quest_invoice_identity where invoice_number='INV904'),'wrong QBO date cannot match on price');
select set_config('request.jwt.claim.sub','44444444-4444-4444-8444-444444444444',false);
set role authenticated;
select pg_temp.check_that((select count(*)=0 from public.gp_quest_invoice_identity),'staff without collections cannot see matches');
select pg_temp.check_that((select count(*)=0 from public.gp_quest_identity_links),'match provenance protected');
reset role;

\ir ../supabase/migrations/20261203165702_job_invoice_evidence.sql
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
set role authenticated;
select public.gp_import_job_evidence('sold',repeat('d',64),'Fixture.csv','2026-11-28',2,0,
 '[{"doc":"8123456","customer":"Sample Customer","day":"2026-11-28","total":100,"parts":[{"part":"P","qty":1,"total":100}]}]');
select pg_temp.check_that((select count(*)=0 from public.gp_job_catalog),'partial file invisible');
select public.gp_import_job_evidence('sold',repeat('d',64),'Fixture.csv','2026-11-28',2,1,
 '[{"doc":"8123457","customer":"Sample Customer","day":"2026-11-28","total":300,"parts":[]}]');
select pg_temp.check_that((select count(*)=2 from public.gp_job_catalog),'entire file visible');
select pg_temp.check_that((public.gp_import_job_evidence('sold',repeat('d',64),'Fixture.csv','2026-11-28',2,1,
 '[{"doc":"8123457","customer":"Sample Customer","day":"2026-11-28","total":300,"parts":[]}]')->>'already_imported')::boolean,'repeat file idempotent');
select pg_temp.check_that(exists(select 1 from public.gp_callback_board_matches(array[70101]::bigint[]) m cross join lateral jsonb_array_elements(m.candidates) j where j->>'document'='8123456'),'sold import visible on callback board');
reset role;
select set_config('request.jwt.claim.sub','44444444-4444-4444-8444-444444444444',false);
set role authenticated;
select pg_temp.check_that((select count(*)=0 from public.gp_job_catalog),'unprivileged staff cannot read job evidence');
reset role;
