create table public.gp_job_files (
 id bigint generated always as identity primary key, kind text not null check(kind in ('active','sold','order','quote')),
 digest text not null, file_name text not null, report_day date not null, expected integer not null check(expected>0),
 uploaded_by uuid not null, completed_at timestamptz, unique(kind,digest,report_day)
);
create table public.gp_job_docs (
 file_id bigint references public.gp_job_files(id) not null, ordinal integer not null,
 doc text not null check(btrim(doc)<>''), customer text not null check(btrim(customer)<>''),
 day date not null, total numeric, store text not null default '', reference text not null default '',
 parts jsonb not null check(jsonb_typeof(parts)='array'), primary key(file_id,ordinal),
 unique(file_id,store,doc,customer,day)
);
alter table public.gp_job_files enable row level security;
alter table public.gp_job_docs enable row level security;
revoke all on public.gp_job_files,public.gp_job_docs from public,anon,authenticated;
grant select on public.gp_job_files,public.gp_job_docs to authenticated;
create policy job_files_read on public.gp_job_files for select to authenticated using
 (completed_at is not null and (select private.gp_has_permission('quotes')));
create policy job_docs_read on public.gp_job_docs for select to authenticated using
 (exists(select 1 from public.gp_job_files f where f.id=file_id));
create view public.gp_job_catalog with (security_invoker=true) as
 select distinct on (family,store,doc,upper(customer),day) * from (
 select d.*,f.kind,f.file_name,f.report_day,f.completed_at,
 case when f.kind in ('active','sold') then 'invoice' else f.kind end family
 from public.gp_job_docs d join public.gp_job_files f on f.id=d.file_id where f.completed_at is not null
 ) u order by family,store,doc,upper(customer),day,report_day desc,(kind='sold') desc,completed_at desc,file_id desc;
revoke all on public.gp_job_catalog from public,anon,authenticated;
grant select on public.gp_job_catalog to authenticated;

-- A file becomes visible only after all its document rows have been accepted. Offsets make retries safe.
create function private.gp_import_job_evidence(p_kind text,p_hash text,p_name text,p_day date,p_expected integer,p_offset integer,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare f public.gp_job_files%rowtype; n integer; saved integer;
begin
 if auth.uid() is null or not private.gp_is_admin() then raise exception 'Administrator permission required'; end if;
 if p_kind not in ('active','sold','quote','order') or p_hash !~ '^[0-9a-f]{64}$'
 or length(btrim(p_name)) not between 1 and 260 or p_day is null or p_day>(now() at time zone 'America/New_York')::date
 or p_expected not between 1 and 1000000 or jsonb_typeof(p_rows) is distinct from 'array'
 then raise exception 'Invalid file details'; end if;
 n:=jsonb_array_length(p_rows);
 if n not between 1 and 200 or p_offset<0 or p_offset+n>p_expected then raise exception 'Invalid import range'; end if;
 insert into public.gp_job_files(kind,digest,file_name,report_day,expected,uploaded_by)
 values(p_kind,p_hash,p_name,p_day,p_expected,auth.uid()) on conflict(kind,digest,report_day) do nothing;
 select * into strict f from public.gp_job_files where kind=p_kind and digest=p_hash and report_day=p_day for update;
 if f.expected<>p_expected then raise exception 'Import document count changed'; end if;
 if f.completed_at is not null then return jsonb_build_object('complete',true,'already_imported',true); end if;
 insert into public.gp_job_docs(file_id,ordinal,doc,customer,day,total,store,reference,parts)
 select f.id,p_offset+j.i,x.doc,x.customer,x.day::date,x.total,coalesce(x.store,''),coalesce(x.reference,''),x.parts
 from jsonb_array_elements(p_rows) with ordinality j(v,i)
 cross join lateral jsonb_to_record(j.v) as x(doc text,customer text,day text,total numeric,store text,reference text,parts jsonb)
 on conflict(file_id,ordinal) do nothing;
 select count(*) into saved from public.gp_job_docs where file_id=f.id;
 if saved=f.expected then update public.gp_job_files set completed_at=now() where id=f.id; end if;
 return jsonb_build_object('complete',saved=f.expected,'saved',saved);
end $$;
create function public.gp_import_job_evidence(p_kind text,p_hash text,p_name text,p_day date,p_expected integer,p_offset integer,p_rows jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select private.gp_import_job_evidence(p_kind,p_hash,p_name,p_day,p_expected,p_offset,p_rows)
$$;
revoke all on function private.gp_import_job_evidence(text,text,text,date,integer,integer,jsonb),public.gp_import_job_evidence(text,text,text,date,integer,integer,jsonb) from public,anon;
grant execute on function private.gp_import_job_evidence(text,text,text,date,integer,integer,jsonb),public.gp_import_job_evidence(text,text,text,date,integer,integer,jsonb) to authenticated;

create or replace function private.gp_callback_board_matches(p_quotes bigint[])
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
 ), uploaded as materialized (
  select doc,day,total,kind,report_day,lower(regexp_replace(btrim(customer),'[[:space:]]+',' ','g')) name
  from public.gp_job_catalog where family='invoice'
 ), quotes as materialized (
  select q.quote_number,q.total,private.gp_quote_report_day(q.quote_date) as day,
   lower(regexp_replace(btrim(q.customer_name),'[[:space:]]+',' ','g')) as name,
   private.gp_reversed_report_name(q.customer_name) as reversed,least(10,q.total*0.02) as tolerance
  from public.outstanding_quotes q where q.quote_number=any(p_quotes) and q.total>0 and btrim(q.customer_name)<>''
 )
 select q.quote_number,m.candidates from quotes q cross join lateral (
  select jsonb_agg(to_jsonb(h) order by h.difference,h.invoice_date,h.document,h.invoice_total) as candidates from (
   select r.invoice_number as document,r.transaction_date as invoice_date,r.original_amount as invoice_total,
    abs(r.original_amount-q.total) as difference,string_agg(distinct r.source_label,', ' order by r.source_label) as report_sources,
    max(r.report_as_of) as report_as_of
   from (
    select s.invoice_number,s.transaction_date,s.original_amount,upper(i.source) as source_label,i.report_as_of
    from latest i join public.collection_source_rows s on s.import_id=i.id
    where s.transaction_type='invoice' and s.invoice_number ~* '^(INV)?[0-9]+$' and s.original_amount>0
     and s.original_amount between q.total-q.tolerance and q.total+q.tolerance and s.transaction_date between q.day and q.day+30
     and (lower(regexp_replace(btrim(s.customer_name),'[[:space:]]+',' ','g'))=q.name or (i.source='qbo' and
      (lower(regexp_replace(btrim(s.customer_name),'[[:space:]]+',' ','g'))=q.reversed or private.gp_reversed_report_name(s.customer_name)=q.name)))
    union all
    select j.doc,j.day,j.total,upper(j.kind)||' INVOICE',j.report_day from uploaded j
    where j.name=q.name and j.day between q.day and q.day+30 and j.total>0 and j.total between q.total-q.tolerance and q.total+q.tolerance
   ) r group by r.invoice_number,r.transaction_date,r.original_amount
   order by difference,invoice_date,document,invoice_total limit 15
  ) h
 ) m where m.candidates is not null;
end $$;

notify pgrst,'reload schema';
