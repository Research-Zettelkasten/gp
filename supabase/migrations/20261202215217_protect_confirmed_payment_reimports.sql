-- Keep the settlement date independent of future snapshot imports.
alter table public.collection_cases add column confirmed_payment_as_of date;
create function private.gp_stamp_confirmed_payment() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 update public.collection_cases c set confirmed_payment_as_of=i.report_as_of
 from public.collection_imports i where c.id=new.case_id and i.id=new.evidence_import_id;
 return new;
end $$;
revoke all on function private.gp_stamp_confirmed_payment() from public,anon,authenticated;
create trigger gp_stamp_confirmed_payment after insert on public.gp_report_payment_receipts
 for each row execute function private.gp_stamp_confirmed_payment();
CREATE OR REPLACE FUNCTION private.gp_reconcile_collection_import(p_import_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare i public.collection_imports%rowtype;c public.collection_cases%rowtype;r record;reason text;
 archived integer:=0;reopened integer:=0;reviewed integer:=0;issues jsonb:='[]'::jsonb;actor uuid;
begin
 select * into i from public.collection_imports where id=p_import_id;
 if not found or i.status<>'complete' or i.source<>'qbo' then return jsonb_build_object('archived',0,'reopened',0,'review',0);end if;
 actor:=coalesce(auth.uid(),i.imported_by);
 perform pg_advisory_xact_lock(hashtextextended('gp-collections-import',0));
 -- Newer positive evidence restores the case without discarding its prior clearance.
 for c in select x.* from public.collection_cases x where x.status='reconciled' and x.cleared_import_id is not null and x.legacy_linked_to is null
  and (x.confirmed_payment_as_of is null or
       (i.report_kind='invoice_verification' and i.report_as_of>greatest(x.confirmed_payment_as_of,x.cleared_report_as_of)))
  and exists(select 1 from public.collection_source_rows s join public.collection_imports old on old.id=x.cleared_import_id where s.import_id=i.id and s.transaction_type='invoice' and s.open_balance>0 and private.gp_same_customer_invoice(s,x) and (i.report_as_of,i.completed_at,i.id)>(old.report_as_of,old.completed_at,old.id))
 loop
  update public.collection_cases set status='open',resolved_at=null,last_activity_at=now(),updated_at=now() where id=c.id;
  insert into public.collection_actions(case_id,action_type,note,details,recorded_by) values(c.id,'research','Automatically reopened: a newer QBO invoice report shows a positive remaining balance.',jsonb_build_object('event','automatic_reopen','evidence_import_id',i.id,'previous_clearance_import_id',c.cleared_import_id),actor);
  reopened:=reopened+1;
 end loop;
 if i.report_kind='invoice_verification' and private.gp_is_admin() then
  for c in select x.* from public.collection_cases x where x.status<>'reconciled' and x.legacy_linked_to is null and not x.legacy_unmatched
    and exists(select 1 from public.collection_source_rows s where s.import_id=i.id and s.transaction_type='invoice' and s.open_balance=0 and s.raw->>'balance_present'='true' and private.gp_same_customer_invoice(s,x))
  loop
   reason:=null;
   if c.status='disputed' then reason:='Disputed invoice needs collector review';
   elsif c.customer_id is null and exists(select 1 from public.gp_customers x where x.normalized_name=private.gp_customer_norm(c.customer_name) and not x.archived) then reason:='Customer identity needs review';
   elsif exists(select 1 from public.collection_actions a where a.case_id=c.id and a.action_type='reopen' and a.created_at>i.completed_at) then reason:='Case was manually reopened after this report; upload newer evidence';
   elsif not exists(select 1 from public.collection_source_rows s where s.import_id=i.id and s.transaction_type='invoice' and private.gp_same_customer_invoice(s,c) and s.transaction_date=c.invoice_date) then reason:='Invoice date differs; verify invoice identity';
   elsif exists(
    select 1 from public.collection_source_rows historical
    where historical.transaction_type='invoice' and historical.source in ('mainstreet','glassquest') and historical.original_amount>0
     and (historical.case_key=c.case_key or historical.case_key=c.glassquest_case_key)
     and historical.import_id in (c.mainstreet_import_id,c.glassquest_import_id)
     and not exists(select 1 from public.collection_source_rows s where s.import_id=i.id and s.transaction_type='invoice' and private.gp_same_customer_invoice(s,c) and abs(s.original_amount-historical.original_amount)<0.01)
   ) then reason:='Original invoice amounts differ between sources; verify identity';end if;
   if reason is null then
    begin
     perform public.gp_collections_clear_verified(c.id,'Automatically archived after the newest matched QBO invoice verification report confirmed zero remaining balance. See imported evidence for payment, credit or write-off details.');
     update public.collection_actions set details=details||jsonb_build_object('mode','automatic') where id=(select max(a.id) from public.collection_actions a where a.case_id=c.id and a.details->>'event'='verified_clearance');
     archived:=archived+1;
    exception when others then reason:=sqlerrm;
    end;
   end if;
   if reason is not null then reviewed:=reviewed+1;if jsonb_array_length(issues)<200 then issues:=issues||jsonb_build_array(jsonb_build_object('case_id',c.id,'invoice',c.invoice_number,'reason',reason));end if;end if;
  end loop;
 end if;
 insert into public.gp_collection_reconciliation_runs(import_id,archived_count,reopened_count,review_count,review_details,recorded_by) values(i.id,archived,reopened,reviewed,issues,actor);
 update public.collection_imports set auto_archived_count=(select count(*) from public.collection_actions a where a.details->>'event'='verified_clearance' and a.details->>'mode'='automatic' and a.details->>'evidence_import_id'=i.id::text),auto_reopened_count=(select count(*) from public.collection_actions a where a.details->>'event'='automatic_reopen' and a.details->>'evidence_import_id'=i.id::text),auto_review_count=reviewed where id=i.id;
 return jsonb_build_object('archived',archived,'reopened',reopened,'review',reviewed,'details',issues);
end$function$;
notify pgrst,'reload schema';
