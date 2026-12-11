const {test}=require('node:test'),assert=require('node:assert/strict');
const I=require('../collections-intelligence.js'),Q=require('../quote-import-core.js'),C=require('../collections-core.js');
test('Mainstreet quote exports with four-decimal amounts group parts and round exact cents',()=>{const base={'Quote #':'901',Customer:'Synthetic Precision Customer',Module:'Auto',Subtotal:'374.9400',Tax:'22.8000',Total:'397.7400',Part:'TEST-A','Part Total':'346.9400','Qty.':'1.0000'};const rows=Q.parse([base,{...base,Part:'TEST-B','Part Total':'1.0050'},{...base,Part:'TEST-C','Part Total':'-1.0050'}],'Fixture CSR','2026-11-23');assert.equal(rows.length,1);assert.equal(rows[0].total,397.74);assert.equal(rows[0].tax,22.8);assert.deepEqual(rows[0].parts.map(p=>p.total),[346.94,1.01,-1.01]);assert.equal(rows[0].parts[0].qty,1);assert.equal(Q.parse([{...base,Total:'$1,234.5678'}],'CSR','2026-11-23')[0].total,1234.57);});
test('unreadable quote amounts still block the import with row and column details',()=>{for(const Total of ['1,2.0000','10 dollars','NaN','9007199254740992.0000','1.12345'])assert.throws(()=>Q.parse([{'Quote #':'902',Customer:'Synthetic Invalid Amount',Total}],'Fixture','2026-11-23'),/Row 2, Total: amount/);});
const report=(body,title='Collections Report')=>`Example Company\n${title}\nAs of Nov 18, 2026\n\n,Date,Transaction type,Num,Name,Due date,Past due,Amount,Open balance,A/R Paid\n${body}`;
test('QBO columns may move and a customer on each invoice replaces grouped headings',()=>{const p=I.parseReport('qbo','Invoice List\nName,Num,Open balance,Amount,Transaction type,Date,A/R Paid\nExample Customer,100,0,50,Invoice,11/1/2026,Paid');assert.equal(p.report_kind,'invoice_verification');assert.equal(p.rows[0].open_balance,0);assert.equal(p.rows[0].raw.balance_present,true);});
test('grouped QBO Collections Report preserves payments and trailing-minus credits',()=>{const p=I.parseReport('qbo',report('Example Customer\n,11/1/2026,Invoice,100,,11/15/2026,3,200,120,Unpaid\n,11/2/2026,Payment,200,,,,$80.00-,80.00-,\nTotal for Example Customer'));assert.equal(p.rows.length,2);assert.equal(p.rows[1].open_balance,-80);assert.equal(p.report_as_of,'2026-11-18');assert.equal(C.money('1,002.31-'),-1002.31);});
test('a blank or malformed invoice balance cannot become zero payment evidence',()=>{assert.throws(()=>I.parseReport('qbo',report('Example Customer\n,11/1/2026,Invoice,100,,,,200,,Paid')),/blank balance/);assert.throws(()=>I.amount('not a balance',true));assert.throws(()=>I.parseReport('qbo',report('Example Customer\n,11/1/2026,Invoice,100,,,,200,200,Paid')),/still has a positive/);});
test('exact duplicate invoices are counted once; conflicting invoice rows block the import',()=>{const row=',11/1/2026,Invoice,100,,,,200,100,Unpaid';const p=I.parseReport('qbo',report('Example Customer\n'+row+'\n'+row));assert.equal(p.rows.length,1);assert.equal(p.duplicates,1);assert.throws(()=>I.parseReport('qbo',report('Example Customer\n'+row+'\n'+row.replace(',100,Unpaid',',90,Unpaid'))),/conflicting/);});
test('GlassQuest headerless export uses remaining buckets, preserves partial payments, and requires customer matching',()=>{const p=I.parseReport('glassquest',[['INV001','46200','Invoice','192.06','0','0','0','7.75'],['','46201','Payment','-184.31','0','0','0','0']]);assert.equal(p.rows[0].open_balance,7.75);assert.equal(p.rows[0].original_amount,192.06);assert.equal(p.rows[0].case_key,'GQ|INV001');assert.equal(p.rows[0].raw.customer_missing,true);assert.equal(p.rows[1].transaction_type,'payment');assert.equal(p.rows[1].case_key,null);});
test('Mainstreet workbook numeric dates, refs, invoice types and notes are retained',()=>{const p=I.parseReport('mainstreet',[['Customer','Inv #','Type','Date','Balance','Amt','Tran. \\#','Collection Notes'],['Example Customer','101','I',46200,30,90,'A-1','Call AP'],['Example Customer','','P',46201,-10,-10,'P-1','']]);assert.equal(p.rows[0].raw.transaction_ref,'A-1');assert.equal(p.rows[0].raw.collection_notes,'Call AP');assert.equal(p.rows[1].transaction_type,'payment');assert.equal(p.report_kind,'open_invoices');assert.match(p.rows[0].transaction_date,/^2026-/);});
test('customer aging summaries never generate invoice cases',()=>{const p=I.parseReport('qbo','A/R Aging Summary Report\nAs of Nov 18, 2026\n,CURRENT,1 - 30,Total\nExample Customer,50,100,150\nTOTAL,50,100,150');assert.equal(p.report_kind,'account_summary');assert.equal(p.rows.length,1);assert.equal(p.rows[0].case_key,null);});
const imp=(id,asof,kind='open_invoices',scope='full',source='qbo',completed='2026-11-18T12:00:00Z')=>({id,source,report_as_of:asof,report_kind:kind,report_scope:scope,status:'complete',completed_at:completed});
const c={id:'case1',case_key:'INV|EXAMPLE CUSTOMER|100',customer_name:'Example Customer',normalized_customer:'EXAMPLE CUSTOMER',invoice_number:'100',invoice_date:'2026-01-01',status:'open',qbo_import_id:'old',qbo_balance:100,mainstreet_balance:null};
const row=(id,balance)=>({import_id:id,source:'qbo',case_key:c.case_key,transaction_type:'invoice',open_balance:balance,raw:{balance_present:true}});
test('report date wins over a more recently uploaded stale file',()=>{const current=imp('new','2026-11-18'),stale=imp('stale','2026-01-01','open_invoices','full','qbo','2026-11-18T23:00:00Z');assert.equal(I.selectedImports([stale,current])[0].id,'new');assert.equal(I.assess(c,I.evidenceIndex([stale,current],[row('new',80),row('stale',100)]),'2026-11-18').amount,80);});
test('absence in a complete open report is review only; partial reports do not imply absence',()=>{const old=imp('old','2026-10-01');let a=I.assess(c,I.evidenceIndex([old,imp('new','2026-11-18')],[]),'2026-11-18');assert.equal(a.category,'missing');assert.equal(a.verified,false);a=I.assess(c,I.evidenceIndex([old,imp('new','2026-11-18','open_invoices','partial')],[]),'2026-11-18');assert.equal(a.missing,false);});
test('explicit zero from Invoice List verifies settlement; a summary or zero payment does not',()=>{const v=imp('v','2026-11-18','invoice_verification');let a=I.assess(c,I.evidenceIndex([v],[row('v',0)]),'2026-11-18');assert.equal(a.category,'verified');a=I.assess(c,I.evidenceIndex([imp('v','2026-11-18','account_summary')],[{...row('v',0),transaction_type:'account_summary'}]),'2026-11-18');assert.equal(a.verified,false);a=I.assess(c,I.evidenceIndex([v],[{...row('v',0),transaction_type:'payment'}]),'2026-11-18');assert.equal(a.verified,false);});
test('newer positive evidence defeats an old zero; newer Mainstreet balance requires research',()=>{const v=imp('v','2026-11-17','invoice_verification'),p=imp('p','2026-11-18');assert.equal(I.assess(c,I.evidenceIndex([v,p],[row('v',0),row('p',25)]),'2026-11-18').verified,false);const ms=imp('ms','2026-11-18','open_invoices','full','mainstreet');assert.equal(I.assess(c,I.evidenceIndex([v,ms],[row('v',0),{...row('ms',25),source:'mainstreet'}]),'2026-11-18').verified,false);});
test('a reopened positive balance is visible even if the previous work status was reconciled',()=>{const p=imp('p','2026-11-18','open_invoices','full','qbo','2026-11-18T14:00:00Z'),archived={...c,status:'reconciled',cleared_at:'2026-11-18T13:00:00Z',cleared_report_as_of:'2026-11-17'};const a=I.assess(archived,I.evidenceIndex([p],[row('p',25)]),'2026-11-18');assert.equal(a.category,'reappeared');assert.equal(I.filterCase(archived,a,{status:'active'},'2026-11-18','staff'),true);});
test('GlassQuest filters, age, amount and follow-up filters combine without hiding unmatched work',()=>{const gq=imp('g','2026-11-18','legacy_baseline','full','glassquest'),legacy={...c,qbo_balance:null,qbo_import_id:null,glassquest_import_id:'g',glassquest_balance:50,legacy_unmatched:true,next_follow_up:'2026-11-18'};const a=I.assess(legacy,I.evidenceIndex([gq],[]),'2026-11-18');assert.equal(a.category,'unmatched');assert.equal(I.filterCase(legacy,a,{source:'glassquest',evidence:'unmatched',age:'121+',min:'20',max:'60',followup:'due'},'2026-11-18','staff'),true);assert.equal(I.filterCase(legacy,a,{source:'qbo'},'2026-11-18','staff'),false);});
test('CSV exports prevent spreadsheet formula execution in notes',()=>assert.match(C.toCsv(['Note'],[['=HYPERLINK("bad")']]),/"'=HYPERLINK/));
test('source references and less common report fields are retained instead of silently discarded',()=>{const p=I.parseReport('mainstreet',[['Customer','Inv #','Type','Date','Balance','Amt','Ref 1','Collection Notes','Custom reference'],['Example Customer','100','I','11/18/2026 10:23:01 AM','25','50','PO-100','Keep AP instructions','Legacy job link']]);assert.equal(p.rows[0].raw.ref1,'PO-100');assert.equal(p.rows[0].transaction_date,'2026-11-18');assert.equal(JSON.parse(p.rows[0].raw.exported_fields)['Custom reference'],'Legacy job link');});
test('balance reappearance compares report evidence even if an API transaction began before archival',()=>{const verified=imp('verify','2026-11-18','invoice_verification','full','qbo','2026-11-18T12:00:00Z'),positive=imp('api','2026-11-18','legacy','unknown','qbo','2026-11-18T13:00:00Z');const archived={...c,status:'reconciled',cleared_import_id:'verify',cleared_report_as_of:'2026-11-18',cleared_at:'2026-11-18T13:01:00Z'};assert.equal(I.assess(archived,I.evidenceIndex([verified,positive],[row('verify',0),row('api',25)]),'2026-11-18').category,'reappeared');});
test('new quote numbers for a returning customer are accepted and duplicate numbers protected',()=>{const candidates=Q.parse([{'Quote #':'101',Customer:'Example Customer',Total:'50'},{'Quote #':'102',Customer:'Example Customer',Total:'60'}],'CSR','2026-11-18');const p=Q.partition(candidates,[{quote_number:101,customer_name:'Example Customer',status:'won',call_data:{notes:'Keep this'}}]);assert.equal(p.accepted.length,1);assert.equal(p.accepted[0].quote_number,102);assert.equal(p.duplicates.length,1);assert.equal(p.returning.length,1);});
test('quote line items group once; malformed quote IDs and conflicts stop the import',()=>{const rows=[{'Quote #':'101',Customer:'Example Customer',Part:'A',Total:'50'},{'Quote #':'101',Customer:'Example Customer',Part:'B',Total:'50'}];assert.equal(Q.parse(rows,'CSR','2026-11-18')[0].parts.length,2);assert.throws(()=>Q.parse([{'Quote #':'Q-1',Customer:'Example'}],'CSR','2026-11-18'));assert.throws(()=>Q.parse([rows[0],{...rows[1],Customer:'Other Customer'}],'CSR','2026-11-18'));});

test('a confirmed payment stays archived on aging and same-day reuploads',()=>{
 const paid={...c,status:'reconciled',cleared_at:'2026-11-18T13:00:00Z',cleared_report_as_of:'2026-11-18',confirmed_payment_as_of:'2026-11-18'};
 for(const [day,kind,reopens] of [['2026-11-19','open_invoices',false],['2026-11-18','invoice_verification',false],['2026-11-19','invoice_verification',true]]){
  const report=imp('check',day,kind,'full','qbo','2026-11-19T15:00:00Z');
  assert.equal(I.assess(paid,I.evidenceIndex([report],[row('check',25)]),day).reappeared,reopens);
 }
});

test('aging summary counts last known balances once and requires evidence to classify a cleared case',()=>{
 const I=require('../collections-intelligence.js');
 const prior={id:'old',source:'qbo',status:'complete',report_kind:'open_invoices',report_as_of:'2026-01-01'};
 const verified={...prior,id:'verify',report_kind:'invoice_verification',report_as_of:'2026-02-01'};
 const row=(k,cents)=>({case_key:k,transaction_type:'invoice',invoice_number:k,transaction_date:'2025-12-01',open_balance:cents/100});
 const before=[row('remains',100),row('missing',2200),row('zero',300),row('alias',100),row('credit',-500)];
 before[3].customer_id='known';const after=[row('remains',0),{...before[3],case_key:'renamed',customer_identity_verified:true}];
 const cases=[{id:'z',case_key:'zero',status:'reconciled',cleared_import_id:'verify'}];
 const rows=I.missingInvoices(before,after,cases,[prior,verified],prior);
 assert.deepEqual(rows.map(r=>[r.invoice,r.cents,r.outcome]),[['missing',2200,'Needs review'],['zero',300,'Verified zero and archived']]);
 assert.equal(I.missingInvoices(before,[after[0],{...after[1],customer_identity_verified:false}],cases,[prior,verified],prior).length,3);
});
test('aging detail reconciles its printed open balance and warns when it lists only past-due buckets',()=>{
 const I=require('../collections-intelligence.js');
 const file='A/R Aging Detail Report\nAs of Dec 10, 2026\n,Date,Transaction type,Num,Customer full name,Due date,Amount,Open balance\n1 - 30 days past due\n,12/01/2026,Invoice,123456,Sample,12/01/2026,50,50\n,12/02/2026,Payment,,Sample,12/02/2026,-10,-10\nTOTAL,,,,,,,40';
 const result=I.parseReport('qbo',file);assert.equal(result.printed_total,40);assert.match(result.warnings.join(' '),/Current/);
 assert.throws(()=>I.parseReport('qbo',file.slice(0,-2)+'65'),/printed QBO total/);
 assert.deepEqual(I.ledgerGroups(result.rows).map(g=>[g.type,g.cents]),[['invoice',5000],['payment',-1000]]);
});
test('payment details respect invoice allocations, unapplied amounts, dates, identity and newer omissions',()=>{
 const P=require('../collections-payments');
 const heads=['Customer','Tran. #','Tran. Type','Tran. Date','Applied','Unapplied','Detail Amt.','Detail Ref. #','Detail Date','Detail Tran. Type','Master','Master Amt'];
 const lines=[['Test','200','P','12/08/2026','70','','40','123456 000','11/01/2026','I','100','90'],['Test','200','P','12/08/2026','70','','30','123457B misc','11/02/2026','I','100','90'],['Test','201','P','12/08/2026','','20','20','','','','100','90']];
 const p=P.parse([heads,...lines,lines[0]]);assert.deepEqual(p.map(r=>[r.kind,r.amount]),[['invoice',40],['invoice',30],['unapplied',20]]);
 assert.throws(()=>P.parse([heads,...lines,lines[0].map((v,i)=>i===6?'6':v)]),/Conflicting/);
 assert.equal(P.parse([heads,lines[0]])[0].kind,'other');
 const i={id:'a',source:'qbo',status:'complete',report_as_of:'2026-12-10',report_kind:'open_invoices',report_scope:'full'},v={...i,id:'v',report_kind:'invoice_verification',report_as_of:'2026-12-09'};
 const evidence={import_id:'a',invoice_number:'123456',customer_name:'Test',transaction_date:'2026-11-01',transaction_type:'invoice',open_balance:50,balance_present:true};
 assert.deepEqual(P.compare(p,[i],[evidence]).map(x=>x.flag),['open','absent','unapplied']);
 assert.equal(P.compare(p,[i],[{...evidence,customer_name:'Another'}])[0].flag,'identity');
 assert.equal(P.compare(p,[{...i,report_as_of:'2026-12-07'}],[evidence])[0].flag,'stale');
 assert.equal(P.compare(p,[i,v],[{...evidence,import_id:'v'}])[0].flag,'absent');
 assert.equal(P.compare(p,[i,v],[{...evidence,import_id:'v',open_balance:0}])[0].flag,'zero');
 assert.equal(P.compare(p,[i],[{...evidence,balance_present:false}])[0].balance,null);
});

test('calculate overdue days on report date and preserve unknown dates',()=>{
 assert.equal(I.overdueDays('2026-12-10','2026-09-10',200),91);
 assert.equal(I.overdueDays('2026-12-10','2026-12-15',200),0);
 assert.equal(I.overdueDays('2026-12-10','2026-09-10',0),0);
 assert.equal(I.overdueDays(null,null,200,'13'),13);
 assert.equal(I.overdueDays(null,null,200,''),null);
});
test('dated collection amount respects account credits, EDI, full snapshot omissions and newer conflicts',()=>{
 const q=imp('q','2026-12-10'),m=imp('m','2026-12-01','open_invoices','unknown','mainstreet');
 const inv={...row('q',75),customer_name:'ONE INC',invoice_number:'100',transaction_date:c.invoice_date};
 const ms={...inv,source:'mainstreet',import_id:'m',open_balance:150};
 const cr={...inv,transaction_type:'credit memo',case_key:null,open_balance:-80};
 const check=(rows,reports=[q,m])=>I.assess(c,I.evidenceIndex(reports,rows),q.report_as_of);
 assert.equal(check([inv,ms]).callAmount,75);
 assert.equal(check([inv,ms,{...cr,customer_name:'ONE LLC'}]).callAmount,75);
 const partial=check([inv,ms,{...cr,open_balance:-20}]);
 assert.equal(partial.callAmount,75,'do not allocate an account credit to an arbitrary invoice');
 assert.equal(partial.accountCredit.net,5500);assert.equal(I.nextStep(c,partial,q.report_as_of,false).path,'accounting');
 const held=check([inv,ms,cr]);assert.equal(held.callAmount,0);assert.equal(held.credit.net,-500);assert.equal(held.credit.rows.length,2);
 assert.equal(check([inv,{...ms,edi_status:'Paid'}]).insurance,true);
 assert.equal(check([inv,{...ms,edi_status:'Paid'}]).callAmount,0);
 assert.equal(check([inv,ms],[q,{...m,report_as_of:q.report_as_of}]).callAmount,0);
 assert.equal(check([inv,ms],[q,m,imp('later','2026-12-11')]).callAmount,0);
 assert.equal(check([ms]).callAmount,0);
 assert.equal(check([{...inv,raw:{balance_present:false}}]).callAmount,0);
});
test('report evidence separates a reduced balance and a specifically linked QBO payment',()=>{
 const P=require('../collections-payments');
 const report=[['Invoices and Received Payments'],['Customer full name','Date','Transaction type','Num','Amount','Applied to invoice','Amount applied'],['Example Customer','12/09/2026','Payment','000001','100','100','50']];
 const receipts=P.parseQbo(report);
 const payment={customer:'Example Customer',kind:'invoice',invoice:'100',invoiceDay:c.invoice_date,amount:50,reference:'000001',method:'CHECK',day:'2026-12-09'};
 const q=imp('q','2026-12-10'),invoice={...row('q',50),customer_name:payment.customer,invoice_number:'100',transaction_date:c.invoice_date,original_amount:100};
 const [f]=P.compare([payment],[q],[invoice]);assert.equal(f.flag,'partial');assert.equal(f.original,100);
 assert.equal(P.compareReceipts([f],receipts)[0].receipt,'Matching invoice application in QBO');
 assert.match(P.compareReceipts([f],[{...receipts[0],invoice:''}])[0].receipt,/Possible/);
 assert.match(P.compareReceipts([f],[{...receipts[0],customer:'Someone else'}])[0].receipt,/No matching/);
 assert.ok(P.receiptTitle(report));assert.throws(()=>I.parseReport('qbo',report));
});
test('grouped QBO export retains blank amounts, finance-charge references and split checks as review evidence',()=>{
 const P=require('../collections-payments'),r=P.parseQbo([
  ['Invoices and Received Payments'],['January 1-December 10, 2026'],['','Date','Transaction type','Memo/Description','Transaction number','Amount'],
  ['Example Customer'],['','12/02/2026','Payment','','',''],['','12/05/2026','Payment','','123 001234','90'],
  ['','10/01/2026','Invoice','','INV0113444','50'],['','10/20/2026','Invoice','Finance charge for Invoice 113444','8','2']
 ]);
 assert.equal(r.length,4);assert.equal(r[0].amount,null);assert.equal(r[0].reportPeriod,'January 1-December 10, 2026');
 const base={customer:'Example Customer',day:'2026-12-04',master:'m1',masterAmount:90,kind:'invoice',reference:'001234',invoiceDay:'2026-10-01'};
 const results=P.compareReceipts([{...base,invoice:'113444',amount:50},{...base,invoice:'113445',amount:40}],r);
 for(const x of results){assert.match(x.receipt,/Possible/);assert.match(x.receiptDetail,/master check total/);}
 assert.match(results[0].receiptDetail,/finance-charge memo/);assert.match(results[0].receiptDetail,/invoice date/);
 assert.doesNotMatch(results[1].receiptDetail,/finance-charge/);
 const explicit={kind:'payment',customer:base.customer,day:base.day,invoice:'113444',applied:50,reference:base.reference,amount:50};
 const ambiguous=P.compareReceipts([results[0],results[0]],[explicit]);assert.match(ambiguous[0].receipt,/several Mainstreet/);
});

test('manual queue clearances retain accounting conflicts for review without reopening outreach',()=>{
 const src=imp('recent','2026-12-11','invoice_verification');
 for(const reason of ['paid','deleted','voided']){
  const invoice={...c,manual_clear_reason:reason,status:'reconciled',cleared_at:'2026-12-10T16:00:00Z',cleared_report_as_of:'2026-12-10'};
  const result=I.assess(invoice,I.evidenceIndex([src],[row('recent',50)]),'2026-12-11');
  assert.equal(result.reappeared,false);assert.equal(result.callAmount,0);assert.equal(result.label,'Cleared · '+reason);
  assert.equal(result.clearanceConflicts.length,1);assert.equal(I.filterCase(invoice,result,{status:'active'}),false);
  assert.equal(I.filterCase(invoice,result,{status:'reconciled'}),true);
 }
});

test('upload comparison keeps signed cents, coverage and receipt evidence distinct',()=>{
 const D=require('../collections-changes');
 const a={source:'qbo',report_kind:'legacy',report_scope:'unknown'},b={source:'qbo',report_kind:'open_invoices',report_scope:'full'};
 const row=(n,bal,more={})=>({transaction_type:'invoice',case_key:'K'+n,customer_name:'Test',invoice_number:n,transaction_date:'2026-10-01',open_balance:bal,...more});
 const old=[row('1',7),row('2',5),row('3',2),row('4',0),row('6',20)],current=[row('1',4.02),row('2',9),row('4',4),row('5',20),row('6',10,{transaction_date:'2026-11-01'})].map(r=>({...r,balance_present:true}));
 const changes=D.compare(a,b,old,current);
 assert.deepEqual(changes.map(r=>r.kind),['down','up','missing','unknown','identity','added']);
 assert.equal(changes[0].difference,-298);assert.equal(changes[2].current,null);
 assert.equal(D.compare(a,{...b,report_scope:'partial'},[old[0]],[])[0].kind,'absent');
 const payment={kind:'invoice',invoice:'1',customer:'Test',invoiceDay:'2026-10-01',day:'2026-12-05',amount:2.98};
 const receipt={kind:'payment',invoice:'1',customer:'Test',day:'2026-12-05',applied:2.98,amount:2.98};
 const list=D.attachPayments(changes,[payment],[receipt],'2026-12-02','2026-12-10');
 assert.equal(list[0].payments[0].receipt,'Matching invoice application in QBO');
 assert.equal(list[0].current,402);
});

test('outbound guidance respects due dates, report freshness, follow-up plans and account holds',()=>{
 const a={category:'open',callAmount:50,overdue:10,reportAge:3,lastReport:'2026-12-08',holds:[]},c={status:'open'};
 const path=(caseChanges={},evidence={},account=false)=>I.nextStep({...c,...caseChanges},{...a,...evidence},'2026-12-11',account).path;
 assert.equal(path(),'contact');
 assert.equal(path({next_follow_up:'2026-12-11'}),'contact');
 assert.equal(path({next_follow_up:'2026-12-12'}),'note');
 assert.equal(path({},{overdue:0}),'note');
 for(const evidence of [{overdue:null},{reportAge:8},{reportAge:-1},{holds:['Review credits before contact']},{missing:true},{callAmount:0}])assert.equal(path({},evidence),'accounting');
 assert.equal(path({needs_qbo_update:true}),'accounting');
 assert.equal(path({needs_qbo_update:true,qbo_confirmed_at:'2026-12-09'}),'contact');
 assert.equal(path({},{verified:true}),'verified');
 assert.equal(path({status:'reconciled'}),'note');
 assert.equal(path({status:'reconciled'},{clearanceConflicts:[{}]}),'accounting');
 assert.equal(path({}, {},true),'account');
});
test('upload routing checks report content and leaves ambiguous layouts for source selection',()=>{
 const {detectUpload}=require('../collections-payments');
 const ms=['Customer','Inv #','Type','Balance','Date'],qbo=['Date','Transaction type','Open Balance'];
 assert.equal(detectUpload([ms]),'mainstreet');assert.equal(detectUpload([qbo]),'qbo');
 assert.equal(detectUpload([['Invoices and Received Payments'],qbo]),'qboPayments');
 assert.equal(detectUpload([['A/R Aging Summary'],['Customer','Current','Total']]),'qbo');
 assert.equal(detectUpload([['Customer','Tran. #','Tran. Type','Tran. Date','Applied','Unapplied','Detail Amt.','Detail Ref. #','Detail Date','Detail Tran. Type']]),'msPayments');
 assert.equal(detectUpload([['Amount','Ref']]),'');assert.equal(detectUpload([ms,qbo]),'');
});

test('a malformed or oversized amount cannot silently become an invoice balance',()=>{
 for(const value of ['1,23','1,,000.00',',000',','.repeat(5),'9'.repeat(320)])assert.throws(()=>I.amount(value,true),/financial amount/);
 for(const [raw,expected] of [['1,234.56',1234.56],['1234.56',1234.56],['($1,234.56)',-1234.56],['1,234.56-',-1234.56],['0.00',0]])assert.equal(I.amount(raw,true),expected);
});
