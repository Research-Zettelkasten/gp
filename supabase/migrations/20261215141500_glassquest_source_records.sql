-- Immutable observations from the original workbooks. Each payment may have several observations.
create table public.gp_glassquest_records (
  source_hash text not null check (source_hash ~ '^[0-9a-f]{64}$'),
  source_row integer not null check (source_row > 0),
  source_file text not null,
  source_kind text not null,
  activity text not null,
  record_date date,
  account text,
  customer text,
  doc text,
  amount numeric,
  balance numeric,
  identity_basis text not null,
  detail jsonb not null,
  primary key (source_hash,source_row)
);
alter table public.gp_glassquest_records enable row level security;
revoke all on public.gp_glassquest_records from public,anon,authenticated;
grant select on public.gp_glassquest_records to authenticated;
create policy gp_glassquest_collections_read on public.gp_glassquest_records for select to authenticated
  using ((select private.gp_has_permission('collections')));
create index gp_glassquest_doc on public.gp_glassquest_records(doc,record_date desc,source_hash,source_row);
create index gp_glassquest_account on public.gp_glassquest_records(account,record_date desc,source_hash,source_row);
create index gp_glassquest_customer on public.gp_glassquest_records(customer,record_date desc,source_hash,source_row);
notify pgrst,'reload schema';
