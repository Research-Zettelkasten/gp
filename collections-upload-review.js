/* Import Center views. Financial evidence is read on demand from completed snapshots. */
const UploadReview=(()=>{
 'use strict';
 let selectedAging='',selectedPayment='',selectedReceipt='',agingRequest=0,paymentRequest=0,pending=null,saving=false,findings=[];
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
  const rows=await fetchAll(supabaseClient.from('collection_source_rows').select(queueEvidenceFields).eq('import_id',report.id).order('id'),1000,180000);
  if(rows.length!==Number(report.row_count))throw Error('The saved snapshot row count could not be verified.');
  if(cache.size>=4)cache.delete(cache.keys().next().value);cache.set(report.id,rows);
  return rows;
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
 function filteredFindings(){
  const flag=$('paymentFilter').value,receipt=$('receiptFilter').value;
  return findings.filter(r=>(!flag||flag===r.flag)&&(!receipt||receipt===r.receipt));
 }
 function showFindings(){
  const rows=filteredFindings();
  $('paymentResults').innerHTML=table(['Mainstreet customer','Invoice / payment','Payment date','Method / reference','Mainstreet applied or unapplied','QBO original','QBO open','QBO receipt evidence','Review'],rows.slice(0,200).map(r=>[safe(r.customer),safe((r.invoice||'Unassigned')+' / '+r.txn),safe(formatDate(r.day)),safe([r.method,r.reference].filter(Boolean).join(' · ')||'—'),safe(dollars(r.amount)),safe(dollars(r.original)),safe(dollars(r.balance))+(r.asOf?'<small class="col-cell-detail">'+safe(formatDate(r.asOf))+'</small>':''),'<strong>'+safe(r.receipt||'—')+'</strong>'+(r.receiptDetail?'<small class="col-cell-detail">'+safe(r.receiptDetail)+'</small>':''),'<strong>'+safe(P.flags[r.flag])+'</strong><small class="col-cell-detail">'+safe(r.note)+'</small>']))+(rows.length>200?'<p>Showing the first 200 details. Export the filtered list for all rows.</p>':'');
 }
 async function showPayments(){
  const token=++paymentRequest,status=$('paymentStatus');
  $('paymentUploadLabel').hidden=!state.profile?.perm_admin;$('qboReceiptLabel').hidden=!state.profile?.perm_admin;
  $('paymentControls').hidden=true;$('paymentResults').replaceChildren();findings=[];
  status.textContent='Loading saved payment reports…';
  try{
   const reports=await fetchAll(supabaseClient.from('collection_payment_reports').select('id,file_name,saved_at,source').order('saved_at',{ascending:false}).order('id'),200,10000);
   if(token!==paymentRequest)return;
   const ms=reports.filter(r=>r.source!=='qbo'),qbo=reports.filter(r=>r.source==='qbo');
   const receipt=qbo.find(r=>r.id===selectedReceipt)||qbo[0];selectedReceipt=receipt?.id||'';
   options($('qboReceiptReport'),qbo.length?qbo.map(r=>[r.id,r.file_name+' · '+relative(r.saved_at)]):[['','No QBO receipt report saved']],selectedReceipt);
   const report=ms.find(r=>r.id===selectedPayment)||ms[0];selectedPayment=report?.id||'';
   options($('paymentReport'),ms.map(r=>[r.id,r.file_name+' · '+relative(r.saved_at)]),selectedPayment);
   if(!report){status.textContent='Choose an AR Payments report to compare its invoice allocations with QBO.';return;}
   const sources=I.selectedImports(state.imports).filter(i=>i.source==='qbo'&&['open_invoices','invoice_verification'].includes(i.report_kind));
   const details=id=>supabaseClient.from('collection_payment_reports').select('details').eq('id',id).single();
   const [main,stored,evidence]=await Promise.all([
    details(report.id),receipt?details(receipt.id):null,Promise.all(sources.map(s=>s.report_kind==='invoice_verification'?reportRows(s):state.reviewEvidence.filter(r=>r.import_id===s.id)))
   ]);
   if(token!==paymentRequest)return;if(main.error)throw main.error;if(stored?.error)throw stored.error;
   const data=main.data,compared=P.compare(data.details,sources,evidence.flat());
   let receiptSummary='';
   if(receipt){
    const records=stored.data.details,payments=records.filter(r=>!r.kind||r.kind==='payment');
    findings=P.compareReceipts(compared,records);
    const days=data.details.map(r=>r.day).sort(),inPeriod=payments.filter(r=>r.day>=days[0]&&r.day<=days.at(-1));
    receiptSummary=' QBO receipt report · '+(records[0]?.reportPeriod||receipt.file_name)+' · '+payments.length+' payment rows. '+inPeriod.length+' fall within these Mainstreet payment dates ('+formatDate(days[0])+' to '+formatDate(days.at(-1))+'), including '+inPeriod.filter(r=>r.amount==null).length+' with blank amounts.';
   }else findings=compared;
   const keys=Object.keys(P.flags), filter=$('paymentFilter').value;
   const groups=keys.map(k=>[k,findings.filter(r=>r.flag===k)]).filter(([,rs])=>rs.length);
   findings.sort((a,b)=>keys.indexOf(a.flag)-keys.indexOf(b.flag)||(b.amount||0)-(a.amount||0));
   options($('paymentFilter'),[['','All findings · '+findings.length],...groups.map(([k,rs])=>[k,P.flags[k]+' · '+rs.length])],groups.some(([k])=>k===filter)?filter:'');
   status.textContent=sources.length?'Compared with '+sources.map(i=>(i.report_kind==='open_invoices'?'QBO aging':'QBO Invoice List')+' as of '+formatDate(i.report_as_of)).join(' and ')+'.':'Upload a QBO aging report or Invoice List to check these payments.';
   status.textContent+=receiptSummary;
   const receiptFilter=$('receiptFilter'),selected=receiptFilter.value,labels=[...new Set(findings.map(r=>r.receipt).filter(Boolean))];
   options(receiptFilter,[['','All receipt evidence'],...labels.map(k=>[k,k])],labels.includes(selected)?selected:'');
   receiptFilter.disabled=!receipt;
   $('paymentControls').hidden=false;showFindings();
  }catch(e){if(token===paymentRequest)status.textContent='Payment comparison unavailable. '+(e.message||'Refresh to retry.');}
 }
 async function choosePayment(file,source='mainstreet',decoded=null){
  if(!file||saving)return;
  pending=null;$('paymentPreview').hidden=true;
  try{
   const read=decoded||await GPCollectionFiles.readFile(file);
   const rows=source==='qbo'?P.parseQbo(read.rows):P.parse(read.rows);
   const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',read.bytes)),b=>b.toString(16).padStart(2,'0')).join('');
   pending={source,file_name:file.name.slice(0,200),file_sha256:hash,details:rows};
   $('paymentPreviewStatus').textContent=source==='qbo'?file.name+' · '+rows.filter(r=>r.kind==='payment').length+' QBO payment rows for comparison · '+rows.length+' transaction rows.':file.name+' · '+rows.length+' payment details · '+rows.filter(r=>r.kind==='invoice').length+' allocated to invoices.';
   $('paymentPreview').hidden=false;message('');
  }catch(e){message(e.message||'Could not read payment report.',true);}
  finally{$('paymentUpload').value='';$('qboReceiptUpload').value='';}
 }
 async function savePayment(){
  if(!pending||saving)return;
  saving=true;for(const id of ['paymentSave','paymentCancel','paymentUpload','qboReceiptUpload'])$(id).disabled=true;
  try{
   const {data,error}=await supabaseClient.from('collection_payment_reports').insert(pending).select('id').single();
   if(error)throw error;
   if(pending.source==='qbo')selectedReceipt=data.id;else selectedPayment=data.id;pending=null;$('paymentPreview').hidden=true;message('Payment report saved.');await showPayments();
  }catch(e){message(e.code==='23505'?'This exact payment report is already saved. Select it from Saved payment report.':e.message||'Payment report could not be saved.',true);}
  finally{saving=false;for(const id of ['paymentSave','paymentCancel','paymentUpload','qboReceiptUpload'])$(id).disabled=false;}
 }
 function bind(){
  $('comparisonReport').onchange=e=>{selectedAging=e.target.value;showAging();};
  $('qboReceiptReport').onchange=e=>{selectedReceipt=e.target.value;showPayments();};
  $('qboReceiptUpload').onchange=e=>choosePayment(e.target.files[0],'qbo');
  $('paymentReport').onchange=e=>{selectedPayment=e.target.value;showPayments();};
  $('paymentUpload').onchange=e=>choosePayment(e.target.files[0]);$('paymentSave').onclick=savePayment;
  $('paymentCancel').onclick=()=>{pending=null;$('paymentPreview').hidden=true;};
  $('paymentFilter').onchange=showFindings;$('receiptFilter').onchange=showFindings;
  $('paymentExport').onclick=()=>downloadCollectionCsv('GLASSPRO-Payment-Review-'+localDay()+'.csv',['Finding','Customer','Invoice','Payment date','Mainstreet transaction','Master','Method','Payment reference','Mainstreet detail','Original QBO invoice','QBO balance','QBO as of','QBO receipt evidence','Match details','Review'],filteredFindings().map(r=>[P.flags[r.flag],r.customer,r.invoice,r.day,r.txn,r.master,r.method,r.reference,r.amount,r.original,r.balance,r.asOf,r.receipt,r.receiptDetail,r.note]));
 }
 function mount(id){$(id).append($('paymentPanel'));showPayments();}
 return {bind,choosePayment,refresh(){showAging();mount('importPayments');},reconcile(){mount('reconcilePayments');},selectAging(id){selectedAging=id;}};
})();
