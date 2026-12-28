/* Read-only management calendar for approved time off. All dates are worksite dates. */
(function () {
  'use strict';
  const kinds = {vacation:'Vacation', sick:'Sick leave', unpaid:'Unpaid leave'};
  const monthOf = day => day.slice(0,7);
  const atNoon = day => new Date(day+'T12:00:00Z');
  const dateLabel = day => atNoon(day).toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric',timeZone:'UTC'});
  function monthStart(month, offset=0) {
    const date=atNoon(month+'-01');
    date.setUTCMonth(date.getUTCMonth()+offset);
    return date.toISOString().slice(0,10);
  }
  function add(parent, tag, text) {
    const node=document.createElement(tag);
    node.textContent=text;
    parent.append(node);
    return node;
  }
  function mount(client,getUser) {
    const open=document.getElementById('gpOpenTimeOffCalendar'), dialog=document.getElementById('gpTimeOffCalendar');
    if(!open||!dialog||!getUser()?.perm_admin)return;
    const part=name=>dialog.querySelector('[data-cal="'+name+'"]');
    const picker=part('month'),grid=part('days'),detail=part('detail'),status=part('status');
    let selected='',version=0,roster=[],byDay=new Map(),names=new Map();
    const name=id=>names.get(id)||'Employee #'+id;
    const compare=(a,b)=>name(a).localeCompare(name(b))||a.localeCompare(b);
    function drawDetail() {
      detail.replaceChildren();
      add(detail,'h3',dateLabel(selected));
      const entries=byDay.get(selected)||new Map();
      add(detail,'h4','Approved time off ('+entries.size+')');
      if(!entries.size)add(detail,'p','No approved time off for this date.');
      else{
        const list=add(detail,'ul','');
        for(const id of [...entries.keys()].sort(compare)){
          const li=add(list,'li','');
          add(li,'strong',name(id));
          add(li,'span',entries.get(id).map(r=>(kinds[r.leave_type]||'Time off')+' · '+Number(r.hours)+' h').join(' / '));
        }
      }
      const others=roster.filter(p=>p.active===true&&!p.archived_at&&!entries.has(String(p.id))).map(p=>String(p.id)).sort(compare);
      const disclosure=add(detail,'details','');
      add(disclosure,'summary','No approved time off ('+others.length+')');
      if(others.length){const list=add(disclosure,'ul','');for(const id of others)add(list,'li',name(id));}
    }
    function drawDays() {
      const month=monthOf(selected),first=monthStart(month),end=monthStart(month,1),today=GP_TIME.day();
      grid.replaceChildren();
      for(let day=first;day<end;day=GP_TIME.addDays(day,1)){
        const b=add(grid,'button',''), entries=byDay.get(day), count=entries?.size||0;
        b.type='button'; b.dataset.date=day;
        if(day===first)b.style.gridColumnStart=String((atNoon(first).getUTCDay()+6)%7+1);
        b.setAttribute('aria-label',dateLabel(day)+', '+count+' with approved time off');
        if(day===today)b.setAttribute('aria-current','date');
        b.setAttribute('aria-pressed',String(day===selected));
        add(b,'span',String(Number(day.slice(-2))));
        if(count){
          add(b,'strong',count+' out');
          const labels=[...entries.keys()].sort(compare).map(name);
          add(b,'small',labels.join(', '));
          b.title=labels.join(', ');
        }
      }
      drawDetail();
    }
    function select(day) {
      const previous=grid.querySelector('[aria-pressed="true"]');
      previous?.setAttribute('aria-pressed','false');
      selected=day;
      grid.querySelector('[data-date="'+day+'"]')?.setAttribute('aria-pressed','true');
      drawDetail();
    }
    async function load(day) {
      const viewer=getUser();
      if(!viewer?.perm_admin||!dialog.open)return;
      const current=++version,month=monthOf(day),start=monthStart(month),end=GP_TIME.addDays(monthStart(month,1),-1);
      selected=day;picker.value=month;part('previous').disabled=month==='2000-01';part('next').disabled=month==='2100-12';
      grid.replaceChildren();detail.replaceChildren();byDay=new Map();names=new Map();roster=[];
      status.textContent='Loading approved time off…';
      try{
        const [people,leave]=await Promise.all([
          GP.fetchAllRows(client.from('app_users').select('id,employee_name,active,archived_at').order('id')),
          GP.fetchAllRows(client.from('gp_leave_requests').select('id,employee_id,leave_date,leave_type,hours')
            .eq('status','approved').gte('leave_date',start).lte('leave_date',end).order('id'))
        ]);
        if(current!==version||!dialog.open||!getUser()?.perm_admin||getUser()?.auth_user_id!==viewer.auth_user_id)return;
        roster=people;names=new Map(people.map(p=>[String(p.id),p.employee_name]));
        for(const row of leave){
          const day=row.leave_date,id=String(row.employee_id);
          if(!byDay.has(day))byDay.set(day,new Map());
          const entries=byDay.get(day);
          if(!entries.has(id))entries.set(id,[]);
          entries.get(id).push(row);
        }
        status.textContent='';drawDays();
      }catch{
        if(current===version&&dialog.open)status.textContent='Could not load the calendar. Select Refresh to try again.';
      }
    }
    grid.addEventListener('click',e=>{const b=e.target.closest('[data-date]');if(b)select(b.dataset.date);});
    open.hidden=false;
    open.addEventListener('click',()=>{if(getUser()?.perm_admin){dialog.showModal();load(GP_TIME.day());}});
    dialog.addEventListener('close',()=>{version++;grid.replaceChildren();detail.replaceChildren();roster=[];byDay.clear();names.clear();});
    picker.addEventListener('change',()=>{if(picker.value&&picker.validity.valid)load(monthStart(picker.value));});
    part('previous').addEventListener('click',()=>load(monthStart(monthOf(selected),-1)));
    part('next').addEventListener('click',()=>load(monthStart(monthOf(selected),1)));
    part('today').addEventListener('click',()=>load(GP_TIME.day()));
    part('refresh').addEventListener('click',()=>load(selected));
    window.addEventListener('gp-leave-changed',()=>{if(dialog.open)load(selected);});
  }
  window.GP_TIME_OFF_CALENDAR={mount};
})();
