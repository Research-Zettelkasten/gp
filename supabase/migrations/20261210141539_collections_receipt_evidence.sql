alter table public.collection_payment_reports add column source text not null default 'mainstreet'
 check(source in ('mainstreet','qbo'));
grant insert(source) on public.collection_payment_reports to authenticated;
