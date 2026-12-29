const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

async function checkTimeOff() {
  const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
  try {
    const page = await browser.newPage();
    await page.route('http://time-off.test/',route=>route.fulfill({contentType:'text/html',body:'<title>Time-off fixture</title>'}));
    await page.goto('http://time-off.test/');
    await page.setContent('<section id="gpEmployeeLeave"></section><section id="gpWeeklyLeave"></section>');
    await page.addScriptTag({path:path.join(__dirname,'../portal-utils.js')});
    await page.addScriptTag({path:path.join(__dirname,'../gp-leave.js')});
    await page.evaluate(() => {
      const employee = {id:1,auth_user_id:'fixture',employee_name:'Fixture Employee',active:true};
      window.confirmations = [];
      window.confirm = text => { window.confirmations.push(text); return true; };
      window.entries = [];
      function query(records) {
        let rows = records;
        const q = {
          select:()=>q, order:()=>q,
          eq(k,v){ rows=rows.filter(r=>String(r[k])===String(v)); return q; },
          gte(k,v){ rows=rows.filter(r=>r[k]>=v); return q; },
          lte(k,v){ rows=rows.filter(r=>r[k]<=v); return q; },
          in(k,vs){ rows=rows.filter(r=>vs.includes(r[k])); return q; },
          range(a,b){return Promise.resolve({data:rows.slice(a,b+1)});},
          insert(batch){ window.entries.push(...batch); return Promise.resolve({error:null}); },
          then(resolve,reject){ return Promise.resolve({data:rows}).then(resolve,reject); }
        };
        return q;
      }
      const client = {
        from:table=>query(table==='app_users'?[employee]:window.entries),
        rpc:(_,args)=>query(['vacation','sick'].map(kind=>({
          employee_id:1,leave_type:kind,hours:kind==='vacation'?3:0,
          effective_date:kind==='vacation'?args.p_year+'-01-02':null
        })))
      };
      GP_LEAVE.mount({client,getUser:()=>employee});
      GP_LEAVE.mountWeekly({client,getUser:()=>({perm_admin:true}),getWeek:()=>'2099-01-05',onSaved:d=>window.savedDate=d});
    });
    const emp = page.locator('#gpEmployeeLeave');
    await emp.getByLabel('First date').fill('2099-01-01');
    await emp.getByLabel('Last date').fill('2099-01-02');
    await emp.getByLabel('Exclude Saturdays and Sundays').uncheck();
    await emp.getByRole('button',{name:'Submit request'}).click();
    await page.waitForFunction(()=>window.entries.length===3);
    assert.deepEqual(await page.evaluate(()=>entries.map(r=>[r.leave_date,r.leave_type,r.hours,r.status])),[
      ['2099-01-01','unpaid',8,'pending'],
      ['2099-01-02','vacation',3,'pending'],
      ['2099-01-02','unpaid',5,'pending']
    ]);
    assert.match(await page.evaluate(()=>confirmations[0]),/3 paid hours and 13 unpaid hours/);
    assert.equal(await emp.getByLabel('Calendar year').inputValue(),'2099');
    await emp.getByLabel('Leave type').selectOption('sick');
    await emp.getByLabel('First date').fill('2099-01-03');
    await emp.getByLabel('Last date').fill('');
    await emp.getByRole('button',{name:'Submit request'}).click();
    await page.waitForFunction(()=>window.entries.length===4);
    assert.match(await page.evaluate(()=>confirmations[1]),/0 paid hours and 8 unpaid hours/);

    const weekly = page.locator('#gpWeeklyLeave');
    await weekly.getByRole('button',{name:'+ Apply Time Off',exact:true}).click();
    assert.equal(await weekly.getByLabel('Absence date').inputValue(),'2099-01-05');
    await weekly.getByRole('combobox').selectOption('1');
    await weekly.getByLabel('Vacation hours').fill('3');
    await weekly.getByLabel('Unpaid hours').fill('5');
    await weekly.getByLabel('Supervisor audit reason').fill('Scheduled absence');
    await weekly.getByRole('button',{name:'Apply Time Off',exact:true}).click();
    await page.waitForFunction(()=>window.savedDate==='2099-01-05');
    assert.deepEqual(await page.evaluate(()=>entries.slice(-2).map(r=>[r.leave_type,r.hours,r.status])),[
      ['vacation',3,'approved'],['unpaid',5,'approved']
    ]);
    await weekly.getByText(/Total paid leave: 3 h · Unpaid: 5 h/).waitFor();
    await checkWeeklyPrint(page);
    console.log('Future time off, paid and unpaid requests, confirmation and weekly totals passed.');
  } finally {
    await browser.close();
  }
}
async function checkWeeklyPrint(page) {
  for (const file of ['portal-utils.js','gp-time-core.js','gp-shift-history.js']) {
    await page.addScriptTag({path:path.join(__dirname,'..',file)});
  }
  await page.evaluate(() => {
    const people = [
      {id:1,employee_name:'Sam Green',auth_user_id:'sam',department:'Shop',active:true,hire_date:'2026-09-25'},
      {id:2,employee_name:'Scheduled Employee',auth_user_id:'scheduled',department:'Office',active:true}
    ];
    const absence = (employee_id,leave_date,leave_type,hours,status='approved') =>
      ({employee_id,leave_date,leave_type,hours,status});
    const tables = {
      app_users:people,
      time_logs:Array.from({length:4},(_,i)=>({id:i+1,employee_name:'Sam Green',auth_user_id:'sam',
        work_date:'2026-12-'+(21+i),decimal_hours:8,clock_in:'08:00',clock_out:'16:00'})),
      gp_paid_holidays:[{holiday_date:'2026-12-26'}],
      gp_time_off_entries:[
        absence(1,'2026-12-26','holiday',8),
        absence(1,'2026-12-25','vacation',4),absence(1,'2026-12-25','sick',2),
        absence(1,'2026-12-27','unpaid',2),absence(2,'2026-12-26','unpaid',8),
        absence(1,'2026-12-25','unpaid',8,'pending'),absence(1,'2026-12-22','sick',8,'denied'),
        absence(1,'2026-12-23','vacation',8,'cancelled'),absence(1,'2026-12-28','vacation',8)
      ]
    };
    const client = {from(name) {
      let rows=tables[name];
      const q={
        select:()=>q,order:()=>q,or:()=>q,
        eq(k,v){rows=rows.filter(r=>r[k]===v);return q;},
        gte(k,v){rows=rows.filter(r=>r[k]>=v);return q;},
        lte(k,v){rows=rows.filter(r=>r[k]<=v);return q;},
        range(a,b){return Promise.resolve(window.failLeave&&name==='gp_time_off_entries'
          ? {data:null,error:new Error('offline')} : {data:rows.slice(a,b+1),error:null});}
      };
      return q;
    }};
    Object.assign(tables.time_logs[0],{notes:'Employee clock-out',clock_out_review_status:'not_required',lunch_review_status:'not_required'});
    Object.assign(tables.time_logs[1],{notes:'[ADMIN EDIT by Pat: Corrected lunch.] [ADMIN ADDED by Lee: Missing punch.] Employee clock-out',lunch_review_status:'approved',clock_in_location:'Main shop'});
    Object.assign(tables.time_logs[2],{notes:'[ADMIN CLOCK OUT by Pat] Left for a site visit.',clock_out_review_status:'pending'});
    Object.assign(tables.time_logs[3],{notes:'Gate code changed | call dispatch.\nUse <side door>.'});
    client.rpc=async (name,args)=>{
      if(name!=='gp_set_paid_holiday')throw Error('Unexpected RPC');
      window.lastHoliday=args;
      if(args.p_enabled){
        tables.gp_paid_holidays.push({holiday_date:args.p_date});
        tables.gp_time_off_entries.push(absence(1,args.p_date,'holiday',8));
      }else{
        tables.gp_paid_holidays=tables.gp_paid_holidays.filter(r=>r.holiday_date!==args.p_date);
        tables.gp_time_off_entries=tables.gp_time_off_entries.filter(r=>r.leave_type!=='holiday'||r.leave_date!==args.p_date);
      }
      return {data:1};
    };
    window.calendarClient=client;
    window.printFixture = admin => GP_SHIFT_HISTORY.print({client,user:people[0],admin,
      start:'2026-12-21',end:'2026-12-27'});
  });
  async function open(admin) {
    const [popup] = await Promise.all([page.waitForEvent('popup'),page.evaluate(a=>window.printFixture(a),admin)]);
    return popup;
  }
  const admin=await open(true);
  const totals=(popup,label)=>popup.getByRole('table',{name:label,exact:true}).locator('td').allTextContents();
  assert.deepEqual(await totals(admin,'Employee totals for Sam Green'),['32.00','2.00','4.00','8.00','2.00','46.00','48.00']);
  assert.deepEqual(await totals(admin,'Employee totals for Scheduled Employee'),['0.00','0.00','0.00','0.00','8.00','0.00','8.00']);
  assert.deepEqual(await totals(admin,'Weekly totals'),['32.00','2.00','4.00','8.00','10.00','46.00','56.00']);
  assert.equal(await admin.getByText('Dec 28, 2026',{exact:true}).count(),0);
  await admin.getByLabel('Approved time off',{exact:true}).selectOption('inline');
  const stream=admin.getByRole('table',{name:'Shifts and time off for Sam Green'});
  assert.deepEqual(await stream.locator('tbody tr td:nth-child(2)').allTextContents(),
    ['Worked shift','Worked shift','Worked shift','Worked shift','Paid sick leave','Paid vacation','Holiday','Unpaid leave']);
  assert.deepEqual(await totals(admin,'Weekly totals'),['32.00','2.00','4.00','8.00','10.00','46.00','56.00']);
  await admin.getByLabel('Organization name').fill('Glass Associates');
  await admin.getByLabel('Group report by').selectOption('department');
  await admin.getByLabel('Employee department').selectOption('Shop');
  await admin.getByLabel('Hour format').selectOption('minutes');
  assert.deepEqual(await totals(admin,'Shop totals'),['32:00','2:00','4:00','8:00','2:00','46:00','48:00']);
  assert.deepEqual(await totals(admin,'Weekly totals'),await totals(admin,'Shop totals'));
  assert.equal(await admin.getByText('Scheduled Employee').count(),0);
  await admin.getByRole('heading',{name:'Glass Associates | Weekly Time Report'}).waitFor();
  await admin.getByLabel('Report detail').selectOption('full');
  await stream.getByRole('columnheader',{name:'Lunch out',exact:true}).waitFor();
  assert.equal(await stream.locator('thead tr.context').count(),1);
  const notes=stream.locator('.shift-note');
  assert.equal(await notes.count(),3);
  assert.deepEqual(await notes.nth(0).locator('p').allTextContents(),[
    'Edited by Pat Corrected lunch.','Added by Lee Missing punch.','Lunch approved','Clock-in location Main shop'
  ]);
  assert.deepEqual(await notes.nth(1).locator('p').allTextContents(),['Clocked out by Pat Left for a site visit.','Clock-out pending review']);
  assert.equal(await notes.nth(2).locator('p').textContent(),'Gate code changed | call dispatch.\nUse <side door>.');
  assert.equal(await stream.getByText(/not_required|Employee clock-out|Location \/ review notes/).count(),0);
  await admin.getByLabel('Report detail').selectOption('summary');
  assert.deepEqual(await totals(admin,'Employee totals for Shop'),['Sam Green','32:00','2:00','4:00','8:00','2:00','46:00','48:00']);
  assert.equal(await admin.getByLabel('Approved time off',{exact:true}).isDisabled(),true);
  await admin.getByLabel('Report detail').selectOption('review');
  assert.equal(await admin.locator('main h2').first().textContent(),'Weekly totals');
  await admin.emulateMedia({media:'print'});
  assert.equal(await admin.getByRole('button',{name:'Print / Save as PDF'}).isVisible(),false);
  assert.ok((await admin.pdf()).length>1000);
  await admin.close();
  const repeat=await open(true);
  assert.equal(await repeat.getByLabel('Approved time off',{exact:true}).inputValue(),'inline');
  assert.equal(await repeat.getByLabel('Employee department').inputValue(),'');
  assert.equal(await repeat.getByLabel('Organization name').inputValue(),'Glass Associates');
  await repeat.close();
  const employee=await open(false);
  assert.deepEqual(await totals(employee,'Employee totals for Sam Green'),['32.00','2.00','4.00','8.00','2.00','46.00','48.00']);
  assert.equal(await employee.getByText('Scheduled Employee').count(),0);
  assert.equal(await employee.getByLabel('Employee department').count(),0);
  await employee.close();
  await page.evaluate(()=>{window.failLeave=true;});
  const incomplete=await open(true);
  await incomplete.getByText(/Could not load the complete weekly report/).waitFor();
  assert.equal(await incomplete.getByRole('button',{name:'Print / Save as PDF'}).count(),0);
  await incomplete.close();
  await checkCalendar(page);
}

