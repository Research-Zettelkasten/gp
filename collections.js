/* GLASSPRO Collections: Supabase Auth/RLS-backed manual CSV snapshots + audited workflow.
   Neither QBO nor Mainstreet is modified by this module. */
'use strict';
const SUPABASE_URL = 'https://ohddwksazinynqlynycm.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_9x19th40YQMjftz2HgbH5Q_rDS4Fw2j'; // Publishable key only.
let supabaseClient = null;
const C = window.GPCollectionsCore;
const I = window.GPCollectionIntelligence;
const $ = id => document.getElementById(id);
const safe = value => GP.escapeHtml(value);
const BUSINESS_TZ = 'America/New_York';
const easternClock = new Intl.DateTimeFormat('en-US',{timeZone:BUSINESS_TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const currency = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const easternParts = value => Object.fromEntries(easternClock.formatToParts(value).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
const localDay = () => {const p=easternParts(new Date());return `${p.year}-${p.month}-${p.day}`;};
const dollars = n => n === null || n === undefined ? '—' : currency.format(Number(n)||0);
const formatDate = d => d ? new Date(`${String(d).slice(0,10)}T12:00:00`).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) : '—';
const relative = d => d ? new Date(d).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : '—';
const activeStatuses = new Set(['open','contacted','promise','disputed']);
const readableStatus = s => ({open:'Open',contacted:'Contacted',promise:'Promise to pay',disputed:'Disputed',resolved_pending:'Accounting follow-up',reconciled:'Reconciled'})[s]||s;
const state={accountReviews:new Map(),profile:null, authId:null, cases:[],imports:[],credits:[],staff:[],todayActions:[],todayAccountNotes:[],currentCase:null,currentEvidence:[],historicalEvidence:[],currentActivities:[],currentAccountNotes:[],index:null,assessment:new Map(),registry:[],notesShown:100,pendingImport:null,reconciliationRuns:[],shown:100,tab:'queue',busy:false,day:null,channel:null};
const accountKey=window.GPAccountReview.key;
const accountReview=window.GPAccountReview.create({state,db:()=>supabaseClient,refresh:loadAll,notify:message,
 onSaved:c=>{if(state.currentCase&&accountKey(c)===accountKey(state.currentCase))closeCase();},
 onOpen:c=>reviewPosition.opened(c,'account'),dayLabel:formatDate,
 openInvoice:c=>{if(state.currentCase)closeCase();renderCase(c);},currency:dollars,date:relative,
 staffName:id=>state.staff.find(x=>x.auth_user_id===id)?.employee_name||'Staff member'});
const reviewPosition=createReviewPosition({state,byId:$,db:()=>supabaseClient,caseById,applyTab,render:renderQueue,notify:message,openAccount:c=>accountReview.open(c),openInvoice:renderCase});
function message(text,isError=false){const el=$('colMessage');el.textContent=text||'';el.classList.toggle('error',!!isError);const dialog=$('caseMessage');if(dialog&&state.currentCase){dialog.textContent=text||'';dialog.classList.toggle('error',!!isError);}}
function setLoading(text){$('syncStatus').textContent=text;}
function exceptionDiff(c){const a=assessment(c);return a.mainstreet&&a.qbo?+(Number(a.mainstreet.open_balance)-Number(a.qbo.open_balance)).toFixed(2):null;}
function sourceCoverage(c){const a=assessment(c);return a.missing?['QBO']:[];}
function assessment(c){return state.assessment.get(c.id)||I.assess(c,state.index,localDay());}
function pendingSystems(c){const systems=[];if(c.needs_mainstreet_update&&!c.mainstreet_confirmed_at)systems.push('Mainstreet');if(c.needs_qbo_update&&!c.qbo_confirmed_at)systems.push('QBO');return systems;}
function caseValue(c){return assessment(c).amount;}
function casePriority(c){const a=assessment(c);return a.overdue!=null?C.priority({qbo_days_past_due:a.overdue}):C.priority({qbo_days_past_due:c.glassquest_import_id?a.age||0:0,mainstreet_aging:c.mainstreet_aging});}
function callTotal(cases){return cases.reduce((sum,c)=>sum+Math.round(assessment(c).callAmount*100),0)/100;}
function contactStatus(a){return a.holds.length?a.holds.join(' · '):a.callAmount>0?(a.accountCredit?'Check account credit':'Balance supported by QBO'):a.category==='archived'?'Archived':'Needs reconciliation';}
function creditDetail(account){
 const rows=account.rows.map(r=>'<tr><td>'+safe(r.transaction_type)+'</td><td>'+safe(r.invoice_number||'—')+'</td><td>'+safe(formatDate(r.transaction_date))+'</td><td>'+safe(dollars(r.open_balance))+'</td></tr>').join('');
 return '<details><summary>'+safe(account.customer)+' · '+safe(dollars(account.net/100))+' net · '+safe(formatDate(account.report.report_as_of))+'</summary><div class="col-table-wrap"><table><thead><tr><th>Transaction</th><th>Reference</th><th>Date</th><th>Signed balance</th></tr></thead><tbody>'+rows+'</tbody></table></div></details>';
}
function casesSorted(cases){const order={Critical:0,High:1,Medium:2,Standard:3};const sort=$('queueSort').value;return [...cases].sort((a,b)=>sort==='balance'?assessment(b).callAmount-assessment(a).callAmount:sort==='customer'?queueCustomer(a).localeCompare(queueCustomer(b)):sort==='followup'?String(a.next_follow_up||'9999').localeCompare(String(b.next_follow_up||'9999')):order[casePriority(a)]-order[casePriority(b)]||caseValue(b)-caseValue(a));}
function caseById(id){return state.caseMap?.get(id);}
function reportReview() {
 return window.GPReportReview.mount($('collectionReportReview'),supabaseClient,false,{
  accountFor:id=>accountKey(caseById(id)),openAccount:id=>accountReview.open(caseById(id)),
  onSettlement:loadAll,quotes:state.profile?.perm_admin||state.profile?.perm_quotes,
  caseFor(r){
   if(!r.doc||r.section==='jobs'||r.section==='applications')return null;
   const match=state.cases.filter(c=>!c.legacy_linked_to&&c.invoice_number?.toUpperCase()===r.doc.toUpperCase()&&c.invoice_date===r.doc_date&&
    (c.customer_name.trim().toUpperCase()===r.customer.trim().toUpperCase()||
     (c.legacy_unmatched&&c.case_key==='GQ|'+r.doc.toUpperCase()&&r.section==='ar'&&c.glassquest_balance!=null&&r.balance!=null&&Number(c.glassquest_balance)===Number(r.balance))));
   return match.length===1?match[0].id:null;
  }
 });
}
function applyTab(name, reportDoc){state.tab=name;$('arStart').hidden=name!=='queue'||!state.caseMap;accountReview.render();
 if(name==='reports' && state.profile) {
  const archive=$('questRecordSearch');
  if(!archive.childElementCount||reportDoc)window.GPGlassQuest.mount(archive,supabaseClient,reportDoc?{mode:'invoice',term:String(reportDoc)}:{});
  if(reportDoc) reportReview().searchDoc(reportDoc);
  else reportReview().load();
 }
document.querySelectorAll('.col-tab').forEach(b=>{const current=b.dataset.tab===name;b.classList.toggle('active',current);b.setAttribute('aria-selected',String(current));});document.querySelectorAll('[data-pane]').forEach(e=>e.classList.toggle('hidden',e.dataset.pane!==name));if(name==='closeout')loadCloseout().catch(showFailure);if(name==='reconcile'){renderReconciliation();renderAutomaticReview();UploadReview.reconcile();}if(name==='imports')renderImportHistory();if(name==='queue')renderQueue();if(name==='notes')loadRegistry().catch(showFailure);}
function showFailure(e){message(e?.code==='42703'||e?.code==='PGRST202'?'Install the Collections intelligence SQL migration before using this update.':(e?.message||'Something went wrong loading Collections.'),true);setLoading('Unable to sync');}
async function fetchAll(base,pageSize=500,max=10000){const all=[];for(let i=0;i<max;i+=pageSize){const {data,error}=await base.range(i,i+pageSize-1);if(error)throw error;all.push(...(data||[]));if(!data||data.length<pageSize)break;}if(all.length>=max)throw Error('This dataset exceeds the supported loading limit. No incomplete comparison was shown. Contact your administrator.');return all;}
// Read the compact invoice evidence for the queue. The case dialog fetches the original fields.
const queueEvidenceFields='import_id,source,case_key,customer_name,customer_id,customer_identity_verified,invoice_number,transaction_date,due_date,days_past_due,transaction_type,original_amount,open_balance,edi_status:raw->>edi_status,balance_present:raw->balance_present';
async function readQueueEvidence(imports){
 const ids=I.selectedImports(imports).map(i=>i.id);
 const full=I.agingReports(imports).find(i=>i.source==='qbo'&&i.report_scope==='full');
 if(full&&!ids.includes(full.id))ids.push(full.id);
 if(!ids.length)return [];
 const rows=[];
 let after=null;
 do{
  const {data,error}=await supabaseClient.rpc('gp_collection_queue_evidence_page',{p_import_ids:ids,p_after:after});
  if(error)throw error;
  if(!Array.isArray(data?.rows))throw Error('Could not verify the collection evidence. Refresh to retry.');
  rows.push(...data.rows);
  if(rows.length>=180000)throw Error('This dataset exceeds the supported loading limit. No incomplete comparison was shown.');
  if(data.next!=null&&(!/^\d+$/.test(data.next)||data.next===after))throw Error('Could not verify the next evidence page.');
  after=data.next;
 }while(after!=null);
 return rows;
}
let refreshWork=null, refreshAgain=false, liveTimer=null, staffReady=null;
function loadAll(){
 if(!state.profile)return Promise.resolve();
 clearTimeout(liveTimer);liveTimer=null;
 if(refreshWork){refreshAgain=true;return refreshWork;}
 refreshWork=(async()=>{
  try{
   do{
    refreshAgain=false;
    try{await readCollections();}
    catch(error){if(!refreshAgain){queueVerified=false;if(state.currentCase)invoiceGuidance(state.currentCase);throw error;}}
   }while(refreshAgain);
  }finally{refreshWork=null;}
 })();
 return refreshWork;
}
function queueLiveRefresh(){
 if(liveTimer===null)liveTimer=setTimeout(()=>loadAll().catch(showFailure),300);
}
async function readCollections(){
 setLoading('Reading report evidence…');
 const importsRead=fetchAll(supabaseClient.from('collection_imports').select('*').order('created_at',{ascending:false}).order('id'),500,30000);
 const [cases,imports,identities,evidence,runs,accountRows]=await Promise.all([
  fetchAll(supabaseClient.from('collection_cases').select('*').order('created_at',{ascending:false}).order('id'),1000,30000),
  importsRead,
  fetchAll(supabaseClient.from('gp_quest_invoice_identity').select('*').order('legacy_id'),500,30000),
  importsRead.then(readQueueEvidence),
  supabaseClient.from('gp_collection_reconciliation_runs').select('review_details').order('created_at',{ascending:false}).limit(10),
  fetchAll(supabaseClient.from('gp_collection_account_review_state').select('*').order('account_key'),500,30000),
  staffReady
 ]);
 if(runs.error&&!['42P01','PGRST205'].includes(runs.error.code))throw runs.error;
 const chosen=I.selectedImports(imports);
 const byCase=new Map(identities.map(row=>[row.legacy_linked_to||row.legacy_id,row]));
 for(const c of cases)c.invoice_identity=byCase.get(c.id);
 state.accountReviews=new Map(accountRows.map(r=>[r.account_key,r]));
 state.caseMap=new Map(cases.map(c=>[c.id,c]));state.cases=cases;state.imports=I.newest(imports).concat(imports.filter(i=>i.status!=='complete'));state.index=I.evidenceIndex(imports,evidence);
 const today=localDay();
 state.assessment=new Map(cases.map(c=>{
  const a=I.assess(c,state.index,today);
  if(state.accountReviews.get(accountKey(c))?.in_review){a.holds.unshift('Handled in account review');a.callAmount=0;}
  return [c.id,a];
 }));
 const latestQbo=chosen.find(i=>i.source==='qbo'&&I.kind(i)==='open_invoices')||chosen.find(i=>i.source==='qbo'&&I.kind(i)==='legacy');
 const aging=chosen.find(i=>i.source==='qbo'&&I.kind(i)==='open_invoices');
 const agingRows=aging?evidence.filter(r=>r.import_id===aging.id):[];
 state.reviewEvidence=evidence.filter(r=>r.source==='qbo');
 state.aging={report:aging,invoices:new Map(),net:0,gross:0,groups:I.ledgerGroups(agingRows)};
 for(const r of agingRows){
  const cents=Math.round(Number(r.open_balance)*100);
  state.aging.net+=cents;
  if(r.transaction_type==='invoice'){
   state.aging.gross+=cents;state.aging.invoices.set(r.case_key,(state.aging.invoices.get(r.case_key)||0)+cents);
  }
 }
 $('queueAging').disabled=!aging;if(!aging)$('queueAging').value='all';
 state.credits=evidence.filter(r=>r.import_id===latestQbo?.id&&Number(r.open_balance)<0);
 state.reconciliationRuns=runs.data||[];
 queueVerified=true;
 if(state.currentCase){
  const current=caseById(state.currentCase.id);
  if(current){state.currentCase=current;updateAccountBanner(current);void checkInvoiceReview(current);}
  else closeCase();
 }
 $('arStart').hidden=state.tab!=='queue';$('arTask').querySelector('[value="imports"]').hidden=!state.profile.perm_admin;
 accountReview.render();renderMetrics();renderFreshness();renderLegacyProgress();
 if(state.tab==='queue')renderQueue();
 if(state.tab==='reconcile'){renderReconciliation();renderAutomaticReview();UploadReview.reconcile();}
 if(state.tab==='imports')renderImportHistory();
 if(state.tab==='closeout')await loadCloseout();if(state.tab==='notes')await loadRegistry();
 setLoading(`${cases.filter(c=>!c.legacy_linked_to).length.toLocaleString()} tracked invoices · reports loaded`);
}
function renderMetrics(){const today=localDay();const active=state.cases.filter(c=>!c.legacy_linked_to&&((activeStatuses.has(c.status)&&caseValue(c)>0.005)||assessment(c).reappeared));
 const {report,invoices,net,gross}=state.aging;
 $('qboNet').textContent=report?dollars(net/100):'—';
 $('qboNetDate').textContent=report?'Aging export · '+formatDate(report.report_as_of)+ ' · '+(report.report_scope||'unknown')+' coverage':'Import a QBO A/R Aging Detail report';
 const tracked=active.reduce((s,c)=>s+Math.round(caseValue(c)*100),0);
 const outside=active.filter(c=>!invoices.has(c.case_key)).reduce((s,c)=>s+Math.round(caseValue(c)*100),0);
 $('qboBridge').textContent=report?'The aging export has '+dollars(gross/100)+' in invoice balances and '+dollars((net-gross)/100)+' in other transactions, for net A/R of '+dollars(net/100)+'. The active queue retains '+dollars(outside/100)+' on cases outside this export. For invoices in the export, the difference between tracked and aging balances is '+dollars((tracked-outside-gross)/100)+'. The supported follow-up balance is '+dollars(callTotal(active))+'.':'Import QBO A/R Aging Detail to compare the queue with the ledger.';
 const groups=state.aging.groups;
 $('qboComponents').innerHTML=report?'<table><thead><tr><th>QBO transaction type</th><th>Rows</th><th>Signed open balance</th></tr></thead><tbody>'+groups.map(g=>'<tr><td>'+safe(g.type)+'</td><td>'+g.count+'</td><td>'+safe(dollars(g.cents/100))+(g.unknown?' · '+g.unknown+' blank':'')+'</td></tr>').join('')+'</tbody></table>':'';
 $('metricCases').textContent=active.length.toLocaleString();$('metricBalance').textContent=dollars(callTotal(active));
 $('metricFollowups').textContent=state.cases.filter(c=>activeStatuses.has(c.status)&&c.next_follow_up&&c.next_follow_up<=today).length.toLocaleString();
 $('metricPending').textContent=state.cases.filter(c=>pendingSystems(c).length>0).length.toLocaleString();}
function queueFilters(){return{work:$('queueWork').value,overdue:$('queueOverdue').value,search:$('queueSearch').value,identity:$('queueIdentity').value,source:$('queueSource').value,status:$('queueStatus').value,evidence:$('queueEvidence').value,age:$('queueAge').value,followup:$('queueFollowup').value,assignee:$('queueAssignee').value,min:$('queueMin').value,max:$('queueMax').value};}
function filterCases(today=localDay()){const f=queueFilters(),priority=$('queuePriority').value;const aging=$('queueAging').value;return casesSorted(state.cases.filter(c=>(f.status!=='active'||!state.accountReviews.get(accountKey(c))?.in_review)&&(aging==='all'||(aging==='inside')===state.aging?.invoices.has(c.case_key))&&I.filterCase(c,assessment(c),f,today,state.authId)&&(priority==='all'||casePriority(c)===priority)));}
const identityLabels={
 matched:'GlassQuest and QBO match',review:'Conflicting or ambiguous identity',quest_only:'Named GlassQuest invoice only',
 qbo_only:'QBO candidate only',unidentified:'No named match'
};
function queueCustomer(c){
 return c.legacy_unmatched&&c.invoice_identity?.quest_customer ? c.invoice_identity.quest_customer : c.customer_name;
}
function identitySummary(c){
 const proof=c.invoice_identity;
 if(!proof)return '';
 return [identityLabels[proof.match_kind],proof.quest_customer&&'GlassQuest: '+proof.quest_customer,
  proof.qbo_customer&&'QuickBooks: '+proof.qbo_customer].filter(Boolean).join(' · ');
}
function renderQueue(){
 const today=localDay(),records=filterCases(today),groups=new Map();for(const c of records){const name=queueCustomer(c);const customer=accountKey(c)||'legacy:'+String(name||'').trim().toUpperCase();if(!groups.has(customer))groups.set(customer,{customer:name,cases:[]});groups.get(customer).cases.push(c);}
 const selected=[...groups.values()].slice(0,state.shown);
 $('queueCount').textContent=`${groups.size.toLocaleString()} customers · ${records.length.toLocaleString()} invoices`;
 $('filterSummary').textContent=$('queueWork').value==='overdue'?'Past due on recent QBO evidence, with no active hold or future follow-up. Open an invoice to check its report review before calling.':`Supported follow-up balance · ${dollars(callTotal(records))}. ${records.filter(c=>assessment(c).callAmount===0).length} invoices need a separate review.`;
 $('queueList').innerHTML=selected.length?selected.map(g=>{
  const total=callTotal(g.cases),due=g.cases.filter(c=>c.next_follow_up&&c.next_follow_up<=today).length;
  return `<details class="col-customer"><summary><div><div class="col-customer-name">${safe(g.customer)}</div><div class="col-customer-detail">${g.cases.length} invoice${g.cases.length===1?'':'s'}${due?` · ${due} follow-up${due===1?'':'s'} due`:''}</div></div><div class="col-customer-totals"><strong>${safe(dollars(total))}</strong><span aria-hidden="true">⌄</span></div></summary><div class="col-invoices"></div></details>`;
 }).join(''):'<div class="col-empty">No invoices match these filters. Reset the filters or review the Import center.</div>';
 $('showMore').classList.toggle('hidden',groups.size<=state.shown);
 for(const [index,group] of Array.from($('queueList').querySelectorAll('.col-customer')).entries()){
  group.dataset.anchor=selected[index].cases[0].id;
  group.querySelector('summary').addEventListener('click',()=>setTimeout(()=>reviewPosition.capture(null,group.open?group.dataset.anchor:null),0));
  group.addEventListener('toggle',()=>{
   const target=group.querySelector('.col-invoices');
   if(group.open&&!target.hasChildNodes()){
    const cases=selected[index].cases;
    target.innerHTML=invoiceTable(cases);
    if(accountKey(cases[0])){const button=document.createElement('button');button.className='gp-col-button gp-col-button-quiet';button.textContent='Review whole account';button.onclick=()=>accountReview.open(cases[0]);target.prepend(button);}
   }
  });
 }
}
function invoiceTable(cases){
 return `<div class="col-table-wrap"><table><thead><tr><th>Invoice / age</th><th>Follow-up and source balances</th><th>Evidence / freshness</th><th>Work status</th><th>Follow-up</th><th>Action</th></tr></thead><tbody>${cases.map(c=>{
   const a=assessment(c);return `<tr><td><strong>${safe(c.invoice_number||'Unnumbered')}</strong><small class="col-cell-detail">${a.age===null?'Date unavailable':a.age+' days old'} · ${safe(casePriority(c))}</small><small class="col-cell-detail">${a.overdue==null?'Overdue days unavailable':a.overdue+' days overdue at report date'}</small></td><td><strong>${a.callAmount>0?safe(dollars(a.callAmount))+' supported by QBO':safe(contactStatus(a))}</strong>${a.sources.map(src=>`<span class="col-source-balance">${safe(sourceName(src))} <b>${safe(dollars(a[src]?.open_balance))}</b></span>`).join('')}</td><td><span class="col-badge ${safe(a.category)}">${safe(a.label)}</span>${c.invoice_identity?`<small class="col-cell-detail">${safe(identitySummary(c))}</small>`:''}<small class="col-cell-detail">Report: ${safe(formatDate(a.lastReport))}${a.reportAge>7?' · stale: '+a.reportAge+' days':''}</small></td><td>${safe(readableStatus(c.status))}${a.reappeared?'<small class="col-cell-detail">Reopen and investigate</small>':''}</td><td>${safe(formatDate(c.next_follow_up))}</td><td><button type="button" class="col-open-case" data-case-id="${safe(c.id)}">Review invoice</button></td></tr>`;
  }).join('')}</tbody></table></div>`;
}
function renderReconciliation(){const matched=state.cases.filter(c=>!c.legacy_linked_to&&assessment(c).mainstreet&&assessment(c).qbo);
 $('creditHolds').innerHTML=[...state.index.credits.values()].filter(a=>a.invoices>0).sort((a,b)=>b.invoices-a.invoices).map(creditDetail).join('')||'<p>No customers with open invoices meet the credit-review condition in the saved QBO aging.</p>';
 const cleared=state.cases.filter(c=>assessment(c).clearanceConflicts?.length);
 $('manualClearReview').innerHTML=cleared.map(c=>{
  const sources=assessment(c).clearanceConflicts.map(r=>sourceName(r.source)+' shows '+dollars(r.open_balance)+' on '+formatDate(r.import.report_as_of)+(r.import.report_as_of>c.cleared_report_as_of?' (newer than clearance)':' (at or before clearance)'));
  return `<div class="col-flag"><strong>${safe(c.customer_name)} · ${safe(c.invoice_number||'Unnumbered')}</strong><p>Cleared as ${safe(c.manual_clear_reason)} · ${safe(sources.join(' · '))}</p><button type="button" class="col-open-case" data-case-id="${safe(c.id)}">Review invoice</button></div>`;
 }).join('')||'<p>No manually cleared invoices have a conflicting open source balance.</p>';
 const mismatch=matched.filter(c=>Math.abs(exceptionDiff(c))>0.01).sort((a,b)=>Math.abs(exceptionDiff(b))-Math.abs(exceptionDiff(a)));
 const only=state.cases.filter(c=>!c.legacy_linked_to&&assessment(c).sources.length===1);const stale=state.cases.filter(c=>!c.legacy_linked_to&&sourceCoverage(c).length);
 $('reconSummary').innerHTML=`<div class="col-mini-stat">Matched invoice/account pairs<b>${matched.length.toLocaleString()}</b></div><div class="col-mini-stat">Balance differences<b>${mismatch.length.toLocaleString()}</b></div><div class="col-mini-stat">Present in only one export<b>${only.length.toLocaleString()}</b></div><div class="col-mini-stat">Negative QBO transaction balances<b>${state.credits.length.toLocaleString()}</b></div><div class="col-mini-stat">Missing from newest snapshot<b>${stale.length.toLocaleString()}</b></div>`;
 $('mismatchTable').innerHTML=mismatch.slice(0,180).map(c=>`<tr><td><strong>${safe(c.customer_name)}</strong><br><small>${safe(c.invoice_number||'—')}</small></td><td>${safe(dollars(assessment(c).mainstreet?.open_balance))}</td><td>${safe(dollars(assessment(c).qbo?.open_balance))}</td><td><strong>${safe(dollars(exceptionDiff(c)))}</strong></td><td><button type="button" class="col-open-case" data-case-id="${safe(c.id)}">Review</button></td></tr>`).join('')||'<tr><td colspan="5">No matching invoice pairs have balance differences in the current imported snapshots.</td></tr>';
 $('onlySourceTable').innerHTML=only.slice(0,500).map(c=>`<tr><td><strong>${safe(c.customer_name)}</strong><br><small>${safe(c.invoice_number||'—')}</small></td><td>${safe(assessment(c).sources.map(sourceName).join(' + '))}</td><td>${safe(dollars(caseValue(c)))}</td><td><button type="button" class="col-open-case" data-case-id="${safe(c.id)}">Review</button></td></tr>`).join('')||'<tr><td colspan="4">No invoices appear in only one source.</td></tr>';
 const invoiceGroups=new Map();for(const c of state.cases){const n=C.num(c.invoice_number);if(!n)continue;if(!invoiceGroups.has(n))invoiceGroups.set(n,[]);invoiceGroups.get(n).push(c);}
 const possible=[];for(const [invoice,all] of invoiceGroups){for(const ms of all.filter(c=>c.mainstreet_balance!==null))for(const qb of all.filter(c=>c.qbo_balance!==null)){if(ms.normalized_customer!==qb.normalized_customer)possible.push({invoice,ms,qb});}}
 $('possibleMatchesTable').innerHTML=possible.slice(0,300).map(x=>`<tr><td>${safe(x.invoice)}</td><td>${safe(x.ms.customer_name)}</td><td>${safe(x.qb.customer_name)}</td><td><button type="button" class="col-open-case" data-case-id="${safe(x.ms.id)}">Review Mainstreet</button> <button type="button" class="col-open-case" data-case-id="${safe(x.qb.id)}">Review QBO</button></td></tr>`).join('')||'<tr><td colspan="4">No cross-customer invoice number matches detected.</td></tr>';
  $('creditsTable').innerHTML=state.credits.slice(0,180).map(r=>`<tr><td>${safe(r.customer_name)}</td><td>${safe(r.transaction_type)}</td><td>${safe(r.invoice_number||formatDate(r.transaction_date))}</td><td><strong>${safe(dollars(r.open_balance))}</strong></td></tr>`).join('')||'<tr><td colspan="4">No negative QBO transaction balances in the latest import.</td></tr>';
}
const sourceName=s=>({mainstreet:'Mainstreet',qbo:'QBO',glassquest:'GlassQuest'})[s]||s;
function renderImportHistory(){UploadReview.refresh();const selected=new Set(I.selectedImports(state.imports).map(i=>i.id));$('importHistory').innerHTML=state.imports.slice(0,80).map(i=>`<tr><td><span class="col-badge">${safe(sourceName(i.source))}</span><small class="col-cell-detail">${safe((i.report_kind||'legacy').replace(/_/g,' '))}</small></td><td>${safe(i.file_name)}<small class="col-cell-detail">As of ${safe(formatDate(i.report_as_of))} · ${safe(i.report_scope||'unknown')} coverage</small></td><td>${safe(relative(i.completed_at||i.created_at))}</td><td>${safe(i.row_count)}</td><td>${safe(i.status)}${i.auto_archived_count||i.auto_reopened_count||i.auto_review_count?`<small class="col-cell-detail">${i.auto_archived_count||0} auto-archived · ${i.auto_reopened_count||0} reopened · ${i.auto_review_count||0} review</small>`:''}${i.status==='complete'?(selected.has(i.id)?' · current by report date':' · historical'):''}</td></tr>`).join('')||'<tr><td colspan="5">No imports yet.</td></tr>';
 const baseline=state.imports.find(i=>i.source==='glassquest'&&i.status==='complete');$('uploadGlassquest').disabled=!!baseline;$('glassquestImportStatus').textContent=baseline?`Baseline locked · ${formatDate(baseline.report_as_of)}. Resolve individual records from the queue.`:'One baseline permitted';}
let uploadVersion=0;
const reportNames={qbo:'QuickBooks Online',mainstreet:'Mainstreet AR Aging',glassquest:'GlassQuest baseline',qboPayments:'QBO Invoices and Received Payments',msPayments:'Mainstreet AR Payments'};
async function prepareUpload(slot,file){
 if(!file)return;if(!state.profile?.perm_admin){message('Only an administrator can import reports.',true);return;}if(state.busy||UploadReview.isSaving()){message('An import is running. Wait for it to finish.',true);return;}
 const version=++uploadVersion;
 state.pendingImport=null;$('importPreview').classList.add('hidden');UploadReview.cancelPayment();
 const input={auto:'uploadDetected',qbo:'uploadQbo',mainstreet:'uploadMainstreet',glassquest:'uploadGlassquest',msPayments:'paymentUpload',qboPayments:'qboReceiptUpload'}[slot];
 $(input).value='';
 try{message('Reading file locally…');const read=await GPCollectionFiles.readFile(file);
  if(version!==uploadVersion)return;
  const source=GPCollectionPayments.detectUpload(read.rows)||(slot==='auto'?'':slot);
  if(!source)throw Error('Report type unclear. Choose the source of this export below and check its headings. No preview is ready to save.');
  if(source==='glassquest'&&state.imports.some(i=>i.source==='glassquest'&&i.status==='complete'))throw Error('The GlassQuest baseline is already saved. Open the existing invoice to review it.');
  const isPayment=['qboPayments','msPayments'].includes(source);
  const parsed=isPayment?(source==='qboPayments'?GPCollectionPayments.parseQbo(read.rows):GPCollectionPayments.parse(read.rows)):I.parseReport(source,read.rows);
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',read.bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  if(version!==uploadVersion)return;
  if(isPayment){
   UploadReview.previewPayment(file,source==='qboPayments'?'qbo':'mainstreet',parsed,hash);
   message('Detected '+reportNames[source]+'. Saving adds comparison evidence only.');return;
  }
  if(state.imports.some(i=>i.source===source&&i.status==='complete'&&i.file_sha256===hash))throw Error('This exact file has already been imported.');
  state.pendingImport={source,file,parsed,hash};$('importAsOf').value=parsed.report_as_of||'';$('importAsOf').max=localDay();$('importKind').value=parsed.report_kind;$('importKind').disabled=true;$('importScope').value='unknown';
  const invoices=parsed.rows.filter(r=>r.transaction_type==='invoice');
  $('importPreviewSummary').innerHTML=`<p><strong>${safe(file.name)}</strong> · ${safe(reportNames[source])} · ${safe(parsed.report_kind.replace(/_/g,' '))} · ${parsed.rows.length.toLocaleString()} records · ${invoices.length.toLocaleString()} invoices · ${parsed.duplicates} exact duplicate invoice rows removed</p>${parsed.printed_total!=null?'<p>Matches printed QBO open balance · '+safe(dollars(parsed.printed_total))+'</p>':''}${parsed.warnings.map(w=>`<p class="col-notice">${safe(w)}</p>`).join('')}<div class="col-table-wrap"><table><thead><tr><th>Customer</th><th>Reference</th><th>Type</th><th>Balance</th></tr></thead><tbody>${parsed.rows.slice(0,8).map(r=>`<tr><td>${safe(r.customer_name)}</td><td>${safe(r.invoice_number||'—')}</td><td>${safe(r.transaction_type)}</td><td>${safe(dollars(r.open_balance))}</td></tr>`).join('')}</tbody></table></div>`;
  if(state.tab!=='imports')document.querySelector('.col-tab[data-tab="imports"]').click();
  snapshotEffect();$('importPreview').classList.remove('hidden');$('importPreview').scrollIntoView({behavior:'smooth',block:'nearest'});message('File read. Review the report date and coverage, then save the snapshot.');
 }catch(e){if(version===uploadVersion){message(e.message||'Could not read report.',true);$('colMessage').scrollIntoView({block:'nearest'});}}
}
function snapshotEffect(){
 const p=state.pendingImport;if(!p)return;
 const day=$('importAsOf').value,scope=$('importScope').value,kind=p.parsed.report_kind;
 const previous=I.newest(state.imports).find(i=>i.source===p.source&&I.kind(i)===kind);
 const older=day&&previous?.report_as_of&&day<previous.report_as_of;
 const coverage=kind==='account_summary'?'This report contains account totals only.':kind==='invoice_verification'?'An explicit zero on a matched invoice can verify settlement.':
  scope==='full'?'Missing invoices may be flagged for review. A missing row alone cannot establish payment.':'Missing invoices cannot be inferred from partial or unknown coverage.';
 $('snapshotEffect').textContent=older?'This report predates the saved '+previous.report_as_of+' report and will be kept as history.':coverage;
}
async function saveSnapshot(e){e.preventDefault();const p=state.pendingImport;if(!p||state.busy)return;const asOf=I.date($('importAsOf').value);if(!asOf||asOf>localDay()){message('Enter the actual report date, no later than today.',true);return;}
 state.busy=true;$('saveImport').disabled=true;$('cancelImport').disabled=true;
 try{const {data:id,error}=await supabaseClient.rpc('gp_collections_begin_snapshot',{p_source:p.source,p_file_name:p.file.name.slice(0,200),p_report_as_of:asOf,p_report_kind:p.parsed.report_kind,p_report_scope:$('importScope').value,p_sha256:p.hash,p_expected_rows:p.parsed.rows.length});if(error)throw error;
  for(let n=0;n<p.parsed.rows.length;n+=100){const {error:rowError}=await supabaseClient.from('collection_source_rows').insert(p.parsed.rows.slice(n,n+100).map(r=>({...r,import_id:id})));if(rowError)throw rowError;message(`Staging ${Math.min(n+100,p.parsed.rows.length)} / ${p.parsed.rows.length} records…`);}
  const {data:result,error:finalError}=await supabaseClient.rpc('gp_collections_commit_snapshot',{p_import_id:id});if(finalError)throw finalError;
  state.pendingImport=null;$('importPreview').classList.add('hidden');
  if(p.parsed.report_kind==='open_invoices')UploadReview.selectAging(id);
  try{await loadAll();}catch(refreshError){message('Snapshot saved. Refresh Collections to load its comparison. '+(refreshError.message||''),true);return;}
  const saved=state.imports.find(i=>i.id===id);message(`Saved ${result.rows} records.${result.historical_only?' Older report retained as history.':` ${saved?.auto_archived_count||0} automatically archived · ${saved?.auto_reopened_count||0} reopened · ${saved?.auto_review_count||0} need review. Notes and source history retained.`}`);
 }catch(e){const missing=e.code==='PGRST202'||e.code==='42703';message(missing?'Install supabase/migrations/2026-11-18-collections-intelligence.sql in Supabase SQL Editor, then retry.':`${e.message||'Import failed'}. An unfinished batch cannot update the queue.`,true);}finally{state.busy=false;$('saveImport').disabled=false;$('cancelImport').disabled=false;}
}
function updateAccountBanner(c){
 const row=state.accountReviews.get(accountKey(c));const banner=$('caseAccountBanner');
 banner.hidden=!row?.in_review;
 if(row?.in_review){
  banner.textContent='Handled at account level. Individual invoice outreach is paused. '+accountReview.planLabel(row);

 }
}
let reportCheck='loading',adviceRead=0,queueVerified=false;
function invoiceGuidance(c){
 const a=assessment(c);
 let step=I.nextStep(c,a,localDay(),state.accountReviews.get(accountKey(c))?.in_review);
 if(!queueVerified)step={path:'accounting',label:'Refresh the queue',reason:'The latest queue data could not be verified. Refresh Collections before relying on a balance.'};
 else if(step.path==='contact'&&reportCheck!=='clear'){
  const reason={loading:'Checking the saved report review before outreach.',warning:'The saved report flags this invoice. Check the finding and current balance before contacting the customer.',unavailable:'The report review is unavailable. Check the invoice in QBO before contacting the customer.'};
  step={path:'accounting',label:'Check accounting evidence',reason:reason[reportCheck]};
 }
 $('caseAdvice').textContent=step.reason;$('caseSuggested').textContent=step.label;
 $('caseSuggested').onclick=()=>{if(!queueVerified)loadAll().catch(showFailure);else setCasePath(step.path,true);};
 $('callScript').textContent=step.path==='contact'?`Hello, this is [your name] calling from GLASSPRO about invoice ${c.invoice_number}. Our QBO report dated ${a.lastReport} showed ${dollars(a.callAmount)} open. Has a payment been sent or is there an issue we can help resolve?`:'Hold outbound collection calls. '+step.reason;
}
async function checkInvoiceReview(c){
 const version=++adviceRead,host=$('caseReportLinks').querySelector('p');reportCheck='loading';invoiceGuidance(c);
 if(!host||!c.invoice_number){reportCheck='unavailable';invoiceGuidance(c);return;}
 let warning=false;
 const result=await window.GPReportReview.preview(host,supabaseClient,false,c.invoice_number,queueCustomer(c),()=>{warning=true;});
 if(version!==adviceRead||state.currentCase?.id!==c.id)return;
 reportCheck=warning?'warning':result==='clear'?'clear':'unavailable';invoiceGuidance(state.currentCase);
}
function renderCase(c){reviewPosition.opened(c,'invoice');state.returnFocus=document.activeElement;state.currentCase=c;$('caseMessage').textContent='';renderCaseIntelligence(c);$('caseTitle').textContent=queueCustomer(c);$('caseSubtitle').textContent=`Invoice ${c.invoice_number||'un-numbered'} · ${readableStatus(c.status)} · ${casePriority(c)} priority`;
 const facts=[['Supported follow-up balance',assessment(c).callAmount>0?dollars(assessment(c).callAmount):contactStatus(assessment(c))],['GlassQuest baseline',dollars(c.glassquest_balance)],['Mainstreet balance',dollars(c.mainstreet_balance)],['QBO open balance',dollars(c.qbo_balance)],['Phone',c.phone||'Not in export'],['Contact',c.contact||'Not in export'],['Customer address',[c.street_address,c.city,c.state_code,c.zip_code].filter(Boolean).join(', ')||'Not in export'],['Last purchase (Mainstreet)',c.last_purchase_text||'Not in export'],['Last payment (Mainstreet)',c.last_payment_text||'Not in export'],['EDI status',c.edi_status||'Not in export'],['EDI activity',c.edi_activity||'Not in export'],['Mainstreet imported note',c.source_collection_notes||'No note in this export'],['QBO store',c.qbo_store_name||'Not in export'],['Invoice date',formatDate(c.invoice_date)],['Due date',formatDate(c.due_date)],['Source missing from latest export',sourceCoverage(c).join(' + ')||'None'],['QBO days past due',assessment(c).overdue??'Unavailable'],['Last Mainstreet import',relative(c.mainstreet_seen_at)],['Last QBO import',relative(c.qbo_seen_at)],['Assigned to',state.staff.find(x=>x.auth_user_id===c.assigned_to)?.employee_name||(c.assigned_to?'Staff member':'Not assigned')],['Accounting fixes still needed',pendingSystems(c).join(' + ')||'None']];
 $('caseFacts').innerHTML=facts.map(([k,v])=>`<div class="col-case-fact"><small>${safe(k)}</small><b>${safe(v)}</b></div>`).join('');
 const eligibility=assessment(c);
 updateAccountBanner(c);
 if(eligibility.holds.length){const reminder=document.createElement('p');reminder.textContent=eligibility.holds.join(' · ');$('caseIntelligence').append(reminder);}
 if(eligibility.accountCredit)$('caseIntelligence').insertAdjacentHTML('beforeend',creditDetail(eligibility.accountCredit));
 const reportLinks=$('caseReportLinks');reportLinks.replaceChildren();
 if(c.invoice_number) {
   const reportLink=document.createElement('button');reportLink.type='button';reportLink.className='gp-col-button gp-col-button-quiet';
   reportLink.textContent=c.invoice_identity?.match_kind==='matched'&&assessment(c).verified?'Review payment for this invoice':'Check report evidence for this invoice';
   reportLink.onclick=()=>{closeCase();applyTab('reports',String(c.invoice_number).replace(/^INV0*(?=\d+$)/i,''));};
   const result=document.createElement('p');result.className='col-secondary';
   const archive=document.createElement('details'),label=document.createElement('summary'),host=document.createElement('div');
   label.textContent='GlassQuest invoice and payment records';archive.append(label,host);
   archive.ontoggle=()=>{if(archive.open&&!host.childElementCount)window.GPGlassQuest.mount(host,supabaseClient,{mode:'invoice',term:String(c.invoice_number),editable:false});};
   reportLinks.append(result,reportLink,archive);
 }
 void checkInvoiceReview(c);
 $('actionNote').value='';$('actionAmount').value='';
 ['contactChannel','contactOutcome','contactPerson','contactDetail','promiseDate','promiseAmount','paymentReference','caseTags','nextActionText'].forEach(id=>$(id).value='');$('actionType').value='note';$('nextFollowup').value=c.next_follow_up||'';$('needsMainstreet').checked=true;$('needsQbo').checked=true;updateActionUI();
 $('assigneeSelect').innerHTML='<option value="">Unassigned</option>'+state.staff.filter(s=>s.auth_user_id&&s.active).map(s=>`<option value="${safe(s.auth_user_id)}">${safe(s.employee_name)}</option>`).join('');
 $('assigneeSelect').value=c.assigned_to||'';if(!state.profile?.perm_admin){$('assigneeSelect').disabled=true;}else $('assigneeSelect').disabled=false;
 setCasePath('');
 $('caseOverlay').classList.remove('hidden');document.body.style.overflow='hidden';$('closeCase').focus();$('caseHistory').textContent='Loading activity…';$('caseSourceEvidence').textContent='Loading source evidence…';$('accountNotesHistory').textContent='Loading customer-wide notes…';
 loadCaseHistory(c.id).catch(e=>$('caseHistory').textContent=e.message||'Could not load history.');
 state.currentEvidence=[];$('exportCaseEvidence').disabled=true;
 loadCaseEvidence(c).catch(e=>{if(state.currentCase?.id===c.id)$('caseSourceEvidence').textContent=e.message||'Could not load accounting evidence.';});
 $('accountNoteForm').classList.toggle('hidden',!!c.legacy_unmatched);
 if(c.legacy_unmatched){
  state.currentAccountNotes=[];$('accountNotesHistory').textContent='Link the customer account to view and add customer-wide notes.';
 }else loadAccountNotes(c).catch(e=>$('accountNotesHistory').textContent=e.message||'Could not load account notes.');}
function closeCase(){$('caseOverlay').classList.add('hidden');document.body.style.overflow='';state.currentCase=null;state.returnFocus?.focus();}
function updateActionUI(){const t=$('actionType').value;
 $('actionNext').hidden=!t;$('actionExtras').open=t==='promise'||t==='payment_claim';$('resolvedFlags').classList.toggle('hidden',t!=='rectified');if(t==='confirm_mainstreet'&&state.currentCase&&!state.currentCase.needs_mainstreet_update)message('This case does not have a Mainstreet correction pending.',true);}
const evidenceLabels={source_row:'Source row',transaction_ref:'Transaction ID',ref1:'Reference 1',ref2:'Reference 2',ref3:'Reference 3',address:'Street address',city:'City',state:'State',zip_code:'Zip code',contact:'Mainstreet contact',phone:'Phone',collection_notes:'Mainstreet collection notes',last_payment:'Last payment',last_purchase:'Last purchase',aging_current:'Current bucket',aging_over_30:'30+ days',aging_over_60:'60+ days',aging_over_90:'90+ days',aging_over_120:'120+ days',edi_status:'EDI status',edi_activity:'EDI activity',store_full_name:'QBO store',report_row:'QBO CSV row',source_customer_heading:'Customer header',transaction_number:'QBO transaction number',past_due_text:'Past due field',original_date:'Original date text',original_due_date:'Original due date text'};
const field=(key,value)=>`<div class="col-source-field"><span>${safe(evidenceLabels[key]||key.replaceAll('_',' '))}</span>${safe(value)}</div>`;
function formatActivityDetail(k,v){const labels={channel:'Method',outcome:'Outcome',contact_person:'Spoke with',contact_detail:'Phone/email',promise_date:'Promise due',promise_amount:'Promise $',payment_reference:'Payment reference',next_action:'Next action',tags:'Tags'};return `${labels[k]||k}: ${k==='promise_amount'?dollars(v):v}`;}
async function loadCaseHistory(id){const {data,error}=await supabaseClient.from('collection_actions').select('action_type,note,details,amount,recorded_by,created_at,next_follow_up,needs_mainstreet_update,needs_qbo_update').eq('case_id',id).order('created_at',{ascending:false}).limit(300);if(error)throw error;
 if(!state.currentCase||state.currentCase.id!==id)return;state.currentActivities=data||[];
 $('caseHistory').innerHTML=state.currentActivities.map(a=>{const user=state.staff.find(s=>s.auth_user_id===a.recorded_by)?.employee_name||'Employee';const details=Object.entries(a.details||{}).filter(([k,v])=>v!==null&&v!==undefined&&String(v).trim()!=='');return `<div class="col-history-entry"><strong>${safe(a.action_type.replace(/_/g,' '))}</strong> · ${safe(user)} <small>${safe(relative(a.created_at))}${a.amount!==null?' · '+safe(dollars(a.amount)):''}${a.next_follow_up?' · Follow up '+safe(formatDate(a.next_follow_up)):''}</small>${details.length?`<div class="col-details">${details.map(([k,v])=>`<span>${safe(formatActivityDetail(k,v))}</span>`).join('')}</div>`:''}${a.note?`<p>${safe(a.note)}</p>`:''}</div>`;}).join('')||'<p class="col-secondary">No invoice activity recorded yet.</p>';}
async function loadAccountNotes(c){const notes=await accountReview.readNotes(c);
 if(state.currentCase?.id!==c.id)return;state.currentAccountNotes=notes;
 const ordered=[...state.currentAccountNotes].sort((a,b)=>Number(b.highlighted)-Number(a.highlighted)||Date.parse(b.created_at)-Date.parse(a.created_at));
 $('accountNotesHistory').innerHTML=ordered.map(n=>{const user=state.staff.find(s=>s.auth_user_id===n.recorded_by)?.employee_name||'Employee';return `<div class="col-history-entry ${n.highlighted?'col-highlight-note':''}"><strong>${n.highlighted?'★ ':''}${safe(n.subject||n.category)}</strong> <span class="col-badge">${safe(n.category)}</span><small>${safe(user)} · ${safe(relative(n.created_at))}</small><p>${safe(n.note)}</p></div>`;}).join('')||'<p class="col-secondary">No customer-wide notes yet.</p>';}
async function loadCaseEvidence(c){const latest=state.imports.filter(i=>i.status==='complete');
 const ids=[...new Set([...I.selectedImports(latest).map(i=>i.id),c.mainstreet_import_id,c.qbo_import_id,c.glassquest_import_id].filter(Boolean))];
 const keys=[c.case_key,c.glassquest_case_key].filter(Boolean);
 const customerIds=latest.filter((i,ix,arr)=>arr.findIndex(j=>j.source===i.source)===ix).map(i=>i.id);
 const [data,nearbyRows,history]=await Promise.all([
  ids.length?fetchAll(supabaseClient.from('collection_source_rows').select('*').in('import_id',ids).in('case_key',keys).order('id'),500,180000):[],
  customerIds.length?supabaseClient.from('collection_source_rows').select('*').in('import_id',customerIds).eq('normalized_customer',c.normalized_customer).neq('transaction_type','invoice').limit(120):{data:[]},
  supabaseClient.from('collection_source_rows').select('id,import_id,source,open_balance,original_amount,transaction_date,transaction_type,invoice_number').in('case_key',keys).order('id',{ascending:false}).limit(120)
 ]);
 if(nearbyRows.error)throw nearbyRows.error;
 if(history.error)throw history.error;
 const neighboring=nearbyRows.data||[],historic=history.data;
 if(!state.currentCase||state.currentCase.id!==c.id)return;
 $('exportCaseEvidence').disabled=false;
 state.historicalEvidence=historic||[];
 state.currentEvidence=[...data,...neighboring.filter(n=>!data.some(d=>d.id===n.id))];
 const headerRow=r=>`${r.source.toUpperCase()} · ${r.transaction_type} · ${r.invoice_number||'no reference'} · ${formatDate(r.transaction_date)} · ${dollars(r.open_balance)} open`;
 const present=data.map(r=>`<div class="col-source-block"><h5>${safe(headerRow(r))}</h5><div class="col-source-grid">${[['Invoice',r.invoice_number||'—'],['Original amount',dollars(r.original_amount)],['Open balance',dollars(r.open_balance)],['Due date',formatDate(r.due_date)],['Days overdue',r.days_past_due??'—'],['Aging bucket',r.aging_bucket||'—']].map(([k,v])=>field(k,v)).join('')}</div><details class="col-evidence-more"><summary>All other ${safe(r.source)} exported data fields</summary><div class="col-source-grid">${Object.entries(r.raw||{}).map(([k,v])=>field(k,v===null||v===''?'—':v)).join('')}</div></details></div>`).join('');
 const nearby=neighboring.map(r=>`<tr><td>${safe(r.source.toUpperCase())}</td><td>${safe(r.transaction_type)}</td><td>${safe(r.invoice_number||'—')}</td><td>${safe(formatDate(r.transaction_date))}</td><td>${safe(dollars(r.original_amount))}</td><td>${safe(dollars(r.open_balance))}</td></tr>`).join('');
 const historical=state.historicalEvidence.map(r=>{const i=state.imports.find(j=>j.id===r.import_id);return `<tr><td>${safe(r.source.toUpperCase())}</td><td>${safe(i?relative(i.completed_at||i.created_at):'Previous import')}</td><td>${safe(i?.report_as_of||'—')}</td><td>${safe(dollars(r.open_balance))}</td></tr>`;}).join('');
 $('caseSourceEvidence').innerHTML=(present||'<p class="col-secondary">This invoice was not present in a retained source snapshot, or its current source import is incomplete.</p>')+
 `<div class="col-source-block"><h5>Other transactions for this customer · ${neighboring.length} shown</h5><p class="col-secondary">Payments, credits and adjustments can help research a balance. They are not automatically matched or applied to the invoice.</p><div class="col-source-table"><table><thead><tr><th>System</th><th>Type</th><th>Reference</th><th>Date</th><th>Amount</th><th>Open</th></tr></thead><tbody>${nearby||'<tr><td colspan="6">No non-invoice transactions in the latest customer snapshot.</td></tr>'}</tbody></table></div></div>
 <div class="col-source-block"><h5>Invoice balance history · up to 120 source rows</h5><p class="col-secondary">A historical import trend is not proof that a payment posted. Confirm timing and invoice identity before taking action.</p><div class="col-source-table"><table><thead><tr><th>System</th><th>Imported</th><th>Report as of</th><th>Open balance</th></tr></thead><tbody>${historical||'<tr><td colspan="4">No saved balance history.</td></tr>'}</tbody></table></div></div>`;
}
async function saveAccountNote(e){e.preventDefault();const c=state.currentCase;if(!c||c.legacy_unmatched||state.busy)return;const note=$('accountNoteText').value.trim();if(!note){message('Enter a customer-wide note before saving.',true);return;}
 state.busy=true;$('saveAccountNote').disabled=true;try{const {error}=await supabaseClient.from('collection_account_notes').insert({normalized_customer:c.normalized_customer,customer_name:c.customer_name,category:$('accountNoteCategory').value,subject:$('accountNoteSubject').value.trim(),note,highlighted:$('accountNotePin').checked,recorded_by:state.authId});if(error)throw error;
 $('accountNoteForm').reset();await loadAccountNotes(c);message('Customer-wide note saved securely with your employee account and timestamp.');}catch(err){message(err.message||'Could not save note.',true);}finally{state.busy=false;$('saveAccountNote').disabled=false;}}
function offerCsv(filename,head,rows){const blob=new Blob([C.toCsv(head,rows)],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function exportCaseHistory(){const c=state.currentCase;if(!c)return;const rows=state.currentActivities.map(a=>[a.created_at,a.action_type,a.note,a.amount??'',a.recorded_by,a.next_follow_up||'',...['channel','outcome','contact_person','contact_detail','promise_date','promise_amount','payment_reference','next_action','tags'].map(k=>a.details?.[k]??'')]);
 offerCsv(`GLASSPRO-Collection-Activity-${String(c.invoice_number||'case').replace(/[^a-z0-9-]/gi,'_')}.csv`,['Recorded at','Action','Notes','Amount','Employee Auth ID','Next follow-up','Method','Outcome','Person','Contact used','Promise date','Promise amount','Payment reference','Next action','Tags'],rows);}
function exportCaseEvidence(){const c=state.currentCase;if(!c)return;const keys=[...new Set(state.currentEvidence.flatMap(r=>Object.keys(r.raw||{})))];const headers=['System','Customer','Invoice','Transaction type','Transaction date','Due date','Days overdue','Original amount','Open balance','Phone','Contact','Aging bucket',...keys];
 const rows=state.currentEvidence.map(r=>[r.source,r.customer_name,r.invoice_number||'',r.transaction_type,r.transaction_date||'',r.due_date||'',r.days_past_due??'',r.original_amount,r.open_balance,r.phone||'',r.contact||'',r.aging_bucket||'',...keys.map(k=>r.raw?.[k]??'')]);offerCsv(`GLASSPRO-Collection-Evidence-${String(c.invoice_number||'case').replace(/[^a-z0-9-]/gi,'_')}.csv`,headers,rows);}
async function saveCaseAction(e){e.preventDefault();const c=state.currentCase;if(!c||state.busy)return;const type=$('actionType').value,note=$('actionNote').value.trim(),amount=$('actionAmount').value.trim()?Number($('actionAmount').value):null;let follow=$('nextFollowup').value||null;
 const details={channel:$('contactChannel').value,outcome:$('contactOutcome').value,contact_person:$('contactPerson').value.trim(),contact_detail:$('contactDetail').value.trim(),promise_date:$('promiseDate').value,promise_amount:$('promiseAmount').value.trim()||'',payment_reference:$('paymentReference').value.trim(),next_action:$('nextActionText').value.trim(),tags:$('caseTags').value.trim()};
 if(type==='promise'&&!follow&&details.promise_date)follow=details.promise_date;
 if(['rectified','disputed','confirm_mainstreet','confirm_qbo'].includes(type)&&note.length<4){message('Please enter a short explanation of this action.',true);return;}
 if(type==='promise'&&!details.promise_date&&!follow){message('Add the promised payment date or a follow-up date for this promise.',true);return;}
 if(type==='rectified'&&!window.confirm('Record this collection as resolved in GLASSPRO? This will NOT mark an invoice paid or update Mainstreet/QBO.'))return;
 state.busy=true;$('saveAction').disabled=true;
 try{const assignee=$('assigneeSelect').value||null;if(state.profile.perm_admin&&assignee!==(c.assigned_to||null)){const a=await supabaseClient.rpc('gp_collections_assign',{p_case_id:c.id,p_assignee:assignee,p_follow_up:follow});if(a.error)throw a.error;}
 const {error}=await supabaseClient.rpc('gp_collections_record_action',{p_case_id:c.id,p_action:type,p_note:note,p_follow_up:follow,p_amount:amount,p_need_mainstreet:$('needsMainstreet').checked,p_need_qbo:$('needsQbo').checked,p_details:details});if(error)throw error;
 closeCase();message('Collection activity saved with employee attribution. Any accounting changes remain pending until explicitly confirmed.');await loadAll();
 }catch(err){message(err.message||'Failed to save collection action.',true);}finally{state.busy=false;$('saveAction').disabled=false;}}
async function claimCase(){const c=state.currentCase;if(!c||state.busy)return;state.busy=true;try{const {error}=await supabaseClient.rpc('gp_collections_assign',{p_case_id:c.id,p_assignee:state.authId,p_follow_up:$('nextFollowup').value||null});if(error)throw error;closeCase();await loadAll();message('Case assigned to your account.');}catch(e){message(e.message,true);}finally{state.busy=false;}}
async function loadStaff(){const {data,error}=await supabaseClient.from('app_users').select('auth_user_id,employee_name,active,perm_collections,perm_admin').eq('active',true).order('employee_name');if(!error){state.staff=(data||[]).filter(x=>x.perm_collections||x.perm_admin);}else state.staff=[{auth_user_id:state.authId,employee_name:state.profile.employee_name,active:true}];}
function easternMidnight(day){const [yy,mm,dd]=String(day).split('-').map(Number);const guess=new Date(Date.UTC(yy,mm-1,dd));if(!yy||!mm||!dd||Number.isNaN(+guess))throw Error('Invalid report date');const z=easternParts(guess);const wall=Date.UTC(+z.year,+z.month-1,+z.day,+z.hour,+z.minute);return new Date(+guess+(+guess-wall));}
function boundsForDay(day){const start=easternMidnight(day);const next=new Date(Date.parse(day+'T12:00:00Z'));next.setUTCDate(next.getUTCDate()+1);const tomorrow=next.toISOString().slice(0,10);return[start.toISOString(),easternMidnight(tomorrow).toISOString()];}
async function loadCloseout(){if(!state.profile)return;const day=$('closeoutDate').value||localDay();state.day=day;$('exportCloseout').disabled=true;const [from,to]=boundsForDay(day);
 const [actions,notes]=await Promise.all([
 fetchAll(supabaseClient.from('collection_actions').select('case_id,action_type,note,details,amount,recorded_by,created_at,needs_mainstreet_update,needs_qbo_update').gte('created_at',from).lt('created_at',to).order('created_at',{ascending:false}),500,10000),
 fetchAll(supabaseClient.from('collection_account_notes').select('normalized_customer,customer_name,category,subject,note,recorded_by,created_at,highlighted').gte('created_at',from).lt('created_at',to).order('created_at',{ascending:false}),500,10000)]);
 state.todayActions=actions;state.todayAccountNotes=notes;renderCloseout();$('exportCloseout').disabled=false;}
function closeoutData(){const pending=state.cases.filter(c=>pendingSystems(c).length);const diffs=state.cases.filter(c=>exceptionDiff(c)!==null&&Math.abs(exceptionDiff(c))>0.01);const resolved=state.todayActions.filter(a=>a.action_type==='rectified');const confirmed=state.todayActions.filter(a=>a.action_type==='confirm_mainstreet'||a.action_type==='confirm_qbo');return{pending,diffs,resolved,confirmed};}
function renderCloseout(){const {pending,diffs,resolved,confirmed}=closeoutData();$('closeoutSummary').innerHTML=`<div class="col-mini-stat">Resolved on selected date<b>${resolved.length}</b></div><div class="col-mini-stat">System updates confirmed<b>${confirmed.length}</b></div><div class="col-mini-stat">Accounting corrections still open<b>${pending.length}</b></div><div class="col-mini-stat">Balance discrepancies to review<b>${diffs.length}</b></div><div class="col-mini-stat">Account-wide notes added<b>${state.todayAccountNotes.length}</b></div>`;
 $('pendingList').innerHTML=pending.length?pending.map(c=>`<div class="col-flag"><strong>${safe(c.customer_name)} · ${safe(c.invoice_number||'No invoice')}</strong><br><span>Needs fixing in: <strong>${safe(pendingSystems(c).join(' and '))}</strong> · ${safe(dollars(caseValue(c)))} · ${safe(readableStatus(c.status))}</span> <button type="button" class="col-open-case" data-case-id="${safe(c.id)}">Review</button></div>`).join(''):'<p class="col-empty">No GLASSPRO resolutions currently await external accounting confirmation.</p>';
 $('dailyActionsTable').innerHTML=state.todayActions.map(a=>{const c=caseById(a.case_id),staff=state.staff.find(u=>u.auth_user_id===a.recorded_by);return `<tr><td>${safe(relative(a.created_at))}</td><td>${safe(c?.customer_name||'Case')} · ${safe(c?.invoice_number||'')}</td><td>${safe(a.action_type.replace(/_/g,' '))}</td><td>${safe(staff?.employee_name||'Employee')}</td><td>${safe(a.note||'')}${a.details?.next_action?`<br><small>Next: ${safe(a.details.next_action)}</small>`:''}${a.details?.payment_reference?`<br><small>Ref: ${safe(a.details.payment_reference)}</small>`:''}</td></tr>`;}).join('')||(state.todayAccountNotes.length?'':'<tr><td colspan="5">No collection actions recorded on this date.</td></tr>');
 $('dailyActionsTable').innerHTML+=state.todayAccountNotes.map(n=>{const staff=state.staff.find(u=>u.auth_user_id===n.recorded_by);return `<tr><td>${safe(relative(n.created_at))}</td><td>${safe(n.customer_name)} · all invoices</td><td>Account note · ${safe(n.category)}</td><td>${safe(staff?.employee_name||'Employee')}</td><td><strong>${safe(n.subject)}</strong><br>${safe(n.note)}</td></tr>`;}).join('');
 const onlyOne=state.cases.filter(c=>(c.mainstreet_balance===null)!==(c.qbo_balance===null)).length;
 $('closeoutExceptions').innerHTML=`<div class="col-mini-stat">${diffs.length} matched balance discrepancies · ${onlyOne} invoices only in one source · ${state.credits.length} negative QBO balances · ${state.cases.filter(c=>sourceCoverage(c).length).length} missing from newest snapshot. Use Source reconciliation to review details.</div>`;}
function exportCloseout(){const {pending,diffs}=closeoutData();const date=state.day||localDay();const rows=[];
 for(const c of pending)rows.push(['PENDING EXTERNAL CORRECTION',date,c.customer_name,c.invoice_number||'',dollars(caseValue(c)),pendingSystems(c).join(' + '),'Confirm correction in source system',readableStatus(c.status),'','','','','','','','','','']);
 for(const a of state.todayActions){const c=caseById(a.case_id);rows.push(['DAILY COLLECTION ACTION',date,c?.customer_name||'',c?.invoice_number||'',a.amount==null?'':dollars(a.amount),'GLASSPRO',a.action_type.replace(/_/g,' '),relative(a.created_at),a.note||'',a.details?.channel||'',a.details?.outcome||'',a.details?.contact_person||'',a.details?.contact_detail||'',a.details?.promise_date||'',a.details?.promise_amount||'',a.details?.payment_reference||'',a.details?.next_action||'',a.details?.tags||'']);}
 for(const n of state.todayAccountNotes)rows.push(['DAILY CUSTOMER-WIDE NOTE',date,n.customer_name,'','', 'GLASSPRO',n.category,relative(n.created_at),`${n.subject}: ${n.note}`,'','','','','','','','','']);
 for(const c of diffs)rows.push(['BALANCE DIFFERENCE - REVIEW',date,c.customer_name,c.invoice_number||'',dollars(exceptionDiff(c)),'Mainstreet + QBO','Verify invoice number, customer and as-of dates',readableStatus(c.status),'','','','','','','','','','']);
 for(const c of state.cases.filter(c=>(c.mainstreet_balance===null)!==(c.qbo_balance===null)))rows.push(['ONE-SOURCE INVOICE - REVIEW',date,c.customer_name,c.invoice_number||'',dollars(caseValue(c)),c.mainstreet_balance!==null?'Mainstreet':'QBO','Check export scope and reconcile before contacting',readableStatus(c.status),'','','','','','','','','','']);
 for(const c of state.cases.filter(c=>sourceCoverage(c).length))rows.push(['MISSING FROM LATEST EXPORT',date,c.customer_name,c.invoice_number||'',dollars(caseValue(c)),sourceCoverage(c).join(' + '),'Verify payment/application and report scope',readableStatus(c.status),'','','','','','','','','','']);
 for(const r of state.credits)rows.push(['NEGATIVE QBO BALANCE - REVIEW',date,r.customer_name,r.invoice_number||'',dollars(r.open_balance),'QBO','Verify credit/payment application',r.transaction_type,'','','','','','','','','','']);
 const text=C.toCsv(['Category','Report Date','Customer','Invoice','Amount / Difference','System','Next Step','Status / Recorded Time','Notes','Contact method','Outcome','Person','Contact used','Promised date','Promised amount','Payment reference','Next action','Tags'],rows);
 const blob=new Blob([text],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`GLASSPRO-Collections-Closeout-${date}.csv`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);message(`Exported ${rows.length} closeout entries. No changes were sent to accounting systems.`);}
function renderAutomaticReview(){const seen=new Set(),rows=[];for(const run of state.reconciliationRuns){for(const item of run.review_details||[]){if(seen.has(item.case_id))continue;seen.add(item.case_id);const c=caseById(item.case_id);if(c&&c.status!=='reconciled')rows.push({...item,c});}}$('automaticReview').innerHTML=rows.length?rows.map(r=>`<div class="col-flag"><strong>${safe(r.c.customer_name)} · ${safe(r.invoice||r.c.invoice_number||'')}</strong><p>${safe(r.reason)}</p><button type="button" class="col-open-case" data-case-id="${safe(r.case_id)}">Review invoice</button></div>`).join(''):'<p class="col-secondary">No outstanding review items in the last ten reconciliation runs. Import a QBO Invoice List or use Reconcile verified balances to check current evidence.</p>';}
function renderFreshness(){
 const sources=['mainstreet','qbo','glassquest'];
 $('sourceFreshness').innerHTML=sources.map(src=>{const i=state.imports.find(i=>i.source===src&&i.status==='complete'&&i.report_kind!=='account_summary');return `<div><strong>${sourceName(src)}</strong><span>${i?`As of ${safe(formatDate(i.report_as_of))} · ${safe((i.report_kind||'legacy report').replace(/_/g,' '))}`:'No report loaded'}</span></div>`;}).join('');
}
function renderLegacyProgress(){
 const originals=state.cases.filter(c=>c.glassquest_import_id&&!c.legacy_linked_to&&Number(c.glassquest_balance)>0),archived=originals.filter(c=>c.status==='reconciled'&&!assessment(c).reappeared),unmatched=originals.filter(c=>c.legacy_unmatched),verified=originals.filter(c=>assessment(c).category==='verified');
 const baseline=state.imports.find(i=>i.source==='glassquest'&&i.status==='complete');
 $('legacyProgress').innerHTML=baseline?`<div><span class="col-kicker">GLASSQUEST WIND-DOWN</span><h4>${originals.length-archived.length} invoices remaining <small>of ${originals.length} positive baseline invoices</small></h4><p>${unmatched.length} need customer matching · ${verified.length} verified zero · ${archived.length} archived</p><progress max="${Math.max(1,originals.length)}" value="${archived.length}" aria-label="GlassQuest invoices cleared"></progress></div><button type="button" class="gp-col-button gp-col-button-quiet" id="viewLegacy">Review GlassQuest</button>`:'';
 $('legacyProgress').classList.toggle('hidden',!baseline);
 $('viewLegacy')?.addEventListener('click',()=>{$('queueSource').value='glassquest';$('queueStatus').value='active';$('queueEvidence').value='all';renderQueue();});
}
function renderCaseIntelligence(c){
 const a=assessment(c),q=a.qbo;
 $('caseIntelligence').innerHTML=`<span class="col-badge ${safe(a.category)}">${safe(a.label)}</span><h4 class="col-intelligence-title">${a.category==='missing'?'Verify before contacting':a.category==='unmatched'?'Identify the customer first':a.category==='verified'?'Ready for a documented clearance':'Invoice evidence'}</h4><p>${safe(a.category==='missing'?'This invoice is absent from a newer complete QBO open-invoice report. It may be settled, excluded or not migrated. An Invoice List row with explicit zero balance is needed to verify settlement.':a.category==='unmatched'?'This GlassQuest row has no customer name. Match it to a verified customer invoice; invoice numbers alone are never merged automatically.':a.category==='verified'?'The newest matched QBO Invoice List row explicitly shows zero remaining balance. Review the payment, credit or write-off and archive with a note.':a.category==='reappeared'?'A newer QBO invoice shows a positive balance after this case was cleared. Reopen the case and investigate.':'Use the report date and source fields below to verify the next action. Customer payments and credits are shown as context and are not automatically applied to this invoice.')}</p>${q?`<small>QBO invoice evidence: ${safe(dollars(q.open_balance))} · ${safe(formatDate(q.import?.report_as_of))} · ${safe(q.import?.file_name||'Historical snapshot')}</small>`:''}`;
 const proof=c.invoice_identity;
 if(proof){
  const evidence=document.createElement('p');
  evidence.textContent=[identitySummary(c),'Invoice '+proof.invoice_number,formatDate(proof.invoice_date),
   'Original '+dollars(proof.original_amount),proof.quest_account&&'GlassQuest customer ID '+proof.quest_account].filter(Boolean).join(' · ');
  $('caseIntelligence').append(evidence);
 }
 if(c.customer_id)$('caseIntelligence').innerHTML+=`<p><a class="col-customer-profile-link" href="customers.html?customer=${encodeURIComponent(c.customer_id)}">Open customer profile &amp; unified notes</a></p>`;
 $('legacyLinkForm').classList.toggle('hidden',!(c.legacy_unmatched&&!c.legacy_linked_to&&state.profile?.perm_admin));
 $('manualClearForm').reset();
 $('manualClearForm').classList.toggle('hidden',c.status==='reconciled'||!!c.legacy_linked_to);
 updateManualInsurance();
 $('clearVerifiedForm').classList.toggle('hidden',a.category!=='verified');$('clearVerifiedNote').value='';
 const insuranceFields=$('insuranceClearanceFields');
 insuranceFields.disabled=!a.insurance;insuranceFields.classList.toggle('hidden',!a.insurance);
 $('insurerRemittance').value='';$('insurerQboPosting').value='';
 $('legacyCustomer').value='';$('legacyLinkNote').value='';
 $('legacyTarget').replaceChildren();
}
function prepareLegacyTargets(c){
 if($('legacyTarget').options.length)return;
 const candidates=state.cases.filter(t=>t.id!==c.id&&!t.legacy_unmatched&&!t.legacy_linked_to&&!t.glassquest_import_id).sort((a,b)=>Number(C.num(b.invoice_number)===C.num(c.invoice_number))-Number(C.num(a.invoice_number)===C.num(c.invoice_number))||a.customer_name.localeCompare(b.customer_name));
 $('legacyTarget').innerHTML='<option value="">Create a case for a verified customer below</option>'+candidates.map(t=>`<option value="${safe(t.id)}">${C.num(t.invoice_number)===C.num(c.invoice_number)?'Possible number match · ':''}${safe(t.customer_name)} · ${safe(t.invoice_number||'No invoice')}</option>`).join('');
}
function setCasePath(path,focus=false){
 const c=state.currentCase;if(!c)return;
 if(path==='account'){accountReview.open(c);return;}
 const archived=c.status==='reconciled',named=!!accountKey(c),a=assessment(c);
 const titles={clear:'Why are you clearing this invoice?',contact:'What did the customer report?',accounting:'What needs an accounting review?',note:'What would you like to record?',verified:'Document the verified settlement'};
 $('guideTitle').textContent=titles[path]||'What are you reviewing?';
 $('caseNext').hidden=!!path;$('guideBack').hidden=!path;$('casePaths').hidden=!!path;
 const options=$('casePaths').querySelectorAll('[data-path]');
 for(const b of options)b.hidden=(['clear','contact'].includes(b.dataset.path)&&archived)||(b.dataset.path==='account'&&!named);
 $('caseAccountReview').hidden=!named;
 $('manualClearForm').classList.toggle('hidden',path!=='clear'||archived||!!c.legacy_linked_to);
 $('guideVerified').hidden=path!=='clear'||a.category!=='verified';
 $('clearVerifiedForm').classList.toggle('hidden',path!=='verified'||a.category!=='verified');
 $('legacyLinkForm').classList.toggle('hidden',path!=='accounting'||!c.legacy_unmatched||!!c.legacy_linked_to||!state.profile?.perm_admin);
 if(!$('legacyLinkForm').classList.contains('hidden'))prepareLegacyTargets(c);
 const paths={contact:['contacted','no_answer','left_voicemail','statement_sent','payment_claim','promise','promise_broken','wrong_number','disputed'],
  accounting:['research',...(!archived?['disputed','rectified']:[]),...(c.needs_mainstreet_update&&!c.mainstreet_confirmed_at?['confirm_mainstreet']:[]),...(c.needs_qbo_update&&!c.qbo_confirmed_at?['confirm_qbo']:[])],
  note:['note',...(archived||c.status==='resolved_pending'?['reopen']:[])]};
 const choices=paths[path]||[];const action=$('actionType');
 $('caseActionForm').hidden=!choices.length;
 for(const o of action.options){o.disabled=!!o.value&&!choices.includes(o.value);o.hidden=o.disabled;}
 action.value=choices.length===1?choices[0]:'';
 $('guideActionPrompt').textContent=path==='accounting'?'Accounting action':path==='note'?'Invoice action':'Contact outcome';
 updateActionUI();
 if(focus)$('guideTitle').focus();
}
function updateManualInsurance(){
 const c=state.currentCase,reason=$('manualClearReason').value;
 if(c){
  const q=assessment(c).qbo,balance=q?' QBO balance on file: '+dollars(q.open_balance)+'.':'';
  $('clearEffect').textContent=reason?'You are clearing '+queueCustomer(c)+' · invoice '+(c.invoice_number||'unnumbered')+' as '+reason+' in GLASSPRO.'+balance+' Any correction to QBO or Mainstreet must be made there.':'Choose the outcome you verified. If the customer only reported a payment, record their reference first.';
 }
 const fields=$('manualInsuranceFields'),needed=state.currentCase&&assessment(state.currentCase).insurance&&$('manualClearReason').value==='paid';
 fields.disabled=!needed;fields.classList.toggle('hidden',!needed);
}
async function clearFromQueue(e){
 e.preventDefault();
 if(state.busy||!state.currentCase)return;
 const c=state.currentCase,reason=$('manualClearReason').value,button=e.submitter;
 if(!['paid','deleted','voided'].includes(reason))return;
 if(!window.confirm('Clear '+queueCustomer(c)+' · invoice '+(c.invoice_number||'unnumbered')+' as '+reason+' in GLASSPRO?'))return;
 state.busy=true;button.disabled=true;
 try{
  const args={p_case_id:c.id,p_reason:reason,p_note:$('manualClearNote').value.trim()};
  if(!$('manualInsuranceFields').disabled){args.p_remittance=$('manualRemittance').value.trim();args.p_qbo_reference=$('manualPosting').value.trim();}
  const {error}=await supabaseClient.rpc('gp_clear_collection_from_queue',args);
  if(error)throw error;
  closeCase();
  const saved=`Invoice ${c.invoice_number||''} cleared as ${reason}. Find it under Archived / reconciled.`;
  try{await loadAll();message(saved);}catch{message(saved+' Refresh Collections to reload the queue.',true);}
 }catch(err){message(err.message||'Could not clear invoice.',true);}finally{state.busy=false;button.disabled=false;}
}
async function saveVerified(e){e.preventDefault();if(!state.currentCase||state.busy)return;state.busy=true;const button=e.submitter;button.disabled=true;try{const insurance=assessment(state.currentCase).insurance;
 const args={p_case_id:state.currentCase.id,p_note:$('clearVerifiedNote').value};
 if(insurance){args.p_remittance=$('insurerRemittance').value.trim();args.p_qbo_reference=$('insurerQboPosting').value.trim();}
 const {error}=await supabaseClient.rpc(insurance?'gp_collections_clear_insurance':'gp_collections_clear_verified',args);if(error)throw error;closeCase();await loadAll();message('Verified settlement archived. Its records, evidence and notes remain searchable.');}catch(err){message(err.message||'Could not clear invoice.',true);}finally{state.busy=false;button.disabled=false;}}
async function linkLegacy(e){e.preventDefault();if(!state.currentCase||state.busy)return;state.busy=true;const button=e.submitter;button.disabled=true;try{const {data:id,error}=await supabaseClient.rpc('gp_collections_link_quest',{p_legacy_id:state.currentCase.id,p_target_id:$('legacyTarget').value||null,p_customer:$('legacyCustomer').value||null,p_note:$('legacyLinkNote').value});if(error)throw error;closeCase();await loadAll();if(caseById(id))renderCase(caseById(id));message('Verified GlassQuest link saved. Original evidence and both case histories remain available in the notes registry.');}catch(err){message(err.message||'Could not link invoice.',true);}finally{state.busy=false;button.disabled=false;}}
async function loadRegistry(){
 $('notesCount').textContent='Loading complete note history…';
 const [actions,notes]=await Promise.all([
  fetchAll(supabaseClient.from('collection_actions').select('*').order('created_at',{ascending:false}),500,60000),
  fetchAll(supabaseClient.from('collection_account_notes').select('*').order('created_at',{ascending:false}),500,60000)
 ]);
 state.registry=[...actions.map(a=>{const c=caseById(a.case_id);return{...a,registry_type:'invoice',customer_name:c?.customer_name||'Historical case',invoice_number:c?.invoice_number||'',category:a.action_type,subject:a.action_type.replace(/_/g,' ')};}),...notes.map(n=>({...n,registry_type:'account',invoice_number:'',details:{}}))].sort((a,b)=>b.created_at.localeCompare(a.created_at));
 const chosen=$('notesAuthor').value,category=$('notesCategory').value;
 const authors=new Map(state.staff.map(u=>[u.auth_user_id,u.employee_name]));for(const r of state.registry)if(r.recorded_by&&!authors.has(r.recorded_by))authors.set(r.recorded_by,'Former / unavailable employee · '+r.recorded_by.slice(0,8));
 $('notesAuthor').innerHTML='<option value="all">Everyone</option>'+[...authors].map(([id,name])=>`<option value="${safe(id)}">${safe(name)}</option>`).join('');$('notesAuthor').value=authors.has(chosen)?chosen:'all';
 const categories=[...new Set(state.registry.map(r=>r.category))].sort();$('notesCategory').innerHTML='<option value="all">All categories</option>'+categories.map(c=>`<option value="${safe(c)}">${safe(c.replace(/_/g,' '))}</option>`).join('');$('notesCategory').value=categories.includes(category)?category:'all';
 renderRegistry();
}
function filteredRegistry(){const search=$('notesSearch').value.trim().toLowerCase(),customer=C.name($('notesCustomer').value),type=$('notesType').value,author=$('notesAuthor').value,category=$('notesCategory').value,from=$('notesFrom').value,to=$('notesTo').value;
 return state.registry.filter(r=>{
  const day=easternParts(new Date(r.created_at)),stamp=`${day.year}-${day.month}-${day.day}`;
  return (!from||stamp>=from)&&(!to||stamp<=to)&&(author==='all'||r.recorded_by===author)&&(category==='all'||r.category===category)&&(!customer||C.name(r.customer_name).includes(customer))&&(type==='all'||(type==='verification'?['verified_clearance','glassquest_customer_link'].includes(r.details?.event):r.registry_type===type))&&(!search||[r.customer_name,r.invoice_number,r.subject,r.note,JSON.stringify(r.details||{})].join(' ').toLowerCase().includes(search));
 });
}
function renderRegistry(){const rows=filteredRegistry();$('notesCount').textContent=`${rows.length.toLocaleString()} matching records · newest first · dates use America/New_York`;
 $('notesRegistry').innerHTML=rows.slice(0,state.notesShown).map(r=>{const staff=state.staff.find(u=>u.auth_user_id===r.recorded_by);return `<article class="col-registry-entry"><div class="col-evidence-head"><div><span class="col-badge">${r.registry_type==='account'?'Customer-wide':'Invoice action'}</span> <strong>${safe(r.customer_name)}${r.invoice_number?' · '+safe(r.invoice_number):''}</strong></div>${r.case_id?`<button type="button" class="col-open-case" data-case-id="${safe(r.case_id)}">Open invoice</button>`:''}</div><h4>${safe(r.subject||r.category)}</h4><small>${safe(relative(r.created_at))} · ${safe(staff?.employee_name||(r.recorded_by?'Former / unavailable employee · '+r.recorded_by.slice(0,8):'Unattributed historical record'))}</small><p>${safe(r.note||'No free-text note recorded.')}</p>${Object.entries(r.details||{}).length?`<details><summary>Recorded details &amp; references</summary><div class="col-source-grid">${Object.entries(r.details).map(([k,v])=>field(k,typeof v==='object'?JSON.stringify(v):v)).join('')}</div></details>`:''}</article>`;}).join('')||'<p class="col-empty">No notes match these filters.</p>';
 $('moreNotes').classList.toggle('hidden',rows.length<=state.notesShown);
}
function downloadCollectionCsv(filename,heads,rows){const url=URL.createObjectURL(new Blob([C.toCsv(heads,rows)],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function resetQueue(){['queueSearch','queueMin','queueMax'].forEach(id=>$(id).value='');['queueOverdue','queueWork','queueAging','queueIdentity','queueSource','queueEvidence','queuePriority','queueAge','queueFollowup','queueAssignee'].forEach(id=>$(id).value='all');$('queueStatus').value='active';$('queueSort').value='priority';state.shown=100;}
function startTask(e){
 e.preventDefault();const task=$('arTask').value;
 if(task==='imports'&&!state.profile?.perm_admin)return;
 if(['lookup','overdue'].includes(task)){
  resetQueue();
  if(task==='lookup')$('queueStatus').value='all';else $('queueWork').value='overdue';
  renderQueue();reviewPosition.capture();
  $('queueSearch').focus();
 }else if(task==='account'){
  if($('accountPicker').hidden)$('accountFind').click();else $('accountSearch').focus();
 }else if(task==='payments'){
  document.querySelector('.col-tab[data-tab="reconcile"]').click();$('paymentPanel').scrollIntoView({block:'start'});$('paymentReport').focus({preventScroll:true});
 }else if(['imports','closeout'].includes(task)){
  document.querySelector('.col-tab[data-tab="'+task+'"]').click();$(task==='imports'?'uploadDetected':'closeoutDate').focus();
 }
}
function bindIntelligence(){
 UploadReview.bind();
 $('uploadDetected').onchange=e=>prepareUpload('auto',e.target.files[0]);
 $('importScope').onchange=snapshotEffect;$('importAsOf').oninput=snapshotEffect;
 $('reconcileVerifiedBtn').addEventListener('click',async()=>{if(state.busy)return;state.busy=true;$('reconcileVerifiedBtn').disabled=true;try{const {data,error}=await supabaseClient.rpc('gp_collections_reconcile_now',{});if(error)throw error;await loadAll();message(`Reconciliation complete: ${data.archived} archived · ${data.reopened} reopened · ${data.review} require review.`);}catch(e){message(e.code==='PGRST202'?'Install the automatic Collections SQL update first.':e.message,true);}finally{state.busy=false;$('reconcileVerifiedBtn').disabled=false;}});

 $('uploadGlassquest').addEventListener('change',e=>prepareUpload('glassquest',e.target.files[0]));$('importPreview').addEventListener('submit',saveSnapshot);$('cancelImport').addEventListener('click',()=>{state.pendingImport=null;$('importPreview').classList.add('hidden');message('Import preview cancelled.');});
 accountReview.bind();
 $('casePaths').addEventListener('click',e=>{const b=e.target.closest('[data-path]');if(b)setCasePath(b.dataset.path,true);});
 $('guideBack').onclick=()=>setCasePath('',true);$('guideVerified').onclick=()=>setCasePath('verified',true);
 $('caseAccountReview').onclick=()=>accountReview.open(state.currentCase);
 $('queueWithNote').onclick=()=>{
  const c=state.currentCase;if(!accountKey(c))return;
  const subject=$('accountNoteSubject').value.trim(),note=$('accountNoteText').value.trim();
  accountReview.open(c,state.accountReviews.get(accountKey(c))?.in_review?'note':'queue',false,[subject,note].filter(Boolean).join(' — '));
 };
 $('manualClearForm').addEventListener('submit',clearFromQueue);
 $('reportedOnly').onclick=()=>{setCasePath('contact');$('actionType').value='payment_claim';updateActionUI();$('paymentReference').focus();};
 $('manualClearReason').addEventListener('change',updateManualInsurance);
 $('clearVerifiedForm').addEventListener('submit',saveVerified);$('legacyLinkForm').addEventListener('submit',linkLegacy);
 $('resetFilters').addEventListener('click',()=>{resetQueue();renderQueue();reviewPosition.capture();});
 $('arStart').onsubmit=startTask;

 ['notesSearch','notesCustomer','notesType','notesAuthor','notesCategory','notesFrom','notesTo'].forEach(id=>$(id).addEventListener(/Search|Customer/.test(id)?'input':'change',()=>{state.notesShown=100;renderRegistry();}));$('moreNotes').addEventListener('click',()=>{state.notesShown+=100;renderRegistry();});
 $('exportNotes').addEventListener('click',()=>downloadCollectionCsv(`GLASSPRO-Collections-Notes-${localDay()}.csv`,['Recorded at','Type','Customer','Invoice','Category','Subject','Note','Author ID','Case ID','References'],filteredRegistry().map(r=>[r.created_at,r.registry_type,r.customer_name,r.invoice_number,r.category,r.subject,r.note,r.recorded_by,r.case_id||'',JSON.stringify(r.details||{})])));
 $('exportQueue').addEventListener('click',()=>downloadCollectionCsv(`GLASSPRO-Collections-Queue-${localDay()}.csv`,['Customer','Invoice','Mainstreet balance','QBO balance','GlassQuest baseline','Supported follow-up balance','Contact review','Days overdue at report date','Work status','Evidence','Invoice match','Invoice age days','Report as of','Follow-up','Assigned employee ID','Suggested next step','Reason'],filterCases().map(c=>{const a=assessment(c),step=I.nextStep(c,a,localDay(),state.accountReviews.get(accountKey(c))?.in_review);return[queueCustomer(c),c.invoice_number,a.mainstreet?.open_balance,a.qbo?.open_balance,a.glassquest?.open_balance,a.callAmount,contactStatus(a),a.overdue,c.status,a.label,identitySummary(c),a.age,a.lastReport,c.next_follow_up,c.assigned_to,step.label,step.reason];})));
 document.addEventListener('keydown',e=>{if(e.key!=='Tab'||!state.currentCase)return;const items=[...$('caseOverlay').querySelectorAll('button,input,select,textarea,a[href]')].filter(el=>!el.disabled&&el.getClientRects().length);const first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}});
}
function bind(){document.querySelectorAll('.col-tab').forEach(b=>b.addEventListener('click',()=>applyTab(b.dataset.tab)));$('btnSignOut').addEventListener('click',()=>{reviewPosition.forget();GP.signOut(supabaseClient);});$('refreshBtn').addEventListener('click',()=>loadAll().catch(showFailure));
 reviewPosition.fields.forEach(id=>$(id).addEventListener(/Search|Min|Max/.test(id)?'input':'change',()=>{state.shown=100;renderQueue();reviewPosition.capture();}));$('showMore').addEventListener('click',()=>{state.shown+=100;renderQueue();reviewPosition.capture();});
 $('uploadMainstreet').addEventListener('change',e=>prepareUpload('mainstreet',e.target.files[0]));$('uploadQbo').addEventListener('change',e=>prepareUpload('qbo',e.target.files[0]));
 bindIntelligence();
 $('closeoutDate').addEventListener('change',()=>loadCloseout().catch(showFailure));$('exportCloseout').addEventListener('click',exportCloseout);$('printCloseout').addEventListener('click',()=>window.print());
 document.body.addEventListener('click',e=>{const b=e.target.closest('[data-case-id]');if(b){const c=caseById(b.dataset.caseId);if(c)renderCase(c);}});
 $('closeCase').addEventListener('click',closeCase);$('caseOverlay').addEventListener('click',e=>{if(e.target===$('caseOverlay'))closeCase();});document.addEventListener('keydown',e=>{if(e.key==='Escape'&&state.currentCase&&!$('accountDialog').open)closeCase();});
 $('actionType').addEventListener('change',updateActionUI);$('caseActionForm').addEventListener('submit',saveCaseAction);$('claimCase').addEventListener('click',claimCase);
 $('accountNoteForm').addEventListener('submit',saveAccountNote);$('exportCaseHistory').addEventListener('click',exportCaseHistory);$('exportCaseEvidence').addEventListener('click',exportCaseEvidence);
}
async function boot(){bind();$('closeoutDate').value=localDay();try{
 if(!window.supabase?.createClient)throw Error('Supabase library did not load. Check your network connection.');supabaseClient=window.supabase.createClient(SUPABASE_URL,SUPABASE_ANON_KEY);
 state.profile=await GP.requireAuth(supabaseClient,'perm_collections');if(!state.profile)return;
 state.authId=state.profile.auth_user_id;if(!state.authId)throw Error('Auth session unavailable');
 $('activeUserName').textContent=state.profile.employee_name||'Signed-in employee';$('reconcileVerifiedBtn').classList.toggle('hidden',!state.profile.perm_admin);
 if(!state.profile.perm_admin){document.querySelector('[data-tab="imports"]')?.classList.add('hidden');document.querySelector('[data-pane="imports"]')?.classList.add('hidden');}
 staffReady=loadStaff();void reviewPosition.init();await loadAll();
 const invoiceSearch=new URLSearchParams(location.search).get('invoice');
 if(invoiceSearch){$('queueSearch').value=invoiceSearch;renderQueue();}
 const requestedCase=new URLSearchParams(location.search).get('case');if(requestedCase&&caseById(requestedCase)){const c=caseById(requestedCase);renderCase(caseById(c.legacy_linked_to)||c);}
 if(supabaseClient.channel){state.channel=supabaseClient.channel('gp-collections-live')
 .on('postgres_changes',{event:'INSERT',schema:'public',table:'gp_collection_account_review_events'},queueLiveRefresh)
 .on('postgres_changes',{event:'*',schema:'public',table:'collection_cases'},queueLiveRefresh)
 .subscribe();}
 window.addEventListener('visibilitychange',()=>{if(!document.hidden)loadAll().catch(showFailure);});
 }catch(e){showFailure(e);}}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot);else boot();

