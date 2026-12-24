/* Display-only formatting and printable weekly shift history. */
(function(root){
'use strict';
function format(value,military=false){
 if(value==null||String(value).trim()==='')return '—';
 const raw=String(value).trim(),m=raw.match(/^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(AM|PM)?$/i);
 if(!m)return raw;
 let h=Number(m[1]);const minute=Number(m[2]),period=m[3]?.toUpperCase();
 if(minute>59||(period?(h<1||h>12):h>23))return raw;
 if(period)h=h%12+(period==='PM'?12:0);
 const mm=String(minute).padStart(2,'0');
 return military?String(h).padStart(2,'0')+':'+mm:(h%12||12)+':'+mm+' '+(h>=12?'PM':'AM');
}
function military(user){try{return localStorage.getItem('gp_shift_history_time_format_'+String(user?.auth_user_id||user?.id||''))==='24';}catch(e){return false;}}
function dateLabel(s){return /^\d{4}-\d{2}-\d{2}$/.test(s||'')?new Date(s+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'}):String(s||'');}
const leaveTypes = {sick:'Paid sick leave',vacation:'Paid vacation',unpaid:'Unpaid leave'};

async function weeklyRecords(client, start, end, user, admin) {
 let shifts=client.from('time_logs').select('*').gte('work_date',start).lte('work_date',end).order('id');
 let leave=client.from('gp_leave_requests').select('id,employee_id,leave_date,leave_type,hours')
   .eq('status','approved').gte('leave_date',start).lte('leave_date',end).order('id');
 if(!admin){
  if(user.id==null||!user.auth_user_id)throw Error('Employee profile unavailable');
  shifts=shifts.or('auth_user_id.eq.'+user.auth_user_id+',auth_user_id.is.null');
  leave=leave.eq('employee_id',user.id);
 }
 const [rows,absences,profiles]=await Promise.all([
  GP.fetchAllRows(shifts), GP.fetchAllRows(leave),
  admin?GP.fetchAllRows(client.from('app_users').select('id,auth_user_id,employee_name').order('id')):[user]
 ]);
 return {rows:admin?rows:GP_TIME.summary(rows,user,start).rows,absences,profiles};
}

function employeeGroups(rows,absences,profiles){
 const byID=new Map(),byAuth=new Map(),byName=new Map(),groups=new Map();
 const normalized=name=>String(name||'').trim().toLowerCase();
 for(const profile of profiles){
  byID.set(String(profile.id),profile);
  if(profile.auth_user_id)byAuth.set(profile.auth_user_id,profile);
  const name=normalized(profile.employee_name);
  if(name){const matches=byName.get(name)||[];matches.push(profile);byName.set(name,matches);}
 }
 function group(profile,key,name){
  if(profile){key='profile:'+profile.id;name=profile.employee_name;}
  if(!groups.has(key)){
   const duplicate=(byName.get(normalized(name))||[]).length>1;
   const suffix=duplicate?(profile?' (profile '+profile.id+')':' (unlinked timecard)'):'';
   groups.set(key,{name:(name||'Unknown employee')+suffix,shifts:[],leave:[]});
  }
  return groups.get(key);
 }
 for(const row of rows){
  const matches=byName.get(normalized(row.employee_name))||[];
  const profile=row.auth_user_id?byAuth.get(row.auth_user_id):matches.length===1?matches[0]:null;
  group(profile,row.auth_user_id?'auth:'+row.auth_user_id:'name:'+normalized(row.employee_name),row.employee_name).shifts.push(row);
 }
 for(const row of absences){
  if(!Object.hasOwn(leaveTypes,row.leave_type))throw Error('Unknown leave type');
  group(byID.get(String(row.employee_id)),'profile:'+row.employee_id,'Employee #'+row.employee_id).leave.push(row);
 }
 return [...groups.values()];
}

async function print({client,start,end,user,admin=false,getHours,compareNames}){
 const p=window.open('','_blank','width=1100,height=800');
 if(!p){alert('Allow pop-ups for GLASSPRO to open the printable shift history.');return;}
 p.opener=null;
 const d=p.document;d.title='GLASSPRO Weekly Time Report — '+start;d.documentElement.lang='en';
 d.body.textContent='Loading timecards and approved leave…';
 let groups;
 try{
  const data=await weeklyRecords(client,start,end,user,admin);
  groups=employeeGroups(data.rows,data.absences,data.profiles);
 }catch{
  if(!p.closed)d.body.textContent='Could not load the complete weekly report. Close this window and select Print / Save as PDF again to retry.';
  return;
 }
 if(p.closed)return;
 d.body.replaceChildren();
 const style=d.createElement('style');style.textContent='@page{size:letter landscape;margin:0.45in}*{box-sizing:border-box}body{font:12px Arial,sans-serif;color:#17202a;background:#fff;margin:24px}h1{font-size:22px;margin:0 0 6px}h2{font-size:15px;margin:20px 0 6px;break-after:avoid}p{margin:5px 0 12px}table{width:100%;border-collapse:collapse;margin-bottom:10px;table-layout:fixed}th,td{border:1px solid #c7cdd4;text-align:left;padding:6px;vertical-align:top;overflow-wrap:anywhere}th{background:#edf0f3;font-size:11px}thead{display:table-header-group}tr{break-inside:avoid}tfoot{font-weight:bold}button{padding:8px 14px;margin-bottom:18px;cursor:pointer}.muted{color:#495463}.total{font-weight:bold;font-size:14px}@media print{body{margin:0}button{display:none}h2{break-after:avoid}}';d.head.append(style);
 const add=(tag,t,parent=d.body)=>{const n=d.createElement(tag);n.textContent=t;parent.append(n);return n;};
 const b=add('button','Print / Save as PDF');b.type='button';b.addEventListener('click',()=>p.print());
 add('h1','GLASSPRO | Weekly Time Report');
 add('p',dateLabel(start)+' – '+dateLabel(end)+' · Eastern time · '+(military(user)?'24-hour clock':'AM/PM clock'));
 if(!admin)add('p','Employee: '+user.employee_name);
 add('p','Paid hours include completed shifts and approved sick and vacation hours. Total hours also include approved unpaid leave.').className='muted';
 const hours=r=>{const n=Number(getHours?getHours(r):r.decimal_hours);return Number.isFinite(n)?n:0;},fmt=v=>format(v,military(user));
 const zero=()=>({worked:0,sick:0,vacation:0,unpaid:0});
 const grand=zero();
 function totals(label,t){
  const table=add('table',''),head=add('tr','',add('thead','',table));
  ['Worked','Paid sick','Paid vacation','Unpaid leave','Paid hours','Total hours'].forEach(v=>add('th',v,head));
  const tr=add('tr','',add('tbody','',table)),paid=t.worked+t.sick+t.vacation;
  for(const value of [t.worked,t.sick,t.vacation,t.unpaid,paid,paid+t.unpaid])add('td',(value/100).toFixed(2),tr);
  table.setAttribute('aria-label',label);
 }
 const compare=compareNames||((a,b)=>a.localeCompare(b));
 for(const g of groups.sort((a,b)=>compare(a.name,b.name))){
  const list=g.shifts.sort((a,b)=>String(a.work_date).localeCompare(String(b.work_date))||format(a.clock_in,true).localeCompare(format(b.clock_in,true)));
  const t=zero();
  t.worked=list.reduce((n,r)=>n+Math.round(hours(r)*100),0);
  add('h2',g.name+(list[0]?.department?' — '+list[0].department:''));
  if(list.length){
   const table=add('table',''),head=add('thead','',table),hr=add('tr','',head);
   ['Date','Clock in','Clock out','Lunch out','Lunch back','Unpaid break (min)','Worked hours','Location / review notes'].forEach((v,i)=>{const th=add('th',v,hr);th.style.width=i===7?'32%':i===0?'12%':i===5?'8%':i===6?'8%':'10%';});
   const body=add('tbody','',table);
   for(const r of list){const tr=add('tr','',body),notes=[r.clock_in_location,r.auto_clocked_out?'Automatic clock-out':'',r.clock_out_review_status?'Clock-out review: '+r.clock_out_review_status:'',r.lunch_review_status&&r.lunch_review_status!=='not_required'?'Lunch review: '+r.lunch_review_status:'',r.clock_in_correction_id?'Approved clock-in correction':'',r.notes].filter(Boolean).join(' | ');
    [dateLabel(r.work_date),fmt(r.clock_in),fmt(r.clock_out),fmt(r.lunch_out_time),fmt(r.lunch_in_time),String(Number(r.break_minutes)||0),hours(r).toFixed(2),notes||'—'].forEach(v=>add('td',v,tr));
   }
  }
  if(g.leave.length){
   const table=add('table',''),hr=add('tr','',add('thead','',table)),body=add('tbody','',table);
   ['Date','Approved time off','Hours'].forEach(v=>add('th',v,hr));
   for(const r of g.leave.sort((a,b)=>a.leave_date.localeCompare(b.leave_date)||a.leave_type.localeCompare(b.leave_type))){
    const value=Math.round(Number(r.hours)*100),tr=add('tr','',body);
    t[r.leave_type]+=value;
    [dateLabel(r.leave_date),leaveTypes[r.leave_type],(value/100).toFixed(2)].forEach(v=>add('td',v,tr));
   }
  }
  totals('Employee totals for '+g.name,t);
  for(const k of Object.keys(grand))grand[k]+=t[k];
 }
 if(!groups.length)add('p','No completed shifts or approved time off in this week.');
 if(admin||!groups.length){add('h2','Weekly totals');totals('Weekly totals',grand);}
 p.focus();
}
root.GP_SHIFT_HISTORY={format,military,print};
})(typeof window!=='undefined'?window:globalThis);
