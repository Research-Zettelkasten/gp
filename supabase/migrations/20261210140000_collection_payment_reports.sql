-- Payment evidence is kept apart from accounting snapshots and collection case balances.
create table public.collection_payment_reports (
 id uuid primary key default gen_random_uuid(),
 file_name text not null check(length(trim(file_name)) between 1 and 200),
 file_sha256 text not null unique check(file_sha256 ~ '^[a-f0-9]{64}$'),
 saved_at timestamptz not null default now(),
 imported_by uuid default auth.uid(),
 details jsonb not null check(jsonb_typeof(details)='array' and jsonb_array_length(details) between 1 and 20000)
);
alter table public.collection_payment_reports enable row level security;
revoke all on public.collection_payment_reports from public,anon,authenticated;
grant select on public.collection_payment_reports to authenticated;
grant insert(file_name,file_sha256,details) on public.collection_payment_reports to authenticated;
create policy collections_payment_read on public.collection_payment_reports for select to authenticated
 using ((select private.gp_has_permission('collections')) or (select private.gp_is_admin()));
create policy collections_payment_upload on public.collection_payment_reports for insert to authenticated
 with check ((select private.gp_is_admin()) and imported_by=(select auth.uid()));
