/* Job evidence is visible only inside the authenticated quote workspace. */
window.GPJobReview=(()=>{
 'use strict';
 const M=window.GPJobMatch,$=id=>document.getElementById(id);
 const currency=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
 const money=n=>n==null?'—':currency.format(n);
 const labels={active:'Active invoice',sold:'Sold invoice',order:'Work order',quote:'Quote',callback:'Callback quote'};
 const el=(tag,value)=>{const n=document.createElement(tag);if(value!=null)n.textContent=value;return n;};
 let db,quotes=[],docs=[],catalogQuotes=[],selected=null,pending=null,loaded=false,bound=false,busy=false,page=0,seq=0,parseSeq=0;
 const key=q=>JSON.stringify([q.store||'',q.doc,M.norm(q.customer),q.day]);
 function prepareQuotes(){
  const map=new Map(),imports=docs.filter(d=>d.family==='quote'),refs=new Map();
  const identity=q=>JSON.stringify([q.doc,M.norm(q.customer),q.day,q.total==null?null:Number(q.total)]);
  for(const d of imports){const k=identity(d);refs.set(k,refs.has(k)?null:d);map.set(key(d),d);}
  for(const q of quotes){
   const imported=refs.get(identity(q));
   if(imported){if(selected&&key(selected)===key(q))selected=imported;}
   else map.set(key(q),q);
  }
  if(selected?.kind==='historical'){
   const imported=refs.get(identity(selected));
   if(imported)selected=imported;
   else if(!map.has(key(selected)))map.set(key(selected),selected);
  }
  catalogQuotes=[...map.values()].sort((a,b)=>a.customer.localeCompare(b.customer)||b.day?.localeCompare(a.day||'')||0);
  if(selected)selected=map.get(key(selected))||selected;
  fillQuotes();
 }
 function fillQuotes(){
  const list=$('jmQuote'),term=$('jmQuoteSearch').value.trim(),closest=$('jmClosest').checked;
  const options=document.createDocumentFragment();options.append(new Option('Choose a quote',''));
  for(const [i,q] of catalogQuotes.entries()){
   if(q!==selected&&term&&!M.nameMatch(term,q.customer,closest)&&q.doc!==term&&!M.sequence(term,q.doc))continue;
   const o=new Option(q.customer+' · #'+q.doc+' · '+(q.day||'date unavailable')+' · '+money(q.total),String(i));o.selected=q===selected;options.append(o);
  }
  list.replaceChildren(options);
 }
 const itemTokens=new WeakMap();
 function tokens(doc){
  if(!itemTokens.has(doc)){
   const values=new Set();
   for(const p of doc.parts||[]){
    const code=M.norm(p.part),description=M.norm(p.desc);
    if(code)values.add('code:'+code);
    if(description)values.add('desc:'+description);
   }
   itemTokens.set(doc,values);
  }
  return itemTokens.get(doc);
 }
 let lastQuote=null,sharedCounts=new WeakMap();
 function sharedItems(quote,doc){
  if(!quote.parts?.length||!doc.parts?.length)return 0;
  if(lastQuote!==quote){lastQuote=quote;sharedCounts=new WeakMap();}
  if(!sharedCounts.has(doc)){
   const documentTokens=tokens(doc);
   let count=0;
   for(const token of tokens(quote)){
    if(documentTokens.has(token)){
     count=M.compareLines(quote.parts,doc.parts).filter(line=>line.shared).length;
     break;
    }
   }
   sharedCounts.set(doc,count);
  }
  return sharedCounts.get(doc);
 }
 function showItems(detail,d,quote){
  if(quote){
   detail.append(el('p','Quote '+quote.doc+' · '+quote.customer+' · '+money(quote.total)));
   if(!quote.parts?.length||!d.parts?.length)detail.append(el('p','One or both documents have no line-item detail.'));
   else for(const l of M.compareLines(quote.parts,d.parts))detail.append(el('p',l.label+' — '+l.result+' · Quote '+(l.x?.qty??'—')+' / '+money(l.x?.amount)+' · Document '+(l.y?.qty??'—')+' / '+money(l.y?.amount)));
  }else for(const p of d.parts||[])detail.append(el('p',[p.part,p.desc,p.dimension].filter(Boolean).join(' · ')+' · Qty '+(p.qty??'—')+' · '+money(p.total)));
 }
 function render(){
  const body=$('jmBody'),term=$('jmSearch').value.trim(),closest=$('jmClosest').checked,kind=$('jmKind').value;
  const numeric=/^(?:(?:inv(?:oice)?|wo|ord(?:er)?)\s*[-#]?\s*)?[\d\s/-]+$/i.test(term),hits=[];
  for(const d of docs){
   if(d.family==='quote'||(kind&&d.kind!==kind))continue;
   if(term&&!(numeric?M.sequence(term,d.doc):M.nameMatch(term,d.customer,closest)))continue;
   const name=selected?M.nameMatch(selected.customer,d.customer,closest):'';
   const digits=selected?(M.sequence(selected.reference,d.doc)||M.sequence(selected.doc,d.reference)||M.sequence(selected.doc,d.doc)):'';
   const shared=selected?sharedItems(selected,d):0;
   if(selected&&!term&&!name&&!digits&&!shared)continue;
   const amountMatch=selected?.total!=null&&d.total!=null&&Math.round(selected.total*100)===Math.round(d.total*100);
   const reasons=[name,digits&&'Shared digits '+digits,shared&&shared+' shared item'+(shared===1?'':'s'),amountMatch&&'Same total'].filter(Boolean);
   hits.push({d,reasons,score:(digits?8:0)+(name==='Exact name'?7:name?2:0)+(shared?4:0)+(amountMatch?1:0)});
  }
  hits.sort((a,b)=>b.score-a.score||b.d.day.localeCompare(a.d.day)||a.d.customer.localeCompare(b.d.customer)||a.d.doc.localeCompare(b.d.doc));
  const size=30;page=Math.min(page,Math.max(0,Math.ceil(hits.length/size)-1));body.replaceChildren();
  for(const {d,reasons} of hits.slice(page*size,(page+1)*size)){
   const tr=el('tr');for(const v of [labels[d.kind]+' '+d.doc,d.customer,d.day,money(d.total)])tr.append(el('td',v));
   const td=el('td');td.append(el('div',reasons.join(' · ')));
   const detail=el('details');detail.append(el('summary',selected?'Compare line items':'View invoice items'),el('p',d.file_name+' · report dated '+d.report_day));
   const quote=selected;
   const expand=()=>{
    if(!detail.open)return;
    showItems(detail,d,quote);detail.removeEventListener('toggle',expand);
   };
   detail.addEventListener('toggle',expand);
   td.append(detail);tr.append(td);body.append(tr);
  }
  $('jmCount').textContent=term&&numeric&&!/\d{6}/.test(term)?'Enter at least six consecutive digits for an invoice-number match.':
   hits.length?(page*size+1)+'–'+Math.min(hits.length,(page+1)*size)+' of '+hits.length+' documents':loaded?'No matching documents.':'';
  $('jmPrev').disabled=!page;$('jmNext').disabled=(page+1)*size>=hits.length;
 }
 async function reload(){
  const token=++seq,all=[];$('jmLoad').textContent='Loading invoice evidence…';
  try{
   for(let i=0;;i+=300){
    const r=await db.from('gp_job_catalog').select('file_id,ordinal,doc,customer,day,total,store,reference,parts,kind,family,file_name,report_day').order('file_id').order('ordinal').range(i,i+299);
    if(token!==seq)return;if(r.error)throw r.error;all.push(...(r.data||[]));if((r.data||[]).length<300)break;
   }
   docs=all;loaded=true;prepareQuotes();render();$('jmLoad').textContent=all.length+' imported documents available.';
  }catch(e){if(token===seq)$('jmLoad').textContent=e.message||'Could not load job evidence.';}
 }
 async function preview(){
  const token=++parseSeq;pending=null;$('jmSave').disabled=true;const f=$('jmFile').files[0];if(!f)return;
  try{
   $('jmReceipt').textContent='Reading file…';const k=$('jmImportKind').value;
   let bytes,rows;
   if(/\.csv$/i.test(f.name)){
    bytes=await f.arrayBuffer();const b=new Uint8Array(bytes),encoding=b[0]===255&&b[1]===254?'utf-16le':'utf-8';
    const csv=Papa.parse(new TextDecoder(encoding).decode(bytes),{skipEmptyLines:'greedy'});
    if(csv.errors?.length)throw Error('CSV row '+((csv.errors[0].row??0)+1)+': '+csv.errors[0].message);
    rows=csv.data;
   }else{({rows,bytes}=await GPCollectionFiles.readFile(f));}
   const parsed=M.parse(rows,k);
   const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
   if(token!==parseSeq)return;pending={...parsed,kind:k,name:f.name,digest};
   $('jmReceipt').textContent=parsed.docs.length+' '+labels[k].toLowerCase()+' documents · '+parsed.docs.reduce((n,d)=>n+d.parts.length,0)+' line items · '+parsed.skipped+' non-invoice rows excluded.';$('jmSave').disabled=false;
  }catch(e){if(token===parseSeq)$('jmReceipt').textContent=e.message;}
 }
 async function save(){
  if(!pending||busy||!$('jmDate').reportValidity())return;
  const f=pending,date=$('jmDate').value;busy=true;for(const id of ['jmFile','jmSave','jmImportKind','jmDate'])$(id).disabled=true;
  try{
   let repeated=false;
   for(let i=0;i<f.docs.length;i+=100){
    $('jmReceipt').textContent='Saving '+(i+1)+'–'+Math.min(i+100,f.docs.length)+' of '+f.docs.length+'…';
    const r=await db.rpc('gp_import_job_evidence',{p_kind:f.kind,p_hash:f.digest,p_name:f.name,p_day:date,p_expected:f.docs.length,p_offset:i,p_rows:f.docs.slice(i,i+100)});
    if(r.error)throw r.error;if(r.data?.already_imported){repeated=true;break;}
    if(i+100>=f.docs.length&&!r.data?.complete)throw Error('File remains staged. Retry the same file to finish.');
   }
   $('jmReceipt').textContent=repeated?'This file was already imported.':f.docs.length+' documents saved for job matching.';
   pending=null;$('jmFile').value='';await reload();if(typeof scheduleInvoiceCheck==='function')scheduleInvoiceCheck();
  }catch(e){$('jmReceipt').textContent=(e.message||'Upload failed')+' Retry the same file to resume.';}
  finally{busy=false;for(const id of ['jmFile','jmImportKind','jmDate'])$(id).disabled=false;$('jmSave').disabled=!pending;}
 }
 function mount(client,user,live,quoteNumber){
  db=client;quotes=live.map(q=>({doc:String(q.quote_number),customer:q.customer_name,day:M.day(q.quote_date),total:q.total,reference:q.invoice_ref||'',parts:q.parts||[],kind:'callback'}));
  if(!bound){
   bound=true;$('jmDate').value=GP.localDate();$('jmDate').max=GP.localDate();
   $('jmClosest').onchange=()=>{fillQuotes();page=0;render();};$('jmQuoteSearch').oninput=fillQuotes;
   $('jmQuote').onchange=e=>{selected=e.target.value===''?null:catalogQuotes[Number(e.target.value)];page=0;render();};
   $('jmSearch').oninput=$('jmKind').onchange=()=>{page=0;render();};
   $('jmPrev').onclick=()=>{page--;render();};$('jmNext').onclick=()=>{page++;render();};
   $('jmFile').onchange=$('jmImportKind').onchange=preview;$('jmSave').onclick=save;$('jmRefresh').onclick=reload;
  }
  $('jmImport').hidden=!user.perm_admin;
  if(quoteNumber){selected=quotes.find(q=>q.doc===String(quoteNumber))||null;$('jmSearch').value='';$('jmQuoteSearch').value='';page=0;}
  prepareQuotes();render();if(!loaded)reload();
 }
 function compareFinding(r){
  selected={doc:r.doc,customer:r.customer,day:r.doc_date,total:r.original,reference:'',parts:[],kind:'historical'};
  $('jmQuoteSearch').value='';$('jmSearch').value='';$('jmKind').value='';page=0;
  prepareQuotes();render();$('jmQuote').focus();$('jobEvidence').scrollIntoView({block:'start'});
 }
 return {mount,compareFinding};
})();
