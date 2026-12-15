-- The live report detail already renders arrays of source references. Keep all decisions on their original items.
create function private.gp_glassquest_invoice_evidence(p_doc text,p_account text)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_strip_nulls(jsonb_build_object(
   'GlassQuest worksheet evidence',jsonb_agg(concat_ws(' · ',r.record_date,r.activity,
      case when r.amount is not null then 'Amount $'||round(r.amount,2) end,
      case when r.balance is not null then 'Balance $'||round(r.balance,2) end,
      r.source_file||' row '||r.source_row) order by r.record_date,r.source_kind,r.source_row)
      filter(where r.account=p_account),
   'Document matches requiring customer verification',jsonb_agg(r.source_file||' row '||r.source_row||' · '||r.activity
      order by r.source_file,r.source_row) filter(where r.account is null)))
 from public.gp_glassquest_records r where r.doc=p_doc and (r.account=p_account or r.account is null)
$$;
revoke all on function private.gp_glassquest_invoice_evidence(text,text) from public,anon,authenticated;
grant execute on function private.gp_glassquest_invoice_evidence(text,text) to authenticated,service_role;

do $migration$
declare previous text; projection text;
begin
 select rtrim(pg_get_viewdef('public.gp_report_queue'::regclass), E'; \n\t') into previous;
 select string_agg(case when attname='details' then $field$
   case when q.section in ('history','ar') and q.details ? 'Quest customer ID' then
    q.details||private.gp_glassquest_invoice_evidence(q.doc,q.details->>'Quest customer ID') else q.details end as details
  $field$ else 'q.'||quote_ident(attname) end,', ' order by attnum) into projection
 from pg_attribute where attrelid='public.gp_report_queue'::regclass and attnum>0 and not attisdropped;
 execute 'create or replace view public.gp_report_queue with (security_invoker=true) as select '||projection||' from ('||previous||') q';
end $migration$;
notify pgrst,'reload schema';
