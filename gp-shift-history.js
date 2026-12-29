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
const leaveTypes = {sick:'Paid sick leave',vacation:'Paid vacation',unpaid:'Unpaid leave',holiday:'Holiday'};

// Only translate known time-clock messages. Keep free text, including names and reasons.
function noteLines(shift) {
 const lines=[];
 let text=String(shift.notes||'').trim();
 const edits={EDIT:'Edited',ADDED:'Added'};
 for(let m; (m=text.match(/^\[ADMIN (EDIT|ADDED) by ([^:\[\]\n]+): ([^\[\]]+)\]\s*/)); ){
  lines.push([edits[m[1]]+' by '+m[2].trim(),m[3].trim()]);
  text=text.slice(m[0].length);
 }
 const clockOut=text.match(/^\[ADMIN CLOCK OUT by ([^\[\]\n]+)\]\s*([\s\S]*)$/);
 if(clockOut)lines.push(['Clocked out by '+clockOut[1].trim(),clockOut[2].trim()]);
 else if(text&&text!=='Employee clock-out'){
  const defaults={
   'Missed 12:01 AM Eastern cutoff: default clock-out recorded as 5:00 PM on the clock-in date; manager review required.':'Missed cutoff. Default clock-out 5:00 PM ET.',
   'Emergency shift automatically ended at 7:30 AM Eastern the next day; manager review required.':'Emergency shift ended at 7:30 AM ET the next day.'
  };
  if(Object.hasOwn(defaults,text)){
   const hasReview=shift.clock_out_review_status&&shift.clock_out_review_status!=='not_required';
   text=defaults[text]+(hasReview?'':' Manager review required.');
  }
  lines.push(['',text]);
 }
 return lines;
}

function reviewFlags(shift) {
 const flags=[];
 if(shift.auto_clocked_out)flags.push('Automatic clock-out');
 const statuses={pending:'pending review',approved:'approved',rejected:'rejected',denied:'denied'};
 for(const [label,status] of [['Clock-out',shift.clock_out_review_status],['Lunch',shift.lunch_review_status]]){
  if(status&&status!=='not_required')flags.push(label+' '+(Object.hasOwn(statuses,status)?statuses[status]:String(status).replaceAll('_',' ')));
 }
 if(shift.clock_in_correction_id)flags.push('Clock-in correction approved');
 return flags;
}

