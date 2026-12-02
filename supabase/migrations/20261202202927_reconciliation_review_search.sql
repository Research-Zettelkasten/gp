create or replace view public.gp_report_queue with (security_invoker=true) as
 select i.*,coalesce(d.revision,0) as revision,coalesce(d.outcome,'pending') as outcome,
 lower(i.customer||' '||i.doc||' '||coalesce(i.details->>'Quest customer ID','')) as lookup_text
 from public.gp_report_review_items i
 left join lateral (select revision,outcome from public.gp_report_decisions d where d.item_id=i.id order by revision desc limit 1) d on true;
notify pgrst,'reload schema';
