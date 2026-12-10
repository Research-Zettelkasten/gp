-- Each aging snapshot is evaluated on its report date, including historical uploads.
create or replace function private.gp_qbo_overdue_on_insert()
returns trigger language plpgsql set search_path='' as $$
declare as_of date;
begin
 if new.open_balance <= 0 then new.days_past_due := 0;
 elsif new.due_date is not null then
  select i.report_as_of into as_of from public.collection_imports i where i.id=new.import_id;
  if as_of is not null then new.days_past_due := greatest(0,as_of-new.due_date); end if;
 end if;
 return new;
end$$;
revoke all on function private.gp_qbo_overdue_on_insert() from public,anon,authenticated;
create trigger gp_qbo_overdue_on_insert before insert on public.collection_source_rows
 for each row when (new.source='qbo' and new.transaction_type='invoice') execute function private.gp_qbo_overdue_on_insert();

with corrected as (
 select r.id, case when r.open_balance<=0 then 0 else greatest(0,i.report_as_of-r.due_date) end as days
 from public.collection_source_rows r join public.collection_imports i on i.id=r.import_id
 where r.source='qbo' and r.transaction_type='invoice' and i.status='complete'
 and (r.open_balance<=0 or (i.report_as_of is not null and r.due_date is not null))
)
update public.collection_source_rows r set days_past_due=c.days
from corrected c where r.id=c.id and r.days_past_due is distinct from c.days;

update public.collection_cases c set qbo_days_past_due=r.days_past_due
from public.collection_source_rows r
where r.import_id=c.qbo_import_id and r.case_key=c.case_key and r.transaction_type='invoice'
 and r.days_past_due is not null and c.qbo_days_past_due is distinct from r.days_past_due;
