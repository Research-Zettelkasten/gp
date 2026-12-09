/* Shared, server-backed shift completion. No service credentials are used. */
(function clockCore(){
  'use strict';
  const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const rosterKey = /^profile:([1-9]\d*)$/;
  function targetArgs(key) {
    const roster = rosterKey.exec(key);
    if (roster) return {p_profile_id: roster[1]};
    if (key != null && !uuid.test(key)) throw Error('Select a confirmed employee shift.');
    return {p_employee_id: key ?? null};
  }
  function targetRpc(name, args) {
    return Object.hasOwn(args, 'p_profile_id') ? name + '_for_profile' : name;
  }
  function validate(options,now=Date.now()){
    const o=options||{},start=Number(o.startedAtMs),admin=o.employeeId!=null;
    if(!Number.isSafeInteger(start)||start<=0)throw new Error('Refresh the active shift before clocking out.');
    const target=targetArgs(o.employeeId);
    const reason=String(o.reason||'').trim(),noLunch=String(o.noLunchReason||'').trim();
    if(admin&&(reason.length<10||reason.length>500))throw new Error('Enter an audit reason of 10–500 characters.');
    if(noLunch.length>1000)throw new Error('The no-lunch explanation must be 1,000 characters or fewer.');
    const effective=Number(o.effectiveStartedAtMs)||start,end=o.endedAt?Date.parse(o.endedAt):now;
    if(!Number.isFinite(end)||end<=effective||end>now+1000)throw new Error('Clock-out must be after clock-in and cannot be in the future.');
    if(end-effective>=24*3600000)throw new Error('Choose the actual end time within 24 hours of clock-in; older shifts need a timecard review.');
    if(!admin&&o.endedAt)throw new Error('Employee clock-out uses the server’s current time.');
    return {p_expected_start_ms:start,...target,p_ended_at:admin&&o.endedAt?new Date(end).toISOString():null,
      p_reason:reason,p_no_lunch_reason:noLunch,p_close_lunch:admin&&o.closeLunch===true,
      p_location:String(o.location||'').slice(0,500),p_coords:String(o.coords||'').slice(0,100)};
  }
  function preview(session,endMs=Date.now()){
    const start=Date.parse(session?.approved_clock_in_at||'')||Number(session?.started_at_ms),out=Date.parse(session?.lunch_out_at||''),back=Date.parse(session?.lunch_in_at||'');
    const gross=(Math.floor(endMs/60000)-Math.floor(start/60000));
    let unpaid=Number.isFinite(out)?Math.floor((Number.isFinite(back)?back:endMs)/60000)-Math.floor(out/60000):Math.max(0,Number(session?.break_minutes)||0);
    unpaid=Math.max(0,unpaid);
    return {grossMinutes:gross,breakMinutes:unpaid,hours:Math.max(0,(gross-unpaid)/60),onLunch:Number.isFinite(out)&&!Number.isFinite(back)};
  }
  async function confirmedWithin(request){
    let timer;
    try{return await Promise.race([request,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('The server has not confirmed the request. Refresh the shift before retrying; repeating a confirmed clock-out will not create a duplicate.')),20000);})]);}
    finally{clearTimeout(timer);}
  }
  async function readActive(client,userId){
    if(!client)throw new Error('Reconnect to GLASSPRO before reviewing an active shift.');
    const target=targetArgs(userId);
    const lookup=target.p_profile_id ? ['profile_id',target.p_profile_id] : ['auth_user_id',userId];
    const {data,error}=await confirmedWithin(client.from('active_time_sessions').select('*').eq(...lookup).maybeSingle());
    if(error)throw error;return data||null;
  }
  async function finishShift(client,options){
    if(!client)throw new Error('Reconnect before clocking out. Your active shift has been preserved.');
    const payload=validate(options),{data,error}=await confirmedWithin(client.rpc(targetRpc('gp_finish_active_shift',payload),payload));
    if(error){
      if(error.code==='PGRST202'||/could not find.*gp_finish_active_shift|function.*gp_finish_active_shift.*does not exist/i.test(error.message||''))
        throw new Error('The clock-out update is not installed in Supabase yet. Run the supplied 2026-11-16-admin-clock-out.sql migration first.');
      throw error;
    }
    if(data?.ok!==true)throw new Error('The server did not confirm clock-out. Refresh the shift before retrying.');
    return data;
  }
  function localInput(ms=Date.now()){
    const d=new Date(ms),pad=x=>String(x).padStart(2,'0');
    return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'T'+pad(d.getHours())+':'+pad(d.getMinutes());
  }
  async function savedTimecards(client,employeeId,start){
    const target=targetArgs(employeeId);
    const {data,error}=await confirmedWithin(client.rpc(targetRpc('gp_saved_timecards_for_session',target),{...target,p_expected_start_ms:start}));
    if(error?.code==='PGRST202')return null;if(error)throw error;return Array.isArray(data)?data:[];
  }
  async function clearSaved(client,o){
    if(!o.employeeId||!Number.isSafeInteger(o.startedAtMs)||!/^\d+$/.test(String(o.timeLogId||'')))throw Error('Select a confirmed employee shift and existing timecard.');
    if(String(o.reason||'').trim().length<10||String(o.reason||'').trim().length>500)throw Error('Enter an audit reason of 10–500 characters.');
    const target=targetArgs(o.employeeId);
    const {data,error}=await confirmedWithin(client.rpc(targetRpc('gp_clear_saved_active_shift',target),{...target,p_expected_start_ms:o.startedAtMs,p_time_log_id:o.timeLogId,p_reason:o.reason.trim()}));
    if(error)throw error;if(data?.ok!==true)throw Error('The saved timecard was not confirmed.');return data;
  }
  globalThis.GP_CLOCK=Object.freeze({targetArgs,targetRpc,validate,preview,readActive,finishShift,localInput,savedTimecards,clearSaved});
})();

