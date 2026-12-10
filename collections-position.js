/* The queue bookmark stores filters and record identifiers, never draft notes. */
function createReviewPosition({state,byId,db,openAccount,openInvoice,caseById,applyTab,render,notify}){
 const fields=['queueSearch','queueStatus','queuePriority','queueSort','queueOverdue','queueWork','queueAging','queueSource','queueIdentity','queueEvidence','queueAge','queueFollowup','queueAssignee','queueMin','queueMax'];
 const prefix='gp.ar.position.';
 let saved=null,timer=0,pending=null,sending=false,restoring=false,lastTime=0;
 const storageKey=()=>prefix+state.authId;
 const groups=()=>Array.from(byId('queueList').querySelectorAll('details[data-anchor]'));
 function display(){byId('resumeReview').hidden=!saved;}
 function store(value){
  saved=value;display();
  try{sessionStorage.setItem(storageKey(),JSON.stringify(value));}catch{}
 }
 async function flush(){
  if(sending||!pending)return;
  sending=true;const record=pending;pending=null;
  try{
   const r=await db().rpc('gp_save_collection_bookmark',{p_position:record.position,p_captured_at:record.captured_at});
   if(r.error)throw r.error;
  }catch{if(!pending)pending=record;}
  finally{sending=false;if(pending&&pending!==record)void flush();}
 }
 function capture(target=null,preferredGroup=null){
  if(!state.authId||!state.caseMap||restoring)return;
  const queue=state.tab==='queue',previous=saved?.position;
  const visible=queue?groups():[],expanded=visible.filter(g=>g.open);
  const group=(target&&expanded.find(g=>g.dataset.anchor===target.id||[...g.querySelectorAll('[data-case-id]')].some(el=>el.dataset.caseId===target.id)))||
   expanded.find(g=>g.dataset.anchor===(preferredGroup||previous?.group))||expanded[0];
  const top=visible.find(g=>g.getBoundingClientRect().bottom>0);
  const filters=Object.fromEntries(fields.map(id=>[id,byId(id).value.slice(0,256)]));
  const position={version:1,filters,shown:state.shown,group:queue?group?.dataset.anchor:previous?.group,
   anchor:queue?top?.dataset.anchor:previous?.anchor,offset:queue&&top?Math.round(top.getBoundingClientRect().top):previous?.offset,target};
  lastTime=Math.max(Date.now(),lastTime+1);
  const record={position,captured_at:new Date(lastTime).toISOString()};
  store(record);pending=record;clearTimeout(timer);timer=setTimeout(flush,target?0:450);
 }
 async function init(){
  try{
   for(const key of Object.keys(sessionStorage))if(key.startsWith(prefix)&&key!==storageKey())sessionStorage.removeItem(key);
   const local=JSON.parse(sessionStorage.getItem(storageKey())||'null');
   if(local?.position?.version===1)store(local);
  }catch{}
  byId('resumeReview').onclick=resume;
  let scrollIntent=false,scrollTimer=0;
  const allowScroll=()=>{scrollIntent=true;};
  window.addEventListener('wheel',allowScroll,{passive:true});window.addEventListener('touchmove',allowScroll,{passive:true});
  window.addEventListener('keydown',e=>{if(['PageDown','PageUp','End','Home','ArrowDown','ArrowUp'].includes(e.key))allowScroll();});
  window.addEventListener('scroll',()=>{
   if(!scrollIntent||restoring||state.tab!=='queue'||state.currentCase||byId('accountDialog').open)return;
   clearTimeout(scrollTimer);scrollTimer=setTimeout(()=>{
    if(state.tab==='queue'&&!state.currentCase&&!byId('accountDialog').open)capture();
    scrollIntent=false;
   },220);
  },{passive:true});
  try{
   const {data,error}=await db().from('gp_collection_review_bookmarks').select('position,captured_at').eq('user_id',state.authId).maybeSingle();
   if(!error&&data?.position?.version===1&&(!saved||Date.parse(data.captured_at)>Date.parse(saved.captured_at)))store(data);
  }catch{}
  window.addEventListener('pagehide',flush);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)void flush();});
 }
 function resume(){
  const p=saved?.position;if(!p||!state.caseMap)return;
  restoring=true;
  try{
   applyTab('queue');
   for(const id of fields){
    const control=byId(id),v=p.filters?.[id];
    if(typeof v==='string'&&!control.disabled&&(!control.options||[...control.options].some(o=>o.value===v)))control.value=v;
   }
   state.shown=Math.min(Math.max(Number(p.shown)||100,100),Math.max(100,state.cases.length));render();
   const list=groups(),group=list.find(g=>g.dataset.anchor===p.group),anchor=list.find(g=>g.dataset.anchor===p.anchor);
   if(group)group.open=true;
   if(anchor)window.scrollBy(0,anchor.getBoundingClientRect().top-Math.max(-innerHeight,Math.min(innerHeight,Number(p.offset)||0)));
   const c=p.target&&caseById(p.target.id);
   if(c){const live=caseById(c.legacy_linked_to)||c;if(p.target.kind==='account')openAccount(live);else openInvoice(live);}
   else notify(p.target?'Your queue filters are restored. The saved record is no longer available.':'Your queue position is restored.');
  }finally{restoring=false;}
 }
 return {init,fields,capture,opened(c,kind){capture({id:c.id,kind});},forget(){clearTimeout(timer);try{sessionStorage.removeItem(storageKey());}catch{}}};
}
