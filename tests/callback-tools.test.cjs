const test = require('node:test');
const assert = require('node:assert/strict');
const callbacks = require('../gp-callback-tools');
const fleet = require('../gp-fleet-records');
const today = '2026-11-23';
const quote = (quote_number, fields) => ({quote_number, quote_date:'11/12/2026', status:'open', phone:'(229) 555-0100', ...fields});

test('callback sorting combines priority, due date, status and text search without changing records', () => {
  const rows = [
    quote(1,{customer_name:'Sample Café',parts:[{part:'DW-100'}]}),
    quote(2,{status:'follow_up',call_data:{expected_answer_date:'11/21/2026'}}),
    quote(3,{status:'follow_up',call_data:{expected_answer_date:today}}),
    quote(4,{status:'admin_review',call_data:{manager_close_required:true}}),
    quote(5,{status:'follow_up',call_data:{expected_answer_date:'11/25/2026'}})
  ];
  assert.deepEqual(callbacks.select(rows,{status:'ACTIVE'},today).map(r=>r.quote.quote_number),[2,3,1,5]);
  assert.deepEqual(callbacks.select(rows,{status:'MANAGER'},today).map(r=>r.quote.quote_number),[4]);
  assert.deepEqual(callbacks.select(rows,{search:'cafe DW 100',from:'2026-11-11',to:'2026-11-13'},today).map(r=>r.quote.quote_number),[1]);
  assert.equal(callbacks.select(rows,{due:'upcoming'},today)[0].quote.quote_number,5);
  assert.equal(callbacks.dateOnly('02/30/2026'),'');
});

test('contact links validate targets and encode draft content', () => {
  const phone = '+1 (229) 555-0100';
  assert.deepEqual(callbacks.links(phone,'','','hello',false),{call:'tel:+12295550100',text:'',email:''});
  assert.equal(callbacks.links(phone,'sample+quote@example.test','Quote #17','A & B',true).email,
    'mailto:sample%2Bquote@example.test?subject=Quote%20%2317&body=A%20%26%20B');
  assert.equal(callbacks.links(phone,'abc@example.test?bcc=other@example.test','','',true).email,'');
});

test('fleet renewal priority distinguishes missing, late and due dates', () => {
  assert.equal(fleet.tagStatus(null,today),'missing');
  assert.equal(fleet.tagStatus('2026-11-22',today),'expired');
  assert.equal(fleet.tagStatus('2026-12-23',today),'soon');
  assert.equal(fleet.tagStatus('2026-12-24',today),'upcoming');
  assert.equal(fleet.tagStatus('2027-01-23',today),'current');
});

const jobMatch=require('../job-match-core.js');
test('literal partial names, optional transpositions and six contiguous digits',()=>{
 for(const q of ['F','Fe','Ryan Feinbergs'])assert.ok(jobMatch.nameMatch(q,'Ryan Feinbergs',false));
 assert.equal(jobMatch.nameMatch('Ryan Feinbergs','Ryan Fienberg',false),'');
 assert.equal(jobMatch.nameMatch('Ryan Feinbergs','Ryan Fienberg',true),'Similar spelling');
 assert.equal(jobMatch.sequence('INV-0101234567','123456-RT'),'123456');
 assert.equal(jobMatch.sequence('12-3456','123456'),'');
 assert.equal(jobMatch.sequence('12345','12345'),'');
});
test('one invoice with repeated parts, distinct quantities and credit exclusion',()=>{
 const header=['Inv #','Customer','Date','Total','Part','Desc.','Qty.','Part Total','Tran. Type'];
 const row=['123456','Sample','11/20/2026','40','D1','Glass','1','20','Invoice'];
 const {docs,skipped}=jobMatch.parse([header,row,row,[...row.slice(0,-1),'Credit']],'sold');
 assert.equal(skipped,1);assert.equal(docs.length,1);assert.equal(docs[0].total,40);
 const q=[{part:'D1',qty:2,total:40}];assert.match(jobMatch.compareLines(q,docs[0].parts)[0].result,/quantity and amount match/);
 q[0].qty=1;assert.equal(jobMatch.compareLines(q,docs[0].parts)[0].result,'Quantity differs');
 assert.throws(()=>jobMatch.parse([header,row,[...row.slice(0,3),'41',...row.slice(4)]],'active'),/Conflicting/);
});
test('matches a unique description if a part number is missing and holds conflicting codes apart',()=>{
 const left=[{part:'A1',desc:'Side glass',qty:1,total:48,dimension:'12x18'}],right=[{desc:'Side glass',qty:1,total:48}];
 const m=jobMatch.compareLines(left,right);assert.equal(m.length,1);assert.equal(m[0].shared,true);assert.match(m[0].result,/dimension unavailable/);
 assert.ok(jobMatch.compareLines(left,[{...right[0],part:'A2'}]).every(l=>!l.shared));
 assert.ok(jobMatch.compareLines([...left,{...left[0],dimension:'15x20'}],right).every(l=>!l.shared));
});
