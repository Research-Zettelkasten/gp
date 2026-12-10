-- The identity and the profile can be read concurrently. Only the requesting
-- employee's row is available, under the same app_users policies as before.
create view public.gp_my_portal_profile with (security_invoker=true) as
select u.* from public.app_users u where u.auth_user_id=(select auth.uid());
revoke all on public.gp_my_portal_profile from public,anon,authenticated;
grant select on public.gp_my_portal_profile to authenticated;

-- Count each permitted source once, instead of running three counts per customer.
create or replace view public.gp_customer_directory with (security_invoker=true) as
select c.*,coalesce(i.n,0) as active_invoice_count,coalesce(q.n,0) as open_quote_count,coalesce(a.n,0) as shared_note_count
from public.gp_customers c
left join (select customer_id,count(*) n from public.collection_cases
 where customer_id is not null and legacy_linked_to is null and status in ('open','contacted','promise','disputed')
 and greatest(coalesce(mainstreet_balance,0),coalesce(qbo_balance,0),coalesce(glassquest_balance,0))>0 group by customer_id) i on i.customer_id=c.id
left join (select customer_id,count(*) n from public.outstanding_quotes where customer_id is not null and status in ('open','follow_up') group by customer_id) q on q.customer_id=c.id
left join (select customer_id,count(*) n from public.gp_customer_notes group by customer_id) a on a.customer_id=c.id;

-- One consistent snapshot for the figures, filters, and visible customer cards.
create function public.gp_customer_directory_page(p_search text,p_status text,p_category text,p_activity text,p_offset integer,p_limit integer)
returns jsonb language sql stable security invoker set search_path='' as $$
 with directory as materialized (select * from public.gp_customer_directory),
 needle as (select private.gp_customer_norm(p_search) term,regexp_replace(p_search,'[^0-9]','','g') digits),
 matched as materialized (
  select d.id,d.display_name from directory d cross join needle n where not d.archived
   and (p_status<>'review' or d.review_required or d.identity_status='review')
   and (p_status<>'verified' or d.identity_status='verified')
   and (p_category='all' or d.category=p_category)
   and (p_activity<>'collections' or d.active_invoice_count>0)
   and (p_activity<>'quotes' or d.open_quote_count>0)
   and (p_activity<>'notes' or d.shared_note_count>0)
   and (n.term='' or strpos(private.gp_customer_norm(concat_ws(' ',d.display_name,d.customer_number,d.phone,d.home_phone,d.work_phone,d.cell,d.fax,d.email,d.address,d.city,d.state_code,d.postal_code)),n.term)>0
    or (length(n.digits)>=4 and p_search ~ '^[0-9[:space:]()+.\-]+$' and exists(select 1 from unnest(array[d.phone,d.home_phone,d.work_phone,d.cell,d.fax]) v where strpos(regexp_replace(v,'[^0-9]','','g'),n.digits)>0)))
 ), page as (
  select m.id from matched m order by m.display_name,m.id offset greatest(0,p_offset) limit least(50000,greatest(1,p_limit))
 )
 select jsonb_build_object('total',count(*),'review',count(*) filter(where review_required or identity_status='review'),
 'collections',count(*) filter(where active_invoice_count>0),'quotes',count(*) filter(where open_quote_count>0),
 'categories',coalesce(to_jsonb(array_agg(distinct category order by category) filter(where nullif(category,'') is not null)),'[]'::jsonb),
 'matching',(select count(*) from matched),
 'rows',(select coalesce(jsonb_agg(to_jsonb(d) order by d.display_name,d.id),'[]'::jsonb) from page p join directory d on d.id=p.id))
 from directory;
$$;
revoke all on function public.gp_customer_directory_page(text,text,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.gp_customer_directory_page(text,text,text,text,integer,integer) to authenticated;

-- A bounded batch spans the selected uploads. The cursor is returned as text
-- so advancing a bigint row ID never depends on JavaScript number precision.
create function public.gp_collection_queue_evidence_page(p_import_ids uuid[],p_after bigint)
returns jsonb language sql stable security invoker set search_path='' as $$
 with page as materialized (
  select e.* from public.gp_collection_queue_evidence e
  where e.import_id=any(p_import_ids) and (p_after is null or e.id>p_after) order by e.id limit 4000
 )
 select jsonb_build_object('rows',coalesce(jsonb_agg(to_jsonb(p) order by p.id),'[]'::jsonb),
 'next',case when count(*)=4000 then max(id)::text end) from page p;
$$;
revoke all on function public.gp_collection_queue_evidence_page(uuid[],bigint) from public,anon,authenticated;
grant execute on function public.gp_collection_queue_evidence_page(uuid[],bigint) to authenticated;
notify pgrst,'reload schema';
