/* GLASSPRO annual leave workspace. All mutations are validated by database RLS and triggers. */
(function(){
'use strict';
const el=(tag,txt,cls)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=txt;if(cls)n.className=cls;return n;};
const today=()=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(p=>[p.type,p.value]));return p.year+'-'+p.month+'-'+p.day;};
const types=['vacation','sick'],pretty=s=>s==='unpaid'?'Unpaid time off':s.charAt(0).toUpperCase()+s.slice(1);
const num=v=>Number(v||0).toLocaleString(undefined,{maximumFractionDigits:2});
function mount({client,getUser,admin=false}){
 const host=document.getElementById(admin?'gpAdminLeave':'gpEmployeeLeave');if(!host)return;
 host.replaceChildren();let busy=false,people=[],allow=[],requests=[],generation=0;
 const title=el('div',null,'card-title');title.append(el('span',admin?'Time Off Management':'My Time Off'));host.append(title);
 const intro=el('p','Calendar-year leave: five vacation days after one year and one day; two sick days after three years and one day. Approved paid leave reserves hours. You may request unpaid time off at any balance.');host.append(intro);
 const controls=el('div',null,'gp-leave-controls');host.append(controls);
 function field(parent,label,tag='input',attrs={}){const wrap=el('label',null,'gp-leave-field');wrap.append(el('span',label));const input=el(tag);for(const [k,v] of Object.entries(attrs))input[k]=v;wrap.append(input);parent.append(wrap);return input;}
 function btn(parent,label,handler){const b=el('button',label,'btn-outline');b.type='button';b.addEventListener('click',handler);parent.append(b);return b;}
 function option(select,value,label){const o=el('option',label);o.value=value;select.append(o);}
 const year=field(controls,'Calendar year','input',{type:'number',min:2000,max:2100,step:1,value:today().slice(0,4)});
 const employee=admin?field(controls,'Employee','select'):null;
 const status=el('p');status.setAttribute('role','status');host.append(status);
 const balance=el('div',null,'gp-leave-balances');host.append(balance);
 const tools=el('div');host.append(tools);
 let allowanceForm=null,allowType,allowHours,allowReason,allowDate,bonusForm,bonusHours,bonusReason,bonusPreview,bonusSave;
 function form(parent,heading){const f=el('form',null,'gp-leave-form');f.append(el('h4',heading));parent.append(f);return f;}
 function submit(f,label){const b=el('button',label,'btn btn-navy');b.type='submit';f.append(b);}
 function typeField(f){const s=field(f,'Leave type','select');types.forEach(t=>option(s,t,pretty(t)));return s;}
 if(admin){
  allowanceForm=form(tools,'Set or adjust annual allotment');allowType=typeField(allowanceForm);
  allowHours=field(allowanceForm,'Total annual hours','input',{type:'number',min:0,max:8784,step:.25,required:true});
  allowDate=field(allowanceForm,'Hours active from (override)','input',{type:'date',required:true});
  allowReason=field(allowanceForm,'Reason for allotment or adjustment','input',{required:true,maxLength:500});
  submit(allowanceForm,'Save annual allotment');
  bonusForm=form(tools,'Grant extra vacation time');
  bonusForm.append(el('p','Adds hours to the selected employee’s vacation allotment for this calendar year only, without changing the eligibility date or used hours.'));
  bonusHours=field(bonusForm,'Extra vacation hours','input',{type:'number',min:.25,max:8784,step:.25,required:true});
  bonusReason=field(bonusForm,'Reason for extra vacation','input',{required:true,maxLength:500});
  bonusPreview=el('p');bonusPreview.style.flex='0 0 100%';bonusPreview.setAttribute('aria-live','polite');bonusForm.append(bonusPreview);
  submit(bonusForm,'Grant Extra Vacation Time');bonusSave=bonusForm.querySelector('button[type=submit]');bonusSave.disabled=true;
  bonusHours.addEventListener('input',previewBonus);
 }
 const requestForm=form(tools,admin?'Apply time off or enter a request':'Request time off');
 const requestType=typeField(requestForm);
 option(requestType,'unpaid','Unpaid time off');
 const payHint=el('p','Any hours your selected balance cannot cover will be shown as unpaid before you confirm.');
 payHint.style.flex='0 0 100%';requestForm.append(payHint);
 const start=field(requestForm,'First date','input',{type:'date',required:true,min:'2000-01-01',max:'2100-12-31',value:today()});
 const end=field(requestForm,'Last date (optional)','input',{type:'date',min:'2000-01-01',max:'2100-12-31'});
 const hours=field(requestForm,'Hours per selected day','input',{type:'number',min:.25,max:24,step:.25,required:true,value:8});
 const weekdays=field(requestForm,'Exclude Saturdays and Sundays','input',{type:'checkbox',checked:true});
 const note=field(requestForm,admin?'Reason / note':'Optional note (no medical details needed)','input',{maxLength:500,required:admin});
 const mode=admin?field(requestForm,'Action','select'):null;if(mode){option(mode,'approved','Apply approved leave');option(mode,'pending','Enter pending request');}
 submit(requestForm,admin?'Save leave':'Submit request');
 const history=el('div');host.append(history);
 function current(){return getUser()?.auth_user_id;}
 function selected(){return admin?employee.value:String(getUser()?.id??'');}
 function validateYear(){const y=Number(year.value);if(!Number.isInteger(y)||y<2000||y>2100)throw Error('Choose a valid year.');return y;}
 async function read(query){const {data,error}=await query;if(error)throw Error(error.message);return data||[];}
 function render(){
  balance.replaceChildren();history.replaceChildren();
  const id=selected(),y=Number(year.value),rows=requests.filter(r=>String(r.employee_id)===id);
  for(const t of types){
   const a=allow.find(r=>String(r.employee_id)===id&&r.leave_type===t),rr=rows.filter(r=>r.leave_type===t),sum=s=>rr.filter(r=>r.status===s).reduce((n,r)=>n+Number(r.hours),0);
   const box=el('section',null,'gp-leave-balance');const locked=a?.effective_date&&a.effective_date>today();box.append(el('h4',pretty(t)),el('strong',!a||!a.effective_date?'Hire date or allotment needed':locked?'Not active until '+a.effective_date:num(Math.max(0,Number(a.hours)-sum('approved')))+' h remaining'),el('p','Allotted: '+num(a?.hours)+' h · Approved: '+num(sum('approved'))+' h · Pending: '+num(sum('pending'))+' h'));if(a?.effective_date)box.append(el('p','Available from '+a.effective_date+' · '+(a.source==='manual'?'Administrator override':'Service-based policy')));
   box.append(el('small','Taken through today: '+num(rr.filter(r=>r.status==='approved'&&r.leave_date<=today()).reduce((n,r)=>n+Number(r.hours),0))+' h'));balance.append(box);
  }
  if(admin){const pending=requests.filter(r=>r.status==='pending'&&people.some(p=>String(p.id)===String(r.employee_id)));history.append(el('h4','Pending requests across all employees ('+pending.length+')'));draw(pending,true);}
  history.append(el('h4',admin?'Selected employee history — '+y:'My request history — '+y));draw(rows,false);
 }
 function draw(rows,queue){
  if(!rows.length){history.append(el('p','No records.'));return;}
  const wrap=el('div',null,'gp-leave-table');const table=el('table');const head=el('thead'),hr=el('tr');(admin?['Employee','Date','Type','Hours','Status','Notes','Action']:['Date','Type','Hours','Status','Notes','Action']).forEach(t=>hr.append(el('th',t)));head.append(hr);table.append(head);
  const body=el('tbody');for(const r of rows){const tr=el('tr');const name=people.find(p=>String(p.id)===String(r.employee_id))?.employee_name||'Former employee';
   if(admin)tr.append(el('td',name));[r.leave_date,pretty(r.leave_type),num(r.hours),pretty(r.status),[r.employee_note,r.decision_note].filter(Boolean).join(' / ')].forEach(v=>tr.append(el('td',v)));
   const actions=el('td');if(r.status==='pending'){if(admin){btn(actions,'Approve',()=>decide(r,'approved'));btn(actions,'Deny',()=>decide(r,'denied'));}else btn(actions,'Cancel',()=>decide(r,'cancelled'));}
   if(admin&&r.status==='approved'&&r.leave_type!=='holiday')btn(actions,'Reverse',()=>decide(r,'cancelled'));tr.append(actions);body.append(tr);
  }table.append(body);wrap.append(table);history.append(wrap);
 }
 async function refresh(){
  const token=++generation,uid=current();if(!uid){host.replaceChildren();return;}
  try{const y=validateYear();status.textContent='Loading leave records…';
   if(admin){const list=await read(client.from('app_users').select('id,auth_user_id,employee_name,active,archived_at').order('employee_name'));if(token!==generation||current()!==uid)return;people=list.filter(p=>p.active===true&&!p.archived_at);const previous=employee.value;employee.replaceChildren();const sorted=[...people].sort((a,b)=>String(a.employee_name).localeCompare(String(b.employee_name)));option(employee,'','Select employee…');sorted.forEach(p=>option(employee,String(p.id),p.employee_name+(!p.auth_user_id?' (login not linked)':'')));if(people.some(p=>String(p.id)===previous))employee.value=previous;else if(sorted.length)employee.value=String(sorted[0].id);}
   const a=client.rpc('gp_leave_entitlements',{p_year:y});
   const r=client.from('gp_time_off_entries').select('*').gte('leave_date',y+'-01-01').lte('leave_date',y+'-12-31').order('leave_date',{ascending:false});
   const [aa,rr]=await Promise.all([read(a),GP.fetchAllRows(r.order('id'))]);if(token!==generation||current()!==uid)return;allow=aa;requests=admin?rr.filter(r=>people.some(p=>String(p.id)===String(r.employee_id))):rr;render();if(admin)fillOverride();status.textContent='';
  }catch(e){if(token===generation){balance.replaceChildren();history.replaceChildren();status.textContent='Unable to load leave: '+e.message;}}
 }
 async function run(f){if(busy)return;busy=true;const uid=current();try{if(!uid)throw Error('Sign in again.');await f();if(current()===uid){await refresh();status.textContent='Saved. Leave records updated.';if(admin)window.dispatchEvent(new Event('gp-leave-changed'));}}catch(e){status.textContent='Not confirmed: '+e.message;}finally{busy=false;if(admin)previewBonus();}}
 function previewBonus(){if(!admin)return;const a=allow.find(r=>String(r.employee_id)===selected()&&r.leave_type==='vacation');const extra=Number(bonusHours.value),y=Number(year.value);const valid=!!a?.effective_date&&a.effective_date<=y+'-12-31'&&Number.isFinite(extra)&&extra>0&&Number(a.hours)+extra<=8784;const used=requests.filter(r=>String(r.employee_id)===selected()&&r.leave_type==='vacation'&&r.status==='approved').reduce((n,r)=>n+Number(r.hours),0);bonusSave.disabled=!valid||busy;bonusPreview.textContent=!a?.effective_date||a.effective_date>y+'-12-31'?'No eligible vacation date this year. Use the annual allotment override for an explicit eligibility exception.':'Current annual allotment: '+num(a.hours)+' h · New allotment: '+num(Number(a.hours)+(Number.isFinite(extra)&&extra>0?extra:0))+' h · Remaining after approved leave: '+num(Number(a.hours)+(Number.isFinite(extra)&&extra>0?extra:0)-used)+' h · Eligible from '+a.effective_date;}
 function fillOverride(){if(!admin)return;previewBonus();const a=allow.find(r=>String(r.employee_id)===selected()&&r.leave_type===allowType.value);const y=Number(year.value);allowHours.value=a?Number(a.hours):'';allowDate.value=a?.effective_date?.slice(0,4)===String(y)?a.effective_date:'';allowDate.min=y+'-01-01';allowDate.max=y+'-12-31';allowReason.value='';}
 if(admin){bonusForm.addEventListener('submit',e=>{e.preventDefault();previewBonus();if(bonusSave.disabled)return;const id=selected(),y=validateYear(),a=allow.find(r=>String(r.employee_id)===id&&r.leave_type==='vacation'),h=Number(bonusHours.value),why=bonusReason.value.trim(),name=people.find(p=>String(p.id)===id)?.employee_name;if(!a||!why||!name)return;if(!confirm('Grant '+num(h)+' additional vacation hours to '+name+' for '+y+'?'))return;run(async()=>{const {data,error}=await client.rpc('gp_grant_extra_vacation',{p_employee_id:Number(id),p_year:y,p_hours:h,p_reason:why,p_expected_total:Number(a.hours)});if(error)throw Error(error.message);if(!data?.ok)throw Error('Grant was not confirmed.');bonusHours.value='';bonusReason.value='';});});allowType.addEventListener('change',fillOverride);allowanceForm.addEventListener('submit',e=>{e.preventDefault();run(async()=>{if(!selected())throw Error('Select an employee.');const {error}=await client.from('gp_leave_allowances').upsert({employee_id:Number(selected()),leave_year:validateYear(),leave_type:allowType.value,hours:Number(allowHours.value),effective_date:allowDate.value,reason:allowReason.value.trim()},{onConflict:'employee_id,leave_year,leave_type'});if(error)throw Error(error.message);allowReason.value='';});});employee.addEventListener('change',()=>{bonusHours.value='';bonusReason.value='';render();fillOverride();});}
 requestForm.addEventListener('submit',e=>{e.preventDefault();run(async()=>{
  const requester=current(),id=Number(selected()),first=start.value,last=end.value||first;
  if(!id||!first||last<first||first<'2000-01-01'||last>'2100-12-31')throw Error('Choose an employee and a valid date range.');
  const h=Number(hours.value),kind=requestType.value,action=admin?mode.value:'pending',message=note.value.trim();
  if(!Number.isFinite(h)||h<=0||h>24)throw Error('Enter valid daily hours.');
  const dates=[];
  for(let d=new Date(first+'T12:00:00Z');d<=new Date(last+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+1)){
   if(!weekdays.checked||![0,6].includes(d.getUTCDay()))dates.push(d.toISOString().slice(0,10));
  }
  if(!dates.length)throw Error('No dates selected. Uncheck weekend exclusion if needed.');
  const rows=[];
  let paidTotal=0,unpaidTotal=0,budgetYear,available=0,effectiveDate;
  for(const date of dates){
   const y=Number(date.slice(0,4));
   if(kind!=='unpaid'&&y!==budgetYear){
    const [entitlements,approved]=await Promise.all([
     read(client.rpc('gp_leave_entitlements',{p_year:y}).eq('employee_id',id).eq('leave_type',kind)),
     read(client.from('gp_leave_requests').select('hours').eq('employee_id',id).eq('leave_type',kind).eq('status','approved').gte('leave_date',y+'-01-01').lte('leave_date',y+'-12-31'))
    ]);
    if(entitlements.length!==1)throw Error('Could not verify the employee’s paid balance. Refresh and try again.');
    budgetYear=y;effectiveDate=entitlements[0].effective_date;
    available=Math.max(0,Math.round((Number(entitlements[0].hours)-approved.reduce((sum,r)=>sum+Number(r.hours),0))*100));
   }
   const paid=effectiveDate&&date>=effectiveDate?Math.min(Math.round(h*100),available)/100:0;
   const unpaid=Math.round((h-paid)*100)/100;
   available-=Math.round(paid*100);paidTotal+=paid;unpaidTotal+=unpaid;
   for(const [leave_type,amount] of [[kind,paid],['unpaid',unpaid]]){
    if(amount>0)rows.push({employee_id:id,leave_date:date,leave_type,hours:amount,status:action,employee_note:action==='pending'?message:'',decision_note:action==='approved'?message:''});
   }
  }
  if(current()!==requester||Number(selected())!==id)throw Error('The selected employee changed. Review and submit again.');
  const summary=num(paidTotal)+' paid hours and '+num(unpaidTotal)+' unpaid hours';
  if(!confirm((action==='approved'?'Apply ':'Request ')+summary+' for '+dates.length+' day(s), '+dates[0]+(dates.length>1?' through '+dates[dates.length-1]:'')+'?'))throw Error('Cancelled.');
  const {error}=await client.from('gp_leave_requests').insert(rows);
  if(error)throw Error(error.message);
  year.value=dates[0].slice(0,4);note.value='';
 });});
 function decide(r,next){const reason=admin?prompt('Reason for '+next+' (required):'):null;if(admin&&!reason?.trim())return;if(!admin&&!confirm('Cancel this pending request?'))return;run(async()=>{const {data,error}=await client.from('gp_leave_requests').update({status:next,decision_note:reason?.trim()||''}).eq('id',r.id).eq('status',r.status).select('id');if(error)throw Error(error.message);if(data?.length!==1)throw Error('Request changed; refresh and review.');});}
 year.addEventListener('change',refresh);btn(controls,'Refresh',refresh);
 const disclosure=document.getElementById(admin?'gpAdminLeaveDisclosure':'gpEmployeeLeaveDisclosure');
 disclosure?.addEventListener('toggle',e=>{if(e.currentTarget.open)refresh();});
 window.addEventListener('gp-leave-changed',e=>{if(e.detail?.holiday)refresh();});
 if(admin||!disclosure||disclosure.open)refresh();
}
function mountWeekly({client,getUser,getWeek,onSaved}){
 const host=document.getElementById('gpWeeklyLeave');if(!host||!getUser()?.perm_admin)return;
 host.replaceChildren();
 const heading=el('div',null,'card-title');heading.append(el('span','Approved Time Off — Selected Week'));
 const openButton=el('button','+ Apply Time Off','btn-outline');openButton.type='button';heading.append(openButton);host.append(heading);
 host.append(el('p','Apply time off for a past or future absence. Approved paid hours reserve the balance for the year of the absence.'));
 const form=el('form',null,'gp-leave-form');form.hidden=true;form.style.display='none';host.append(form);
 function field(label,tag,props){const wrap=el('label',null,'gp-leave-field'),n=el(tag);wrap.append(el('span',label),n);Object.assign(n,props);form.append(wrap);return n;}
 const employee=field('Employee','select',{required:true});
 const date=field('Absence date','input',{type:'date',required:true,min:'2000-01-01',max:'2100-12-31'});
 const vac=field('Vacation hours to deduct','input',{type:'number',min:0,max:24,step:.25,value:0,required:true});
 const sick=field('Sick hours to deduct','input',{type:'number',min:0,max:24,step:.25,value:0,required:true});
 const unpaid=field('Unpaid hours','input',{type:'number',min:0,max:24,step:.25,value:0,required:true});
 const reason=field('Supervisor audit reason','input',{required:true,maxLength:500});
 const availability=el('p');availability.setAttribute('aria-live','polite');availability.style.flex='0 0 100%';form.append(availability);
 const save=el('button','Apply Time Off','btn btn-navy');save.type='submit';save.disabled=true;form.append(save);
 const close=el('button','Cancel','btn-outline');close.type='button';form.append(close);
 const status=el('p');status.setAttribute('role','status');host.append(status);
 const list=el('div',null,'gp-leave-table');host.append(list);
 let people=[],busy=false,weekToken=0,balanceToken=0,limits=null;
 const option=(value,label)=>{const o=el('option',label);o.value=value;employee.append(o);};
 const read=async q=>{const {data,error}=await q;if(error)throw Error(error.message);return data||[];};
 function datePlus(d,n){const x=new Date(d+'T12:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10);}
 function active(id){return people.find(p=>String(p.id)===String(id)&&p.active===true&&!p.archived_at);}
 function check(){
  const v=Number(vac.value),s=Number(sick.value),u=Number(unpaid.value),total=v+s+u;
  save.disabled=busy||!limits||limits.id!==employee.value||limits.date!==date.value||
   !date.validity.valid||![v,s,u].every(n=>Number.isFinite(n)&&n>=0)||
   total<=0||total>24||v>limits.vacation||s>limits.sick||u>limits.unpaid;
 }
 async function balances(){
  const token=++balanceToken;limits=null;check();
  const id=employee.value,d=date.value;if(!id||!d){availability.textContent='Select an employee and absence date.';return;}
  availability.textContent='Checking eligibility and remaining hours…';
  try{const y=Number(d.slice(0,4));const [a,paid,unpaidDay]=await Promise.all([
    read(client.rpc('gp_leave_entitlements',{p_year:y}).eq('employee_id',id)),
    read(client.from('gp_leave_requests').select('leave_type,hours,leave_date,status').eq('employee_id',id).in('leave_type',types).gte('leave_date',y+'-01-01').lte('leave_date',y+'-12-31').in('status',['approved','pending'])),
    read(client.from('gp_leave_requests').select('leave_type,leave_date').eq('employee_id',id).eq('leave_type','unpaid').eq('leave_date',d).in('status',['approved','pending']))
   ]);const r=paid.concat(unpaidDay);if(token!==balanceToken)return;
   limits={id,date:d,unpaid:r.some(x=>x.leave_type==='unpaid'&&x.leave_date===d)?0:24};const messages=[];
   for(const t of types){const ent=a.find(x=>String(x.employee_id)===id&&x.leave_type===t);const used=r.filter(x=>x.leave_type===t&&x.status==='approved').reduce((n,x)=>n+Number(x.hours),0);const duplicate=r.some(x=>x.leave_type===t&&x.leave_date===d);const eligible=!!ent?.effective_date&&d>=ent.effective_date;limits[t]=eligible&&!duplicate?Math.max(0,Number(ent.hours)-used):0;messages.push(pretty(t)+': '+(duplicate?'existing request on this date — review in People & Access':eligible?num(limits[t])+' h available':ent?.effective_date?'not eligible until '+ent.effective_date:'no allowance assigned'));}
   messages.push(limits.unpaid?'Unpaid time off available':'Unpaid time already entered for this date');availability.textContent=messages.join(' · ');check();
  }catch(e){if(token===balanceToken)availability.textContent='Unable to verify balances: '+e.message;}
 }
 async function refresh(){
  const token=++weekToken,week=getWeek();if(!week)return;
  try{const [profiles,rows]=await Promise.all([read(client.from('app_users').select('id,employee_name,active,archived_at,leave_day_hours').order('employee_name')),GP.fetchAllRows(client.from('gp_time_off_entries').select('id,employee_id,leave_date,leave_type,hours,status').eq('status','approved').gte('leave_date',week).lte('leave_date',datePlus(week,6)).order('leave_date').order('id'))]);if(token!==weekToken)return;people=profiles;
   const previous=employee.value;employee.replaceChildren();option('','Choose employee…');people.filter(p=>p.active===true&&!p.archived_at).forEach(p=>option(String(p.id),p.employee_name));if(active(previous))employee.value=previous;
   list.replaceChildren();const v=rows.filter(x=>x.leave_type==='vacation').reduce((n,x)=>n+Number(x.hours),0),s=rows.filter(x=>x.leave_type==='sick').reduce((n,x)=>n+Number(x.hours),0),holiday=rows.filter(x=>x.leave_type==='holiday').reduce((n,x)=>n+Number(x.hours),0);list.append(el('p','Vacation: '+num(v)+' h · Sick: '+num(s)+' h · Holiday: '+num(holiday)+' h · Total paid leave: '+num(v+s+holiday)+' h · Unpaid: '+num(rows.filter(x=>x.leave_type==='unpaid').reduce((n,x)=>n+Number(x.hours),0))+' h'));
   if(rows.length){const table=el('table'),head=el('thead'),hr=el('tr');['Employee','Date','Leave type','Hours'].forEach(x=>hr.append(el('th',x)));head.append(hr);table.append(head);const body=el('tbody');rows.forEach(r=>{const tr=el('tr');[people.find(p=>String(p.id)===String(r.employee_id))?.employee_name||'Historical employee',r.leave_date,pretty(r.leave_type),num(r.hours)].forEach(x=>tr.append(el('td',x)));body.append(tr);});table.append(body);list.append(table);}
   else list.append(el('p','No approved leave for this week.'));
   if(!form.hidden)await balances();
  }catch(e){if(token===weekToken){list.replaceChildren(el('p','Unable to load weekly leave: '+e.message));}}
 }
 openButton.addEventListener('click',()=>{form.hidden=false;form.style.display='flex';const w=getWeek(),now=today();date.value=w&&(w>now||datePlus(w,6)<now)?w:now;vac.value='0';sick.value='0';unpaid.value='0';reason.value='';status.textContent='';refresh();});
 close.addEventListener('click',()=>{form.hidden=true;form.style.display='none';limits=null;check();});
 employee.addEventListener('change',balances);date.addEventListener('change',balances);vac.addEventListener('input',check);sick.addEventListener('input',check);unpaid.addEventListener('input',check);
 form.addEventListener('submit',async e=>{e.preventDefault();check();if(save.disabled||!getUser()?.perm_admin)return;const id=employee.value,d=date.value,v=Number(vac.value),s=Number(sick.value),u=Number(unpaid.value),why=reason.value.trim(),person=active(id);if(!person||!why){status.textContent='Select an active employee and enter an audit reason.';return;}
  if(!confirm('Apply '+num(v)+' vacation, '+num(s)+' sick and '+num(u)+' unpaid hours to '+person.employee_name+' for '+d+'?'))return;
  busy=true;check();status.textContent='Saving approved leave…';
  try{const rows=[['vacation',v],['sick',s],['unpaid',u]].filter(x=>x[1]>0).map(([leave_type,hours])=>({employee_id:Number(id),leave_date:d,leave_type,hours,status:'approved',decision_note:why,employee_note:''}));const {error}=await client.from('gp_leave_requests').insert(rows);if(error)throw Error(error.message);form.hidden=true;form.style.display='none';status.textContent='Applied '+num(v+s+u)+' leave hours to '+person.employee_name+' for '+d+'.';window.dispatchEvent(new Event('gp-leave-changed'));onSaved?.(d);}
  catch(e){status.textContent='Leave not confirmed: '+e.message;await balances();}
  finally{busy=false;check();}
 });
 window.addEventListener('gp-leave-changed',refresh);return {refresh};
}
window.GP_LEAVE={mount,mountWeekly};
})();