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
   const record={customer,txn,day,invoice,invoiceDay,kind,amount,master:val('Master'),reference:val('Ref. #'),method:val('Pay Type'),masterAmount:I.amount(val('Master Amt'))};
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
 const heading=v=>String(v??'').toLowerCase().replace(/[.#_]/g,' ').replace(/\s+/g,' ').trim();
 const receiptTitle=rows=>rows.slice(0,12).some(r=>r.some(v=>/invoices? and received payments/i.test(String(v))));
 function detectUpload(rows){
  if(receiptTitle(rows))return 'qboPayments';
  const first=(rows[0]||[]).map(heading);
  if(required.every(k=>first.includes(heading(k))))return 'msPayments';
  const heads=rows.slice(0,35).map(r=>r.map(heading));
  const ms=heads.some(h=>['customer','inv','balance'].every(k=>h.includes(k)));
  const qbo=heads.some(h=>h.includes('transaction type')&&h.includes('date')&&(h.includes('open balance')||h.includes('a/r paid')))||
    (heads.some(r=>r.some(v=>/aging summary/.test(v)))&&heads.some(h=>h.includes('total')&&h.includes('current')));
  if(ms===qbo)return '';
  return ms?'mainstreet':'qbo';
 }
 function parseQbo(input){
  const rows=typeof input==='string'?C.csv(input):input;
  if(!receiptTitle(rows))throw Error('Choose the original QBO Invoices and Received Payments report.');
  const hi=rows.findIndex(r=>r.map(heading).includes('transaction type'));
  if(hi<0)throw Error('Include Transaction Type, Date and Amount in the QBO export.');
  const heads=rows[hi].map(heading),col=(...names)=>heads.findIndex(h=>names.includes(h));
  const type=col('transaction type'),date=col('date','transaction date','payment date'),amount=col('amount','payment amount');
  const customer=col('customer full name','customer','customer name','name full name','name'),num=col('num','number','no','transaction number');
  const ref=col('ref','ref no','reference','reference number','check number','payment reference'),applied=col('amount applied','applied amount','payment applied');
  const linked=col('applied to invoice','linked invoice','linked invoice number','invoice number','invoice no');
  const method=col('payment method','pmt method');const receipts=[];
  if(date<0||amount<0)throw Error('Include Date and Amount in the QBO payment export.');
  let group='';
  for(const [offset,r] of rows.slice(hi+1).entries()){
   const t=heading(r[type]);
   if(!t){
    const label=String(r[0]??'').trim();
    if(label&&r.filter(v=>String(v??'').trim()).length===1&&type!==0)group=/^(total|as of |accrual|cash basis)/i.test(label)?'':label;
    continue;
   }
   const payment=['payment','receive payment','received payment','payment received'].includes(t);
   if(!payment&&!['invoice','credit memo','journal entry'].includes(t))throw Error('Unrecognized QBO transaction type on row '+(hi+offset+2)+'.');
   const day=I.date(r[date]),value=I.amount(r[amount]),name=String(r[customer]||group||'').trim();
   if(!day||!name)throw Error('QBO transaction on row '+(hi+offset+2)+' needs a date and customer. Include Customer full name or retain customer grouping in the export.');
   if(!payment){
    receipts.push({kind:t,customer:name,day,amount:value,doc:String(r[num]||'').trim(),memo:String(r[col('memo/description','memo','description')]||'').trim()});
    continue;
   }
   // Only an explicit applied-to column links the payment to a specific invoice.
   receipts.push({kind:'payment',customer:name,day,amount:value,reference:String(r[ref]||r[num]||'').trim(),method:String(r[method]||'').trim(),
    invoice:String(r[linked]||'').trim(),applied:I.amount(r[applied])});
  }
  if(!receipts.some(r=>r.kind==='payment')||receipts.length>20000)throw Error('Choose a QBO export with payments and up to 20,000 transaction rows.');
  const period=rows.slice(0,hi).flat().map(v=>String(v).trim()).find(v=>/\d/.test(v)&&/20\d{2}/.test(v)&&v.length<90);
  if(period)receipts[0].reportPeriod=period;
  return receipts;
 }
 function documentNumber(v){
  const raw=C.num(v),match=raw.match(/^(?:INV[-#]?)?0*(\d{6}[A-Z]?)$/);return match?match[1]:raw;
 }
 const exactName=v=>String(v||'').trim().toUpperCase().replace(/\s+/g,' ');
 const cents=v=>v==null?null:Math.round(Number(v)*100);
 function refMatches(a,b){
  const norm=v=>String(v||'').toUpperCase().trim(),left=norm(a),right=norm(b);
  if(!left||!right)return false;
  if(left===right)return true;
  // Mainstreet and QBO sometimes prepend a transaction number to the check number.
  const digits=v=>v.split(/\s+/).at(-1).match(/^0*(\d{3,})$/)?.[1];
  return !!digits(left)&&digits(left)===digits(right);
 }
 function compareReceipts(findings,records){
  const accounts=new Map(),masterTotals=new Map();
  function masterKey(p){return JSON.stringify([exactName(p.customer),p.day,p.master]);}
  for(const p of findings)if(p.master&&p.kind==='invoice'){
   const k=masterKey(p);masterTotals.set(k,(masterTotals.get(k)||0)+cents(p.amount));
  }
  for(const r of records){
   const k=exactName(r.customer),list=accounts.get(k)||[];list.push(r);accounts.set(k,list);
  }
  const claims=new Map();
  const results=findings.map(p=>{
   const account=accounts.get(exactName(p.customer))||[],doc=documentNumber(p.invoice),invoices=account.filter(r=>r.kind==='invoice'&&doc&&documentNumber(r.doc)===doc);
   const sameInvoice=invoices.filter(r=>r.day===p.invoiceDay);
   const possible=[],confirmed=[];
   for(const r of account){
    if(r.kind&&r.kind!=='payment')continue;
    const offset=Math.round((Date.parse(r.day)-Date.parse(p.day))/86400000);
    if(!Number.isFinite(offset)||Math.abs(offset)>30)continue;
    const ref=refMatches(r.reference,p.reference);
    const conflict=r.reference&&p.reference&&!ref;
    const exactDoc=doc&&documentNumber(r.invoice)===doc;
    if(r.invoice&&doc&&!exactDoc)continue;
    const allocation=r.applied!=null&&cents(r.applied)===cents(p.amount)&&p.amount>0;
    const individual=cents(r.amount)===cents(p.amount)&&p.amount>0;
    const split=p.master&&p.masterAmount>0&&masterTotals.get(masterKey(p))===cents(p.masterAmount)&&cents(r.amount)===cents(p.masterAmount);
    if(conflict||(!ref&&Math.abs(offset)>3)||(!individual&&!allocation&&!split&&!ref))continue;
    const why=[ref?'payment reference matches':'',offset===0?'same date':Math.abs(offset)+' days apart',allocation?'applied amount matches':split?'master check total matches':individual?'payment amount matches':'amount needs review'].filter(Boolean);
    const match={r,reason:why.join(' · ')};
    if(exactDoc&&allocation&&(ref||offset===0))confirmed.push(match);
    else possible.push(match);
   }
   const matches=confirmed.length?confirmed:possible;
   let receipt='No matching receipt in selected export';
   if(confirmed.length===1)receipt='Matching invoice application in QBO';
   else if(matches.length>1)receipt='Multiple possible QBO receipts';
   else if(matches.length===1)receipt='Possible QBO receipt · verify application';
   let receiptDetail=matches.slice(0,3).map(({r,reason})=>[r.day,r.reference,reason].filter(Boolean).join(' · ')).join(' / ');
   if(sameInvoice.length)receiptDetail+=(receiptDetail?' / ':'')+'Invoice number and invoice date also appear under this QBO customer.';
   else if(invoices.length)receiptDetail+=(receiptDetail?' / ':'')+'Invoice number appears with a different invoice date.';
   const fees=account.filter(r=>r.kind==='invoice'&&r.memo&&doc&&/finance charge/i.test(r.memo)&&r.memo.toUpperCase().split(/[^A-Z0-9]+/).some(token=>documentNumber(token)===doc));
   if(fees.length)receiptDetail+=(receiptDetail?' / ':'')+'QBO finance-charge memo references this invoice.';
   const result={...p,receipt,receiptDetail};
   if(confirmed.length===1){
    const key=confirmed[0].r,list=claims.get(key)||[];list.push(result);claims.set(key,list);
   }
   return result;
  });
  for(const list of claims.values())if(list.length>1)for(const result of list){
   result.receipt='One QBO application matches several Mainstreet rows';
   result.receiptDetail+=' / Verify which payment this application belongs to.';
  }
  return results;
 }
 const flags={partial:'QBO balance already reduced',open:'QBO still shows a balance',credit:'QBO credit balance',identity:'Check invoice identity',unapplied:'Unapplied in Mainstreet',other:'Check payment detail',absent:'Invoice absent from QBO evidence',stale:'Newer QBO report needed',zero:'QBO shows zero'};
 const actions={partial:'Compare the receipt and applied amount in QBO. The balance already reflects a payment, credit or adjustment.',open:'Check Receive Payment and the invoice balance in QBO. A partial payment may leave a valid balance.',credit:'Review the invoice credit and its application in QBO.',identity:'Verify the customer, full invoice number and invoice date in QBO.',unapplied:'Check the customer payment and its application in both systems.',other:'Check the allocation, reversal or discount in Mainstreet before comparing.',absent:'Look up the invoice in a QBO Invoice List that includes paid and unpaid invoices.',stale:'Use a QBO report dated on or after the payment.',zero:'QBO reports a zero balance. The payment link can be checked in QBO.'};
 function compare(payments,reports,evidence){
  const sources=I.selectedImports(reports).filter(r=>r.source==='qbo'&&['open_invoices','invoice_verification'].includes(r.report_kind));
  const byId=new Map(sources.map(s=>[s.id,s])),invoices=new Map(),receipts=new Map();
  for(const row of evidence){
   const report=byId.get(row.import_id);if(!report)continue;
   const invoice=row.transaction_type==='invoice';
   if(!invoice&&row.transaction_type!=='payment')continue;
   const key=invoice?documentNumber(row.invoice_number):JSON.stringify([C.name(row.customer_name),row.transaction_date,Math.round(Math.abs(row.original_amount)*100)]);
   const index=invoice?invoices:receipts;const group=index.get(key)||[];group.push({row,report});index.set(key,group);
  }
  return payments.map(p=>{
   let flag='other',balance=null,original=null,asOf=null,note='';
   if(p.kind==='unapplied'){
    flag='unapplied';
    const key=JSON.stringify([C.name(p.customer),p.day,Math.round(p.amount*100)]);
    const found=(receipts.get(key)||[]).filter(x=>x.report.report_as_of>=p.day);
    note=found.length?'QBO contains a payment with the same customer, date and amount. Verify the reference and application.':'No same-customer, same-date, same-amount payment appears in the supplied QBO evidence.';
   }else if(p.kind==='invoice'){
    const eligible=sources.filter(s=>s.report_as_of>=p.day);
    flag=eligible.length?'absent':'stale';
    for(const s of eligible){
     const matches=(invoices.get(documentNumber(p.invoice))||[]).filter(x=>x.report.id===s.id);
     if(!matches.length)continue;
     const exact=matches.filter(x=>C.name(x.row.customer_name)===C.name(p.customer)&&x.row.transaction_date===p.invoiceDay);
     if(exact.length!==1){flag='identity';break;}
     const r=exact[0].row;
     if(r.open_balance==null||(r.balance_present??r.raw?.balance_present)!==true){flag='other';break;}
     // An older positive invoice cannot override omission from a newer full aging.
     if(r.open_balance>0&&eligible.some(newer=>newer.report_kind==='open_invoices'&&newer.report_scope==='full'&&I.rank(newer)>I.rank(s)))break;
     balance=Number(r.open_balance);original=r.original_amount==null?null:Number(r.original_amount);asOf=s.report_as_of;
     if(balance>0&&original!=null&&Math.round(original*100)>Math.round(balance*100))flag='partial';
     else flag=balance>0?'open':balance<0?'credit':'zero';
     break;
    }
   }
   if(flag==='open'&&p.amount>0&&Math.round(p.amount*101.5)===cents(balance))note='QBO is 1.5% above this payment. Check for a finance charge and verify the application.';
   return {...p,flag,balance,original,asOf,note:note||actions[flag]};
  });
 }
 return {parse,parseQbo,detectUpload,receiptTitle,compare,compareReceipts,documentNumber,flags,actions};
});
