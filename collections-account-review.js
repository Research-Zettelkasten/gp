/* Whole-account work shares the existing private note history with invoice review. */
window.GPAccountReview = (() => {
  const exact = name => String(name||'').trim().toUpperCase();
  function key(c) {
    if (!c || c.legacy_unmatched || c.legacy_linked_to || !exact(c.customer_name)) return null;
    return c.customer_id ? 'id:'+c.customer_id : 'name:'+exact(c.customer_name);
  }

  function create({state,db,refresh,onSaved,openInvoice,notify,currency,date,staffName,dayLabel,onOpen}) {
    const byId = id => document.getElementById(id);
    const dialog = byId('accountDialog');
    let selected=null, revision=null, reading=0, saving=false, retry=null;
    function node(tag,text){const n=document.createElement(tag);n.textContent=text;return n;}
    function accountButton(c,caption) {
      const b=node('button',caption||c.customer_name);
      b.type='button'; b.className='gp-col-button gp-col-button-quiet'; b.onclick=()=>open(c); return b;
    }
    function accountCases(c){const id=key(c);return state.cases.filter(x=>id&&key(x)===id);}
    function searchAccounts() {
      const term=exact(byId('accountSearch').value), area=byId('accountMatches');area.replaceChildren();
      if(!term)return;
      const found=new Map();
      for(const c of state.cases){const k=key(c);if(k&&exact(c.customer_name).includes(term)&&!found.has(k))found.set(k,c);}
      const matches=[...found.values()].sort((a,b)=>a.customer_name.localeCompare(b.customer_name));
      for(const c of matches.slice(0,25))area.append(accountButton(c));
      if(!matches.length)area.append(node('p','No matching customer accounts.'));
      if(matches.length>25)area.append(node('p','Refine the name to see more accounts.'));
    }
    function planLabel(r){
      return (r.owner_id?'Owner · '+staffName(r.owner_id):'Unassigned')+' · '+(r.follow_up_on?'Follow up '+dayLabel(r.follow_up_on):'No follow-up date');
    }
    function render() {
      const visible=['queue','reports'].includes(state.tab)&&!!state.profile;
      byId('accountWork').classList.toggle('hidden',!visible);
      if(!visible)return;
      const list=byId('accountWorkList');list.replaceChildren();
      const active=[...state.accountReviews.values()].filter(r=>r.in_review).sort((a,b)=>(a.follow_up_on||"9999").localeCompare(b.follow_up_on||"9999")||b.created_at.localeCompare(a.created_at));
      for(const r of active){
        const c=state.cases.find(x=>x.id===r.case_id);
        if(!c)continue;
        const line=node('div','');line.className='col-account-row';line.append(accountButton(c),node('strong',planLabel(r)),node('span',r.note));list.append(line);
      }
      if(!active.length)list.append(node('p','No accounts currently in review.'));
      if(!byId('accountPicker').hidden)searchAccounts();
    }
    function intentChanged(){
      const action=byId('accountIntent').value;
      byId('accountNoteStep').hidden=!action;byId('accountWorkNote').disabled=!action;
      byId('accountPlanFields').hidden=!['queue','plan'].includes(action);
      byId('accountWorkNote').required=action!=='plan';
      byId('accountEffect').textContent={plan:'Change the owner or next follow-up. An additional internal note is optional.',queue:'This adds one account to review and pauses individual invoice outreach.',complete:'This ends account-level handling. Eligible invoices return to the usual follow-up queue.',note:'The note is visible to staff across this customer’s invoices.'}[action]||'';
      byId('saveAccountWork').textContent={plan:'Save account plan',queue:'Save note & queue account',complete:'Save note & complete review',note:'Save internal note'}[action]||'Save';
    }
    async function readNotes(c){
      const members=accountCases(c),names=new Set(members.map(x=>exact(x.customer_name)));
      const ambiguous=new Set(state.cases.filter(x=>!x.legacy_linked_to&&key(x)!==key(c)).map(x=>exact(x.customer_name)));
      const legacyNames=[...new Set(members.filter(x=>!ambiguous.has(exact(x.customer_name))).map(x=>x.normalized_customer).filter(Boolean))];
      const query=()=>db().from('collection_account_notes').select('*');
      const queries=[];
      if(c.customer_id)queries.push(query().eq('customer_id',c.customer_id));
      if(legacyNames.length)queries.push(query().in('normalized_customer',legacyNames));
      const results=await Promise.all(queries.map(q=>q.order('created_at',{ascending:false}).order('id',{ascending:false}).limit(300)));
      const notes=new Map();
      for(const result of results){
        if(result.error)throw result.error;
        for(const n of result.data||[]){
          if((n.customer_id&&n.customer_id===c.customer_id)||(!n.customer_id&&names.has(exact(n.customer_name))&&!ambiguous.has(exact(n.customer_name))))notes.set(n.id,n);
        }
      }
      return [...notes.values()].sort((a,b)=>b.created_at.localeCompare(a.created_at)||Number(b.id)-Number(a.id)).slice(0,300);
    }
    async function history(c) {
      const version=++reading, host=byId('accountWorkHistory');host.textContent='Loading notes…';
      try {
        const notes=await readNotes(c);if(version!==reading)return;
        host.replaceChildren();
        for(const n of notes){const item=node('div','');item.className='col-history-entry';
          item.append(node('strong',n.subject||'Account note'),node('small',staffName(n.recorded_by)+' · '+date(n.created_at)),node('p',n.note));host.append(item);}
        if(!notes.length)host.textContent='No internal notes yet.';
      }catch(e){if(version===reading)host.textContent=e.message||'Could not load account notes.';}
    }
    function open(c, preferred='', preserve=false, initialNote=''){
      if(!key(c))return;
      selected=c;onOpen?.(c);const current=state.accountReviews.get(key(c));revision=current?.note_id??null;
      byId('accountTitle').textContent=c.customer_name;
      const cases=accountCases(c),report=state.aging?.report;
      const names=new Set(cases.map(x=>exact(x.customer_name)));
      const ambiguous=state.cases.some(x=>!x.legacy_linked_to&&names.has(exact(x.customer_name))&&key(x)!==key(c));
      const rows=(state.reviewEvidence||[]).filter(r=>r.import_id===report?.id&&
        ((c.customer_id&&r.customer_id===c.customer_id)||(!r.customer_id&&!ambiguous&&names.has(exact(r.customer_name)))));
      const hasTotal=!ambiguous&&rows.length&&rows.every(r=>r.open_balance!=null&&(r.balance_present??r.raw?.balance_present)===true);
      const balance=hasTotal?' · Net in QBO aging export '+currency(rows.reduce((sum,r)=>sum+Math.round(Number(r.open_balance)*100),0)/100)+' as of '+report.report_as_of:'';
      byId('accountStatus').textContent=(current?.in_review?'In account review':'Outside account review')+' · '+cases.length+' tracked invoice'+(cases.length===1?'':'s')+balance+(current?.in_review?' · '+planLabel(current):'');
      const select=byId('accountIntent');
      select.replaceChildren(new Option('Choose an action',''),new Option('Add an internal note','note'));
      if(!current?.in_review)select.add(new Option('Add note and put account in review','queue'));
      else {select.add(new Option('Update owner or follow-up','plan'));select.add(new Option('Complete account review','complete'));}
      const owner=byId('accountOwner');
      owner.replaceChildren(new Option('Unassigned',''),...state.staff.filter(u=>u.auth_user_id).map(u=>new Option(u.employee_name,u.auth_user_id)));
      if(current?.owner_id&&![...owner.options].some(o=>o.value===current.owner_id))owner.add(new Option('Previously assigned employee',current.owner_id));
      owner.value=current?.owner_id||'';byId('accountFollowUp').value=current?.follow_up_on||'';
      select.value=Array.from(select.options).some(o=>o.value===preferred)?preferred:'';
      if(!preserve){byId('accountWorkNote').value=initialNote;retry=null;}
      byId('accountMsg').textContent='';byId('reloadAccount').hidden=true;intentChanged();
      const invoices=byId('accountInvoices');invoices.open=false;
      invoices.querySelector('summary').textContent='View '+cases.length+' tracked invoices';
      const box=invoices.querySelector('div');box.replaceChildren();
      for(const invoice of cases){
        const b=node('button',(invoice.invoice_number||'Unnumbered')+' · '+invoice.status.replaceAll('_',' '));
        b.type='button';b.className='gp-col-button gp-col-button-quiet';b.onclick=()=>{dialog.close();openInvoice(invoice);};box.append(b);
      }
      if(!dialog.open)dialog.showModal();select.focus();history(c);
    }
    async function save(e){
      e.preventDefault();if(saving||!selected)return;
      const c=selected,action=byId('accountIntent').value,note=byId('accountWorkNote').value.trim();
      if(!action||(!note&&action!=='plan')){byId('accountMsg').textContent='Choose an action and enter your internal note.';return;}
      const plan=['queue','plan'].includes(action),owner=byId('accountOwner').value||null,follow=byId('accountFollowUp').value||null;
      const signature=JSON.stringify([c.id,action,note,revision,owner,follow]);
      if(retry?.signature!==signature)retry={signature,id:crypto.randomUUID()};
      saving=true;
      for(const id of ['saveAccountWork','accountIntent','accountWorkNote','accountOwner','accountFollowUp','closeAccount'])byId(id).disabled=true;
      try{
        const args={p_case_id:c.id,p_action:action,p_note:note,p_expected_note:revision,p_request_id:retry.id};
        const {error}=plan?await db().rpc('gp_collection_plan_account',{...args,p_owner:owner,p_follow_up:follow,p_set_plan:true}):await db().rpc('gp_collection_review_account',args);
        if(error)throw error;
        dialog.close();onSaved(c);
        const result=action==='plan'?'Account plan saved.':action==='queue'?'Account added to review.':action==='complete'?'Account review completed.':'Internal account note saved.';
        try{await refresh();notify(c.customer_name+' · '+result);}catch{notify(result+' Refresh Collections to reload the queue.',true);}
      }catch(err){byId('accountMsg').textContent=err.message||'Could not save the account review.';byId('reloadAccount').hidden=err.code!=='40001';}
      finally{saving=false;for(const id of ['saveAccountWork','accountIntent','accountWorkNote','accountOwner','accountFollowUp','closeAccount'])byId(id).disabled=false;}
    }
    function bind(){
      byId('accountFind').onclick=()=>{const picker=byId('accountPicker');picker.hidden=!picker.hidden;byId('accountFind').setAttribute('aria-expanded',String(!picker.hidden));if(!picker.hidden)byId('accountSearch').focus();};
      byId('accountSearch').oninput=searchAccounts;byId('accountIntent').onchange=intentChanged;byId('accountWorkForm').onsubmit=save;
      byId('closeAccount').onclick=()=>dialog.close();dialog.addEventListener('cancel',e=>{if(saving)e.preventDefault();});
      dialog.addEventListener('close',()=>{reading++;});
      byId('reloadAccount').onclick=async()=>{try{const action=byId('accountIntent').value;await refresh();open(selected,action,true);}catch(e){byId('accountMsg').textContent=e.message;}};
    }
    return {render,open,bind,readNotes,planLabel};
  }
  return {create,key};
})();
