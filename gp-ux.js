/* Appearance is controlled only inside sidebar Display preferences. */
(()=>{'use strict';let client=null,profile=null,revision=0,theme=document.documentElement.dataset.gpTheme==='dark'?'dark':'light';

 const guides={
 'index.html':[
 ['Leave requests','#gpEmployeeLeaveDisclosure',['Expand My Sick & Vacation Time beneath the clock.','Check eligibility and remaining hours. Select dates, type and hours, then submit for approval.']],
 ['Shift history','#recentTimeTable,.gp-shift-export,.gp-week-nav',['Select a payroll week. Review saved shifts.','Use Export for CSV or Print / Save as PDF. Change time format in Display preferences.']],
 ['Time clock','#timeLivePane',['Clock in when work begins. Allow location access if prompted.','Record lunch punches and clock out when finished. Request a correction if necessary.']],
 ['Pay estimate','#timePaycheckPane',['Enter pay details and review the estimate; it is not an official payroll statement.']]],
 'admin.html':[
 ['Employee accounts','#gpWidgetUserEditor,#gpProvisionModal',['Enter employee details, hire date and permissions. Save the profile.','Use Create Login for eligible unlinked accounts. Keep temporary credentials private.']],
 ['Employee roster','#gpWidgetUserRoster',['Expand the roster to see active employees. Open its nested Inactive & Archived Employees section for former staff.']],
 ['Leave management','#gpAdminLeaveDisclosure',['Choose employee and year. Review vacation and sick eligibility.','Set allotment overrides or grant extra vacation with a reason. Approve, deny or reverse requests.']],
 ['Retroactive leave','#gpWeeklyLeave',['Choose Apply Sick / Vacation Time, employee and actual absence date.','Enter hours to deduct and a reason. Confirm the balance. Leave is separate from worked overtime.']],
 ['Live time monitoring','#gpWidgetLiveTime,#addMissingTimeCard,#editTimeCard',['Select Clock In / Add Shift. Leave clock-out blank for an active shift, or enter both times for a completed shift.','Enter an audit reason.']],
 ['Lunch review','#gpLunchRequestReview,#gpWidgetLunchReview',['Check original punches and employee explanation. Approve or deny with the required reason.']],
 ['Weekly payroll','#gpWidgetTimeHistory,#gpWidgetPayroll,#gpPayrollWeekPicker',['Select the payroll week. Expand employees to review punches.','Use Export Selected Week for CSV or printing. Review paid leave separately.']],
 ['People & Access','#adminUsersPane',['Manage employee profiles, permissions and leave balances.']],
 ['Time & Geotags','#adminTimePane',['Review live time, completed shifts, approved leave and correction requests.']],
 ['Commissions','#adminCommissionsPane',['Verify job references and employee attribution before approving work-order records.']],
 ['MultiplyOS','#adminMOSPane',['Review division metrics and accounting exceptions. Confirm source data before corrections.']],
 ['Command Center','#adminOverviewPane',['Review current activity and alerts. Use Customize Workspace to arrange dashboard sections.']],
 ['Fleet and audit','#adminFleetPane',['Review fleet records and audit history. Verify changes in the originating module.']]],
 'quotes.html':[
 ['Quote imports','#csvUploadModal,#quoteCsvUploadButton',['Export Mainstreet Quotes as CSV. Upload and review the import results. Existing quote numbers are skipped.']],
 ['Callback workflow','#callbackModal,#tab-panel-board',['Verify job status in Mainstreet before contacting the customer.','Use Job Already Acquired when appropriate; otherwise record the contact outcome or follow-up date.']],
 ['Manager review','#adminInspectorModal,#tab-panel-admin-review',['Check supporting evidence before requeuing, converting or archiving a quote. Avoid duplicate work orders.']],
 ['Competitors','#tab-panel-competitors',['Review and update competitor records as permitted.']]],
 'collections.html':[
 ['Import reports','[data-pane="imports"]',['Upload the supported Mainstreet aging or QBO report. Verify the actual report date, purpose and coverage.','GlassQuest is a one-time historical baseline. Missing invoices are not proof of payment.']],
 ['Collection queue','[data-pane="queue"]',['Filter the queue and open the relevant invoice. Review source evidence before contacting a customer.','Record the outcome and any outstanding accounting updates.']],
 ['Reconciliation','[data-pane="reconcile"]',['Compare balances, customer identity and report dates. Review one-source records and credits. Confirm settlement before clearing an invoice.']],
 ['Daily closeout','[data-pane="closeout"]',['Select the reporting day. Review completed actions and outstanding source updates.']],
 ['Notes registry','[data-pane="notes"]',['Filter invoice and customer notes. Review previous activity and export notes if needed.']]],
 'customers.html':[['Directory import','#directoryImportPanel',['Preview source matches before importing the prepared directory. Preserve customer numbers and review uncertain matches.']],['Customer history','',['Search for the customer. Review linked quotes, invoices and notes. Verify identity before merging.']]],
 'fleet.html':[['Inspections','#inspectPane',['Select a vehicle and complete the inspection checklist. Report unsafe conditions.']],['Inspection history','#historyPane',['Review past inspections. Confirm repairs before resolving flags.']],['Garage','#garagePane',['Review vehicle assignments, registration and service information.']]],
 'safety.html':[['Safety procedures','',['Review the relevant safety procedure before starting work. Report unsafe conditions to management.']]],
 'commissions.html':[['Work-order entry','',['Enter actual job references and details. Select a helper only for shared work. Check existing records to avoid duplicates.']]],
 'home.html':[['My Home','',['Open a permitted tool from the sidebar. Use Customize menu for favorites and shortcuts.']]]
 };
 function mountHelp(){
  if(!profile?.auth_user_id||document.getElementById('gp-context-help'))return;
  const page=location.pathname.split('/').pop()||'index.html',topics=guides[page];if(!topics||page==='admin.html'&&!profile.perm_admin)return;
  const visible=n=>!!n&&n.getClientRects().length>0&&getComputedStyle(n).visibility!=='hidden';
  const available=()=>topics.filter(t=>!t[1]||[...document.querySelectorAll(t[1])].some(n=>!n.closest('[data-gp-permission-hidden],.admin-only.hidden')&&(!n.closest('.hidden')||n.closest('.gp-managed-pane,.col-section,[id^="tab-panel-"]'))));
  const make=(tag,t)=>{const n=document.createElement(tag);if(t!==undefined)n.textContent=t;return n;};
  const css=make('style');css.textContent='#gp-context-help{position:fixed;right:20px;bottom:20px;z-index:10001;font:14px/1.5 system-ui,sans-serif;color:#182435}#gp-help-trigger{width:46px;height:46px;border-radius:50%;border:1px solid #94a3b8;background:#16345a;color:white;font-size:26px;font-weight:bold;cursor:pointer;float:right;box-shadow:0 4px 18px #0003}#gp-help-panel{position:absolute;right:0;bottom:58px;width:360px;max-width:calc(100vw - 40px);max-height:calc(100vh - 100px);overflow:auto;padding:16px;border:1px solid #94a3b8;border-radius:12px;background:#fff;color:#182435;box-shadow:0 8px 25px #0003}#gp-help-panel[hidden]{display:none!important}#gp-help-panel h2{font-size:18px;margin:0 0 8px;color:inherit}#gp-help-panel h3{font-size:15px;margin:12px 0;color:inherit}#gp-help-panel ol{list-style:decimal;padding-left:22px}#gp-help-panel li{margin:7px 0}#gp-help-panel button,#gp-help-panel select{background:#f2f5f9;color:#182435;border:1px solid #94a3b8;border-radius:6px;padding:7px;margin:5px 0;cursor:pointer}#gp-help-panel select{width:100%}#gp-help-panel p{color:inherit;margin:7px 0}#gp-help-panel header{display:flex;justify-content:space-between;align-items:center;position:static;background:transparent;padding:0}[data-gp-theme=dark] #gp-help-panel{background:#152236;color:#f1f5f9}[data-gp-theme=dark] #gp-help-panel button,[data-gp-theme=dark] #gp-help-panel select{background:#26374e;color:#f1f5f9}body.gp-help-picking,body.gp-help-picking *{cursor:help!important}@media(max-width:767px),(pointer:coarse),(hover:none),print{#gp-context-help{display:none!important}}';document.head.append(css);
  const wrap=make('div');wrap.id='gp-context-help';
  const trigger=make('button','?');trigger.type='button';trigger.id='gp-help-trigger';trigger.setAttribute('aria-label','Open contextual instructions');trigger.setAttribute('aria-expanded','false');trigger.setAttribute('aria-controls','gp-help-panel');
  const panel=make('section');panel.id='gp-help-panel';panel.hidden=true;panel.setAttribute('aria-label','Contextual instructions');
  const head=make('div'),close=make('button','Close');close.type='button';head.style.display='flex';head.style.justifyContent='space-between';head.append(make('h2','GLASSPRO Instructions'),close);
  const hint=make('p'),pick=make('button','Select a feature');pick.type='button';hint.setAttribute('role','status');
  const select=make('select');select.setAttribute('aria-label','Instruction topic');
  const title=make('h3'),list=make('ol');panel.append(head,hint,pick,select,title,list);wrap.append(panel,trigger);document.body.append(wrap);
  let armed=false;const desktop=matchMedia('(min-width:768px) and (hover:hover) and (pointer:fine)');
  function arm(value){armed=value&&!panel.hidden&&desktop.matches;document.body.classList.toggle('gp-help-picking',armed);pick.textContent=armed?'Cancel feature selection':'Select a feature';hint.textContent=armed?'Click the feature you need help with. This will not activate its normal action.':'Choose a topic or select a feature on the screen.';}
  function show(t){if(!t)return;select.value=String(topics.indexOf(t));title.textContent=t[0];list.replaceChildren(...t[2].map(x=>make('li',x)));}
  function refreshTopics(){const a=available();select.replaceChildren(...a.map(t=>{const o=make('option',t[0]);o.value=String(topics.indexOf(t));return o;}));return a;}
  function current(a){return a.find(t=>t[1]&&[...document.querySelectorAll(t[1])].some(n=>visible(n)&&n.getBoundingClientRect().top>=0&&n.getBoundingClientRect().top<innerHeight))||a.find(t=>t[1]&&[...document.querySelectorAll(t[1])].some(visible))||a[0];}
  function shut(){panel.hidden=true;arm(false);trigger.setAttribute('aria-expanded','false');}
  trigger.onclick=()=>{if(!panel.hidden){shut();return;}panel.hidden=false;trigger.setAttribute('aria-expanded','true');show(current(refreshTopics()));arm(true);};
  close.onclick=()=>{shut();trigger.focus();};pick.onclick=()=>arm(!armed);select.onchange=()=>{arm(false);show(topics[Number(select.value)]);};
  document.addEventListener('click',e=>{if(!armed||wrap.contains(e.target))return;e.preventDefault();e.stopImmediatePropagation();let t=null,depth=-1;for(const g of available()){const n=g[1]&&e.target.closest?.(g[1]);if(!n)continue;let d=0;for(let p=n;p;p=p.parentElement)d++;if(d>depth){depth=d;t=g;}}arm(false);if(t)show(t);else{show(current(refreshTopics()));hint.textContent='No specific guide for that control. Showing instructions for the current area.';}},true);
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!panel.hidden){e.stopPropagation();shut();trigger.focus();}},true);
  desktop.addEventListener('change',()=>{if(!desktop.matches)shut();});
 }

 function remember(){try{localStorage.setItem('gp2_theme_default',theme);}catch{}}
 function timeKey(){return 'gp_shift_history_time_format_'+String(profile?.auth_user_id||profile?.id||'');}
 function time24(){try{return !!profile&&localStorage.getItem(timeKey())==='24';}catch{return false;}}
 function paintTime(){document.querySelectorAll('.gp-shift-time-format').forEach(b=>{b.checked=time24();b.disabled=!profile;});}
 function changeTime(value){if(!profile)return;try{localStorage.setItem(timeKey(),value?'24':'12');}catch{}paintTime();window.dispatchEvent(new Event('gp:shift-time-format'));}
 function paint(){document.documentElement.dataset.gpTheme=theme;document.querySelectorAll('.gp2-display-switch').forEach(b=>{b.textContent=theme==='dark'?'☀ Light mode':'☾ Dark mode';b.setAttribute('aria-label',theme==='dark'?'Switch to light mode':'Switch to dark mode');});}
 async function saveTheme(){if(!client||!profile?.auth_user_id)return;const {error}=await client.rpc('gp_save_ui_preferences',{p_preferences:{theme}});document.querySelectorAll('.gp-theme-status').forEach(s=>s.textContent=error?'Saved on this browser; account sync is unavailable.':'Saved to your account.');}
 function setTheme(next,persist=true){theme=next==='dark'?'dark':'light';revision++;remember();paint();if(persist)saveTheme().catch(()=>{});}
 async function onSignedIn(p,c,preferences){profile=p;client=c;mountHelp();paintTime();window.dispatchEvent(new Event('gp:shift-time-format'));window.GP_SIDEBAR?.onSignedIn?.(p,c).catch(()=>{});const before=revision;try{const {data,error}=await (preferences||c.from('portal_preferences').select('ui_preferences').eq('auth_user_id',p.auth_user_id).maybeSingle());if(!error&&before===revision&&data?.ui_preferences?.theme)setTheme(data.ui_preferences.theme,false);}catch{}}
 function mountThemeControl(container){if(!container||container.querySelector('.gp2-display-switch'))return;const label=document.createElement('span');label.className='gp-theme-label';label.textContent='Color theme';const b=document.createElement('button');b.type='button';b.className='gp2-display-switch';b.onclick=()=>setTheme(theme==='dark'?'light':'dark');const status=document.createElement('small');status.className='gp-theme-status';status.setAttribute('role','status');container.prepend(label,b,status);const timeRow=document.createElement('label');timeRow.className='gp-side-settings-row';const timeCheck=document.createElement('input');timeCheck.type='checkbox';timeCheck.className='gp-shift-time-format';timeCheck.addEventListener('change',()=>changeTime(timeCheck.checked));timeRow.append(timeCheck,document.createTextNode('Use military time in shift history'));container.append(timeRow);paint();paintTime();}
 function attach(){mountHelp();document.querySelectorAll('header .gp2-display-switch').forEach(b=>b.remove());document.querySelectorAll('.gp-side-options').forEach(mountThemeControl);}
 document.addEventListener('DOMContentLoaded',()=>{paint();attach();});document.addEventListener('gp:sidebar-ready',attach);window.addEventListener('storage',e=>{if(e.key==='gp2_theme_default'){theme=e.newValue==='dark'?'dark':'light';revision++;paint();}});
 window.GP_UX={onSignedIn,setTheme,mountThemeControl};})();
