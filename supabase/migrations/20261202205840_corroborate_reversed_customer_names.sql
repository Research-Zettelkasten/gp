-- Return a candidate name only for a single, explicitly comma-formatted personal name.
create function private.gp_reversed_report_name(p_name text) returns text
language sql immutable strict set search_path='' as $$
 with cleaned as (select upper(regexp_replace(btrim(p_name),'[[:space:]]+',' ','g')) as s)
 select case when s ~ '^[A-Z]+([ ''-][A-Z]+){0,2}, ?[A-Z]+([ ''-][A-Z]+){0,2}$'
 and s !~ '(^|[ ,])(INC|LLC|CO|CORP|DBA|TRUST|LTD|COMPANY|COUNTY|CITY|GLASS|SERVICES|JR|SR|III|II)([ ,]|$)'
 then lower(btrim(split_part(s,',',2))||' '||btrim(split_part(s,',',1))) end from cleaned
$$;
revoke all on function private.gp_reversed_report_name(text) from public,anon,authenticated;
grant execute on function private.gp_reversed_report_name(text) to authenticated,service_role;
create index gp_qbo_reversed_name_evidence on public.collection_source_rows
 (import_id,private.gp_reversed_report_name(customer_name),original_amount,transaction_date)
 where source='qbo' and transaction_type='invoice' and private.gp_reversed_report_name(customer_name) is not null;
create or replace function private.gp_callback_invoice_candidates(p_quote bigint)
returns table(document text,invoice_date date,report_sources text,report_as_of date)
language plpgsql stable security definer set search_path='' as $$
declare q public.outstanding_quotes%rowtype; day date; normalized text;
begin
 if auth.uid() is null or not private.gp_has_permission('quotes') then raise exception 'Quote Callback permission required';end if;
 select * into q from public.outstanding_quotes where quote_number=p_quote;
 if not found or q.total is null or q.total<=0 or nullif(btrim(q.customer_name),'') is null then return;end if;
 begin
  if q.quote_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then day:=q.quote_date::date;
  elsif q.quote_date ~ '^[0-9]{1,2}/[0-9]{1,2}/[0-9]{4}$' then day:=make_date(split_part(q.quote_date,'/',3)::integer,split_part(q.quote_date,'/',1)::integer,split_part(q.quote_date,'/',2)::integer);
  else return;end if;
 exception when datetime_field_overflow or invalid_datetime_format then return;end;
 normalized:=lower(regexp_replace(btrim(q.customer_name),'[[:space:]]+',' ','g'));
 return query with latest as (
  select distinct on (i.source,i.report_kind) i.id,i.source,i.report_as_of
  from public.collection_imports i where i.status='complete' and i.source in ('mainstreet','qbo')
  and i.report_kind in ('open_invoices','invoice_verification','legacy')
  order by i.source,i.report_kind,i.report_as_of desc nulls last,i.completed_at desc,i.id desc
 )
 select r.invoice_number,r.transaction_date,string_agg(distinct upper(i.source),', ' order by upper(i.source)),max(i.report_as_of)
 from latest i join public.collection_source_rows r on r.import_id=i.id
 where r.transaction_type='invoice' and r.invoice_number ~* '^(INV)?[0-9]+$' and r.original_amount=q.total
 and r.transaction_date between day and day+30 and (
  lower(regexp_replace(btrim(r.customer_name),'[[:space:]]+',' ','g'))=normalized
  or (i.source='qbo' and (
    private.gp_reversed_report_name(r.customer_name)=normalized
    or lower(regexp_replace(btrim(r.customer_name),'[[:space:]]+',' ','g'))=private.gp_reversed_report_name(q.customer_name)
  ))
 )
 group by r.invoice_number,r.transaction_date order by r.transaction_date,r.invoice_number limit 15;
end $$;

notify pgrst,'reload schema';
