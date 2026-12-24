const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

async function checkTimeOff() {
  const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE});
  try {
    const page = await browser.newPage();
    await page.setContent('<section id="gpEmployeeLeave"></section><section id="gpWeeklyLeave"></section>');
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
      {id:1,employee_name:'Sam Green',auth_user_id:'sam'},
      {id:2,employee_name:'Scheduled Employee',auth_user_id:'scheduled'}
    ];
    const absence = (employee_id,leave_date,leave_type,hours,status='approved') =>
      ({employee_id,leave_date,leave_type,hours,status});
    const tables = {
      app_users:people,
      time_logs:Array.from({length:4},(_,i)=>({id:i+1,employee_name:'Sam Green',auth_user_id:'sam',
        work_date:'2026-12-'+(21+i),decimal_hours:8,clock_in:'08:00',clock_out:'16:00'})),
      gp_leave_requests:[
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
        range(a,b){return Promise.resolve(window.failLeave&&name==='gp_leave_requests'
          ? {data:null,error:new Error('offline')} : {data:rows.slice(a,b+1),error:null});}
      };
      return q;
    }};
    window.printFixture = admin => GP_SHIFT_HISTORY.print({client,user:people[0],admin,
      start:'2026-12-21',end:'2026-12-27'});
  });
  async function open(admin) {
    const [popup] = await Promise.all([page.waitForEvent('popup'),page.evaluate(a=>window.printFixture(a),admin)]);
    return popup;
  }
  const admin=await open(true);
  const totals=(popup,label)=>popup.getByRole('table',{name:label,exact:true}).locator('td').allTextContents();
  assert.deepEqual(await totals(admin,'Employee totals for Sam Green'),['32.00','2.00','4.00','2.00','38.00','40.00']);
  assert.deepEqual(await totals(admin,'Employee totals for Scheduled Employee'),['0.00','0.00','0.00','8.00','0.00','8.00']);
  assert.deepEqual(await totals(admin,'Weekly totals'),['32.00','2.00','4.00','10.00','38.00','48.00']);
  assert.equal(await admin.getByText('Dec 28, 2026',{exact:true}).count(),0);
  await admin.close();
  const employee=await open(false);
  assert.deepEqual(await totals(employee,'Employee totals for Sam Green'),['32.00','2.00','4.00','2.00','38.00','40.00']);
  assert.equal(await employee.getByText('Scheduled Employee').count(),0);
  await employee.close();
  await page.evaluate(()=>{window.failLeave=true;});
  const incomplete=await open(true);
  await incomplete.getByText(/Could not load the complete weekly report/).waitFor();
  assert.equal(await incomplete.getByRole('button',{name:'Print / Save as PDF'}).count(),0);
  await incomplete.close();
}

checkTimeOff().catch(e=>{console.error(e);process.exitCode=1;});
