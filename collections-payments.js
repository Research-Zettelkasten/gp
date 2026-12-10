/* Mainstreet payment allocations are review evidence. They never change invoice balances. */
(function(root,factory){
 if(typeof module==='object'&&module.exports)module.exports=factory(require('./collections-core'),require('./collections-intelligence'));
 else root.GPCollectionPayments=factory(root.GPCollectionsCore,root.GPCollectionIntelligence);
})(typeof window!=='undefined'?window:globalThis,function(C,I){
 'use strict';
 const required=['Customer','Tran. #','Tran. Type','Tran. Date','Applied','Unapplied','Detail Amt.','Detail Ref. #','Detail Date','Detail Tran. Type'];
 function parse(input){
  const rows=typeof input==='string'?C.csv(input):input;
  const heads=(rows[0]||[]).map(v=>String(v).trim().toLowerCase());
  if(required.some(k=>!heads.includes(k.toLowerCase())))throw Error('Choose the original Mainstreet AR Payments Report with payment and invoice detail columns.');
  const seen=new Map(), result=[], transactions=new Map();
  for(let i=1;i<rows.length;i++){
   const row=rows[i];if(!row.some(x=>String(x??'').trim()))continue;
   const val=k=>String(row[heads.indexOf(k.toLowerCase())]??'').trim();
   const customer=val('Customer'), txn=val('Tran. #'), day=I.date(val('Tran. Date'));
   if(!customer||!txn||!day)throw Error('Missing customer, transaction number or payment date on row '+(i+1)+'.');
   const detail=val('Detail Ref. #'),detailType=val('Detail Tran. Type'),invoiceDay=I.date(val('Detail Date'));
   const detailAmount=I.amount(val('Detail Amt.')),applied=I.amount(val('Applied')),unapplied=I.amount(val('Unapplied'));
   const invoice=detailType.toUpperCase()==='I'?(detail.split(/\s+/)[0]||''):'';
   const incoming=val('Tran. Type').toUpperCase()==='P';
   const invoiceAllocation=incoming&&invoice&&invoiceDay&&applied>0&&detailAmount>0;
   const unappliedOnly=incoming&&!detailType&&!detail&&unapplied>0&&!(applied>0);
   const kind=invoiceAllocation?'invoice':unappliedOnly?'unapplied':'other';
   const amount=kind==='unapplied'?unapplied:detailAmount;
   const record={customer,txn,day,invoice,invoiceDay,kind,amount,master:val('Master')};
   const base=[C.name(customer),day,txn].join('|'),key=JSON.stringify([base,detail,invoiceDay,detailType]);
   const signature=JSON.stringify(row);
   if(seen.has(key)){
    if(seen.get(key)!==signature)throw Error('Conflicting details for transaction '+txn+' on row '+(i+1)+'.');
    continue;
   }
   seen.set(key,signature);result.push(record);
   if(invoiceAllocation){
    const group=transactions.get(base)||{sum:0,applied,indices:[],mixed:false};
    group.sum+=Math.round(detailAmount*100);group.indices.push(result.length-1);
    if(group.applied!==applied||unapplied>0)group.mixed=true;
    transactions.set(base,group);
   }
  }
  for(const g of transactions.values())if(g.mixed||g.sum!==Math.round(g.applied*100))for(const i of g.indices)result[i].kind='other';
  if(!result.length||result.length>20000)throw Error('Choose a report containing 1 to 20,000 payment details.');
  return result;
 }
 const flags={open:'QBO still shows a balance',credit:'QBO credit balance',identity:'Check invoice identity',unapplied:'Unapplied in Mainstreet',other:'Check payment detail',absent:'Invoice absent from QBO evidence',stale:'Newer QBO report needed',zero:'QBO shows zero'};
 const actions={open:'Check Receive Payment and the invoice balance in QBO. A partial payment may leave a valid balance.',credit:'Review the invoice credit and its application in QBO.',identity:'Verify the customer, full invoice number and invoice date in QBO.',unapplied:'Check the customer payment and its application in both systems.',other:'Check the allocation, reversal or discount in Mainstreet before comparing.',absent:'Look up the invoice in a QBO Invoice List that includes paid and unpaid invoices.',stale:'Use a QBO report dated on or after the payment.',zero:'QBO reports a zero balance. The payment link can be checked in QBO.'};
 function compare(payments,reports,evidence){
  const sources=I.selectedImports(reports).filter(r=>r.source==='qbo'&&['open_invoices','invoice_verification'].includes(r.report_kind));
  const byId=new Map(sources.map(s=>[s.id,s])),invoices=new Map(),receipts=new Map();
  for(const row of evidence){
   const report=byId.get(row.import_id);if(!report)continue;
   const invoice=row.transaction_type==='invoice';
   if(!invoice&&row.transaction_type!=='payment')continue;
   const key=invoice?C.num(row.invoice_number):JSON.stringify([C.name(row.customer_name),row.transaction_date,Math.round(Math.abs(row.original_amount)*100)]);
   const index=invoice?invoices:receipts;const group=index.get(key)||[];group.push({row,report});index.set(key,group);
  }
  return payments.map(p=>{
   let flag='other',balance=null,asOf=null,note='';
   if(p.kind==='unapplied'){
    flag='unapplied';
    const key=JSON.stringify([C.name(p.customer),p.day,Math.round(p.amount*100)]);
    const found=(receipts.get(key)||[]).filter(x=>x.report.report_as_of>=p.day);
    note=found.length?'QBO contains a payment with the same customer, date and amount. Verify the reference and application.':'No same-customer, same-date, same-amount payment appears in the supplied QBO evidence.';
   }else if(p.kind==='invoice'){
    const eligible=sources.filter(s=>s.report_as_of>=p.day);
    flag=eligible.length?'absent':'stale';
    for(const s of eligible){
     const matches=(invoices.get(C.num(p.invoice))||[]).filter(x=>x.report.id===s.id);
     if(!matches.length)continue;
     const exact=matches.filter(x=>C.name(x.row.customer_name)===C.name(p.customer)&&x.row.transaction_date===p.invoiceDay);
     if(exact.length!==1){flag='identity';break;}
     const r=exact[0].row;
     if(r.open_balance==null||(r.balance_present??r.raw?.balance_present)!==true){flag='other';break;}
     // An older positive invoice cannot override omission from a newer full aging.
     if(r.open_balance>0&&eligible.some(newer=>newer.report_kind==='open_invoices'&&newer.report_scope==='full'&&I.rank(newer)>I.rank(s)))break;
     balance=Number(r.open_balance);asOf=s.report_as_of;flag=balance>0?'open':balance<0?'credit':'zero';break;
    }
   }
   return {...p,flag,balance,asOf,note:note||actions[flag]};
  });
 }
 return {parse,compare,flags,actions};
});
