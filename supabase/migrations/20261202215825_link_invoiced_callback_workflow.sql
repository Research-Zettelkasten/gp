-- Recheck the candidate at decision time and keep its document on the existing callback.
create function private.gp_acquire_invoiced_quote(p_quote bigint,p_document text,p_day date,p_total numeric)
returns void language plpgsql security definer set search_path='' as $$
declare q public.outstanding_quotes%rowtype; candidate jsonb; staff text; receipt jsonb; report record; decision record; selected_id text;
begin
 if auth.uid() is null or not private.gp_has_permission('quotes') then raise exception 'Quote Callback permission required'; end if;
 select * into q from public.outstanding_quotes where quote_number=p_quote for update;
 if not found then raise exception 'Quote unavailable'; end if;
 if q.status='acquired' and q.call_data->'invoice_match'->>'document'=p_document
 and (q.call_data->'invoice_match'->>'invoice_date')::date=p_day and (q.call_data->'invoice_match'->>'invoice_total')::numeric=p_total then return; end if;
 if q.status not in ('open','follow_up') then raise exception 'The callback has changed. Refresh the board before updating it.'; end if;
 select c into candidate from private.gp_callback_board_matches(array[p_quote]) m cross join lateral jsonb_array_elements(m.candidates) c
 where c->>'document'=p_document and (c->>'invoice_date')::date=p_day and (c->>'invoice_total')::numeric=p_total;
 if candidate is null then raise exception 'The invoice evidence changed. Review the current candidates.'; end if;
 select employee_name into staff from public.app_users where auth_user_id=auth.uid() and active and archived_at is null;
 if staff is null then raise exception 'Active staff account required'; end if;
 receipt:=candidate||jsonb_build_object('confirmed_by',auth.uid(),'confirmed_at',now(),'employee',staff);
 -- If the same Mainstreet quote and selected invoice appear in the latest review, carry the decision there too.
 for report in select i.id,i.details from public.gp_report_review_items i
 where i.batch_id=(select b.id from public.gp_report_batches b where b.published_at is not null order by b.as_of desc,b.published_at desc limit 1)
 and i.section='jobs' and i.origin='Mainstreet quote' and i.doc=p_quote::text
 and i.doc_date=private.gp_quote_report_day(q.quote_date) and i.original=q.total
 and upper(btrim(i.customer))=upper(btrim(q.customer_name)) for update of i
 loop
  select case when count(*)=1 then min(c->>'id') end into selected_id from jsonb_array_elements(report.details->'candidates') c
   where upper(c->>'doc')=upper(p_document) and c->>'date'=p_day::text and
    ((lower(c->>'source')='mainstreet invoice' and candidate->>'report_sources' like '%MAINSTREET%')
     or (lower(c->>'source') like 'qbo%invoice%' and candidate->>'report_sources' like '%QBO%'));
  if selected_id is not null then
   select * into decision from public.gp_report_decisions where item_id=report.id order by revision desc limit 1;
   if decision.outcome='dismissed' or (decision.outcome='verified' and decision.candidate is distinct from selected_id)
   then raise exception 'Job Match Review has a conflicting decision. Reopen that finding first.'; end if;
   if decision.outcome is distinct from 'verified' then
    perform private.gp_record_report_decision(report.id,coalesce(decision.revision,0),'verified','Invoice '||p_document||' confirmed in the callback board.',selected_id);
   end if;
  end if;
 end loop;
 update public.outstanding_quotes set status='acquired',call_data=coalesce(q.call_data,'{}'::jsonb)||
  jsonb_build_object('invoice_match',receipt,'job_already_acquired',true,'outcome','JOB_ALREADY_ACQUIRED','still_for_review','no',
   'expected_answer_date','','date_reviewed',current_date,'csr_stamp',staff)
 where quote_number=p_quote;
 insert into public.audit_logs(supervisor_name,action_type,details)
 values(staff,'QUOTE_ALREADY_ACQUIRED',format('Quote %s matched to %s invoice %s on %s. Total %s.',p_quote,candidate->>'report_sources',p_document,p_day,p_total));
end $$;
create function public.gp_acquire_invoiced_quote(p_quote bigint,p_document text,p_day date,p_total numeric)
returns void language sql security invoker set search_path='' as $$select private.gp_acquire_invoiced_quote(p_quote,p_document,p_day,p_total)$$;
revoke all on function private.gp_acquire_invoiced_quote(bigint,text,date,numeric),public.gp_acquire_invoiced_quote(bigint,text,date,numeric) from public,anon;
grant execute on function private.gp_acquire_invoiced_quote(bigint,text,date,numeric),public.gp_acquire_invoiced_quote(bigint,text,date,numeric) to authenticated;
notify pgrst,'reload schema';
