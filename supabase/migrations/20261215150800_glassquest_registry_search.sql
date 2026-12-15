-- Include source names and account numbers in the ordinary directory search, including reverse-name evidence.
alter table public.gp_glassquest_profile_accounts add column source_lookup text not null default '';
create function private.gp_refresh_glassquest_profile_search() returns void
language sql security invoker set search_path='' as $$
 with names as (
  select distinct r.account,private.gp_customer_norm(r.customer) as name,
   case when r.customer like '%,%' then private.gp_customer_norm(private.gp_reversed_report_name(r.customer)) end as alternate
  from public.gp_glassquest_records r where r.account is not null
 ), lookup as (
  select account,private.gp_customer_norm(account)||' | '||string_agg(concat_ws(' | ',name,nullif(alternate,'')),' | ' order by name,alternate) term
  from names group by account
 )
 update public.gp_glassquest_profile_accounts a set source_lookup=l.term from lookup l
 where a.account=l.account and a.source_lookup is distinct from l.term
$$;
revoke all on function private.gp_refresh_glassquest_profile_search() from public,anon,authenticated;
select private.gp_refresh_glassquest_profile_search();
-- Compute activity counts once for the full historical directory, then hydrate only the visible page.
create or replace function public.gp_customer_directory_page(p_search text,p_status text,p_category text,p_activity text,p_offset integer,p_limit integer)
returns jsonb language sql stable security invoker set search_path='' as $$
 with invoices as (select customer_id,count(*) as n from public.collection_cases where legacy_linked_to is null
  and status in ('open','contacted','promise','disputed') and greatest(coalesce(mainstreet_balance,0),coalesce(qbo_balance,0),coalesce(glassquest_balance,0))>0 group by customer_id),
 quotes as (select customer_id,count(*) as n from public.outstanding_quotes where status in ('open','follow_up') group by customer_id),
 notes as (select customer_id,count(*) as n from public.gp_customer_notes where scope='shared' group by customer_id),
 directory as materialized (
 select c.id,c.archived,c.display_name,c.customer_number,c.review_required,c.identity_status,c.category,c.phone,c.home_phone,c.work_phone,
 c.cell,c.fax,c.email,c.address,c.city,c.state_code,c.postal_code,
 coalesce(i.n,0) active_invoice_count,coalesce(q.n,0) open_quote_count,coalesce(n.n,0) shared_note_count
 from public.gp_customers c left join invoices i on i.customer_id=c.id left join quotes q on q.customer_id=c.id left join notes n on n.customer_id=c.id),
 needle as materialized (select private.gp_customer_norm(p_search) term,regexp_replace(p_search,'[^0-9]','','g') digits),
 quest_profiles as materialized (
   select distinct a.customer_id from needle n join public.gp_glassquest_profile_accounts a on n.term<>''
    where strpos(a.source_lookup,n.term)>0
 ),
 matched as materialized (
  select d.id,d.display_name from directory d cross join needle n where not d.archived
   and (p_status<>'review' or d.review_required or d.identity_status='review')
   and (p_status<>'verified' or d.identity_status='verified')
   and (p_category='all' or d.category=p_category)
   and (p_activity<>'collections' or d.active_invoice_count>0)
   and (p_activity<>'quotes' or d.open_quote_count>0)
   and (p_activity<>'notes' or d.shared_note_count>0)
   and (n.term='' or d.id in (select customer_id from quest_profiles) or strpos(private.gp_customer_norm(concat_ws(' ',d.display_name,d.customer_number,d.phone,d.home_phone,d.work_phone,d.cell,d.fax,d.email,d.address,d.city,d.state_code,d.postal_code)),n.term)>0
    or (length(n.digits)>=4 and p_search ~ '^[0-9[:space:]()+.\-]+$' and exists(select 1 from unnest(array[d.phone,d.home_phone,d.work_phone,d.cell,d.fax]) v where strpos(regexp_replace(v,'[^0-9]','','g'),n.digits)>0)))
 ), page as (
  select m.id from matched m order by m.display_name,m.id offset greatest(0,p_offset) limit least(50000,greatest(1,p_limit))
 )
 select jsonb_build_object('total',count(*),'review',count(*) filter(where review_required or identity_status='review'),
 'collections',count(*) filter(where active_invoice_count>0),'quotes',count(*) filter(where open_quote_count>0),
 'categories',coalesce(to_jsonb(array_agg(distinct category order by category) filter(where nullif(category,'') is not null)),'[]'::jsonb),
 'matching',(select count(*) from matched),
 'rows',(select coalesce(jsonb_agg(to_jsonb(d) order by d.display_name,d.id),'[]'::jsonb) from page p join public.gp_customer_directory d on d.id=p.id))
 from directory;
$$;
