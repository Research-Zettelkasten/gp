/* Supabase/RLS-backed customer directory and unified source history. */
'use strict';
const K=window.GPCustomersCore,CC=window.GPCollectionsCore,$=id=>document.getElementById(id),esc=GP.escapeHtml;
const customerState={client:null,profile:null,customers:[],imports:[],current:null,events:[],aliases:[],cases:[],quotes:[],shown:60,nextOffset:0,eventShown:100,pending:null,busy:false,request:0,staff:[],returnFocus:null};
const money=v=>v==null?'—':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(v)||0);
const when=v=>v?new Date(v).toLocaleString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'}):'Historical source';
const hasCollections=()=>customerState.profile?.perm_admin||customerState.profile?.perm_collections;
const hasQuotes=()=>customerState.profile?.perm_admin||customerState.profile?.perm_quotes;
function customerMessage(text,error=false){for(const id of ['customerMessage',...(customerState.current||!$('customerOverlay').classList.contains('hidden')?['customerDialogMessage']:[])]){$(id).textContent=text||'';$(id).classList.toggle('error',error);}}
async function readAll(query,max=50000){let rows=[];for(let start=0;start<max;start+=500){const r=await query.range(start,start+499);if(r.error)throw r.error;rows.push(...(r.data||[]));if((r.data||[]).length<500)return rows;}throw Error('This result exceeds the supported loading limit. Narrow the record scope before continuing.');}
let directoryRead=0,searchDelay;
function currentFilters(){return{search:$('directorySearch').value,status:$('directoryStatus').value,category:$('directoryCategory').value,activity:$('directoryActivity').value};}
async function loadCustomers(append=false){
 const version=++directoryRead,filters=currentFilters(),offset=append?customerState.nextOffset:0;
 $('moreCustomers').disabled=true;$('customerList').setAttribute('aria-busy','true');
 try{
  const page=await rpc('gp_customer_directory_page',{p_search:filters.search,p_status:filters.status,p_category:filters.category,
   p_activity:filters.activity,p_offset:offset,p_limit:append?60:customerState.shown});
  if(version!==directoryRead)return;
  if(!Array.isArray(page?.rows))throw Error('The customer directory could not be loaded. Refresh to retry.');
  const rows=append?[...new Map([...customerState.customers,...page.rows].map(c=>[c.id,c])).values()]:page.rows;
  customerState.customers=rows;customerState.nextOffset=offset+page.rows.length;
  customerState.shown=Math.max(60,customerState.nextOffset);
  $('customerTotal').textContent=page.total.toLocaleString();$('customerReviewTotal').textContent=page.review.toLocaleString();
  $('customerCollectionTotal').textContent=page.collections.toLocaleString();$('customerQuoteTotal').textContent=page.quotes.toLocaleString();
  const category=$('directoryCategory');
  const categories=[...page.categories];
  if(filters.category!=='all'&&!categories.includes(filters.category))categories.push(filters.category);
  category.replaceChildren(new Option('All categories','all'),...categories.map(c=>new Option(c,c)));category.value=filters.category;
  $('directoryCount').textContent=page.matching.toLocaleString()+' matching customers';
  renderCustomerCards(rows);
  $('moreCustomers').classList.toggle('hidden',customerState.nextOffset>=page.matching);
  if(customerState.profile.perm_admin&&$('directoryImportPanel').open&&!append)await loadImportHistory();
 }catch(error){if(version===directoryRead)throw error;}
 finally{if(version===directoryRead){$('moreCustomers').disabled=false;$('customerList').removeAttribute('aria-busy');}}
}
function renderCustomerCards(rows){
 $('customerList').innerHTML=rows.map(c=>`<article class="customer-row"><div><h4>${esc(c.display_name)}</h4><p>${esc([c.customer_number?'Customer #'+c.customer_number:null,c.city,c.state_code,c.phone||c.cell,c.email].filter(Boolean).join(' · ')||'Contact details not yet available')}</p><div class="customer-row-info"><span class="col-badge ${c.review_required?'High':c.identity_status==='verified'?'verified':''}">${c.review_required?'Needs review':c.identity_status==='verified'?'Verified profile':c.source_type==='report'?'From reports':'Imported directory'}</span>${c.category?`<span class="col-badge">${esc(c.category)}</span>`:''}${Number(c.active_invoice_count)?`<span class="col-badge">${Number(c.active_invoice_count)} collection invoices</span>`:''}${Number(c.open_quote_count)?`<span class="col-badge">${Number(c.open_quote_count)} open quotes</span>`:''}</div></div><button type="button" class="gp-col-button gp-col-button-quiet" data-customer-id="${esc(c.id)}">Open customer</button></article>`).join('')||'<p class="col-empty">No customers match these filters. Administrators can import the prepared directory or add a customer.</p>';
}
async function loadQuestProfile(host,c){
 let account=c.customer_number;
 if(!account){
  const response=await customerState.client.from('gp_glassquest_profile_accounts').select('account').eq('customer_id',c.id).limit(2);
  if(customerState.current?.id!==c.id||host.dataset.customer!==c.id)return;
  if(response.data?.length===1)account=response.data[0].account;
 }
 window.GPGlassQuest.mount(host,customerState.client,{mode:account?'account':'name',term:account||c.display_name});
}
function switchCustomerTab(name){
 const host=$('questCustomerRecords'),c=customerState.current;
 host.hidden=!c||!hasCollections();
 if(name==='records'&&!host.hidden&&host.dataset.customer!==c.id){
  host.dataset.customer=c.id;
  loadQuestProfile(host,c).catch(()=>{if(host.dataset.customer===c.id)host.textContent='Unable to load GlassQuest records. Reopen the customer to retry.';});
 }
 document.querySelectorAll('[data-customer-pane]').forEach(el=>el.classList.toggle('hidden',el.dataset.customerPane!==name));document.querySelectorAll('[data-customer-tab]').forEach(el=>{el.classList.toggle('active',el.dataset.customerTab===name);el.setAttribute('aria-selected',String(el.dataset.customerTab===name));});}
