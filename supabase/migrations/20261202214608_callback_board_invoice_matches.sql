create function private.gp_quote_report_day(value text)
returns date language plpgsql immutable strict set search_path='' as $$
begin
 if value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return value::date; end if;
 if value ~ '^[0-9]{1,2}/[0-9]{1,2}/[0-9]{4}$' then
  return make_date(split_part(value,'/',3)::int,split_part(value,'/',1)::int,split_part(value,'/',2)::int);
 end if;
 return null;
exception when datetime_field_overflow or invalid_datetime_format then return null;
end $$;
revoke all on function private.gp_quote_report_day(text) from public,anon,authenticated;

create function private.gp_callback_board_matches(p_quotes bigint[])
returns table(quote_number bigint,candidates jsonb)
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not private.gp_has_permission('quotes') then raise exception 'Quote Callback permission required'; end if;
 if cardinality(p_quotes)>100 then raise exception 'Check at most 100 quote numbers at once'; end if;
 return query
 with latest as materialized (
  select distinct on (i.source,i.report_kind) i.id,i.source,i.report_as_of
  from public.collection_imports i where i.status='complete' and i.source in ('mainstreet','qbo')
  and i.report_kind in ('open_invoices','invoice_verification','legacy')
  order by i.source,i.report_kind,i.report_as_of desc nulls last,i.completed_at desc,i.id desc
 ), quotes as materialized (
  select q.quote_number,q.total,private.gp_quote_report_day(q.quote_date) as day,
   lower(regexp_replace(btrim(q.customer_name),'[[:space:]]+',' ','g')) as name,
   private.gp_reversed_report_name(q.customer_name) as reversed,least(10,q.total*0.02) as tolerance
  from public.outstanding_quotes q where q.quote_number=any(p_quotes) and q.total>0 and btrim(q.customer_name)<>''
 )
 select q.quote_number,m.candidates from quotes q cross join lateral (
  select jsonb_agg(to_jsonb(h) order by h.difference,h.invoice_date,h.document,h.invoice_total) as candidates from (
   select r.invoice_number as document,r.transaction_date as invoice_date,r.original_amount as invoice_total,
    abs(r.original_amount-q.total) as difference,string_agg(distinct upper(i.source),', ' order by upper(i.source)) as report_sources,
    max(i.report_as_of) as report_as_of
   from latest i join public.collection_source_rows r on r.import_id=i.id
   where r.transaction_type='invoice' and r.invoice_number ~* '^(INV)?[0-9]+$'
    and r.original_amount>0 and r.original_amount between q.total-q.tolerance and q.total+q.tolerance
    and r.transaction_date between q.day and q.day+30 and (
     lower(regexp_replace(btrim(r.customer_name),'[[:space:]]+',' ','g'))=q.name or
     (i.source='qbo' and (lower(regexp_replace(btrim(r.customer_name),'[[:space:]]+',' ','g'))=q.reversed
      or private.gp_reversed_report_name(r.customer_name)=q.name)))
   group by r.invoice_number,r.transaction_date,r.original_amount
   order by difference,invoice_date,document,invoice_total limit 15
  ) h
 ) m where m.candidates is not null;
end $$;
create function public.gp_callback_board_matches(p_quotes bigint[])
returns table(quote_number bigint,candidates jsonb)
language sql stable security invoker set search_path='' as $$select * from private.gp_callback_board_matches(p_quotes)$$;
revoke all on function private.gp_callback_board_matches(bigint[]),public.gp_callback_board_matches(bigint[]) from public,anon;
grant execute on function private.gp_callback_board_matches(bigint[]),public.gp_callback_board_matches(bigint[]) to authenticated;
notify pgrst,'reload schema';
