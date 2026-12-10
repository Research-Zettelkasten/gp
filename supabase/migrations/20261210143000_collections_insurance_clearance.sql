create or replace function private.gp_clear_collection_with_remittance(p_case_id uuid,p_note text,p_remittance text,p_qbo_reference text)
returns void language plpgsql security definer set search_path='' as $$
declare c public.collection_cases%rowtype;r record;ms record;insurance boolean;begin
 if not private.gp_has_permission('collections') then raise exception 'Collections permission required';end if;
 if length(btrim(coalesce(p_note,''))) not between 4 and 8000 then raise exception 'Explain the verified clearance';end if;
 perform pg_advisory_xact_lock(hashtextextended('gp-collections-import',0));
 select * into c from public.collection_cases where id=p_case_id for update;
 if not found or c.legacy_unmatched or c.legacy_linked_to is not null then raise exception 'Match the customer before clearing this case';end if;
 if c.status='reconciled' then raise exception 'This case is already archived';end if;
 if (c.needs_mainstreet_update and c.mainstreet_confirmed_at is null) or (c.needs_qbo_update and c.qbo_confirmed_at is null) then raise exception 'Confirm pending accounting corrections before archiving';end if;
 select s.*,i.report_as_of,i.completed_at,i.report_kind into r from public.collection_source_rows s join public.collection_imports i on i.id=s.import_id
 where private.gp_same_customer_invoice(s,c) and s.source='qbo' and s.transaction_type='invoice' and i.status='complete'
 order by coalesce(i.report_as_of,i.completed_at::date) desc,i.completed_at desc,i.id desc limit 1;
 if not found or r.report_kind<>'invoice_verification' or r.open_balance<>0 or r.raw->>'balance_present' is distinct from 'true' or r.report_as_of is null or r.report_as_of<coalesce(c.invoice_date,r.report_as_of) then raise exception 'Newest invoice evidence does not verify a zero QBO balance';end if;
 if exists(select 1 from public.collection_imports i where i.id=c.glassquest_import_id and i.report_as_of>r.report_as_of) then raise exception 'Verification predates the GlassQuest baseline';end if;
 if exists(select 1 from public.collection_source_rows s join public.collection_imports i on i.id=s.import_id where private.gp_same_customer_invoice(s,c) and s.transaction_type='invoice' and s.source='mainstreet' and s.open_balance>0 and i.status='complete' and (coalesce(i.report_as_of,i.completed_at::date),i.completed_at,i.id)>(r.report_as_of,r.completed_at,r.import_id)) then raise exception 'Newer Mainstreet evidence still shows a balance; investigate first';end if;
 select s.open_balance,s.raw->>'edi_status' as edi_status into ms
 from public.collection_source_rows s join public.collection_imports i on i.id=s.import_id
 where private.gp_same_customer_invoice(s,c) and s.source='mainstreet' and s.transaction_type='invoice' and i.status='complete'
 order by coalesce(i.report_as_of,i.completed_at::date) desc,i.completed_at desc,i.id desc,s.id desc limit 1;
 insurance:=coalesce(ms.open_balance,c.mainstreet_balance,0)>0 and upper(btrim(coalesce(ms.edi_status,c.edi_status,'')))='PAID';
 if insurance and (length(btrim(coalesce(p_remittance,''))) not between 1 and 200
                or length(btrim(coalesce(p_qbo_reference,''))) not between 1 and 200) then
   raise exception 'Verify the insurer remittance and enter its reference and the matching QBO posting reference before archiving';
 end if;
 insert into public.collection_actions(case_id,action_type,note,details,recorded_by) values(c.id,'research',btrim(p_note),jsonb_build_object('event','verified_clearance','evidence_import_id',r.import_id,'evidence_row_id',r.id,'report_as_of',r.report_as_of,'previous_status',c.status,'meaning','Zero remaining balance; may include payment, credit, or write-off') || (case when insurance then jsonb_build_object('insurance_remittance',btrim(p_remittance),'qbo_posting_reference',btrim(p_qbo_reference)) else '{}'::jsonb end),auth.uid());
 update public.collection_cases set status='reconciled',resolved_at=now(),cleared_at=now(),cleared_report_as_of=r.report_as_of,cleared_import_id=r.import_id,next_follow_up=null,last_activity_at=now(),updated_at=now() where id=c.id;
end$$;
revoke all on function private.gp_clear_collection_with_remittance(uuid,text,text,text) from public,anon,authenticated;

-- Existing clients and automatic reconciliation cannot attest to insurance remittance.
create or replace function public.gp_collections_clear_verified(p_case_id uuid,p_note text)
returns void language sql security definer set search_path='' as $$
 select private.gp_clear_collection_with_remittance(p_case_id,p_note,null,null);
$$;

create or replace function public.gp_collections_clear_insurance(p_case_id uuid,p_note text,p_remittance text,p_qbo_reference text)
returns void language sql security definer set search_path='' as $$
 select private.gp_clear_collection_with_remittance(p_case_id,p_note,p_remittance,p_qbo_reference);
$$;
revoke all on function public.gp_collections_clear_insurance(uuid,text,text,text) from public,anon;
grant execute on function public.gp_collections_clear_insurance(uuid,text,text,text) to authenticated;
notify pgrst,'reload schema';
