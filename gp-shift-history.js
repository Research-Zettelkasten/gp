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
function print({rows,start,end,user,admin=false,employeeName='',getHours,compareNames}){
 const p=window.open('','_blank','width=1100,height=800');
 if(!p){alert('Allow pop-ups for GLASSPRO to open the printable shift history.');return;}
 p.opener=null;
 const d=p.document;d.title='GLASSPRO Shift History — '+start;d.documentElement.lang='en';
 const style=d.createElement('style');style.textContent='@page{size:letter landscape;margin:0.45in}*{box-sizing:border-box}body{font:12px Arial,sans-serif;color:#17202a;background:#fff;margin:24px}h1{font-size:22px;margin:0 0 6px}h2{font-size:15px;margin:20px 0 6px;break-after:avoid}p{margin:5px 0 12px}table{width:100%;border-collapse:collapse;margin-bottom:10px;table-layout:fixed}th,td{border:1px solid #c7cdd4;text-align:left;padding:6px;vertical-align:top;overflow-wrap:anywhere}th{background:#edf0f3;font-size:11px}thead{display:table-header-group}tr{break-inside:avoid}tfoot{font-weight:bold}button{padding:8px 14px;margin-bottom:18px;cursor:pointer}.muted{color:#495463}.total{font-weight:bold;font-size:14px}@media print{body{margin:0}button{display:none}h2{break-after:avoid}}';d.head.append(style);
 const add=(tag,t,parent=d.body)=>{const n=d.createElement(tag);n.textContent=t;parent.append(n);return n;};
 const b=add('button','Print / Save as PDF');b.type='button';b.addEventListener('click',()=>p.print());
 add('h1','GLASSPRO | Shift History');
 add('p',dateLabel(start)+' – '+dateLabel(end)+' · Eastern time · '+(military(user)?'24-hour clock':'AM/PM clock'));
 if(!admin||employeeName)add('p','Employee: '+(employeeName||user?.employee_name||''));
 add('p','Completed timecards only. Active shifts and paid sick/vacation leave are separate from these worked totals. Entries awaiting review are identified below.').className='muted';
 const groups=new Map();for(const row of rows||[]){const n=String(row.employee_name||employeeName||user?.employee_name||'Unknown employee');if(!groups.has(n))groups.set(n,[]);groups.get(n).push(row);}
 const hours=r=>{const n=Number(getHours?getHours(r):r.decimal_hours);return Number.isFinite(n)?n:0;},fmt=v=>format(v,military(user));
 let grand=0;
 for(const name of [...groups.keys()].sort(compareNames||((a,b)=>a.localeCompare(b)))){
  const list=groups.get(name).slice().sort((a,b)=>String(a.work_date).localeCompare(String(b.work_date))||format(a.clock_in,true).localeCompare(format(b.clock_in,true)));
  const subtotal=list.reduce((n,r)=>n+hours(r),0);grand+=subtotal;add('h2',name+(list[0]?.department?' — '+list[0].department:''));
  const table=add('table',''),head=add('thead','',table),hr=add('tr','',head);
  ['Date','Clock in','Clock out','Lunch out','Lunch back','Unpaid min','Paid hours','Location / review notes'].forEach((v,i)=>{const th=add('th',v,hr);th.style.width=i===7?'32%':i===0?'12%':i===5?'8%':i===6?'8%':'10%';});
  const body=add('tbody','',table);
  for(const r of list){const tr=add('tr','',body),notes=[r.clock_in_location,r.auto_clocked_out?'Automatic clock-out':'',r.clock_out_review_status?'Clock-out review: '+r.clock_out_review_status:'',r.lunch_review_status&&r.lunch_review_status!=='not_required'?'Lunch review: '+r.lunch_review_status:'',r.clock_in_correction_id?'Approved clock-in correction':'',r.notes].filter(Boolean).join(' | ');
   [dateLabel(r.work_date),fmt(r.clock_in),fmt(r.clock_out),fmt(r.lunch_out_time),fmt(r.lunch_in_time),String(Number(r.break_minutes)||0),hours(r).toFixed(2),notes||'—'].forEach(v=>add('td',v,tr));
  }
  const foot=add('tfoot','',table),tr=add('tr','',foot),label=add('td','Employee total',tr);label.colSpan=6;add('td',subtotal.toFixed(2),tr);add('td','',tr);
 }
 if(!groups.size)add('p','No completed shifts in this selected week.');
 add('p','Total recorded paid work hours: '+grand.toFixed(2)).className='total';
 p.focus();
}
root.GP_SHIFT_HISTORY={format,military,print};
})(typeof window!=='undefined'?window:globalThis);
