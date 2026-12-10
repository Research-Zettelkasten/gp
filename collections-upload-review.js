/* Import Center views. Financial evidence is read on demand from completed snapshots. */
const UploadReview=(()=>{
 'use strict';
 let selectedAging='',selectedPayment='',agingRequest=0,paymentRequest=0,pending=null,saving=false,findings=[];
 const cache=new Map(), P=window.GPCollectionPayments;
 function options(el,items,selected){
  el.replaceChildren(...items.map(([value,label])=>new Option(label,value)));el.value=selected;
 }
 function table(headers,rows){
  return '<div class="col-table-wrap"><table><thead><tr>'+headers.map(h=>'<th>'+safe(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
 }
 async function reportRows(report){
  const latest=(state.reviewEvidence||[]).filter(r=>r.import_id===report.id);
  if(latest.length===Number(report.row_count))return latest;
  if(cache.has(report.id))return cache.get(report.id);
  const rows=await fetchAll(supabaseClient.from('collection_source_rows').select(queueEvidenceFields).eq('import_id',report.id).order('id'),500,20500);
  if(rows.length!==Number(report.row_count))throw Error('The saved snapshot row count could not be verified.');
  if(cache.size>=4)cache.delete(cache.keys().next().value);
  cache.set(report.id,rows);return rows;
 }
 async function showAging(){
  const token=++agingRequest,reports=I.agingReports(state.imports),status=$('comparisonStatus'),output=$('comparisonResults');
  const index=Math.max(0,reports.findIndex(r=>r.id===selectedAging)),current=reports[index];output.replaceChildren();
  selectedAging=current?.id||'';
  options($('comparisonReport'),reports.map(r=>[r.id,sourceName(r.source)+' · '+formatDate(r.report_as_of)+' · '+r.file_name]),selectedAging);
  if(!current){status.textContent='Save an aging report to start comparing uploads.';return;}
  const previous=reports.slice(index+1).find(r=>r.source===current.source);
  if(current.report_scope!=='full'){status.textContent='Coverage is '+(current.report_scope||'unknown')+'. A complete aging report is needed to flag omissions.';return;}
  if(!previous){status.textContent='This is the first comparable aging report from this source. It will serve as a baseline for the next upload.';return;}
  status.textContent='Comparing saved invoice rows…';
  try{
   const [before,after]=await Promise.all([reportRows(previous),reportRows(current)]);
   if(token!==agingRequest)return;
   const rows=I.missingInvoices(before,after,state.cases,state.imports,previous);
   const total=rows.reduce((s,r)=>s+r.cents,0);
   status.textContent=rows.length+' previously open invoices missing · '+dollars(total/100)+' last known balance. Compared with '+previous.file_name+' ('+formatDate(previous.report_as_of)+', '+(previous.report_scope||'unknown')+' coverage). Outcomes reflect the current case status.';
   const labels=['Needs review','Verified zero and archived','Payment confirmed','Previously reconciled'];
   const counts=labels.map(label=>{const items=rows.filter(r=>r.outcome===label);return [safe(label),items.length,safe(dollars(items.reduce((s,r)=>s+r.cents,0)/100))];});
   output.innerHTML=table(['Current outcome','Invoices','Last known balance'],counts);
   if(rows.length){
    const detail=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Review missing invoices by balance';detail.append(summary);
    detail.insertAdjacentHTML('beforeend',table(['Customer','Invoice','Last known balance','Outcome'],rows.map(r=>[safe(r.customer),r.caseId?'<button type="button" class="col-open-case" data-case-id="'+safe(r.caseId)+'">'+safe(r.invoice)+'</button>':safe(r.invoice),safe(dollars(r.cents/100)),safe(r.outcome)])));
    output.append(detail);
   }
  }catch(e){if(token===agingRequest)status.textContent='Comparison unavailable. '+(e.message||'Refresh to retry.');}
 }
 function showFindings(){
  const filter=$('paymentFilter').value,rows=findings.filter(r=>!filter||filter===r.flag);
  $('paymentResults').innerHTML=table(['Mainstreet customer','Invoice / payment','Payment date','Mainstreet detail','QBO balance','Review'],rows.slice(0,200).map(r=>[safe(r.customer),safe((r.invoice||'Unassigned')+' / '+r.txn),safe(formatDate(r.day)),safe(dollars(r.amount)),safe(dollars(r.balance))+(r.asOf?'<small class="col-cell-detail">'+safe(formatDate(r.asOf))+'</small>':''),'<strong>'+safe(P.flags[r.flag])+'</strong><small class="col-cell-detail">'+safe(r.note)+'</small>']))+(rows.length>200?'<p>Showing the first 200 details. Export the filtered list for all rows.</p>':'');
 }
 async function showPayments(){
  const token=++paymentRequest,status=$('paymentStatus');
  $('paymentUploadLabel').hidden=!state.profile?.perm_admin;
  $('paymentControls').hidden=true;$('paymentResults').replaceChildren();findings=[];
  status.textContent='Loading saved payment reports…';
  try{
   const reports=await fetchAll(supabaseClient.from('collection_payment_reports').select('id,file_name,saved_at').order('saved_at',{ascending:false}).order('id'),200,10000);
   if(token!==paymentRequest)return;
   const report=reports.find(r=>r.id===selectedPayment)||reports[0];selectedPayment=report?.id||'';
   options($('paymentReport'),reports.map(r=>[r.id,r.file_name+' · '+relative(r.saved_at)]),selectedPayment);
   if(!report){status.textContent='Choose an AR Payments report to compare its invoice allocations with QBO.';return;}
   const {data,error}=await supabaseClient.from('collection_payment_reports').select('details').eq('id',report.id).single();
   if(token!==paymentRequest)return;if(error)throw error;
   const sources=I.selectedImports(state.imports).filter(i=>i.source==='qbo'&&['open_invoices','invoice_verification'].includes(i.report_kind));
   findings=P.compare(data.details,sources,state.reviewEvidence||[]);
   const keys=Object.keys(P.flags), filter=$('paymentFilter').value;
   const groups=keys.map(k=>[k,findings.filter(r=>r.flag===k)]).filter(([,rs])=>rs.length);
   findings.sort((a,b)=>keys.indexOf(a.flag)-keys.indexOf(b.flag)||(b.amount||0)-(a.amount||0));
   options($('paymentFilter'),[['','All findings · '+findings.length],...groups.map(([k,rs])=>[k,P.flags[k]+' · '+rs.length])],groups.some(([k])=>k===filter)?filter:'');
   status.textContent=sources.length?'Compared with '+sources.map(i=>(i.report_kind==='open_invoices'?'QBO aging':'QBO Invoice List')+' as of '+formatDate(i.report_as_of)).join(' and ')+'.':'Upload a QBO aging report or Invoice List to check these payments.';
   $('paymentControls').hidden=false;showFindings();
  }catch(e){if(token===paymentRequest)status.textContent='Payment comparison unavailable. '+(e.message||'Refresh to retry.');}
 }
 async function choosePayment(file){
  if(!file||saving)return;
  pending=null;$('paymentPreview').hidden=true;
  try{
   const read=await GPCollectionFiles.readFile(file);
   const rows=P.parse(read.rows);
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',read.bytes)),b=>b.toString(16).padStart(2,'0')).join('');
   pending={file_name:file.name.slice(0,200),file_sha256:hash,details:rows};
   $('paymentPreviewStatus').textContent=file.name+' · '+rows.length+' payment details · '+rows.filter(r=>r.kind==='invoice').length+' allocated to invoices.';
   $('paymentPreview').hidden=false;message('');
  }catch(e){message(e.message||'Could not read payment report.',true);}
  finally{$('paymentUpload').value='';}
 }
 async function savePayment(){
  if(!pending||saving)return;
  saving=true;for(const id of ['paymentSave','paymentCancel','paymentUpload'])$(id).disabled=true;
  try{
   const {data,error}=await supabaseClient.from('collection_payment_reports').insert(pending).select('id').single();
   if(error)throw error;
   selectedPayment=data.id;pending=null;$('paymentPreview').hidden=true;message('Payment report saved.');await showPayments();
  }catch(e){message(e.code==='23505'?'This exact payment report is already saved. Select it from Saved payment report.':e.message||'Payment report could not be saved.',true);}
  finally{saving=false;for(const id of ['paymentSave','paymentCancel','paymentUpload'])$(id).disabled=false;}
 }
 function bind(){
  $('comparisonReport').onchange=e=>{selectedAging=e.target.value;showAging();};
  $('paymentReport').onchange=e=>{selectedPayment=e.target.value;showPayments();};
  $('paymentUpload').onchange=e=>choosePayment(e.target.files[0]);$('paymentSave').onclick=savePayment;
  $('paymentCancel').onclick=()=>{pending=null;$('paymentPreview').hidden=true;};
  $('paymentFilter').onchange=showFindings;
  $('paymentExport').onclick=()=>downloadCollectionCsv('GLASSPRO-Payment-Review-'+localDay()+'.csv',['Finding','Customer','Invoice','Payment date','Mainstreet transaction','Master','Mainstreet detail','QBO balance','QBO as of','Review'],findings.filter(r=>!$('paymentFilter').value||r.flag===$('paymentFilter').value).map(r=>[P.flags[r.flag],r.customer,r.invoice,r.day,r.txn,r.master,r.amount,r.balance,r.asOf,r.note]));
 }
 function mount(id){$(id).append($('paymentPanel'));showPayments();}
 return {bind,refresh(){showAging();mount('importPayments');},reconcile(){mount('reconcilePayments');},selectAging(id){selectedAging=id;}};
})();
