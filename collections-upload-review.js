/* Import Center views. Financial evidence is read on demand from completed snapshots. */
const UploadReview=(()=>{
 'use strict';
 let selectedAging='',selectedPayment='',selectedReceipt='',agingRequest=0,paymentRequest=0,pending=null,saving=false,findings=[];
 const cache=new Map(), P=window.GPCollectionPayments,D=window.GPCollectionChanges;
 let selectedBaseline='',comparison=[],limit=75;
 const paymentCache=new Map();
 async function paymentDetails(id){
  if(!paymentCache.has(id)){
   if(paymentCache.size>=4)paymentCache.delete(paymentCache.keys().next().value);
   const reading=Promise.resolve(supabaseClient.from('collection_payment_reports').select('details').eq('id',id).single()).then(r=>{if(r.error)throw r.error;return r.data.details;});
   paymentCache.set(id,reading);reading.catch(()=>{if(paymentCache.get(id)===reading)paymentCache.delete(id);});
  }
  return paymentCache.get(id);
 }
 const paymentReports=()=>fetchAll(supabaseClient.from('collection_payment_reports').select('id,file_name,saved_at,source').order('saved_at',{ascending:false}).order('id'),200,10000);
 const reportLabel=r=>sourceName(r.source)+' · '+r.file_name+' · '+(r.report_as_of?'as of '+formatDate(r.report_as_of):'received '+formatDate(D.dateOf(r)))+' · '+(r.report_scope||'unknown')+' coverage';

 function options(el,items,selected){
  el.replaceChildren(...items.map(([value,label])=>new Option(label,value)));el.value=selected;
 }
 function table(headers,rows){
  return '<div class="col-table-wrap"><table><thead><tr>'+headers.map(h=>'<th>'+safe(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
 }
 async function reportRows(report){
  if(report.comparison_only){
   if(cache.has(report.id))return cache.get(report.id);
   const {data,error}=await supabaseClient.from('gp_collection_comparison_files').select('rows').eq('id',report.id).single();
   if(error)throw error;if(data.rows.length!==Number(report.row_count))throw Error('Comparison copy is incomplete.');
   if(cache.size>=4)cache.delete(cache.keys().next().value);cache.set(report.id,data.rows);return data.rows;
  }
  const latest=(state.reviewEvidence||[]).filter(r=>r.import_id===report.id);
  if(latest.length===Number(report.row_count))return latest;
  if(cache.has(report.id))return cache.get(report.id);
  const rows=await fetchAll(supabaseClient.from('collection_source_rows').select(queueEvidenceFields).eq('import_id',report.id).order('id'),1000,180000);
  if(rows.length!==Number(report.row_count))throw Error('The saved snapshot row count could not be verified.');
  if(cache.size>=4)cache.delete(cache.keys().next().value);cache.set(report.id,rows);
  return rows;
 }
 function paintChanges(){
  const filter=$('comparisonFilter').value,list=comparison.filter(r=>!filter||(filter==='matched'?r.payments.some(p=>p.receipt==='Matching invoice application in QBO'):filter==='payments'?r.payments.length:r.kind===filter));
  const host=$('comparisonResults');host.replaceChildren();
  if(!list.length){host.textContent='No changes match this view.';return;}
  const value=n=>n==null?'—':safe(dollars(n/100));
  host.innerHTML=table(['Customer / invoice','Change','Previous balance','Current balance','Difference','Payment evidence / review'],list.slice(0,limit).map(r=>{
   const invoice=r.caseId?'<button type="button" class="col-open-case" data-case-id="'+safe(r.caseId)+'">'+safe(r.invoice)+'</button>':safe(r.invoice||'Unnumbered');
   const notes=r.payments.map(p=>safe(formatDate(p.day)+' · '+dollars(p.amount)+' · '+p.receipt)+(p.receiptDetail?'<small class="col-cell-detail">'+safe(p.receiptDetail)+'</small>':''));
   if(r.outcome)notes.push(safe(r.outcome));
   if(r.kind==='identity')notes.push('Verify the customer and invoice date before comparing balances.');
   return [safe(r.customer)+'<br>'+invoice,safe(D.labels[r.kind]),value(r.previous),value(r.current),value(r.difference),notes.join('<br>')||'—'];
  }));
  if(list.length>limit){
   const button=document.createElement('button');button.type='button';button.className='gp-col-button gp-col-button-quiet';
   button.textContent='Show more changes ('+Math.min(limit,list.length)+' of '+list.length+')';button.onclick=()=>{limit+=75;paintChanges();};host.append(button);
  }
 }
 async function showAging(){
  const token=++agingRequest,status=$('comparisonStatus'),output=$('comparisonResults');
  comparison=[];limit=75;output.replaceChildren();status.textContent='Reading saved reports…';
  options($('comparisonFilter'),[['','All changes']],'');
  try{
   const metadata=await fetchAll(supabaseClient.from('gp_collection_comparison_files').select('id,source,file_name,file_sha256,received_on,report_as_of,row_count').order('received_on',{ascending:false}).order('id'),200,10000);
   if(token!==agingRequest)return;
   const saved=state.imports.filter(D.isAging),hashes=new Set(saved.map(r=>r.file_sha256).filter(Boolean));
   const extra=metadata.filter(r=>!hashes.has(r.file_sha256)).map(r=>({...r,report_kind:'open_invoices',report_scope:'unknown',comparison_only:true}));
   const reports=[...saved,...extra].sort((a,b)=>D.dateOf(b).localeCompare(D.dateOf(a))||Number(!!b.report_as_of)-Number(!!a.report_as_of)||I.rank(b).localeCompare(I.rank(a)));
   const index=Math.max(0,reports.findIndex(r=>r.id===selectedAging)),current=reports[index];
   selectedAging=current?.id||'';
   options($('comparisonReport'),reports.map(r=>[r.id,reportLabel(r)]),selectedAging);
   const baselines=reports.slice(index+1).filter(r=>r.source===current?.source);
   const prior=baselines.find(r=>r.id===selectedBaseline)||baselines[0];selectedBaseline=prior?.id||'';
   options($('comparisonBaseline'),baselines.map(r=>[r.id,reportLabel(r)]),selectedBaseline);
   if(!current||!prior){status.textContent=current?'This is the first saved aging report from this source. It is available as a baseline.':'Save an aging report to start comparing uploads.';return;}
   const [before,after]=await Promise.all([reportRows(prior),reportRows(current)]);if(token!==agingRequest)return;
   const changes=D.compare(prior,current,before,after,state.cases);
   const missing=changes.filter(r=>r.kind==='missing'&&r.previous>0);
   const outcomes=new Map(I.missingInvoices(before,after,state.cases,state.imports,prior).map(r=>[JSON.stringify([r.customer,r.invoice]),r.outcome]));
   for(const r of missing)r.outcome=outcomes.get(JSON.stringify([r.customer,r.invoice]))||'Needs review';
   let paymentInfo='';
   try{
    const reports=await paymentReports(),ms=reports.find(r=>r.id===selectedPayment&&r.source!=='qbo')||reports.find(r=>r.source!=='qbo'),qbo=reports.find(r=>r.id===selectedReceipt&&r.source==='qbo')||reports.find(r=>r.source==='qbo');
    const [p,receipts]=await Promise.all([ms?paymentDetails(ms.id):[],qbo?paymentDetails(qbo.id):[]]);if(token!==agingRequest)return;
    comparison=D.attachPayments(changes,p,receipts,D.dateOf(prior),D.dateOf(current));
    paymentInfo=ms?' Payment evidence: '+ms.file_name+(qbo?' and '+qbo.file_name:'. No QBO receipt export is saved')+'.':' No Mainstreet payment report is saved.';
   }catch{if(token!==agingRequest)return;comparison=changes.filter(r=>r.kind!=='same');paymentInfo=' Payment evidence could not be loaded. Refresh to retry.';}
   if(token!==agingRequest)return;
   const count=k=>comparison.filter(r=>r.kind===k).length;
   const matched=comparison.flatMap(r=>r.payments).filter(p=>p.receipt==='Matching invoice application in QBO').length;
   status.textContent=count('up')+' increased · '+count('down')+' decreased · '+count('added')+' first seen · '+matched+' matching QBO applications. '+
    (current.report_scope==='full'?missing.length+' previously open invoices missing · '+dollars(missing.reduce((sum,r)=>sum+r.previous,0)/100)+' last known balance.':'Coverage is '+current.report_scope+'. An absent row can reflect report coverage.')+
    ' Compared '+reportLabel(prior)+' with '+reportLabel(current)+'. '+(!prior.report_as_of||!current.report_as_of?'The payment window uses the received date where the export has no as-of date. ':'')+'A missing row alone does not establish payment.'+paymentInfo;
   const groups=Object.entries(D.labels).map(([k,label])=>[k,label+' · '+count(k)]).filter(([k])=>count(k)>0);
   options($('comparisonFilter'),[['','All changes · '+comparison.length],['payments','With payment evidence'],['matched','Matching QBO applications'],...groups],'');paintChanges();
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
   const reports=await paymentReports();
   if(token!==paymentRequest)return;
   const ms=reports.filter(r=>r.source!=='qbo'),qbo=reports.filter(r=>r.source==='qbo');
   const receipt=qbo.find(r=>r.id===selectedReceipt)||qbo[0];selectedReceipt=receipt?.id||'';
   options($('qboReceiptReport'),qbo.length?qbo.map(r=>[r.id,r.file_name+' · '+relative(r.saved_at)]):[['','No QBO receipt report saved']],selectedReceipt);
   const report=ms.find(r=>r.id===selectedPayment)||ms[0];selectedPayment=report?.id||'';
   options($('paymentReport'),ms.map(r=>[r.id,r.file_name+' · '+relative(r.saved_at)]),selectedPayment);
   if(!report){status.textContent='Choose an AR Payments report to compare its invoice allocations with QBO.';return;}
   const sources=I.selectedImports(state.imports).filter(i=>i.source==='qbo'&&['open_invoices','invoice_verification'].includes(i.report_kind));
   const [payments,stored,evidence]=await Promise.all([paymentDetails(report.id),receipt?paymentDetails(receipt.id):[],Promise.all(sources.map(s=>s.report_kind==='invoice_verification'?reportRows(s):state.reviewEvidence.filter(r=>r.import_id===s.id)))]);
   if(token!==paymentRequest)return;
   const compared=P.compare(payments,sources,evidence.flat());
   let receiptSummary='';
   if(receipt){
    const records=stored,receiptPayments=records.filter(r=>!r.kind||r.kind==='payment');
    findings=P.compareReceipts(compared,records);
    const days=payments.map(r=>r.day).sort(),inPeriod=receiptPayments.filter(r=>r.day>=days[0]&&r.day<=days.at(-1));
    receiptSummary=' QBO receipt report · '+(records[0]?.reportPeriod||receipt.file_name)+' · '+receiptPayments.length+' payment rows. '+inPeriod.length+' fall within these Mainstreet payment dates ('+formatDate(days[0])+' to '+formatDate(days.at(-1))+'), including '+inPeriod.filter(r=>r.amount==null).length+' with blank amounts.';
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
   if(pending.source==='qbo')selectedReceipt=data.id;else selectedPayment=data.id;pending=null;$('paymentPreview').hidden=true;message('Payment report saved.');await Promise.all([showPayments(),showAging()]);
  }catch(e){message(e.code==='23505'?'This exact payment report is already saved. Select it from Saved payment report.':e.message||'Payment report could not be saved.',true);}
  finally{saving=false;for(const id of ['paymentSave','paymentCancel','paymentUpload','qboReceiptUpload'])$(id).disabled=false;}
 }
 function bind(){
  $('comparisonReport').onchange=e=>{selectedAging=e.target.value;selectedBaseline='';showAging();};
  $('comparisonBaseline').onchange=e=>{selectedBaseline=e.target.value;showAging();};
  $('comparisonFilter').onchange=()=>{limit=75;paintChanges();};
  $('qboReceiptReport').onchange=e=>{selectedReceipt=e.target.value;showPayments();showAging();};
  $('qboReceiptUpload').onchange=e=>choosePayment(e.target.files[0],'qbo');
  $('paymentReport').onchange=e=>{selectedPayment=e.target.value;showPayments();showAging();};
  $('paymentUpload').onchange=e=>choosePayment(e.target.files[0]);$('paymentSave').onclick=savePayment;
  $('paymentCancel').onclick=()=>{pending=null;$('paymentPreview').hidden=true;};
  $('paymentFilter').onchange=showFindings;$('receiptFilter').onchange=showFindings;
  $('paymentExport').onclick=()=>downloadCollectionCsv('GLASSPRO-Payment-Review-'+localDay()+'.csv',['Finding','Customer','Invoice','Payment date','Mainstreet transaction','Master','Method','Payment reference','Mainstreet detail','Original QBO invoice','QBO balance','QBO as of','QBO receipt evidence','Match details','Review'],filteredFindings().map(r=>[P.flags[r.flag],r.customer,r.invoice,r.day,r.txn,r.master,r.method,r.reference,r.amount,r.original,r.balance,r.asOf,r.receipt,r.receiptDetail,r.note]));
 }
 function mount(id){$(id).append($('paymentPanel'));showPayments();}
 return {bind,choosePayment,refresh(){$('importComparison').append($('comparisonPanel'));showAging();mount('importPayments');},reconcile(){$('reconcileComparison').append($('comparisonPanel'));showAging();mount('reconcilePayments');},selectAging(id){selectedAging=id;}};
})();
