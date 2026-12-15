create table public.gp_glassquest_profile_accounts (
  account text primary key,
  customer_id uuid not null references public.gp_customers(id),
  basis text not null
);
create index gp_glassquest_profile_customer on public.gp_glassquest_profile_accounts(customer_id);
alter table public.gp_glassquest_profile_accounts enable row level security;
revoke all on public.gp_glassquest_profile_accounts from public,anon,authenticated;
grant select on public.gp_glassquest_profile_accounts to authenticated;
create policy gp_glassquest_profile_read on public.gp_glassquest_profile_accounts for select to authenticated
  using ((select private.gp_has_permission('collections')));

-- Extend the installed timeline in place, retaining the workspace's existing event sources and grants.
do $migration$
declare previous text;
begin
 select rtrim(pg_get_viewdef('public.gp_customer_timeline'::regclass), E'; \n\t') into previous;
 execute 'create or replace view public.gp_customer_timeline with (security_invoker=true) as ' || previous || $branch$
 union all
 select 'quest-worksheet:'||r.source_hash||':'||r.source_row, l.customer_id, 'glassquest',
   case when r.source_kind in ('Payment list','Invoice listing','Quote listing','Work order listing') then 'source_activity' else 'report' end,
   concat_ws(' · ',r.activity,r.doc),
   concat_ws(' · ',r.source_kind,case when r.amount is not null then 'Amount $'||round(r.amount,2) end,
      case when r.balance is not null then 'Balance $'||round(r.balance,2) end,r.source_file||' row '||r.source_row),
   jsonb_build_object('GlassQuest account',r.account,'Printed customer',r.customer,'Identity evidence',r.identity_basis,
      'Worksheet row',r.source_row,'Source fields',r.detail), null::uuid,null::text,
   (r.record_date::timestamp at time zone 'America/New_York'),r.doc,null::text
 from public.gp_glassquest_profile_accounts l join public.gp_glassquest_records r on r.account=l.account
 $branch$;
end $migration$;
notify pgrst,'reload schema';
