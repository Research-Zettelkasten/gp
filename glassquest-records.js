/* Source evidence is read only. Search results are never applied to an invoice or customer. */
window.GPGlassQuest = (() => {
  'use strict';
  const pageSize = 25;
  const money = new Intl.NumberFormat('en-US', {style:'currency',currency:'USD'});
  const el = (tag, text) => Object.assign(document.createElement(tag), {textContent:text ?? ''});
  const literal = value => value.replace(/[\\%_]/g,'\\$&');
  function numbers(value) {
    const raw=value.trim().toUpperCase(), digits=raw.match(/^(?:INV)?0*(\d+)$/)?.[1];
    return digits ? [...new Set([raw,digits,'INV'+digits.padStart(7,'0')])] : [raw];
  }
  function nameTerms(term) {
    const comma=term.match(/^([^,]+),\s*([^,]+)$/), words=term.trim().split(/\s+/);
    if(comma)return [term,comma[2].trim()+' '+comma[1].trim()];
    if(words.length===2)return [term,words[1]+', '+words[0]];
    return [term];
  }
  function filter(query,mode,term,published) {
    if(mode==='invoice')return query.in('doc',numbers(term));
    if(mode==='account' && published)return query.contains('details',{'Quest customer ID':term});
    if(mode==='account')return query.eq('account',term);
    const terms=nameTerms(term);
    if(terms.length===1)return query.ilike('customer','%'+literal(term)+'%');
    // A quoted PostgREST filter value can contain commas, punctuation, and literal quotes.
    return query.or(terms.map(x=>'customer.ilike.'+JSON.stringify('%'+literal(x)+'%')).join(','));
  }
  function result(row,published) {
    const entry=el('details'), title=el('summary');
    const source=published?'Published invoice history':row.source_kind;
    const activity=published?row.finding:row.activity;
    const date=published?row.doc_date:row.record_date;
    const amount=published?row.original:row.amount;
    title.textContent=[date,row.doc,activity,amount!=null?'Amount '+money.format(amount):'',row.balance!=null?'Balance '+money.format(row.balance):''].filter(Boolean).join(' · ');
    entry.append(title,el('p',[row.customer||'Name unavailable',published?row.details?.['Quest customer ID']:row.account,source].filter(Boolean).join(' · ')));
    if(!published)entry.append(el('p',row.source_file+' · row '+row.source_row+' · '+row.identity_basis));
    if(!published){
      const raw=row.detail||{}, values=[];
      function value(label,keys,currency=false){
        const key=keys.find(k=>raw[k]!=null);if(key)values.push(label+' '+(currency?money.format(raw[key]):raw[key]));
      }
      if(row.source_kind==='Payment list'){value('Payment category',['G']);value('Reference',['I']);}
      if(row.source_kind==='Payment breakdown'){
        value('Materials',['H','I'],true);value('Labor',['K','L'],true);value('Tax',['N','O'],true);value('Total allocation',['P','Q'],true);
      }
      if(row.source_kind==='Customer history'){value('Payments and credits',['K','L','J'],true);value('Sales',['M','N'],true);}
      if(['Invoice listing','Quote listing','Work order listing'].includes(row.source_kind))value('Void flag',['D']);
      if(values.length)entry.append(el('p',values.join(' · ')));
    }
    const detail=el('pre',JSON.stringify(published?row.details:row.detail,null,2));
    detail.className='customer-original';entry.append(detail);
    return entry;
  }
  function mount(host,db,{mode='name',term='',editable=true}={}) {
    const title=el('h4','GlassQuest records');
    const text=el('p','Find source records by customer name, GlassQuest account number, or invoice. A payment can appear in more than one report.');
    host.replaceChildren(title,text);
    const field=el('select'), input=el('input'), button=el('button','Find records');
    if(editable) {
      const form=el('form'), method=el('label','Find by '), query=el('label',' Search ');
      for(const [k,label] of [['name','Customer name'],['account','GlassQuest account'],['invoice','Invoice or document']])field.add(new Option(label,k));
      field.value=mode;input.value=term;input.type='search';input.maxLength=150;input.required=true;
      method.append(field);query.append(input);button.type='submit';form.append(method,query,button);host.append(form);
      form.onsubmit=e=>{e.preventDefault();mode=field.value;term=input.value.trim();run();};
    }
    const body=el('div');host.append(body);
    let ticket=0;
    function run(){
      const version=++ticket;body.replaceChildren();if(!term)return;
      if(editable && mode==='name')body.append(el('p','Name results are possible matches. Check the printed account number before using a record.'));
      const groups=[false,true];
      for(const published of groups) {
        const section=el('section'), status=el('p','Loading…'),list=el('div'), more=el('button','Show more');
        let page=0,batch;more.type='button';more.hidden=true;
        section.append(el('h5',published?'Published invoice history':'Original worksheet records'),status,list,more);body.append(section);
        async function load(){
          more.disabled=true;
          try {
            let q;
            if(published) {
              if(!batch){
                const lookup=await db.from('gp_report_batches').select('id,as_of,gp_report_review_items!inner(section)').eq('gp_report_review_items.section','history').not('published_at','is',null).order('as_of',{ascending:false}).order('published_at',{ascending:false}).order('id').limit(1).limit(1,{foreignTable:'gp_report_review_items'}).maybeSingle();
                if(lookup.error)throw lookup.error;
                if(!lookup.data){status.textContent='No published invoice history.';return;}
                batch=lookup.data;
              }
              q=db.from('gp_report_queue').select('id,doc,customer,doc_date,original,balance,finding,details').eq('batch_id',batch.id).eq('section','history');
            } else q=db.from('gp_glassquest_records').select('source_hash,source_row,source_file,source_kind,activity,record_date,account,customer,doc,amount,balance,identity_basis,detail');
            q=filter(q,mode,term,published);
            q=published?q.order('doc_date',{ascending:false,nullsFirst:false}).order('id'):q.order('record_date',{ascending:false,nullsFirst:false}).order('source_hash').order('source_row');
            const {data,error}=await q.range(page*pageSize,(page+1)*pageSize);
            if(version!==ticket||!section.isConnected)return;
            if(error)throw error;
            const rows=data.slice(0,pageSize);
            for(const row of rows)list.append(result(row,published));
            page++;status.textContent=list.childElementCount?list.childElementCount+' records shown'+(published?' · batch dated '+batch.as_of:''):'No matching records.';
            more.hidden=data.length<=pageSize;
          } catch(e){
            if(version!==ticket)return;
            status.textContent=!published && ['PGRST205','42P01'].includes(e.code)?'The worksheet archive is awaiting installation. Published invoice history appears below.':'Unable to load these records. Retry to check this source.';
            more.hidden=false;more.textContent='Retry';
          } finally {more.disabled=false;}
        }
        more.onclick=()=>{more.textContent='Show more';load();};load();
      }
    }
    if(term)run();
  }
  return {mount,numbers};
})();
