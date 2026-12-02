-- Synthetic historical invoice identifiers can be reused by another customer.
\ir ../supabase/migrations/20261202221213_match_quest_invoice_identity.sql
reset role;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);
insert into public.collection_imports(source,file_name,imported_by,status,completed_at,report_as_of,report_kind,report_scope)
 values('glassquest','test identity baseline',auth.uid(),'complete',now(),'2026-12-01','legacy_baseline','partial') returning id as qbase \gset
insert into public.collection_source_rows(import_id,source,external_key,case_key,customer_name,normalized_customer,invoice_number,transaction_type,transaction_date,original_amount,open_balance,raw)
 select :'qbase','glassquest',doc,'GQ|'||doc,'Unnamed','UNNAMED',doc,'invoice','2026-11-01',100,75,'{"customer_missing":true}' from (values('INV901'),('INV902'),('INV903'),('INV904')) s(doc);
insert into public.collection_cases(case_key,invoice_number,customer_name,normalized_customer,invoice_date,legacy_unmatched,glassquest_balance,glassquest_import_id)
 select case_key,invoice_number,customer_name,normalized_customer,transaction_date,true,open_balance,import_id from public.collection_source_rows where import_id=:'qbase';
insert into public.collection_imports(source,file_name,imported_by,status,completed_at,report_as_of,report_kind,report_scope)
 values('qbo','test identity invoice list',auth.uid(),'complete',now(),'2026-12-02','invoice_verification','partial') returning id as qverify \gset
insert into public.collection_source_rows(import_id,source,external_key,case_key,customer_name,normalized_customer,invoice_number,transaction_type,transaction_date,original_amount,open_balance,raw)
 select :'qverify','qbo',doc,'INV|'||name||'|'||doc,name,name,doc,'invoice',day,100,0,'{"balance_present":true}'
 from (values('INV901','ALPHA',date '2026-11-01'),('INV902','BETA-2',date '2026-11-01'),('INV903','GAMMA',date '2026-11-01'),('INV904','DELTA',date '2026-11-02')) s(doc,name,day);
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
