-- Manual dispositions apply only to this GLASSPRO invoice and keep the original accounting evidence.
alter table public.collection_cases add column manual_clear_reason text
 check (manual_clear_reason in ('paid','deleted','voided'));

create function private.gp_clear_disposition_on_reopen() returns trigger
language plpgsql set search_path='' as $$
begin
 new.manual_clear_reason:=null;
 new.cleared_at:=null;
 new.cleared_report_as_of:=null;
 return new;
end $$;
revoke all on function private.gp_clear_disposition_on_reopen() from public,anon,authenticated;
create trigger gp_clear_disposition_on_reopen before update of status on public.collection_cases
 for each row when (old.manual_clear_reason is not null and new.status<>'reconciled')
 execute function private.gp_clear_disposition_on_reopen();

create function public.gp_clear_collection_from_queue(p_case_id uuid,p_reason text,p_note text,
 p_remittance text default null,p_qbo_reference text default null)
returns void language plpgsql security definer set search_path='' as $$
declare
 c public.collection_cases%rowtype;
 ms record;
 evidence jsonb;
 actor uuid:=auth.uid();
begin
 if actor is null or not private.gp_has_permission('collections') then raise exception 'Collections permission required'; end if;
 if p_reason is null or p_reason not in ('paid','deleted','voided') then raise exception 'Choose Paid, Deleted or Voided'; end if;
 if length(coalesce(p_note,''))>2000 then raise exception 'Use a note of 2,000 characters or fewer'; end if;
 perform pg_advisory_xact_lock(hashtextextended('gp-collections-import',0));
 select * into c from public.collection_cases where id=p_case_id for update;
 if not found then raise exception 'Collection case not found'; end if;
 if c.legacy_linked_to is not null then raise exception 'Open the linked collection invoice'; end if;
 if c.status='reconciled' then
  if c.manual_clear_reason=p_reason then return; end if;
  raise exception 'Already archived. Reopen this case to change its clearance.';
 end if;
 evidence:=jsonb_build_object('event','manual_queue_clearance','reason',p_reason,'previous_status',c.status,
  'mainstreet_balance',c.mainstreet_balance,'qbo_balance',c.qbo_balance,
  'mainstreet_import_id',c.mainstreet_import_id,'qbo_import_id',c.qbo_import_id);
 if p_reason='paid' then
  select s.open_balance,s.raw->>'edi_status' as edi_status into ms
  from public.collection_source_rows s join public.collection_imports i on i.id=s.import_id
  where private.gp_same_customer_invoice(s,c) and s.source='mainstreet' and s.transaction_type='invoice' and i.status='complete'
  order by coalesce(i.report_as_of,i.completed_at::date) desc,i.completed_at desc,i.id desc,s.id desc limit 1;
  if coalesce(ms.open_balance,c.mainstreet_balance,0)>0 and upper(btrim(coalesce(ms.edi_status,c.edi_status,'')))='PAID' then
   if length(btrim(coalesce(p_remittance,''))) not between 1 and 200 or length(btrim(coalesce(p_qbo_reference,''))) not between 1 and 200 then
    raise exception 'Enter the verified insurer remittance and matching QBO posting references';
   end if;
   evidence:=evidence||jsonb_build_object('insurance_remittance',btrim(p_remittance),'qbo_posting_reference',btrim(p_qbo_reference));
  end if;
 end if;
 insert into public.collection_actions(case_id,action_type,note,details,recorded_by)
 values(c.id,'research',concat('Cleared from collection queue as ',p_reason,'.',case when btrim(coalesce(p_note,''))<>'' then ' '||btrim(p_note) end),evidence,actor);
 update public.collection_cases set manual_clear_reason=p_reason,status='reconciled',resolved_at=now(),cleared_at=now(),
  cleared_report_as_of=(now() at time zone 'America/New_York')::date,cleared_import_id=null,next_follow_up=null,last_activity_at=now(),updated_at=now()
 where id=c.id;
end $$;
revoke all on function public.gp_clear_collection_from_queue(uuid,text,text,text,text) from public,anon;
grant execute on function public.gp_clear_collection_from_queue(uuid,text,text,text,text) to authenticated;
notify pgrst,'reload schema';
