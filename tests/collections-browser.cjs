/* Synthetic browser integration. No sample customer or employee records are published. */
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),{spawn}=require('node:child_process'),zlib=require('node:zlib');
const base='http://127.0.0.1:8766';
function workbook(rows){
 const escape=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;');
 const files={'xl/workbook.xml':'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView WindowWidth="1234"/></bookViews><sheets><sheet name="Report" sheetId="1" r:id="r1"/></sheets></workbook>',
 'xl/_rels/workbook.xml.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>',
 'xl/worksheets/sheet1.xml':'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+rows.map((r,i)=>`<row r="${i+1}">`+r.map((v,j)=>`<c r="${String.fromCharCode(65+j)}${i+1}" t="inlineStr"><is><t>${escape(v)}</t></is></c>`).join('')+'</row>').join('')+'</sheetData></worksheet>'};
 const parts=[],dir=[];let offset=0;for(const [name,text]of Object.entries(files)){const n=Buffer.from(name),raw=Buffer.from(text),data=zlib.deflateRawSync(raw),local=Buffer.alloc(30),central=Buffer.alloc(46);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(8,8);local.writeUInt32LE(data.length,18);local.writeUInt32LE(raw.length,22);local.writeUInt16LE(n.length,26);central.writeUInt32LE(0x02014b50);central.writeUInt16LE(8,10);central.writeUInt32LE(data.length,20);central.writeUInt32LE(raw.length,24);central.writeUInt16LE(n.length,28);central.writeUInt32LE(offset,42);parts.push(local,n,data);dir.push(central,n);offset+=30+n.length+data.length;}
 const directory=Buffer.concat(dir),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(Object.keys(files).length,8);end.writeUInt16LE(Object.keys(files).length,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...parts,directory,end]);
}
const mock=`(()=>{
 const uid='11111111-1111-4111-8111-111111111111';window.__rpc=[];window.__failQuotes=false;
 const profile={auth_user_id:uid,auth_email:'fixture@example.invalid',employee_name:'Fixture Admin',department:'Admin',active:true,perm_admin:true,perm_collections:true,perm_quotes:true};
 const imp=(id,source,kind,day)=>({id,source,report_kind:kind,report_scope:'full',report_as_of:day,status:'complete',completed_at:day+'T12:00:00Z',created_at:day+'T12:00:00Z',file_name:id+'.csv',row_count:1});
 const key='INV|EXAMPLE CUSTOMER|100',legacy='GQ|INV101';
 window.__tables={app_users:[profile],collection_payment_reports:[],collection_imports:[imp('verify','qbo','invoice_verification','2026-11-18'),imp('open','qbo','open_invoices','2026-11-17'),imp('quest','glassquest','legacy_baseline','2026-11-01')],
 collection_cases:[{id:'case1',case_key:key,customer_name:'Example Customer',normalized_customer:'EXAMPLE CUSTOMER',invoice_number:'100',invoice_date:'2026-01-01',status:'open',qbo_import_id:'verify',qbo_balance:0,mainstreet_balance:null,glassquest_import_id:'quest',glassquest_balance:50,glassquest_case_key:'GQ|100',qbo_days_past_due:300},{id:'legacy',case_key:legacy,customer_name:'GlassQuest · customer not provided',normalized_customer:'GLASSQUEST CUSTOMER NOT PROVIDED',invoice_number:'INV101',invoice_date:'2020-01-01',status:'open',legacy_unmatched:true,glassquest_import_id:'quest',glassquest_balance:25,qbo_balance:null,mainstreet_balance:null}],
 collection_source_rows:[{id:1,import_id:'verify',source:'qbo',case_key:key,customer_name:'Example Customer',normalized_customer:'EXAMPLE CUSTOMER',invoice_number:'100',transaction_type:'invoice',transaction_date:'2026-01-01',original_amount:50,open_balance:0,raw:{balance_present:true,ar_paid:'Paid'}},{id:2,import_id:'quest',source:'glassquest',case_key:legacy,customer_name:'GlassQuest · customer not provided',normalized_customer:'GLASSQUEST CUSTOMER NOT PROVIDED',invoice_number:'INV101',transaction_type:'invoice',transaction_date:'2020-01-01',original_amount:25,open_balance:25,raw:{balance_present:true,customer_missing:true}}],
 collection_actions:[{id:1,case_id:'case1',action_type:'note',note:'Call accounts payable; reference CHECK-101.',details:{contact_person:'Example AP'},recorded_by:uid,created_at:'2026-11-18T13:00:00Z'}],
 collection_account_notes:[{id:1,customer_name:'Example Customer',normalized_customer:'EXAMPLE CUSTOMER',category:'instructions',subject:'AP instructions',note:'Email statements to the verified AP contact.',recorded_by:uid,created_at:'2026-11-18T14:00:00Z'}],
 gp_report_batches:[{id:'fixture-batch',label:'December report',as_of:'2026-12-02'}],
 gp_report_queue:[{id:701,batch_id:'fixture-batch',section:'ar',priority:1,customer:'Example Customer',doc:'100',finding:'QBO zero; Quest positive',balance:50,qbo_balance:0,outcome:'pending',revision:0,payment_candidate:true}],
 gp_quest_invoice_identity:[{legacy_id:'former-100',legacy_linked_to:'case1',match_kind:'matched',invoice_number:'100',invoice_date:'2026-01-01',original_amount:50,quest_customer:'Example Customer',qbo_customer:'Example Customer',quest_account:'SYN100'}],
 gp_report_decisions:[],
 outstanding_quotes:[{quote_number:101,customer_name:'Example Customer',quote_date:'11/01/2026',status:'open',total:50,module:'Auto',parts:[],original_csr:'Fixture Admin',call_data:{}}],quote_competitors:[],quote_customer_exemptions:[]};
 function from(table){let filters=[],offset=0,end=499,insert=null,fields='*';
  const q={select(value){fields=value||'*';return q;},order(){return q;},limit(n){end=n-1;return q;},range(a,b){offset=a;end=b;return q;},eq(k,v){filters.push(r=>r[k]===v);return q;},neq(k,v){filters.push(r=>r[k]!==v);return q;},in(k,vs){filters.push(r=>vs.includes(r[k]));return q;},lt(k,v){filters.push(r=>r[k]<v);return q;},gte(){return q;},lte(k,v){filters.push(r=>r[k]<=v);return q;},gt(){return q;},insert(v){insert=v;return q;},upsert(v){insert=v;return q;},update(){return q;},
   maybeSingle(){return Promise.resolve(result(true));},single(){return q.maybeSingle();},then(ok,no){return Promise.resolve(result(false)).then(ok,no);}};
  function result(single){if(table==='outstanding_quotes'&&window.__failQuotes)return{data:null,error:{message:'Synthetic connection failure'}};if(insert){if(table==='collection_payment_reports')insert=[{...insert,id:insert.source==='qbo'?'qbo-receipts':'payments',saved_at:'2026-11-18T12:00:00Z'}];window.__tables[table]??=[];window.__tables[table].push(...insert);insert=null;}const source=table==='gp_collection_queue_evidence'?window.__tables.collection_source_rows.filter(r=>r.import_id!=='verify'||window.__tables.collection_cases.some(c=>c.case_key===r.case_key)):window.__tables[table];const rows=(source||[]).filter(r=>filters.every(f=>f(r))).slice(offset,end+1);const data=table==='gp_collection_queue_evidence'?rows.map(row=>({...row,edi_status:row.raw?.edi_status,balance_present:row.raw?.balance_present})):table==='collection_source_rows'&&fields.includes('balance_present:raw->balance_present')?
 rows.map(row=>Object.fromEntries(fields.split(',').map(k=>k.includes(':')?[k.split(':')[0],row.raw?.[k.split(':')[0]]]:[k,row[k]]))):rows;
 return{data:single?(data[0]||null):data,count:data.length,error:null};}return q;
 }
 const channel={on(){return channel;},subscribe(){return channel;}};
 const client={from,channel:()=>channel,removeChannel:async()=>null,auth:{getUser:async()=>({data:{user:{id:uid,email:profile.auth_email}}}),getSession:async()=>({data:{session:{user:{id:uid},access_token:'fixture'}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),signOut:async()=>({})},rpc:async(name,args)=>{window.__rpc.push({name,args});
  if(name==='gp_collection_queue_evidence_page'){
   const r=await from('gp_collection_queue_evidence').select('*').in('import_id',args.p_import_ids).range(0,3999);
   return{data:{rows:r.data,next:null},error:r.error};
  }
  if(name==='gp_import_job_evidence'){
   window.__tables.gp_job_catalog=args.p_rows.map((d,i)=>({...d,file_id:1,ordinal:i+1,kind:args.p_kind,family:'invoice',file_name:args.p_name,report_day:args.p_day}));
   return {data:{complete:true},error:null};
  }
  if(name==='gp_callback_board_matches'){
   const candidates=[{document:'INV100',invoice_date:'2026-11-10',difference:0,invoice_total:50,report_sources:'QBO'}];
   return {data:args.p_quotes.includes(101)?[{quote_number:101,candidates}]:[],error:null};
  }
  if(name==='gp_settle_report_payment'){
   const r=window.__tables.gp_report_queue[0];r.revision++;r.outcome='verified';r.paid_case_id='case1';
   window.__tables.collection_cases[0].status='reconciled';
   return {data:'case1',error:null};
  }
  if(name==='gp_collection_review_account'||name==='gp_collection_plan_account'){
   const c=window.__tables.collection_cases.find(x=>x.id===args.p_case_id),key='name:'+c.customer_name.toUpperCase();
   const rows=window.__tables.gp_collection_account_review_state??=[];
   const prior=rows.find(row=>row.account_key===key),id=(prior?.note_id||0)+1;
   const note={id,category:args.p_action==='note'?'general':'followup',subject:'Internal account note',customer_name:c.customer_name,normalized_customer:c.normalized_customer,note:args.p_note,created_at:'2026-11-18T12:00:00Z',recorded_by:uid};
   window.__tables.collection_account_notes.push(note);
   const updated={owner_id:args.p_set_plan?args.p_owner:prior?.owner_id,follow_up_on:args.p_set_plan?args.p_follow_up:prior?.follow_up_on,account_key:key,case_id:c.id,customer_name:c.customer_name,note_id:id,note:args.p_note,created_at:note.created_at,in_review:args.p_action==='queue'||(['note','plan'].includes(args.p_action)&&prior?.in_review)};
   if(prior)Object.assign(prior,updated);else rows.push(updated);return{data:id,error:null};
  }
  if(name==='gp_clear_collection_from_queue'){const c=window.__tables.collection_cases.find(c=>c.id===args.p_case_id);c.status='reconciled';c.manual_clear_reason=args.p_reason;return{data:null,error:null};}
  if(name==='gp_collections_clear_verified'){const c=window.__tables.collection_cases.find(c=>c.id===args.p_case_id);c.status='reconciled';c.cleared_at='2026-11-18T15:00:00Z';return{data:null,error:null};}
  if(name==='gp_collections_begin_snapshot')return{data:'staging',error:null};
  if(name==='gp_collections_commit_snapshot')return{data:{rows:1,historical_only:false},error:null};
  if(name==='gp_import_quote_callbacks'){let added=0;for(const r of args.p_rows)if(!window.__tables.outstanding_quotes.some(q=>q.quote_number===r.quote_number)){window.__tables.outstanding_quotes.push({...r,status:'open'});added++;}return{data:{added,duplicates:args.p_rows.length-added},error:null};}
  return{data:null,error:null};}};
 window.supabase={createClient:()=>client};
})();`;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{const server=spawn('python3',['-m','http.server','8766','--bind','127.0.0.1'],{stdio:'ignore'});let browser,page;try{
 for(let n=0;n<40;n++){try{await fetch(base+'/collections.html');break;}catch{await pause(100);}}
 browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE}:{})});const context=await browser.newContext({viewport:{width:1440,height:1050}});
 await context.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2',r=>r.fulfill({contentType:'application/javascript',body:mock}));
 await context.route('https://unpkg.com/lucide@latest',r=>r.fulfill({contentType:'application/javascript',body:'window.lucide={createIcons(){}};'}));
 await context.route('https://cdn.tailwindcss.com',r=>r.fulfill({contentType:'application/javascript',body:'window.tailwind={};'}));
 await context.route('https://cdnjs.cloudflare.com/**',r=>r.fulfill({contentType:'application/javascript',body:`window.Papa={parse:async(file,o)=>{const rows=(await file.text()).trim().split(/\\r?\\n/).map(s=>s.split(','));const h=rows.shift();o.complete({data:rows.map(r=>Object.fromEntries(h.map((v,i)=>[v,r[i]||'']))),errors:[]});}};`}));
 await context.route('https://fonts.googleapis.com/**',r=>r.fulfill({contentType:'text/css',body:''}));
 page=await context.newPage();const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('Browser error:',e.message);});
 await page.goto(base+'/collections.html');await page.locator('#syncStatus').filter({hasText:'tracked invoices'}).waitFor();
 await page.locator('#arTask').selectOption('overdue');await page.locator('#arStart button').click();
 assert.equal(await page.locator('#queueWork').inputValue(),'overdue');
 await page.locator('#arTask').selectOption('lookup');await page.locator('#arStart button').click();
 assert.equal(await page.locator('#queueStatus').inputValue(),'all');assert.equal(await page.locator('#queueWork').inputValue(),'all');
 await page.locator('#resetFilters').click();
 const reportLink = page.getByRole('link', {name:'Report Review', exact:true});
 assert.equal(await reportLink.getAttribute('href'), 'collections.html#reports');
 await reportLink.click();
 await page.locator('#collectionReportReview').getByRole('heading', {name:'Report review'}).waitFor();
 assert.equal(new URL(page.url()).hash, '#reports');
 const review=page.locator('#collectionReportReview');
 await review.getByText('1 unreviewed · 0 confirmed',{exact:false}).waitFor();
 await review.getByRole('button',{name:'Review next finding'}).click();
 await review.getByRole('button',{name:'Needs follow-up'}).click();
 assert.equal(await review.getByLabel('Review note').isVisible(),true);
 await review.getByRole('button',{name:'Back one step'}).click();
 await review.getByRole('button',{name:'The finding is correct'}).click();
 await review.getByRole('button',{name:'Confirm payment & close case'}).click();
 await review.getByLabel('Payment evidence or reference').fill('Checked receipt in QuickBooks');
 const beforeCases=Number(await page.locator('#metricCases').innerText());
 await review.getByRole('button',{name:'Confirm payment & review next'}).click();
 await review.getByText('0 unreviewed · 1 confirmed',{exact:false}).waitFor();
 await page.waitForFunction(previous=>Number(document.querySelector('#metricCases').textContent)===previous-1,beforeCases);
 await page.reload();
 await page.locator('#collectionReportReview').getByRole('heading', {name:'Report review'}).waitFor();
 await page.getByRole('link', {name:'Collection Queue', exact:true}).click();
 await page.locator('#arTask').selectOption('account');await page.locator('#arStart button').click();await page.locator('#accountSearch').fill('Example Customer');
 await page.locator('#accountMatches button').first().click();await page.locator('#accountIntent').selectOption('queue');
 await page.getByLabel('Internal account note',{exact:true}).fill('Review the full account together.');await page.getByRole('button',{name:'Save note & queue account'}).click();
 await page.locator('#accountWorkList').getByText('Review the full account together.').waitFor();
 await page.locator('#queueSearch').fill('Example Customer');assert.match(await page.locator('#queueCount').textContent(),/0 invoices/);await page.locator('#queueSearch').fill('');
 await page.getByRole('link',{name:'Report Review',exact:true}).click();
 await page.setViewportSize({width:390,height:844});
 await page.locator('#accountWorkList button').first().click();await page.locator('#accountIntent').selectOption('note');
 await page.locator('#accountWorkNote').fill('Follow-up with accounting.');await page.locator('#saveAccountWork').click();await page.locator('#accountWorkList').getByText('Follow-up with accounting.').waitFor();
 await page.locator('#accountWorkList button').first().click();await page.locator('#accountWorkHistory').getByText('Review the full account together.').waitFor();
 assert.ok(await page.locator('#accountDialog').evaluate(x=>x.getBoundingClientRect().right<=window.innerWidth&&x.scrollWidth<=x.clientWidth+1));
 await page.locator('#accountIntent').selectOption('plan');await page.locator('#accountOwner').selectOption('11111111-1111-4111-8111-111111111111');await page.locator('#accountFollowUp').fill('2026-12-18');
 await page.locator('#saveAccountWork').click();await page.locator('#accountWorkList').getByText(/Fixture Admin.*Dec 18/).waitFor();
 await page.locator('#accountWorkList button').first().click();
 await page.locator('#accountIntent').selectOption('complete');await page.locator('#accountWorkNote').fill('Account review complete.');await page.locator('#saveAccountWork').click();await page.locator('#accountWorkList').getByText('No accounts currently in review.').waitFor();
 await page.setViewportSize({width:1440,height:1050});
 await page.getByRole('link',{name:'Collection Queue',exact:true}).click();
 await page.locator('#queueSource').selectOption('glassquest');assert.match(await page.locator('#queueCount').textContent(),/2 invoices/);
 await page.locator('#queueIdentity').selectOption('matched');await page.locator('#queueSearch').fill('$50.00');assert.match(await page.locator('#queueCount').textContent(),/1 invoices/);
 await page.locator('#queueSearch').fill('$51.00');assert.match(await page.locator('#queueCount').textContent(),/0 invoices/);
 await page.locator('#queueSearch').fill('SYN100');assert.match(await page.locator('#queueCount').textContent(),/1 invoices/);
 await page.locator('#resetFilters').click();
 await page.locator('#queueEvidence').selectOption('verified');assert.match(await page.locator('#queueCount').textContent(),/1 invoices/);
 assert.equal(await page.locator('#queueList button[data-case-id]').count(),0,'closed customers do not build invoice tables');
 await page.locator('.col-customer summary').click();await page.getByRole('button',{name:'Review invoice',exact:true}).click();
 await page.locator('#caseSourceEvidence .col-source-field').filter({hasText:/ar paid\s*Paid/i}).first().waitFor({state:'attached'});
 assert.equal(await page.locator('#exportCaseEvidence').isEnabled(),true,'full raw evidence is available on demand');
 await page.goto(base+'/collections.html');await page.locator('#syncStatus').filter({hasText:'tracked invoices'}).waitFor();
 await page.locator('#resumeReview').click();await page.locator('#caseOverlay').waitFor({state:'visible'});
 assert.equal(await page.locator('#queueEvidence').inputValue(),'verified');
 await page.getByRole('button',{name:'Customer response',exact:true}).click();
 await page.locator('#actionType').selectOption('payment_claim');assert.equal(await page.locator('#paymentReference').isVisible(),true);
 assert.equal(await page.locator('#manualClearForm').isVisible(),false);
 await page.locator('#guideBack').click();await page.getByRole('button',{name:'Clear from queue',exact:true}).click();
 await page.getByRole('button',{name:'Use verified zero balance'}).click();
 await page.locator('#clearVerifiedForm').waitFor({state:'visible'});await page.locator('#clearVerifiedNote').fill('Confirmed payment and zero balance in Invoice List.');await page.getByRole('button',{name:'Archive verified settlement'}).click();await page.locator('#caseOverlay').waitFor({state:'hidden'});assert.match(await page.locator('#colMessage').textContent(),/archived/);
 await page.getByRole('link',{name:'Notes Registry',exact:true}).click();await page.locator('#notesCount').filter({hasText:'matching records'}).waitFor();
 await page.locator('#notesSearch').fill('CHECK-101');assert.match(await page.locator('#notesCount').textContent(),/1 matching/);assert.match(await page.locator('#notesRegistry').textContent(),/accounts payable/);await page.locator('#notesSearch').fill('');await page.locator('#notesType').selectOption('account');assert.match(await page.locator('#notesRegistry').textContent(),/AP instructions/);
 await page.getByRole('link',{name:'Collection Queue',exact:true}).click();await page.locator('#resetFilters').click();
 await page.locator('#queueSearch').fill('INV101');await page.locator('.col-customer summary').click();await page.getByRole('button',{name:'Review invoice',exact:true}).click();
 await page.getByRole('button',{name:'Clear from queue',exact:true}).click();
 const clear=page.locator('#manualClearForm');assert.deepEqual(await clear.locator('option').allTextContents(),['Choose a reason','Paid','Deleted','Voided']);
 await clear.getByRole('button',{name:'Customer reported a payment'}).click();
 assert.equal(await page.locator('#actionType').inputValue(),'payment_claim');
 await page.locator('#guideBack').click();await page.getByRole('button',{name:'Clear from queue',exact:true}).click();
 await clear.getByLabel('Reason',{exact:true}).selectOption('voided');
 assert.match(await page.locator('#clearEffect').textContent(),/INV101.*voided/);
 page.once('dialog',d=>d.dismiss());await clear.getByRole('button',{name:'Clear from queue'}).click();
 assert.equal(await page.evaluate(()=>window.__rpc.some(r=>r.name==='gp_clear_collection_from_queue')),false);
 page.once('dialog',d=>d.accept());await clear.getByRole('button',{name:'Clear from queue'}).click();
 await page.locator('#caseOverlay').waitFor({state:'hidden'});assert.match(await page.locator('#queueCount').textContent(),/0 invoices/);
 await page.locator('#queueStatus').selectOption('reconciled');await page.locator('.col-customer summary').click();
 await page.locator('#queueList').getByText('Cleared · voided',{exact:true}).waitFor();
 await page.getByRole('link',{name:'Import Center',exact:true}).click();assert.equal(await page.locator('#uploadGlassquest').isDisabled(),true);
 await page.evaluate(()=>{
  const source=window.__tables.collection_source_rows[0];
  window.__tables.collection_source_rows.push({...source,id:24,case_key:'INV|EXAMPLE CUSTOMER|777',invoice_number:'777',open_balance:10});
  window.__tables.collection_imports.find(r=>r.id==='verify').row_count=2;
 });
 await page.locator('#refreshBtn').click();
 await page.locator('#syncStatus').filter({hasText:'tracked invoices'}).waitFor();
 const paymentCsv='Customer,Tran. #,Tran. Type,Tran. Date,Applied,Unapplied,Detail Amt.,Detail Ref. #,Detail Date,Detail Tran. Type\nExample Customer,42,P,11/18/2026,50,,50,100 REF,01/01/2026,I\nExample Customer,43,P,11/18/2026,40,,40,777 REF,01/01/2026,I';
 await page.locator('#uploadDetected').setInputFiles({name:'payments.csv',mimeType:'text/csv',buffer:Buffer.from(paymentCsv)});
 await page.locator('#paymentPreview').waitFor({state:'visible'});
 await page.locator('#uploadDetected').setInputFiles({name:'unknown.csv',mimeType:'text/csv',buffer:Buffer.from('A,B\n1,2')});
 await page.locator('#colMessage').filter({hasText:'Report type unclear'}).waitFor();
 assert.equal(await page.locator('#paymentPreview').isVisible(),false);
 assert.equal(await page.locator('#importPreview').isVisible(),false);
 await page.locator('#paymentUpload').setInputFiles({name:'payments.csv',mimeType:'text/csv',buffer:Buffer.from(paymentCsv)});
 await page.locator('#paymentPreviewStatus').filter({hasText:'2 allocated'}).waitFor();
 await page.getByRole('button',{name:'Save payment report'}).click();
 await page.locator('#paymentResults').getByText('QBO shows zero',{exact:true}).waitFor();
 await page.locator('#paymentResults').getByText('QBO balance already reduced',{exact:true}).waitFor();
 assert.equal(await page.locator('#paymentExport').isEnabled(),true);
 const receipts='Invoices and Received Payments\nCustomer full name,Date,Transaction type,Amount,Applied to invoice,Amount applied\nExample Customer,11/18/2026,Payment,50,100,50';
 await page.locator('#qboReceiptUpload').setInputFiles({name:'qbo-receipts.csv',mimeType:'text/csv',buffer:Buffer.from(receipts)});
 await page.locator('#paymentPreviewStatus').filter({hasText:'1 QBO payment rows'}).waitFor();
 await page.getByRole('button',{name:'Save payment report'}).click();
 await page.locator('#paymentResults').getByText('Matching invoice application in QBO',{exact:true}).waitFor();
 await page.locator('#receiptFilter').selectOption('Matching invoice application in QBO');

 await page.evaluate(()=>{
  const base=window.__tables.collection_imports.find(r=>r.id==='open');
  base.row_count=0;window.__tables.collection_imports.push({...base,id:'prior',row_count:1,report_as_of:'2026-11-01'});
  window.__tables.collection_source_rows.push({...window.__tables.collection_source_rows[0],id:25,import_id:'prior',open_balance:50});
 });
 await page.locator('#refreshBtn').click();
 await page.locator('#comparisonStatus').filter({hasText:'1 previously open invoices missing · $50.00'}).waitFor();
 // Exercise compressed XLSX decoding, including the old Quest workbook metadata typo.
 const quest=workbook([['INV001','46200','Invoice','192.06','0','0','0','7.75']]);
 const decoded=await page.evaluate(async data=>{const file=new File([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],'Report.xlsx');const r=await GPCollectionFiles.readFile(file);const p=GPCollectionIntelligence.parseReport('glassquest',r.rows);return{rows:p.rows.length,balance:p.rows[0].open_balance,missing:p.rows[0].raw.customer_missing};},quest.toString('base64'));
 assert.deepEqual(decoded,{rows:1,balance:7.75,missing:true});
 const ms=workbook([['Customer','Inv #','Type','Date','Balance','Amt'],['Example Customer','200','I','46200','25','50']]);
 await page.locator('#uploadMainstreet').setInputFiles({name:'mainstreet.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:ms});await page.locator('#importPreview').waitFor({state:'visible'});
 await page.locator('#importAsOf').fill('2026-11-18');await page.locator('#importScope').selectOption('full');await page.getByRole('button',{name:'Save reviewed snapshot'}).click();await page.locator('#importPreview').waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.__rpc.some(r=>r.name==='gp_collections_commit_snapshot')),true);
 await page.getByRole('link',{name:'Collection Queue',exact:true}).click();await page.locator('#resetFilters').click();
 fs.mkdirSync('test-results',{recursive:true});await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));await page.screenshot({path:'test-results/collections-desktop-light.png',fullPage:true});
 await page.evaluate(()=>document.documentElement.dataset.gpTheme='dark');await page.setViewportSize({width:390,height:844});
 await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth&&parseFloat(getComputedStyle(document.body).paddingLeft)===0&&document.querySelector('.gp-sidebar').getBoundingClientRect().right<=0,{},{timeout:3000});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'collections mobile fits after the shared sidebar transition');await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));await page.screenshot({path:'test-results/collections-mobile-dark.png',fullPage:true});
 await page.addInitScript(()=>{if(location.pathname.endsWith('/quotes.html')){const set=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key==='glasspro_quotes_v1')throw new DOMException('Synthetic full cache','QuotaExceededError');return set.call(this,key,value);};}});
 await page.goto(base+'/quotes.html');await page.locator('#quoteSyncStatus').filter({hasText:'records loaded'}).waitFor();await page.locator('#quoteCsvUploadButton').click();
 const quoteCsv='Quote #,Customer,Quote Date,Subtotal,Tax,Total,Module,Part,Desc.,Part Total,Qty.\n101,Example Customer,11/1/2026,46.0000,4.0000,50.0000,Auto,OLD,Existing,50.0000,1.0000\n102,Example Customer,11/18/2026,56.0000,4.0000,60.0000,Auto,TEST-A,Synthetic first part,50.0000,1.0000\n102,Example Customer,11/18/2026,56.0000,4.0000,60.0000,Auto,TEST-B,Synthetic second part,10.0000,1.0000\n';
 await page.locator('#csvFileInput').setInputFiles({name:'Quotes.csv',mimeType:'text/csv',buffer:Buffer.from(quoteCsv)});await page.locator('#csvUploadReportBox').filter({hasText:'1 new quotes saved'}).waitFor();assert.match(await page.locator('#csvUploadReportBox').textContent(),/1 new quotes for returning customers/);assert.equal(await page.evaluate(()=>window.__tables.outstanding_quotes.length),2);assert.deepEqual(await page.evaluate(()=>{const q=window.__tables.outstanding_quotes.find(q=>q.quote_number===102);return{total:q.total,tax:q.tax,parts:q.parts.length};}),{total:60,tax:4,parts:2});
 await page.evaluate(()=>{window.__failQuotes=true;});await page.locator('#csvUploadModal button').first().click();await page.locator('#refreshQuotesButton').click();await page.locator('#quoteSyncStatus').filter({hasText:'Refresh failed'}).waitFor();assert.equal(await page.locator('#quoteTableBody tr').count(),2,'load error retains previously fetched quotes');
 await page.evaluate(()=>{window.__failQuotes=false;window.__tables.outstanding_quotes.push({quote_number:103,customer_name:'Another Customer',status:'open',parts:[],module:'Auto',total:20});document.dispatchEvent(new Event('visibilitychange'));});await page.locator('#quoteSyncStatus').filter({hasText:'3 records loaded'}).waitFor();assert.equal(await page.locator('#quoteTableBody tr').count(),3,'returning to the tab reads new quotes without Realtime');
 await page.setViewportSize({width:1440,height:1050});
 await page.locator('#boardInvoiceFilter').selectOption('exact');
 await page.locator('#quoteTableBody').getByText('Possible invoice match · exact total').waitFor();
 assert.equal(await page.locator('#quoteTableBody tr').count(),1);
 await page.locator('#boardInvoiceFilter').selectOption('near');
 await page.locator('#quoteTableBody').getByText('No quotes match your current filter criteria.').waitFor();
 const matchLink = page.getByRole('link', {name:'Job Match Review', exact:true});
 assert.equal(await matchLink.getAttribute('href'), 'quotes.html#matches');
 await matchLink.click();
 await page.locator('#quoteReportReview').getByRole('heading', {name:'Job match review'}).waitFor();
 assert.equal(new URL(page.url()).hash, '#matches');
 await page.reload();
 await page.locator('#quoteReportReview').getByRole('heading', {name:'Job match review'}).waitFor();
 await page.getByText('Upload active or sold invoices',{exact:true}).click();
 await page.locator('#jmImportKind').selectOption('sold');
 const detailBook=workbook([['Inv #','Customer','Date','Total','Part','Qty.'],['9123456','Ryan Feinbergs','2026-11-20','45','A1','1']]);
 await page.locator('#jmFile').setInputFiles({name:'sold.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:detailBook});
 await page.locator('#jmReceipt').filter({hasText:/1 sold invoice documents/}).waitFor();
 await page.locator('#jmSave').click();await page.locator('#jmBody').getByText('Ryan Feinbergs').waitFor();
 await page.locator('#jmSearch').fill('Ryan Fienberg');await page.locator('#jmCount').filter({hasText:'No matching documents.'}).waitFor();
 await page.locator('#jmClosest').check();await page.locator('#jmBody').getByText('Ryan Feinbergs').waitFor();
 await page.locator('#jmSearch').fill('123456');await page.locator('#jmBody').getByText('Ryan Feinbergs').waitFor();
 await page.locator('#jmSearch').fill('');
 await page.locator('#jmBody summary').first().click();
 await page.locator('#jmBody details[open]').getByText(/A1.*Qty 1/).waitFor();
 assert.deepEqual(errors,[],'no uncaught browser errors');console.log('PASS: collections evidence, notes registry, XLSX preview, clearance, mobile layout, returning-customer quotes, fresh reads and error recovery');
 }catch(error){if(page){fs.mkdirSync('test-results',{recursive:true});await page.screenshot({path:'test-results/collections-workflow-failure.png',fullPage:true}).catch(()=>{});fs.writeFileSync('test-results/collections-workflow-failure.html',await page.content().catch(()=>''));console.error('Visible error messages:',await page.locator('#colMessage,#caseMessage,#quoteSyncStatus').allTextContents().catch(()=>[]));}throw error;}finally{await browser?.close();server.kill('SIGTERM');}})().catch(e=>{console.error(e);process.exitCode=1;});
