/* Read-only comparison of two saved aging exports from the same source. */
(function(root,factory){
 if(typeof module==='object'&&module.exports)module.exports=factory(require('./collections-core'),require('./collections-payments'));
 else root.GPCollectionChanges=factory(root.GPCollectionsCore,root.GPCollectionPayments);
})(globalThis,function(C,P){
 'use strict';
 const labels={up:'Balance increased',down:'Balance decreased',added:'First seen in this comparison',missing:'Missing from full aging',
  absent:'Absent from selected export',identity:'Check invoice identity',unknown:'Balance unavailable',payment:'Payment evidence',same:'Same balance'};
 const name=v=>String(v||'').trim().toUpperCase().replace(/\s+/g,' ');
 const doc=P.documentNumber;
 const dateOf=r=>r.report_as_of||r.received_on||String(r.completed_at||r.created_at||'').slice(0,10);
 const isAging=r=>r.status==='complete'&&['qbo','mainstreet'].includes(r.source)&&(r.report_kind==='open_invoices'||((!r.report_kind||r.report_kind==='legacy')&&/aging|collections report/i.test(r.file_name)));
 function amount(r,report){
  if(!r||r.open_balance==null||r.open_balance===''||!Number.isFinite(Number(r.open_balance)))return null;
  const explicit=r.balance_present??r.raw?.balance_present;
  if(explicit!==true&&!(explicit==null&&(!report.report_kind||report.report_kind==='legacy')&&Number(r.open_balance)!==0))return null;
  return Math.round(Number(r.open_balance)*100);
 }
 function grouped(rows,key){
  const groups=new Map();for(const r of rows){const k=key(r);if(k){const list=groups.get(k)||[];list.push(r);groups.set(k,list);}}return groups;
 }
 const alias=r=>r.customer_id&&r.transaction_date&&r.invoice_number?JSON.stringify([r.customer_id,C.num(r.invoice_number),r.transaction_date]):'';
 const paymentKey=(customer,invoice,day)=>customer&&invoice&&day?JSON.stringify([name(customer),doc(invoice),day]):'';
 function compare(oldReport,newReport,prior,later,cases=[]){
  if(oldReport.source!==newReport.source)throw Error('Choose two aging reports from the same system.');
  const before=prior.filter(r=>r.transaction_type==='invoice'),after=later.filter(r=>r.transaction_type==='invoice');
  const key=r=>r.case_key,oldKeys=grouped(before,key),newKeys=grouped(after,key),oldAliases=grouped(before,alias),newAliases=grouped(after,alias);
  const casesByKey=new Map(cases.map(c=>[c.case_key,c])),used=new Set(),changes=[];
  function emit(a,b,issue){
   const previous=amount(a,oldReport),current=amount(b,newReport),difference=previous!=null&&current!=null?current-previous:null;
   const kind=issue?'identity':!a?'added':!b?newReport.report_scope==='full'?'missing':'absent':
    difference==null?'unknown':difference>0?'up':difference<0?'down':'same';
   const r=b||a;changes.push({kind,customer:r.customer_name,invoice:r.invoice_number,previous,current,difference:issue?null:difference,
    caseId:issue?null:(casesByKey.get(key(b||a))||casesByKey.get(key(a||b)))?.id,oldRow:a,newRow:b,payments:[]});
  }
  for(const a of before){
   const same=newKeys.get(key(a))||[];
   if(same.length){
    if(same.length!==1||oldKeys.get(key(a))?.length!==1){emit(a,null,true);continue;}
    const b=same[0];used.add(b);
    emit(a,b,(a.transaction_date&&b.transaction_date&&a.transaction_date!==b.transaction_date)||(a.customer_id&&b.customer_id&&a.customer_id!==b.customer_id));continue;
   }
   const candidates=newAliases.get(alias(a))||[];
   if(candidates.length){
    const b=candidates[0],c=casesByKey.get(a.case_key);
    if(candidates.length===1&&oldAliases.get(alias(a))?.length===1&&!used.has(b)&&!oldKeys.has(key(b))&&
     (b.customer_identity_verified||['manual','verified_alias'].includes(c?.customer_link_method))){
      used.add(b);emit(a,b,false);
    }else emit(a,null,true);
   }else emit(a,null,!a.case_key||oldKeys.get(key(a))?.length>1);
  }
  for(const b of after)if(!used.has(b))emit(null,b,!b.case_key||oldKeys.has(key(b))||oldAliases.has(alias(b))||newKeys.get(key(b))?.length>1);
  return changes;
 }
 function attachPayments(changes,ms,qbo,from,to){
  // Match the full payment report first so duplicate applications remain ambiguous.
  const applications=P.compareReceipts(ms,qbo.filter(r=>(r.kind&&r.kind!=='payment')||(r.day>from&&r.day<=to)));
  const byInvoice=new Map();
  for(const change of changes){
   for(const r of [change.oldRow,change.newRow].filter(Boolean)){
    const k=paymentKey(r.customer_name,r.invoice_number,r.transaction_date);if(!k)continue;
    const list=byInvoice.get(k)||new Set();list.add(change);byInvoice.set(k,list);
   }
  }
  for(const p of applications){
   if(p.kind!=='invoice'||p.day<=from||p.day>to)continue;
   if(p.receipt==='No matching receipt in selected export')p.receipt='No matching QBO receipt in this comparison period';
   const candidates=byInvoice.get(paymentKey(p.customer,p.invoice,p.invoiceDay));
   const item=candidates?.size===1?[...candidates][0]:null;
   if(item&&item.kind!=='identity')item.payments.push(p);
   else changes.push({kind:'payment',customer:p.customer,invoice:p.invoice,previous:null,current:null,difference:null,payments:[p]});
  }
  return changes.filter(r=>r.kind!=='same'||r.payments.length);
 }
 return {labels,dateOf,isAging,compare,attachPayments};
});
