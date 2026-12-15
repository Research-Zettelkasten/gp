-- Only import source identities. No changes to previous accounting, reviews, contacts, or profile fields.
begin;
select pg_advisory_xact_lock(hashtextextended('gp-customer-registry',0));
create temporary table gq_accounts on commit drop as
 select account,min(customer) as fallback_name
 from public.gp_glassquest_records where account is not null group by account;
alter table gq_accounts add primary key(account);
create temporary table gq_proof on commit drop as
with candidates as materialized (
 select distinct g.account,c.id
 from public.gp_glassquest_records g join public.collection_source_rows s
  on s.invoice_number=g.doc and s.transaction_date=g.record_date and s.original_amount=g.amount
 join public.collection_imports i on i.id=s.import_id and i.status='complete'
 join public.gp_customers c on c.id=s.customer_id and not c.archived
 where g.source_kind='Invoice listing' and g.identity_basis='Printed account' and g.customer is not null and g.amount>0
 and s.source in ('mainstreet','qbo') and s.transaction_type='invoice'
 and (upper(btrim(g.customer))=upper(btrim(s.customer_name))
   or private.gp_reversed_report_name(s.customer_name)=lower(btrim(g.customer))
   or private.gp_reversed_report_name(g.customer)=lower(btrim(s.customer_name)))
 and (c.normalized_name=private.gp_customer_norm(s.customer_name) or c.normalized_name=private.gp_customer_norm(g.customer))
 and (nullif(c.customer_number,'') is null or c.customer_number=g.account)
), screened as (
 select *,count(*) over(partition by account) account_matches,count(*) over(partition by id) profile_matches from candidates
)
select account,id from screened where account_matches=1 and profile_matches=1;
insert into public.gp_glassquest_profile_accounts(account,customer_id,basis)
select account,id,'Invoice document, date, original amount and customer identity' from gq_proof on conflict(account) do nothing;
create temporary table gq_existing_names on commit drop as
select normalized_name as norm from public.gp_customers
union select private.gp_customer_norm(private.gp_reversed_report_name(display_name)) from public.gp_customers;
create index on gq_existing_names(norm);
create temporary table gq_new on commit drop as
with source_accounts as (
 select a.account,coalesce(nullif(d.customer,''),nullif(a.fallback_name,'')) as name,d.source_file,d.source_row,d.source_hash,d.detail,
  d.detail->'lines'->0->1->>'C' as category
 from gq_accounts a left join public.gp_glassquest_records d on d.account=a.account and d.source_kind='Customer directory'
 where not exists(select from public.gp_glassquest_profile_accounts l where l.account=a.account)
), checked as (
 select s.*,private.gp_customer_norm(s.name) as norm,count(*) over(partition by private.gp_customer_norm(s.name)) as similarly_named
 from source_accounts s
)
select s.*, case when nullif(s.norm,'') is null then 'Printed customer name unavailable.'
 when s.similarly_named>1 or exists(select from gq_existing_names c where c.norm<>'' and c.norm in (s.norm,private.gp_customer_norm(private.gp_reversed_report_name(s.name)))) then 'A similar name exists. Verify the printed account number before linking.'
 else '' end as reason from checked s;
insert into public.gp_customers(directory_key,customer_number,display_name,category,source_type,identity_status,
 review_required,review_reason,source_document,report_as_of,source_excerpt,address,home_phone,work_phone,cell,fax,phone,billing_code,sales_person)
select 'glassquest:'||account,account,coalesce(name,'GlassQuest account '||account),coalesce(category,''),'directory',
 case when reason='' then 'imported' else 'review' end,reason<>'',reason,coalesce(source_file,'GlassQuest transaction reports'),
 date '2026-12-02',concat_ws(' · ','GlassQuest account '||account,source_file,case when source_row is not null then 'Worksheet row '||source_row end),
 coalesce(contact.address,''),coalesce(contact.fields->>'Home:',''),coalesce(contact.fields->>'Work:',''),coalesce(contact.fields->>'Cell:',''),
 coalesce(contact.fields->>'Fax:',''),coalesce(contact.fields->>'Phone:',''),coalesce(contact.fields->>'Billing Code:',''),coalesce(contact.fields->>'Sales Person:','')
from gq_new left join lateral (
 select jsonb_object_agg(rowdata->>'N',coalesce(rowdata->>'O',rowdata->>'P')) filter(where rowdata ? 'N') as fields,
 string_agg(rowdata->>'E',E'\n' order by seq) filter(where seq>1 and rowdata ? 'E') as address
 from (select line->1 rowdata,seq from jsonb_array_elements(detail->'lines') with ordinality as v(line,seq)) f
) contact on true on conflict(directory_key) do nothing;
insert into public.gp_glassquest_profile_accounts(account,customer_id,basis)
select n.account,c.id,'Printed GlassQuest account' from gq_new n join public.gp_customers c on c.directory_key='glassquest:'||n.account
where not c.archived on conflict(account) do nothing;
select private.gp_refresh_glassquest_profile_search();
select (select count(*) from public.gp_glassquest_profile_accounts) linked_accounts,(select count(*) from gq_proof) corroborated_profiles,
 (select count(*) from gq_new) source_accounts;

commit;
