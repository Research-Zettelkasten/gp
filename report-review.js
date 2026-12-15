/* Reconciliation evidence is read on demand under the signed-in employee's workspace permissions. */
window.GPReportReview = (() => {
  'use strict';
  const pageSize = 30;
  const money = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD'});
  const outcomes = {pending:'Unreviewed', verified:'Confirmed', dismissed:'Ruled out', follow_up:'Follow up', reopened:'Reopened'};
  const scopes = {
    first: ['ar', 'First review', 3], closures: ['ar','Confirmed findings awaiting payment review'], nameorder: ['ar', 'Name-order matches'], ar: ['ar', 'All A/R findings'], history: ['history', 'Quest invoice history'], document: ['document','All invoice evidence'],
    conflicts: ['conflicts', 'Conflicting QBO records'], applications: ['applications', 'Quest payments and credits'],
    matches: ['jobs', 'Possible job matches', 1], jobs: ['jobs', 'All quotes and work orders']
  };
  const amount = n => n == null ? '—' : money.format(Number(n));
  function el(tag, text, cls) {
    const x = document.createElement(tag);
    if (text != null) x.textContent = text;
    if (cls) x.className = cls;
    return x;
  }
  function button(text, action) {
    const x = el('button', text); x.type = 'button'; x.addEventListener('click', action); return x;
  }
  function select(entries) {
    const x = el('select');
    for (const [value,label] of entries) x.add(new Option(label, value));
    return x;
  }
  function labeled(title, control) { const x = el('label',title); x.append(control); return x; }
  function field(list,key,val) {
    if (val == null || val === '' || (Array.isArray(val) && !val.length)) return;
    list.append(el('dt',key), el('dd',Array.isArray(val) ? val.join('\n') : String(val)));
  }
  const clients = new WeakMap();
  function mount(root, db, jobs, workflow={}) {
    if (clients.has(root)) return clients.get(root);
    const title = el('h3', jobs ? 'Job match review' : 'Report review');
    const dateLine = el('p', '', 'rr-muted');
    const scope = select((jobs ? ['matches','jobs'] : ['first','closures','nameorder','ar','document','history','conflicts','applications']).map(k=>[k,scopes[k][1]]));
    const status = select([['any','All decisions'],...Object.entries(outcomes)]);
    status.value='pending';
    const progress=el('p','','rr-progress'), receipt=el('p');
    progress.setAttribute('aria-live','polite');receipt.setAttribute('role','status');
    const search = el('input'); search.type='search'; search.maxLength=120; search.placeholder='Customer or document number';
    const filters=el('div',null,'rr-filters');
    filters.append(labeled('Show',scope),labeled('Decision',status),labeled('Search',search));
    const info=el('p','','rr-status'); info.setAttribute('role','status');
    const tableBox=el('div',null,'rr-scroll'), table=el('table');
    const head=el('thead'), tr=el('tr'), body=el('tbody');
    for(const h of ['Document','Customer','Finding', jobs?'Job total':'Quest / QBO balance','Decision']) tr.append(el('th',h));
    head.append(tr);table.append(head,body);tableBox.append(table);
    const previous=button('Previous',()=>{page--; load();}),next=button('Next',()=>{page++; load();});
    const nav=el('div',null,'rr-pager');nav.append(previous,next);
    const detail=el('section',null,'rr-detail');detail.hidden=true;detail.tabIndex=-1;
    const refresh=button('Refresh',()=>load()); filters.append(refresh);
    root.classList.add('gp-report-review');
    let visibleIds=[],entryButton=null;
    const start=button('Review next finding',()=>{if(visibleIds.length)openItem(visibleIds[0],start);});start.hidden=true;
    root.replaceChildren(title,dateLine,filters,progress,receipt,info,...(jobs?[tableBox,nav,detail]:[start,detail,tableBox,nav]));
    let page=0, sequence=0, detailSeq=0, batch=null, timer, selected=null;
    function closeDetail(restoreFocus=false) {
      ++detailSeq;selected=null;detail.hidden=true;detail.replaceChildren();tableBox.hidden=nav.hidden=false;
      start.hidden=jobs||!visibleIds.length||!['ar','conflicts'].includes(scopes[scope.value][0]);
      if(restoreFocus && entryButton?.isConnected)entryButton.focus();
    }
    function reset() { page=0;load(); }
    scope.addEventListener('change',()=>{
      const readonly=['history','applications','document'].includes(scope.value);
      status.disabled=readonly||scope.value==='closures';status.value=readonly?'any':scope.value==='closures'?'verified':'pending';reset();
    });status.addEventListener('change',reset);
    search.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(reset,250);});
    async function latest() {
      const {data,error}=await db.from('gp_report_batches').select('id,as_of,label').order('as_of',{ascending:false}).order('published_at',{ascending:false}).limit(1).maybeSingle();
      if(error)throw error; return data;
    }
    async function load() {
      clearTimeout(timer);const req=++sequence;visibleIds=[];closeDetail();previous.disabled=next.disabled=true;body.replaceChildren();progress.textContent='';info.textContent='Loading report evidence…';
      try {
        const b=await latest(); if(req!==sequence)return; batch=b;
        if(!batch){dateLine.textContent='';info.textContent='No published report batch is available.';return;}
        dateLine.textContent=batch.label+' · As of '+batch.as_of;
        const [section,,priority]=scopes[scope.value];
        const listColumns='id,doc,customer,finding,priority,origin,original,balance,qbo_balance,outcome,doc_date';
        const nameOrder=scope.value==='nameorder';
        function scoped(columns, head=false) {
          let query=db.from('gp_report_queue').select(columns,{count:'exact',head}).eq('batch_id',b.id);
          query=section==='document'?query.in('section',['ar','history','applications','conflicts']):query.eq('section',section);
          if(priority)query=query.lte('priority',priority);
          if(nameOrder)query=query.contains('details',{'Identity cross-check':'Reversed name with matching invoice, date and original amount'});
          if(scope.value==='closures')query=query.eq('payment_candidate',true).is('paid_case_id',null);
          return query;
        }
        let q=scoped(nameOrder ? listColumns+',details' : listColumns);
        if(status.value!=='any')q=q.eq('outcome',status.value);
        const term=search.value.trim();
        if(term){
          const pattern=term.replace(/[\\%_]/g,'\\$&');
          q=q.ilike('lookup_text','%'+pattern+'%');
        }
        const offset=page*pageSize;
        const tracked=['ar','jobs','conflicts'].includes(section);
        const decision=status.value,closures=scope.value==='closures';
        const {data,count,error}=await q.order('priority').order('id').range(offset,offset+pageSize-1);
        if(req!==sequence)return;if(error)throw error;
        if(count>0&&!data.length&&page>0){page=Math.floor((count-1)/pageSize);return load();}
        info.textContent=count ? (offset+1)+'–'+(offset+data.length)+' of '+count.toLocaleString()+' records' : 'No matching records.';
        visibleIds=data.map(r=>r.id);start.hidden=jobs||!tracked||!visibleIds.length;
        for(const r of data){
          const row=el('tr'), id=el('td'), who=el('td'), finding=el('td'), value=el('td');
          const rowButton=button(r.doc||'View entry',()=>openItem(r.id,rowButton));id.append(rowButton,el('small',r.origin));
          who.append(document.createTextNode(r.customer||'Name unavailable'),el('small',r.doc_date||''));
          const namedBalance=nameOrder ? r.details?.['QBO balance on name-order match'] : null;
          finding.textContent=namedBalance!=null ? (Number(namedBalance)===0?'QBO zero on name-order match':'Check QBO balance on name-order match') : r.finding;
          value.textContent=jobs?amount(r.original):amount(r.balance)+' / '+amount(namedBalance??r.qbo_balance);
          if(namedBalance!=null)value.append(el('small','QBO candidate'));
          row.append(id,who,finding,value,el('td',outcomes[r.outcome]||r.outcome));body.append(row);
        }
        previous.disabled=page===0;next.disabled=offset+data.length>=count;
        if(tracked){
          const total=outcome=>!term&&decision===outcome?{count}:scoped('id',true).eq('outcome',outcome);
          const counts=closures?[total('verified')]:[total('pending'),total('verified')];
          Promise.all(counts).then(results=>{
            if(req!==sequence)return;
            if(results.some(r=>r.error)){progress.textContent='Review counts unavailable.';return;}
            progress.textContent=closures?results[0].count+' confirmed findings awaiting a payment decision':
              'In this report view: '+results[0].count+' unreviewed · '+results[1].count+' confirmed';
          }).catch(()=>{if(req===sequence)progress.textContent='Review counts unavailable.';});
        }
        return visibleIds;
      } catch(e){if(req===sequence)info.textContent=e.message||'Could not load report evidence. Use Refresh to try again.';}
    }
    async function openItem(id,trigger) {
      if(trigger)entryButton=trigger;
      if(!jobs){tableBox.hidden=nav.hidden=start.hidden=true;}
      const req=++detailSeq;selected=id;detail.hidden=false;detail.replaceChildren(el('p','Loading record…'));detail.focus();
      try {
        const itemResult=await db.from('gp_report_queue').select('*').eq('id',id).single();
        if(req!==detailSeq)return;if(itemResult.error)throw itemResult.error;
        const r=itemResult.data,d=r.details||{},candidates=d.candidates||[];
        const logResult=await db.from('gp_report_decisions').select('revision,outcome,note,candidate,actor_name,recorded_at').eq('item_id',r.decision_source_item_id||id).order('revision',{ascending:false}).limit(50);
        if(req!==detailSeq)return;if(logResult.error)throw logResult.error;
        const evidence=el('dl');field(evidence,'Document date',r.doc_date);field(evidence,'Original amount',r.original==null?null:amount(r.original));
        field(evidence,'Quest balance',r.balance==null?null:amount(r.balance));field(evidence,'QuickBooks balance',r.qbo_balance==null?null:amount(r.qbo_balance));
        for(const [k,v] of Object.entries(d)) if(k!=='candidates')field(evidence,k,v);
        detail.replaceChildren(button(jobs?'Close record':'Back to list',()=>closeDetail(true)),el('h4',[r.customer,r.doc].filter(Boolean).join(' · ')),el('p',r.finding));
        const guided=!jobs&&['ar','conflicts'].includes(r.section);
        const decisionSlot=el('div');detail.append(decisionSlot);
        if(guided){
          const named=d['QBO balance on name-order match'];
          detail.append(el('p','Quest '+amount(r.balance)+' · QBO '+amount(named??r.qbo_balance)+(named!=null?' (name-order candidate)':'')));
          const more=el('details');more.append(el('summary','View full report evidence'),evidence);detail.append(more);
        }else detail.append(evidence);
        if(r.paid_case_id||workflow.caseFor){
          const caseId=r.paid_case_id||workflow.caseFor(r);
          if(caseId){
            const link=el('a','Open collection case and customer notes');
            link.href='collections.html?case='+encodeURIComponent(caseId);detail.append(link);
            if(workflow.accountFor?.(caseId))detail.append(button('Review whole account',()=>workflow.openAccount(caseId)));
          }
        }
        if(r.section==='jobs'&&workflow.compareInvoices)detail.append(button('Compare uploaded invoices',()=>workflow.compareInvoices(r)));
        if(workflow.callbackFor){
          const open=workflow.callbackFor(r);if(open)detail.append(button('Open active callback',open));
        }
        const related=el('div');
        const relatedButton=button('Show related reports',async()=>{
          relatedButton.disabled=true;related.replaceChildren();
          try {
            const columns='id,section,doc,customer,doc_date,origin,finding';
            const bySection=(section)=>db.from('gp_report_queue').select(columns).eq('batch_id',r.batch_id).eq('section',section);
            const docIds=[r.doc,...candidates.filter(c=>/invoice/i.test(c.source)).map(c=>c.doc)].filter(Boolean);
            const lookup=[];
            if(!jobs||workflow.collections){
              if(docIds.length)for(const section of ['ar','history','conflicts'])lookup.push(bySection(section).in('doc',docIds).order('id').limit(16));
              const account=d['Quest customer ID'];
              if(account){
                const groups=r.section==='applications'?['ar','history','applications']:['applications'];
                for(const section of groups)lookup.push(bySection(section).contains('details',{'Quest customer ID':account}).order('id').limit(16));
              }
            }
            if((jobs||workflow.quotes)&&r.doc){
              if(r.section!=='jobs')lookup.push(bySection('jobs').contains('details',{candidates:[{doc:r.doc}]}).order('id').limit(16));
              else lookup.push(bySection('jobs').eq('customer',r.customer).eq('doc',r.doc).order('id').limit(16));
            }
            const responses=await Promise.all(lookup);if(req!==detailSeq)return;
            const failed=responses.find(x=>x.error);if(failed)throw failed.error;
            const rows=[...new Map(responses.flatMap(x=>x.data||[]).filter(x=>x.id!==r.id).map(x=>[x.id,x])).values()];
            if(!rows.length){related.textContent='No additional report records found for this document or Quest account.';return;}
            const list=el('ul');
            for(const x of rows){
              const label=[x.origin,x.doc||x.finding,x.customer,x.doc_date].filter(Boolean).join(' · ');
              list.append(el('li'));list.lastChild.append(button(label,()=>openItem(x.id)));
            }
            related.append(el('p','Related documents and account activity, up to 16 records per lookup. Verify the invoice before applying a payment.'),list);
          }catch(e){related.textContent=e.message||'Could not load related reports.';relatedButton.disabled=false;}
        });
        detail.append(relatedButton,related);
        if(candidates.length){
          detail.append(el('h4','Possible matching jobs'));const list=el('ul');
          for(const c of candidates)list.append(el('li',c.source+' '+c.doc+' · '+c.date+' · source row '+c.row));detail.append(list);
        }
        if(!['ar','jobs','conflicts'].includes(r.section))return;
        if(!guided)detail.append(el('h4','Review decision'));
        if(!guided||r.paid_case_id)detail.append(el('p',r.paid_case_id?'Payment confirmed. This collection case is archived.':r.section==='jobs'?
          'Confirmed records the selected invoice match. The callback stays open until its job status is updated.':
          'Confirmed saves your finding and note. To remove a verified payment from the active collection queue, choose Confirm payment & close case.'));
        const form=el('form'), outcome=select([['','Choose a decision'],...Object.entries(outcomes).filter(([k])=>k!=='pending')]);
        if(r.payment_candidate&&!r.paid_case_id)outcome.add(new Option('Confirm payment & close case','paid'));
        outcome.required=true;if(!guided)form.append(labeled('Decision',outcome));
        const candidate=select([['','Choose a job'],...candidates.map(c=>[c.id,c.source+' '+c.doc+' · '+c.date])]);
        const candidateLabel=labeled('Confirmed match',candidate);candidateLabel.hidden=true;form.append(candidateLabel);
        if(r.section==='jobs'){
          if(!candidates.length)outcome.querySelector('[value="verified"]').disabled=true;
          outcome.addEventListener('change',()=>{candidateLabel.hidden=outcome.value!=='verified';candidate.required=!candidateLabel.hidden;});
        }
        const note=el('textarea');note.rows=3;note.required=true;note.maxLength=2000;
        outcome.addEventListener('change',()=>{
          note.minLength=outcome.value==='paid'?4:1;
          if(outcome.value==='paid'&&!note.value && logResult.data[0]?.outcome==='verified') note.value=logResult.data[0].note;
        });
        const noteTitle=el('span','Evidence or reason'),noteLabel=el('label');noteLabel.append(noteTitle,note);
        const save=el('button','Save decision');save.type='submit';
        const saveNext=el('button','Save & review next');saveNext.type='submit';
        const msg=el('p');msg.setAttribute('role','status');const actions=el('div',null,'rr-actions');actions.append(save);
        const canAdvance=guided&&status.value==='pending'&&visibleIds.includes(id);
        if(canAdvance)actions.append(saveNext);
        form.append(noteLabel,actions,msg);
        if(guided){
          const heading=el('h4','What did you find?');heading.tabIndex=-1;
          const choices=el('div',null,'rr-choices'),back=button('Back one step',()=>show(initial));
          const itemPaid=r.payment_candidate&&!r.paid_case_id;
          const initial='What did you find?';
          const answers=[
            ['The finding is correct','verified'],['The finding is incorrect','dismissed'],['Needs follow-up','follow_up']
          ];
          if(r.outcome!=='pending'&&r.outcome!=='reopened')answers.push(['Reopen this finding','reopened']);
          const prompts={verified:'What confirms this finding?',dismissed:'What rules this finding out?',follow_up:'What needs checking next?',reopened:'Why are you reopening this finding?',paid:'Which payment did you verify?'};
          function choose(value){
            heading.textContent=prompts[value];choices.replaceChildren();back.hidden=false;form.hidden=false;
            outcome.value=value;outcome.dispatchEvent(new Event('change'));
            noteTitle.textContent=value==='paid'?'Payment evidence or reference':'Review note';
            save.textContent=value==='paid'?'Confirm payment & close case':'Save decision';
            saveNext.textContent=value==='paid'?'Confirm payment & review next':'Save & review next';
            msg.textContent='';note.focus();
          }
          function show(question,focus=true){
            const first=question===initial;
            heading.textContent=question;choices.replaceChildren();form.hidden=true;outcome.value='';back.hidden=first;
            const options=first?answers:[['Confirm finding only','verified'],['Confirm payment & close case','paid']];
            for(const [label,value] of options)choices.append(button(label,()=>{
              if(first&&value==='verified'&&itemPaid)show('What did you verify?');else choose(value);
            }));
            back.onclick=()=>show(outcome.value&&itemPaid&&['verified','paid'].includes(outcome.value)?'What did you verify?':initial);
            if(focus)heading.focus();
          }
          decisionSlot.className='rr-guide';decisionSlot.append(heading,choices,back,form);show(initial,false);
        }else detail.append(form);
        form.addEventListener('submit',async ev=>{
          ev.preventDefault();if(save.disabled||!outcome.value)return;
          const advance=canAdvance&&ev.submitter===saveNext;
          if(!note.value.trim()){msg.textContent='Enter a short review note.';note.focus();return;}
          save.disabled=saveNext.disabled=true;
          const submitted=outcome.value;
          try{
            const paid=submitted==='paid',params={p_item:id,p_revision:r.revision,p_note:note.value.trim()};
            const res=paid?await db.rpc('gp_settle_report_payment',params):
              await db.rpc('gp_record_report_decision',{...params,p_outcome:submitted,p_candidate:!candidateLabel.hidden?candidate.value:null});
            if(res.error)throw res.error;
            receipt.textContent=paid?'Payment confirmed and collection case archived.':'Review decision saved.';
            let remaining;
            if(selected===id&&req===detailSeq)remaining=await load();
            if(advance&&remaining&&selected==null){
              const nextId=remaining.find(value=>value!==id);
              if(nextId!=null)await openItem(nextId,start);
              else receipt.textContent+=' No more unreviewed findings in these filters.';
            }else if(remaining&&!jobs){(start.hidden?refresh:start).focus();}
            if(paid&&workflow.onSettlement)try{await workflow.onSettlement();}catch{receipt.textContent+=' Refresh Collections to reload the dashboard totals.';}
          }catch(e){msg.textContent=e.message||'Could not save the decision.';save.disabled=saveNext.disabled=false;}
        });
        if(logResult.data.length){
          detail.append(el('h4','Decision history'));const list=el('ol');
          for(const d of logResult.data){const match=candidates.find(c=>c.id===d.candidate);list.append(el('li',outcomes[d.outcome]+' · '+d.actor_name+' · '+new Date(d.recorded_at).toLocaleString()+' — '+d.note+(match?' · '+match.source+' '+match.doc:'')));}
          detail.append(list);
        }
      }catch(e){if(req===detailSeq)detail.replaceChildren(button('Close record',closeDetail),el('p',e.message||'Unable to open record.'));}
    }
    const api={load, searchDoc(doc){scope.value=jobs?'jobs':'document';status.disabled=!jobs;status.value='any';search.value=String(doc||'');page=0;return load();}};
    clients.set(root,api);return api;
  }
  const requests = new WeakMap();
  async function preview(node, db, jobs, number, customer, onWarning) {
    const token={};requests.set(node,token);node.textContent='';
    if (!number) return;
    try {
      const b=await db.from('gp_report_batches').select('id,as_of').order('as_of',{ascending:false}).order('published_at',{ascending:false}).limit(1).maybeSingle();
      if(b.error)return 'unavailable';
      if(!b.data || requests.get(node)!==token)return 'clear';
      const raw=String(number).trim().toUpperCase();
      const digits=raw.match(/^(?:INV)?0*(\d+)$/)?.[1];
      const numbers=digits ? [...new Set([raw,digits,'INV'+digits.padStart(7,'0')])] : [raw];
      let q=db.from('gp_report_queue').select('section,customer,doc,finding,outcome,priority,balance,details').eq('batch_id',b.data.id).in('doc',numbers);
      q=jobs?q.eq('section','jobs').eq('origin','Mainstreet quote').eq('priority',1):q.in('section',['ar','history','conflicts']);
      const res=await q.limit(51);
      if(res.error)return 'unavailable';
      if(!res.data?.length || requests.get(node)!==token)return 'clear';
      const norm=v=>String(v||'').trim().replace(/\s+/g,' ').toUpperCase();
      const exact=res.data.filter(r=>norm(customer) && norm(r.customer)===norm(customer));
      if(!jobs) {
        const history=res.data.filter(r=>r.section==='history');
        const findings=res.data.filter(r=>r.section!=='history');
        const notes=findings.map(r=>r.finding+' · '+(outcomes[r.outcome]||r.outcome));
        for(const r of history)notes.push('GlassQuest history · '+r.customer+' · invoice balance '+amount(r.balance));
        const uncertain=res.data.length>50||exact.length!==res.data.length;
        if(uncertain)notes.push('Verify the customer and document before using this evidence.');
        if(uncertain||history.some(r=>r.balance!=null&&Number(r.balance)<=0)||findings.some(r=>r.priority<=5&&!['verified','dismissed'].includes(r.outcome)))onWarning?.();
        node.textContent=b.data.as_of+' report review · '+notes.join(' · ');
      } else if(exact.length===1){
        const row=exact[0];node.textContent=b.data.as_of+' report review · '+row.finding+' · '+outcomes[row.outcome];
        if(!jobs && row.priority<=5 && !['verified','dismissed'].includes(row.outcome))onWarning?.();
      } else {
        node.textContent=b.data.as_of+' report review · A matching document number needs customer verification.';
        if(!jobs)onWarning?.();
      }
      return 'clear';
    } catch { return 'unavailable'; }
  }
  async function currentInvoices(node, db, number, onAcquire, saved) {
    const token={};requests.set(node,token);node.textContent='Checking the latest invoice reports…';
    if(saved){
      node.textContent='Confirmed invoice '+saved.document+' · '+saved.report_sources+' · '+saved.invoice_date+' · '+amount(saved.invoice_total);
      return;
    }
    try {
      const res=await db.rpc('gp_callback_board_matches',{p_quotes:[number]});
      if(requests.get(node)!==token)return;
      if(res.error)throw res.error;
      const rows=res.data?.[0]?.candidates||[];
      node.textContent=rows.length ? 'Check before calling. '+rows.map(r=>r.report_sources+' invoice '+r.document+' ('+r.invoice_date+', '+amount(r.invoice_total)+', '+(Number(r.difference)===0?'exact total':amount(r.difference)+' difference')+')').join(' · '):'';
      if(rows.length&&onAcquire){
        const choices=select([['','Choose the matching invoice'],...rows.map((r,i)=>[String(i),r.report_sources+' '+r.document+' · '+r.invoice_date+' · '+amount(r.invoice_total)])]);
        const save=button('Confirm invoice & mark job acquired',async()=>{
          const invoice=rows[Number(choices.value)];if(!invoice||choices.value==='')return;
          save.disabled=true;choices.disabled=true;
          try{await onAcquire(invoice);}catch(e){node.append(el('p',e.message||'Unable to confirm this invoice. Refresh and try again.'));}
          finally{choices.disabled=false;save.disabled=choices.value==='';}
        });
        save.disabled=true;choices.addEventListener('change',()=>{save.disabled=choices.value==='';});
        node.append(labeled('Invoice to confirm',choices),save);
      }
    } catch {if(requests.get(node)===token)node.textContent='Current invoice check unavailable. Verify job status in the source system.';}
  }
  return { mount, preview, currentInvoices };
})();