async function weeklyRecords(client, start, end, user, admin) {
 let shifts=client.from('time_logs').select('*').gte('work_date',start).lte('work_date',end).order('id');
 let leave=client.from('gp_time_off_entries').select('id,employee_id,leave_date,leave_type,hours')
   .eq('status','approved').gte('leave_date',start).lte('leave_date',end).order('id');
 if(!admin){
  if(user.id==null||!user.auth_user_id)throw Error('Employee profile unavailable');
  shifts=shifts.or('auth_user_id.eq.'+user.auth_user_id+',auth_user_id.is.null');
  leave=leave.eq('employee_id',user.id);
 }
 const [rows,absences,profiles]=await Promise.all([
  GP.fetchAllRows(shifts), GP.fetchAllRows(leave),
  admin?GP.fetchAllRows(client.from('app_users').select('id,auth_user_id,employee_name,department').order('id')):[user]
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
   groups.set(key,{name:(name||'Unknown employee')+suffix,department:profile?.department||'',shifts:[],leave:[]});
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
 const add=(tag,text,parent=d.body)=>{
  const node=d.createElement(tag);node.textContent=text;parent.append(node);return node;
 };
 const style=add('style','',d.head);
 style.textContent=`
  *{box-sizing:border-box}body{font:13px/1.4 Arial,sans-serif;color:#172a3d;background:white;margin:24px}
  h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:20px 0 6px}h3{font-size:14px;margin:10px 0 5px}p{margin:4px 0 12px}
  table{width:100%;border-collapse:collapse;margin:0 0 10px;table-layout:fixed}th,td{border:1px solid #c7cdd4;text-align:left;padding:5px;vertical-align:top;overflow-wrap:anywhere}
  th{background:#edf0f3;font-size:11px}thead{display:table-header-group}tr{break-inside:avoid}
  .tools{padding:14px 16px;margin-bottom:22px;background:#f2f6fa;border:1px solid #cbd6e1;border-radius:8px;display:flex;flex-wrap:wrap;align-items:end;gap:10px}
  .tools label{display:grid;gap:4px;font-weight:600;font-size:12px}.tools input,.tools select,.tools button{font:inherit;padding:6px 8px;border:1px solid #aab9c8;border-radius:4px;background:white}
  .tools button{cursor:pointer;font-weight:bold;color:white;background:#173954}.muted{color:#485668}
  .leave-box{border:1px solid #9eafbd;border-left:3px solid #577188;padding:6px 9px;margin:8px 0 12px}.leave-box table{margin:0}.leave-box h3{margin:0 0 4px}
  .amount{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
  .totals{break-inside:avoid}.totals :is(th,td){text-align:right}.totals td{font-variant-numeric:tabular-nums}.totals tr > :nth-last-child(2){font-weight:bold;border-left:2px solid #435a70}
  .roster-totals th:not(:first-child){text-align:right}.roster-totals tr > :nth-last-child(2){font-weight:bold;border-left:2px solid #435a70}
  .week-summary{margin:14px 0 20px;break-inside:avoid}.week-summary h2{margin:0 0 4px}.week-summary td{font-size:15px;font-weight:bold}
  .employee-block{margin:14px 0 18px}.employee-name{margin:0 0 6px;border-bottom:1px solid #7e91a1;padding-bottom:3px}
  .shift-note td{font-size:12px;line-height:1.35;color:#253548;padding:4px 8px 5px;border-top:0;border-left:2px solid #a7b7c6}
  .shift-note p{margin:0;white-space:pre-line;overflow-wrap:anywhere}.shift-note p+p{margin-top:2px}
  .shift-note .note-label{margin-right:.5em}.shift-note .note-context{font-size:11px;color:#45566a}.with-note{break-after:avoid}.shift-note{break-before:avoid}.rows tbody tr:nth-child(even){background:#f7f9fb}.rows th{vertical-align:bottom}.rows td,.totals td{font-variant-numeric:tabular-nums}
  .rows .context th,.totals caption{font-size:11px;color:#43566b;font-weight:600;background:white;text-align:left;padding:3px 0;border:none}
  .small-block{break-inside:avoid}.leave-box{break-inside:avoid}
  .department{font-size:19px;border-bottom:2px solid #667f92;padding-bottom:3px}.leave-entry td:nth-child(2){font-weight:bold}
  @media print{body{margin:0;font-size:10pt}.tools{display:none}h1,h2,h3{break-after:avoid}th,td{padding:4px}}
 `;
 const pageStyle=add('style','',d.head);
 const controls=add('section',''); controls.className='tools';controls.setAttribute('aria-label','Print options');
 const wrap=(label,tag)=>{
  const field=add('label','',controls);add('span',label,field);
  const input=add(tag,'',field);input.setAttribute('aria-label',label);return input;
 };
 const account=user.auth_user_id||user.id;
 const prefKey='gp_weekly_print_'+(admin?'management_':'employee_')+String(account);
 let saved={};
 try{saved=JSON.parse(localStorage.getItem(prefKey))||{};}catch{}
 function select(label,choices,fallback){
  const s=wrap(label,'select');
  for(const [value,text] of choices){const o=add('option',text,s);o.value=value;}
  if(choices.some(([v])=>v===fallback))s.value=fallback;
  return s;
 }
 const title=wrap('Organization name','input');title.maxLength=80;
 title.value=typeof saved.title==='string'?saved.title.slice(0,80):'GLASSPRO';
 const grouping=admin?select('Group report by',[['employee','Employee'],['department','Department, then employee']],saved.grouping):null;
 const compare=compareNames||((a,b)=>a.localeCompare(b));
 for(const g of groups){
  g.shifts.sort((a,b)=>String(a.work_date).localeCompare(String(b.work_date))||format(a.clock_in,true).localeCompare(format(b.clock_in,true)));
  g.department=g.department||g.shifts.find(r=>r.department)?.department||'Unassigned department';
 }
 const deptNames=[...new Set(groups.map(g=>g.department))].sort((a,b)=>a.localeCompare(b));
 const filter=admin?select('Employee department',[['','All departments'],...deptNames.map(n=>[n,n])],''):null;
 const layout=select('Approved time off',[['separate','Separate box'],['inline','In date order with shifts']],saved.layout);
 const detailLevel=select('Report detail',[['review','Weekly review'],['summary','Employee totals only'],['full','Full punches and notes']],saved.detailLevel);
 const unit=select('Hour format',[['decimal','Decimal hours (7.50)'],['minutes','Hours and minutes (7:30)']],saved.unit);
 const clock=select('Clock times',[['12','AM/PM'],['24','24-hour']],saved.clock||(military(user)?'24':'12'));
 const orientation=select('Page orientation',[['landscape','Landscape'],['portrait','Portrait']],saved.orientation);
 const button=add('button','Print / Save as PDF',controls);button.type='button';button.addEventListener('click',()=>p.print());
 const report=add('main','');
 const numericHours=r=>{const value=Number(getHours?getHours(r):r.decimal_hours);return Number.isFinite(value)?value:0;};
 const hundredths=r=>Math.round(numericHours(r)*100);
 const zero=()=>({worked:0,sick:0,vacation:0,holiday:0,unpaid:0});
 const showHoliday=groups.some(g=>g.leave.some(row=>row.leave_type==='holiday'));
 const totalLabels=['Worked','Paid sick','Paid vacation',...(showHoliday?['Holiday']:[]),'Unpaid leave','Paid hours','All hours incl. unpaid'];
 function totalValues(t){
  const paid=t.worked+t.sick+t.vacation+t.holiday;
  return [t.worked,t.sick,t.vacation,...(showHoliday?[t.holiday]:[]),t.unpaid,paid,paid+t.unpaid].map(duration);
 }
 function employeeTotals(g){
  const t=zero();
  for(const r of g.shifts)t.worked+=hundredths(r);
  for(const r of g.leave)t[r.leave_type]+=Math.round(Number(r.hours)*100);
  return t;
 }
 function duration(value){
  if(unit.value==='decimal')return (value/100).toFixed(2);
  const minutes=Math.round(Math.abs(value)*60/100);
  return (value<0?'-':'')+Math.floor(minutes/60)+':'+String(minutes%60).padStart(2,'0');
 }
 function hoursTable(parent,caption,labels,context=''){
  const table=add('table','',parent);table.setAttribute('aria-label',caption);
  const thead=add('thead','',table);
  if(context){const row=add('tr','',thead);row.className='context';const heading=add('th',context,row);heading.colSpan=labels.length;}
  const headings=add('tr','',thead);
  for(const label of labels){const th=add('th',label,headings);th.scope='col';}
  return add('tbody','',table);
 }
 function cells(body,values){
  const row=add('tr','',body);for(const value of values)add('td',value,row);
  return row;
 }
 function totals(parent,label,t,showLabel=false){
  const body=hoursTable(parent,label,totalLabels);
  const table=body.parentNode;table.className='totals';
  if(showLabel)table.createCaption().textContent=label;
  cells(body,totalValues(t));
 }
 function appendShiftNotes(shiftRow,shift,columnCount){
  const lines=noteLines(shift),flags=reviewFlags(shift),location=String(shift.clock_in_location||'').trim();
  if(!lines.length&&!flags.length&&!location)return;
  shiftRow.classList.add('with-note');
  const noteRow=add('tr','',shiftRow.parentNode);noteRow.className='shift-note';
  const cell=add('td','',noteRow);cell.colSpan=columnCount;
  for(const [label,reason] of lines){
   const line=add('p','',cell);
   if(label)add('strong',label,line).className='note-label';
   line.append(d.createTextNode((label&&reason?' ':'')+reason));
  }
  if(flags.length)add('p',flags.join(' · '),cell).className='note-context';
  if(location){
   const line=add('p','',cell);line.className='note-context';
   add('strong','Clock-in location',line).className='note-label';line.append(d.createTextNode(' '+location));
  }
 }
 function employee(parent,g,t){
  parent=add('section','',parent);parent.className='employee-block';
  if(g.shifts.length+g.leave.length<=7&&detailLevel.value==='review')parent.classList.add('small-block');
  add('h2',g.name+(grouping?.value==='department'?'':' — '+g.department),parent).className='employee-name';
  const inline=layout.value==='inline';
  const entries=g.shifts.map(r=>({date:r.work_date,shift:r}));
  const leave=[...g.leave].sort((a,b)=>a.leave_date.localeCompare(b.leave_date)||a.leave_type.localeCompare(b.leave_type));
  for(const r of leave){
   if(inline)entries.push({date:r.leave_date,absence:r});
  }
  if(inline)entries.sort((a,b)=>a.date.localeCompare(b.date));
  if(entries.length){
   const full=detailLevel.value==='full';
   const middle=full?['Clock in','Clock out','Lunch out','Lunch back','Unpaid break (min)']:['Shift','Break (min)'];
   const columns=['Date',...(inline?['Entry']:[]),...middle,inline?'Hours':'Worked hours'];
   const body=hoursTable(parent,inline?'Shifts and time off for '+g.name:'Shifts for '+g.name,columns,full||entries.length>7?g.name+' · '+dateLabel(start)+' – '+dateLabel(end):'');
   const table=body.parentNode;table.className='rows';
   const head=table.tHead.rows[table.tHead.rows.length-1];
   const amountIndex=columns.length-1;head.cells[amountIndex].className='amount';
   for(const {date,shift:r,absence} of entries){
    if(absence){
     const tr=cells(body,[dateLabel(date),leaveTypes[absence.leave_type]]);
     tr.className='leave-entry';const space=add('td','',tr);space.colSpan=middle.length;
     add('td',duration(Math.round(Number(absence.hours)*100)),tr).className='amount';
    }else{
     const value=hundredths(r);
     const punches=[r.clock_in,r.clock_out,r.lunch_out_time,r.lunch_in_time].map(time=>format(time,clock.value==='24'));
     const times=full?punches:[punches.slice(0,2).join(' – ')];
     const row=cells(body,[dateLabel(date),...(inline?['Worked shift']:[]),...times,String(Number(r.break_minutes)||0),duration(value)]);
     row.cells[amountIndex].className='amount';
     if(full)appendShiftNotes(row,r,columns.length);
    }
   }
  }
  if(!inline&&leave.length){
   const box=add('section','',parent);box.className='leave-box';add('h3','Approved time off',box);
   const body=hoursTable(box,'Approved time off for '+g.name,['Date','Leave type','Hours']);
   for(const r of leave)cells(body,[dateLabel(r.leave_date),leaveTypes[r.leave_type],duration(Math.round(Number(r.hours)*100))]).lastChild.className='amount';
   body.parentNode.tHead.rows[0].lastChild.className='amount';
  }
  totals(parent,'Employee totals for '+g.name,t,true);
 }
 function render(){
  pageStyle.textContent='@page{size:letter '+orientation.value+';margin:.45in .45in .55in;@bottom-right{content:"Page " counter(page) " of " counter(pages);font:8pt Arial;color:#526477}}';
  report.replaceChildren();const org=title.value.trim()||'GLASSPRO';
  add('h1',org+' | Weekly Time Report',report);
  add('p',dateLabel(start)+' – '+dateLabel(end)+' · Eastern time · '+(clock.value==='24'?'24-hour clock':'AM/PM clock')+' · '+(unit.value==='minutes'?'Hours:minutes':'Decimal hours'),report);
  if(!admin)add('p','Employee: '+user.employee_name,report);
  if(unit.value==='minutes')add('p','Hours are rounded to the nearest minute after totaling.',report).className='muted';
  if(filter?.value)add('p','Employee department: '+filter.value,report);
  add('p','Paid hours include worked hours, sick leave, vacation and holiday pay. Total hours also include unpaid leave.',report).className='muted';
  const selected=groups.filter(g=>!filter?.value||g.department===filter.value);
  const byDepartment=grouping?.value==='department';
  selected.sort((a,b)=>(byDepartment?a.department.localeCompare(b.department):0)||compare(a.name,b.name));
  const onlyTotals=detailLevel.value==='summary';
  layout.disabled=onlyTotals;clock.disabled=onlyTotals;
  const summary=admin||!selected.length?add('section','',report):null;
  const grand=zero();
  let deptTotals=zero(),rosterBody;
  selected.forEach((g,i)=>{
   if(byDepartment&&selected[i-1]?.department!==g.department)add('h2',g.department,report).className='department';
   const t=employeeTotals(g);
   if(onlyTotals){
    if(!rosterBody||(byDepartment&&selected[i-1]?.department!==g.department)){
     rosterBody=hoursTable(report,'Employee totals'+(byDepartment?' for '+g.department:''),['Employee',...totalLabels]);
     const table=rosterBody.parentNode;table.className='roster-totals';table.tHead.rows[0].cells[0].style.width='24%';
    }
    const row=cells(rosterBody,[g.name,...totalValues(t)]);
    for(const cell of [...row.cells].slice(1))cell.className='amount';
   }else employee(report,g,t);
   for(const k of Object.keys(grand)){grand[k]+=t[k];deptTotals[k]+=t[k];}
   if(byDepartment&&selected[i+1]?.department!==g.department){
    const label=g.department+' totals';add('h3',label,report);totals(report,label,deptTotals);deptTotals=zero();
   }
  });
  if(!selected.length)add('p','No completed shifts or approved time off in this week.',report);
  if(summary){summary.className='week-summary';add('h2','Weekly totals',summary);totals(summary,'Weekly totals',grand);}
 }
 function change(){
  try{localStorage.setItem(prefKey,JSON.stringify({title:title.value,grouping:grouping?.value,layout:layout.value,detailLevel:detailLevel.value,unit:unit.value,clock:clock.value,orientation:orientation.value}));}catch{}
  render();
 }
 controls.addEventListener('change',change);
 title.addEventListener('input',()=>{const heading=report.querySelector('h1');if(heading)heading.textContent=(title.value.trim()||'GLASSPRO')+' | Weekly Time Report';});
 render();p.focus();
}
root.GP_SHIFT_HISTORY={format,military,print};
})(typeof window!=='undefined'?window:globalThis);