async function checkCalendar(page){
  const fs=require('node:fs');
  const html=fs.readFileSync(path.join(__dirname,'../admin.html'),'utf8');
  const launcher=html.match(/<button id="gpOpenTimeOffCalendar"[\s\S]*?<\/button>/)[0];
  const dialog=html.match(/<dialog id="gpTimeOffCalendar"[\s\S]*?<\/dialog>/)[0];
  await page.locator('body').evaluate((node,markup)=>node.insertAdjacentHTML('beforeend',markup),launcher+dialog);
  await page.addScriptTag({path:path.join(__dirname,'../gp-time-off-calendar.js')});
  await page.addStyleTag({path:path.join(__dirname,'../gp-time-off-calendar.css')});
  await page.evaluate(()=>GP_TIME_OFF_CALENDAR.mount(calendarClient,()=>({perm_admin:false,auth_user_id:'staff'})));
  assert.equal(await page.locator('#gpOpenTimeOffCalendar').isVisible(),false);
  await page.evaluate(()=>{window.failLeave=false; GP_TIME_OFF_CALENDAR.mount(calendarClient,()=>({perm_admin:true,auth_user_id:'manager'}));});
  await page.getByRole('button',{name:'Time Off Calendar'}).click();
  const modal=page.getByRole('dialog',{name:'Time Off Calendar'});
  await modal.getByLabel('Calendar month').fill('2026-12');
  await modal.getByRole('button',{name:'Friday, December 25, 2026, 1 with approved time off'}).click();
  const detail=modal.locator('[data-cal="detail"]');
  await detail.getByText('Sam Green',{exact:true}).waitFor();
  assert.match(await detail.innerText(),/Vacation · 4 h/);
  assert.match(await detail.innerText(),/Sick leave · 2 h/);
  assert.doesNotMatch(await detail.innerText(),/Unpaid leave/);
  await detail.getByText('No approved time off (1)').click();
  await detail.getByText('Scheduled Employee',{exact:true}).waitFor();
  await detail.getByText('1 eligible · 8 paid hours each after three months of service.').waitFor();
  await detail.getByRole('button',{name:'Set as holiday'}).click();
  await detail.getByText('Holiday · 8 h',{exact:false}).waitFor();
  assert.deepEqual(await page.evaluate(()=>lastHoliday),{p_date:'2026-12-25',p_enabled:true});
  await detail.getByRole('button',{name:'Remove holiday'}).click();
  await detail.getByRole('button',{name:'Set as holiday'}).waitFor();
  await detail.getByText('Vacation · 4 h',{exact:false}).waitFor();
  await page.setViewportSize({width:390,height:760});
  assert.ok(await modal.evaluate(node=>node.scrollWidth<=node.clientWidth));
  await modal.getByRole('button',{name:'Next month'}).click();
  await modal.getByRole('button',{name:'Friday, January 1, 2027, 0 with approved time off'}).click();
  await detail.getByText('No approved time off for this date.').waitFor();
  await page.evaluate(()=>{window.failLeave=true;});
  await modal.getByRole('button',{name:'Refresh'}).click();
  await modal.getByText('Could not load the calendar.',{exact:false}).waitFor();
  assert.equal(await detail.innerText(),'');
  await page.keyboard.press('Escape');
  assert.equal(await modal.isVisible(),false);
}

checkTimeOff().catch(e=>{console.error(e);process.exitCode=1;});
