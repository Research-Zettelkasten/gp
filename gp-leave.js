/* GLASSPRO annual leave workspace. All mutations are validated by database RLS and triggers. */
(function(){
'use strict';
const el=(tag,txt,cls)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=txt;if(cls)n.className=cls;return n;};
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const types=['vacation','sick'],pretty=s=>s.charAt(0).toUpperCase()+s.slice(1);
const num=v=>Number(v||0).toLocaleString(undefined,{maximumFractionDigits:2});
function mount({client,getUser,admin=false}){
 const host=document.getElementById(admin?'gpAdminLeave':'gpEmployeeLeave');if(!host)return;
 host.replaceChildren();let busy=false,people=[],allow=[],requests=[],generation=0;
 const title=el('div',null,'card-title');title.append(el('span',admin?'Sick & Vacation Management':'My Sick & Vacation Time'));host.append(title);
 const intro=el('p','Annual calendar-year allowances in hours. Approved leave reserves the balance; pending requests do not. Leave is separate from worked hours.');host.append(intro);
 const controls=el('div',null,'gp-leave-controls');host.append(controls);
 function field(parent,label,tag='input',attrs={}){const wrap=el('label',null,'gp-leave-field');wrap.append(el('span',label));const input=el(tag);for(const [k,v] of Object.entries(attrs))input[k]=v;wrap.append(input);parent.append(wrap);return input;}
 function btn(parent,label,handler){const b=el('button',label,'btn-outline');b.type='button';b.addEventListener('click',handler);parent.append(b);return b;}
 function option(select,value,label){const o=el('option',label);o.value=value;select.append(o);}
 const year=field(controls,'Calendar year','input',{type:'number',min:2000,max:2100,step:1,value:today().slice(0,4)});
 const employee=admin?field(controls,'Employee','select'):null;
 const status=el('p');status.setAttribute('role','status');host.append(status);
 const balance=el('div',null,'gp-leave-balances');host.append(balance);
 const tools=el('div');host.append(tools);
 let allowanceForm=null,allowType,allowHours,allowReason;
 function form(parent,heading){const f=el('form',null,'gp-leave-form');f.append(el('h4',heading));parent.append(f);return f;}
 function submit(f,label){const b=el('button',label,'btn btn-navy');b.type='submit';f.append(b);}
 function typeField(f){const s=field(f,'Leave type','select');types.forEach(t=>option(s,t,pretty(t)));return s;}
 if(admin){
  allowanceForm=form(tools,'Set or adjust annual allotment');allowType=typeField(allowanceForm);
  allowHours=field(allowanceForm,'Total annual hours','input',{type:'number',min:0,max:8784,step:.25,required:true});
  allowReason=field(allowanceForm,'Reason for allotment or adjustment','input',{required:true,maxLength:500});
  submit(allowanceForm,'Save annual allotment');
 }
 const requestForm=form(tools,admin?'Apply leave directly or enter a request':'Request sick or vacation time');
 const requestType=typeField(requestForm);
 const start=field(requestForm,'First date','input',{type:'date',required:true,value:today()});
 const end=field(requestForm,'Last date (optional)','input',{type:'date'});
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
   const box=el('section',null,'gp-leave-balance');box.append(el('h4',pretty(t)),el('strong',a?num(Number(a.hours)-sum('approved'))+' h remaining':'Not assigned'),el('p','Allotted: '+num(a?.hours)+' h · Approved: '+num(sum('approved'))+' h · Pending: '+num(sum('pending'))+' h'));
   box.append(el('small','Taken through today: '+num(rr.filter(r=>r.status==='approved'&&r.leave_date<=today()).reduce((n,r)=>n+Number(r.hours),0))+' h'));balance.append(box);
  }
  if(admin){const pending=requests.filter(r=>r.status==='pending');history.append(el('h4','Pending requests across all employees ('+pending.length+')'));draw(pending,true);}
  history.append(el('h4',admin?'Selected employee history — '+y:'My request history — '+y));draw(rows,false);
 }
 function draw(rows,queue){
  if(!rows.length){history.append(el('p','No records.'));return;}
  const wrap=el('div',null,'gp-leave-table');const table=el('table');const head=el('thead'),hr=el('tr');(admin?['Employee','Date','Type','Hours','Status','Notes','Action']:['Date','Type','Hours','Status','Notes','Action']).forEach(t=>hr.append(el('th',t)));head.append(hr);table.append(head);
  const body=el('tbody');for(const r of rows){const tr=el('tr');const name=people.find(p=>String(p.id)===String(r.employee_id))?.employee_name||'Former employee';
   if(admin)tr.append(el('td',name));[r.leave_date,pretty(r.leave_type),num(r.hours),pretty(r.status),[r.employee_note,r.decision_note].filter(Boolean).join(' / ')].forEach(v=>tr.append(el('td',v)));
   const actions=el('td');if(r.status==='pending'){if(admin){btn(actions,'Approve',()=>decide(r,'approved'));btn(actions,'Deny',()=>decide(r,'denied'));}else btn(actions,'Cancel',()=>decide(r,'cancelled'));}
   if(admin&&r.status==='approved')btn(actions,'Reverse',()=>decide(r,'cancelled'));tr.append(actions);body.append(tr);
  }table.append(body);wrap.append(table);history.append(wrap);
 }
 async function refresh(){
  const token=++generation,uid=current();if(!uid){host.replaceChildren();return;}
  try{const y=validateYear();status.textContent='Loading leave records…';
   if(admin){const list=await read(client.from('app_users').select('id,auth_user_id,employee_name,active,archived_at').order('employee_name'));if(token!==generation||current()!==uid)return;people=list;const previous=employee.value;employee.replaceChildren();const sorted=[...people].sort((a,b)=>Number(b.active===true&&!b.archived_at)-Number(a.active===true&&!a.archived_at)||String(a.employee_name).localeCompare(String(b.employee_name)));option(employee,'','Select employee…');sorted.forEach(p=>option(employee,String(p.id),p.employee_name+(p.active!==true||p.archived_at?' (inactive / archived)':!p.auth_user_id?' (login not linked)':'')));if(people.some(p=>String(p.id)===previous))employee.value=previous;else if(sorted.length)employee.value=String(sorted[0].id);}
   const a=client.from('gp_leave_allowances').select('*').eq('leave_year',y);
   const r=client.from('gp_leave_requests').select('*').gte('leave_date',y+'-01-01').lte('leave_date',y+'-12-31').order('leave_date',{ascending:false});
   const [aa,rr]=await Promise.all([read(a),read(r)]);if(token!==generation||current()!==uid)return;allow=aa;requests=rr;render();status.textContent='';
  }catch(e){if(token===generation){balance.replaceChildren();history.replaceChildren();status.textContent='Unable to load leave: '+e.message;}}
 }
 async function run(f){if(busy)return;busy=true;const uid=current();try{if(!uid)throw Error('Sign in again.');await f();if(current()===uid){await refresh();status.textContent='Saved. Leave records updated.';}}catch(e){status.textContent='Not confirmed: '+e.message;}finally{busy=false;}}
 if(admin){allowanceForm.addEventListener('submit',e=>{e.preventDefault();run(async()=>{if(!selected())throw Error('Select an employee.');const {error}=await client.from('gp_leave_allowances').upsert({employee_id:Number(selected()),leave_year:validateYear(),leave_type:allowType.value,hours:Number(allowHours.value),reason:allowReason.value.trim()},{onConflict:'employee_id,leave_year,leave_type'});if(error)throw Error(error.message);allowReason.value='';});});employee.addEventListener('change',render);}
 requestForm.addEventListener('submit',e=>{e.preventDefault();run(async()=>{
  const id=selected(),y=validateYear(),first=start.value,last=end.value||first;if(!id||!first||last<first||first.slice(0,4)!==String(y)||last.slice(0,4)!==String(y))throw Error('Select dates within the displayed calendar year. Split requests across years.');
  const h=Number(hours.value);if(!Number.isFinite(h)||h<=0||h>24)throw Error('Enter valid daily hours.');
  const rows=[];for(let d=new Date(first+'T12:00:00Z');d<=new Date(last+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+1)){if(weekdays.checked&&[0,6].includes(d.getUTCDay()))continue;rows.push({employee_id:Number(id),leave_date:d.toISOString().slice(0,10),leave_type:requestType.value,hours:h,status:admin?mode.value:'pending',employee_note:admin?'':note.value.trim(),decision_note:admin&&mode.value==='approved'?note.value.trim():''});}
  if(!rows.length)throw Error('No dates selected. Uncheck weekend exclusion if needed.');
  if(admin&&mode.value==='pending')rows.forEach(r=>r.employee_note=note.value.trim());
  if(!confirm('Submit '+rows.length+' day(s), '+num(rows.length*h)+' total hours?'))throw Error('Cancelled; no records submitted.');
  const {error}=await client.from('gp_leave_requests').insert(rows);if(error)throw Error(error.message);note.value='';
 });});
 function decide(r,next){const reason=admin?prompt('Reason for '+next+' (required):'):null;if(admin&&!reason?.trim())return;if(!admin&&!confirm('Cancel this pending request?'))return;run(async()=>{const {data,error}=await client.from('gp_leave_requests').update({status:next,decision_note:reason?.trim()||''}).eq('id',r.id).eq('status',r.status).select('id');if(error)throw Error(error.message);if(data?.length!==1)throw Error('Request changed; refresh and review.');});}
 year.addEventListener('change',refresh);btn(controls,'Refresh',refresh);if(admin)document.getElementById('gpAdminLeaveDisclosure')?.addEventListener('toggle',e=>{if(e.currentTarget.open)refresh();});refresh();
}
window.GP_LEAVE={mount};
})();