const profileFields={profileName:'display_name',profileNumber:'customer_number',profileCategory:'category',profilePhone:'phone',profileCell:'cell',profileEmail:'email',profileAddress:'address',profileCity:'city',profileState:'state_code',profilePostal:'postal_code',profileHome:'home_phone',profileWork:'work_phone',profileFax:'fax',profileBilling:'billing_code',profileSales:'sales_person'};
function fillProfile(c){for(const [id,key]of Object.entries(profileFields))$(id).value=c?.[key]||'';$('profileReason').value='';}
function showCustomerShell(c){
 delete $('questCustomerRecords').dataset.customer;$('questCustomerRecords').replaceChildren();
 customerState.returnFocus=document.activeElement;customerState.current=c;customerState.events=[];customerState.cases=[];customerState.quotes=[];customerState.aliases=[];customerState.eventShown=100;
 $('customerTitle').textContent=c?.display_name||'New customer';$('customerSubtitle').textContent=c?[c.customer_number?'Customer #'+c.customer_number:null,c.category,c.identity_status==='verified'?'Verified profile':c.review_required?'Source needs review':'Imported source record'].filter(Boolean).join(' · '):'Create a verified customer record';$('customerDialogMessage').textContent='';
 $('customerContact').innerHTML=c?[['Phone',c.phone],['Cell',c.cell],['Email',c.email],['Address',[c.address,c.city,c.state_code,c.postal_code].filter(Boolean).join(', ')],['Fax',c.fax],['Billing / salesperson',[c.billing_code,c.sales_person].filter(Boolean).join(' · ')]].map(([k,v])=>`<div class="col-case-fact"><small>${esc(k)}</small><b>${esc(v||'Not provided')}</b></div>`).join(''):'';
 $('customerSource').textContent=c?.source_document?`${c.source_document} · file page ${c.source_page||'—'}${c.report_page?' · printed page '+c.report_page:''} · report ${c.report_as_of||'date unavailable'}${c.review_reason?' · Review: '+c.review_reason:''}`:'';
 $('customerOriginal').textContent=c?.source_excerpt||'No scanned directory evidence for this record.';
 fillProfile(c);$('customerNoteForm').classList.toggle('hidden',!c);$('recordLinkForm').classList.toggle('hidden',!c||!customerState.profile.perm_admin);$('aliasForm').classList.toggle('hidden',!c||!customerState.profile.perm_admin);
 $('customerNote').value='';$('noteSubject').value='';$('highlightNote').checked=false;$('timelineSearch').value='';$('timelineSource').value='all';$('includeReportHistory').checked=false;$('aliasName').value='';$('aliasReason').value='';$('linkRecordId').value='';$('linkReason').value='';
 $('customerTimeline').textContent=c?'Loading customer history…':'Save the profile first.';$('customerInvoices').textContent=c?'Loading permitted invoices…':'Save the profile first.';$('customerQuotes').textContent=c?'Loading permitted quotes…':'Save the profile first.';$('customerAliases').textContent=c?'Loading verified aliases…':'Save the profile first.';
 $('customerOverlay').classList.remove('hidden');document.body.style.overflow='hidden';switchCustomerTab(c?'timeline':'profile');$('closeCustomer').focus();
}
async function openCustomer(c){
 showCustomerShell(c);if(!c)return;const request=++customerState.request;
 try{
  const [events,aliases,cases,quotes]=await Promise.all([
   readAll(customerState.client.from('gp_customer_timeline').select('*').eq('customer_id',c.id).order('occurred_at',{ascending:false}).order('event_id'),30000),
   readAll(customerState.client.from('gp_customer_aliases').select('*').eq('customer_id',c.id).order('alias_name')),
   hasCollections()?readAll(customerState.client.from('collection_cases').select('*').eq('customer_id',c.id).order('invoice_date',{ascending:false})):[],
   hasQuotes()?readAll(customerState.client.from('outstanding_quotes').select('quote_number,quote_date,module,total,status,original_csr,call_data').eq('customer_id',c.id).order('quote_number',{ascending:false})):[]
  ]);
  if(request!==customerState.request||customerState.current?.id!==c.id)return;
  customerState.events=events;customerState.aliases=aliases;customerState.cases=cases;customerState.quotes=quotes;renderTimeline();renderSourceRecords();renderAliases();
 }catch(e){customerMessage(e.message||'Customer history could not be read.',true);}
}
function closeCustomer(){customerState.request++;$('customerOverlay').classList.add('hidden');document.body.style.overflow='';customerState.current=null;customerState.returnFocus?.focus();}
function filteredEvents(){return customerState.events.filter(e=>K.filterEvent(e,{search:$('timelineSearch').value,source:$('timelineSource').value,reports:$('includeReportHistory').checked}));}
function sourceUrl(e){return /^(collections|quotes|commissions)\.html(?:[?#].*)?$/.test(e.source_url||'')?e.source_url:null;}
function renderTimeline(){const rows=filteredEvents();$('timelineCount').textContent=`${rows.length.toLocaleString()} records · newest first · times use America/New_York`;
 $('customerTimeline').innerHTML=rows.slice(0,customerState.eventShown).map(e=>`<article class="customer-event"><span class="col-badge">${esc(e.source)}</span><small>${esc(when(e.occurred_at))}${e.recorded_by?' · '+esc(customerState.staff.find(u=>u.auth_user_id===e.recorded_by)?.employee_name||e.actor_name||('Employee '+e.recorded_by.slice(0,8))):e.actor_name?' · historical CSR '+esc(e.actor_name):' · imported historical snapshot'}</small><h5>${esc((e.title||e.kind||'Customer activity').replace(/_/g,' '))}</h5>${e.body?`<p>${esc(e.body)}</p>`:''}${sourceUrl(e)?`<a href="${esc(sourceUrl(e))}">Open source record${e.related_record?' · '+esc(e.related_record):''}</a>`:''}${Object.keys(e.details||{}).length?`<details><summary>Details &amp; references</summary><pre>${esc(JSON.stringify(e.details,null,2))}</pre></details>`:''}</article>`).join('')||'<p class="col-empty">No permitted history matches these filters. Add a customer note or include imported report snapshots.</p>';
 $('moreTimeline').classList.toggle('hidden',rows.length<=customerState.eventShown);
}
function renderSourceRecords(){
 $('customerInvoices').innerHTML=hasCollections()?(customerState.cases.filter(c=>!c.legacy_linked_to).map(c=>`<article class="customer-record"><strong>Invoice ${esc(c.invoice_number||'Unnumbered')}</strong> · ${esc(c.status.replace(/_/g,' '))}<br>Mainstreet ${money(c.mainstreet_balance)} · QBO ${money(c.qbo_balance)} · GlassQuest baseline ${money(c.glassquest_balance)}<br>${c.cleared_at?'Verified clearance '+esc(when(c.cleared_at))+' · ':''}${c.next_follow_up?'Follow-up '+esc(c.next_follow_up)+' · ':''}<a href="collections.html?case=${encodeURIComponent(c.id)}">Review invoice &amp; original notes</a></article>`).join('')||'<p class="col-secondary">No linked collection invoices.</p>'):'<p class="col-secondary">Collection records require Collections access.</p>';
 $('customerQuotes').innerHTML=hasQuotes()?(customerState.quotes.map(q=>`<article class="customer-record"><strong>Quote #${esc(q.quote_number)}</strong> · ${esc(q.status)} · ${money(q.total)}<br>${esc(q.module||'')} · ${esc(q.quote_date||'Date unavailable')}<br>${q.call_data?.notes?esc(q.call_data.notes)+'<br>':''}<a href="quotes.html?quote=${encodeURIComponent(q.quote_number)}">Open quote &amp; follow-up</a></article>`).join('')||'<p class="col-secondary">No linked quotes.</p>'):'<p class="col-secondary">Quote records require Quote Call-Backs access.</p>';
}
function renderAliases(){$('customerAliases').innerHTML=customerState.aliases.map(a=>`<div class="customer-record"><strong>${esc(a.alias_name)}</strong><br>${esc(a.reason)}<br><small>Confirmed ${esc(when(a.created_at))}</small></div>`).join('')||'<p class="col-secondary">No alternate report names confirmed. Unique exact names link automatically; ambiguous names require review.</p>';}
async function rpc(name,args){const r=await customerState.client.rpc(name,args);if(r.error)throw r.error;return r.data;}
async function mutate(form,action){if(customerState.busy)return;customerState.busy=true;const buttons=[...form.querySelectorAll('button')];buttons.forEach(b=>b.disabled=true);try{await action();}catch(e){customerMessage(e.code==='PGRST202'?'Install the customer registry SQL migration before using this action.':e.message||'The change was not saved.',true);}finally{customerState.busy=false;buttons.forEach(b=>b.disabled=false);}}
async function customerById(id){
 const cached=customerState.customers.find(c=>c.id===id);if(cached)return cached;
 const {data,error}=await customerState.client.from('gp_customer_directory').select('*').eq('id',id).maybeSingle();
 if(error)throw error;return data;
}
async function reloadSelected(id){await loadCustomers();if(customerState.current?.id===id){const c=await customerById(id);if(c&&customerState.current?.id===id)await openCustomer(c);}}
function download(name,headers,rows){const url=URL.createObjectURL(new Blob([CC.toCsv(headers,rows)],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
async function previewDirectory(file){if(!file)return;try{if(!customerState.profile.perm_admin)throw Error('Administrator permission required.');if(!/\.csv$/i.test(file.name)||file.size>10*1024*1024)throw Error('Choose the prepared customer CSV, smaller than 10 MB.');const data=await file.arrayBuffer(),parsed=K.parseDirectory(new TextDecoder().decode(data)),hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');customerState.pending={parsed,hash,file};$('directoryPreviewSummary').innerHTML=`<p><strong>${parsed.rows.length.toLocaleString()} customer rows</strong> · ${parsed.review} need identity or contact review · ${parsed.identityReview} need identity verification</p><div class="col-table-wrap"><table><thead><tr><th>Customer #</th><th>Name</th><th>Source page</th><th>Review</th></tr></thead><tbody>${parsed.rows.slice(0,8).map(r=>`<tr><td>${esc(r.customer_number)}</td><td>${esc(r.customer_name)}</td><td>${esc(r.source_page||'—')}</td><td>${esc(r.review_reason||'No OCR issue flagged')}</td></tr>`).join('')}</tbody></table></div>`;$('directoryPreview').classList.remove('hidden');customerMessage('Review the private customer import, then save.');}catch(e){customerMessage(e.message,true);}finally{$('directoryFile').value='';}}
async function loadImportHistory(){const r=await customerState.client.from('gp_customer_imports').select('*').order('created_at',{ascending:false}).limit(5);if(r.error)throw r.error;customerState.imports=r.data||[];$('directoryHistory').textContent=customerState.imports.map(i=>`${i.file_name}: ${i.created_count} created, ${i.updated_count} refreshed, ${i.review_count} needing review · ${when(i.created_at)}`).join('\n')||'No customer directory imports yet.';
 const [cases,quotes,notes]=await Promise.all([
  customerState.client.from('collection_cases').select('id,customer_name,invoice_number,legacy_unmatched').is('customer_id',null).limit(100),
  customerState.client.from('outstanding_quotes').select('quote_number,customer_name').is('customer_id',null).limit(100),
  customerState.client.from('collection_account_notes').select('id,customer_name,subject').is('customer_id',null).limit(100)
 ]);for(const r of [cases,quotes,notes])if(r.error)throw r.error;
 $('unlinkedRecords').innerHTML=[...(cases.data||[]).map(c=>`<p>Collection case: ${esc(c.customer_name)} · ${esc(c.invoice_number||'')}<code>${esc(c.id)}</code>${c.legacy_unmatched?'Match its GlassQuest customer in Collections first.':''}</p>`),...(quotes.data||[]).map(q=>`<p>Quote: ${esc(q.customer_name)}<code>${esc(q.quote_number)}</code></p>`),...(notes.data||[]).map(n=>`<p>Account note: ${esc(n.customer_name)} · ${esc(n.subject)}<code>${esc(n.id)}</code></p>`)].join('')||'<p>No unlinked records in the first 100 of each source type.</p>';
}
function bindCustomers(){
 $('directoryImportPanel').addEventListener('toggle',()=>{if($('directoryImportPanel').open&&customerState.profile?.perm_admin)loadImportHistory().catch(e=>customerMessage(e.message,true));});
 $('signOut').onclick=()=>GP.signOut(customerState.client);$('refreshCustomers').onclick=()=>loadCustomers().catch(e=>customerMessage(e.message,true));$('newCustomer').onclick=()=>openCustomer(null);$('closeCustomer').onclick=closeCustomer;$('customerOverlay').onclick=e=>{if(e.target===$('customerOverlay'))closeCustomer();};
 document.querySelectorAll('[data-customer-tab]').forEach(b=>b.onclick=()=>switchCustomerTab(b.dataset.customerTab));
 const refreshDirectory=()=>loadCustomers().catch(e=>customerMessage(e.message,true));
 function changeFilters(debounce){
  ++directoryRead;clearTimeout(searchDelay);customerState.shown=60;customerState.nextOffset=0;
  $('customerList').setAttribute('aria-busy','true');
  $('moreCustomers').disabled=true;
  if(debounce)searchDelay=setTimeout(refreshDirectory,120);else void refreshDirectory();
 }
 $('directorySearch').oninput=()=>changeFilters(true);
 for(const id of ['directoryStatus','directoryCategory','directoryActivity'])$(id).onchange=()=>changeFilters(false);
 $('moreCustomers').onclick=()=>loadCustomers(true).catch(e=>customerMessage(e.message,true));
 $('customerList').onclick=e=>{const b=e.target.closest('[data-customer-id]');if(b){const c=customerState.customers.find(c=>c.id===b.dataset.customerId);if(c)openCustomer(c);}};
 ['timelineSearch','timelineSource','includeReportHistory'].forEach(id=>$(id).addEventListener(id==='timelineSearch'?'input':'change',()=>{customerState.eventShown=100;renderTimeline();}));$('moreTimeline').onclick=()=>{customerState.eventShown+=100;renderTimeline();};
 $('directoryFile').onchange=e=>previewDirectory(e.target.files[0]);$('cancelDirectory').onclick=()=>{customerState.pending=null;$('directoryPreview').classList.add('hidden');};
 $('saveDirectory').onclick=()=>mutate($('directoryImportPanel'),async()=>{const p=customerState.pending;if(!p)return;const r=await rpc('gp_import_customer_directory',{p_rows:p.parsed.rows,p_file_name:p.file.name,p_sha256:p.hash});customerState.pending=null;$('directoryPreview').classList.add('hidden');await loadCustomers();customerMessage(`Directory imported: ${r.created} created, ${r.updated} refreshed, ${r.review} flagged for review. Real records are stored only in the protected database.`);});
 $('relinkReports').onclick=()=>mutate($('directoryImportPanel'),async()=>{const r=await rpc('gp_customer_relink_reports',{});await loadCustomers();customerMessage(`Source links refreshed across ${r.collection_records} collection records and ${r.quotes} quotes. Ambiguous names remain unlinked.`);});
 $('customerNoteForm').onsubmit=e=>{e.preventDefault();const id=customerState.current?.id;if(!id)return;mutate(e.currentTarget,async()=>{await rpc('gp_customer_add_note',{p_customer_id:id,p_scope:$('noteScope').value,p_category:$('noteCategory').value,p_subject:$('noteSubject').value,p_note:$('customerNote').value,p_highlighted:$('highlightNote').checked});await reloadSelected(id);customerMessage('Customer note saved with its author and timestamp.');});};
 $('customerProfileForm').onsubmit=e=>{e.preventDefault();mutate(e.currentTarget,async()=>{const fields=Object.fromEntries(Object.entries(profileFields).map(([id,key])=>[key,$(id).value]));const id=await rpc('gp_customer_save',{p_customer_id:customerState.current?.id||null,p_fields:fields,p_reason:$('profileReason').value});await loadCustomers();const c=await customerById(id);if(c)await openCustomer(c);customerMessage('Verified customer profile saved with an audit record.');});};
 $('aliasForm').onsubmit=e=>{e.preventDefault();const id=customerState.current?.id;if(!id)return;mutate(e.currentTarget,async()=>{await rpc('gp_customer_add_alias',{p_customer_id:id,p_alias:$('aliasName').value,p_reason:$('aliasReason').value});await reloadSelected(id);customerMessage('Verified alias saved and source links refreshed.');});};
 $('recordLinkForm').onsubmit=e=>{e.preventDefault();const id=customerState.current?.id;if(!id)return;mutate(e.currentTarget,async()=>{await rpc('gp_customer_link_record',{p_customer_id:id,p_source:$('linkSource').value,p_record_id:$('linkRecordId').value.trim(),p_reason:$('linkReason').value});await reloadSelected(id);customerMessage('Source record linked with an attributed verification note.');});};
 $('exportDirectory').onclick=async()=>{const filters=currentFilters(),button=$('exportDirectory');button.disabled=true;
  try{
   const all=[];let last=null;
   for(;;){
    let query=customerState.client.from('gp_customer_directory').select('id,customer_number,display_name,category,address,city,state_code,postal_code,phone,home_phone,work_phone,cell,fax,email,review_required,review_reason,source_document,source_page,archived,identity_status,active_invoice_count,open_quote_count,shared_note_count').order('id').limit(500);
    if(last)query=query.gt('id',last);
    const {data,error}=await query;if(error)throw error;
    all.push(...data.filter(c=>K.filterCustomer(c,filters)));if(data.length<500)break;last=data.at(-1).id;
   }
   all.sort((a,b)=>a.display_name.localeCompare(b.display_name)||a.id.localeCompare(b.id));
   download('GLASSPRO-Customer-Directory.csv',['Customer #','Name','Category','Address','City','State','ZIP','Phone','Cell','Email','Review','Review reason','Source document','Source page'],all.map(c=>[c.customer_number,c.display_name,c.category,c.address,c.city,c.state_code,c.postal_code,c.phone,c.cell,c.email,c.review_required,c.review_reason,c.source_document,c.source_page]));
  }catch(e){customerMessage(e.message,true);}finally{button.disabled=false;}
 };
 $('exportTimeline').onclick=()=>download('GLASSPRO-Customer-History.csv',['Recorded at','Source','Kind','Title','Note','Author ID','Actor','Reference','Details'],filteredEvents().map(e=>[e.occurred_at,e.source,e.kind,e.title,e.body,e.recorded_by,e.actor_name,e.related_record,JSON.stringify(e.details||{})]));
 document.addEventListener('keydown',e=>{if($('customerOverlay').classList.contains('hidden'))return;if(e.key==='Escape'){closeCustomer();return;}if(e.key==='Tab'){const items=[...$('customerOverlay').querySelectorAll('button,input,select,textarea,a[href]')].filter(el=>!el.disabled&&el.getClientRects().length),first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}});
}
async function bootCustomers(){bindCustomers();try{
 if(!window.supabase?.createClient)throw Error('Supabase library did not load.');customerState.client=window.supabase.createClient('https://ohddwksazinynqlynycm.supabase.co','sb_publishable_9x19th40YQMjftz2HgbH5Q_rDS4Fw2j');window.supabaseClient=customerState.client;
 const profile=await GP.requireAuth(customerState.client,'customers');if(!profile)return;customerState.profile=profile;
 if(hasCollections()){const host=$('questDirectorySearch');host.hidden=false;window.GPGlassQuest.mount(host,customerState.client);}
 $('activeUserName').textContent=profile.employee_name;
 document.querySelectorAll('.admin-only').forEach(el=>el.classList.toggle('hidden',!profile.perm_admin));
 $('noteScope').innerHTML='<option value="shared">Shared with customer-facing staff</option>'+(hasCollections()?'<option value="collections">Collections team only</option>':'')+(hasQuotes()?'<option value="quotes">Quote team only</option>':'')+(profile.perm_admin?'<option value="admin">Administrators only</option>':'');
 await Promise.all([loadCustomers(),GP.employeeDirectory(customerState.client).then(staff=>{customerState.staff=staff;})]);customerMessage('');const id=new URLSearchParams(location.search).get('customer');if(id){const c=await customerById(id);if(c)await openCustomer(c);else customerMessage('That customer is not available to this account.',true);}
 }catch(e){customerMessage(e.code==='42P01'||e.code==='PGRST205'?'Install the customer registry SQL migration in Supabase before opening this workspace.':e.message||'Customer directory could not be loaded.',true);}}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',bootCustomers);else bootCustomers();
