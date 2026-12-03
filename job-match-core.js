/* Shared parsing and review rules for job evidence. */
(function(root,factory){
 const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.GPJobMatch=api;
})(globalThis,function(){
 'use strict';
 const clean=x=>String(x??'').trim();
 const norm=x=>clean(x).normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 function numbers(x){
  const set=new Set();for(const run of clean(x).match(/\d{6,}/g)||[])for(let i=0;i<=run.length-6;i++)set.add(run.slice(i,i+6));return set;
 }
 function sequence(a,b){const right=numbers(b);return [...numbers(a)].find(x=>right.has(x))||'';}
 function distance(a,b){
  let prev=Array.from({length:b.length+1},(_,i)=>i),before=prev;
  for(let i=1;i<=a.length;i++){
   const row=[i];for(let j=1;j<=b.length;j++){
    row[j]=Math.min(prev[j]+1,row[j-1]+1,prev[j-1]+Number(a[i-1]!==b[j-1]));
    if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1])row[j]=Math.min(row[j],before[j-2]+1);
   }before=prev;prev=row;
  }return prev[b.length];
 }
 function nameMatch(term,value,closest){
  const a=norm(term),b=norm(value);if(!a||!b)return '';
  if(a===b)return 'Exact name';
  if(b.includes(a))return 'Name contains search';
  if(!closest||a.length<4||a.length>160)return '';
  const words=b.split(' ');return a.split(' ').every(x=>words.some(y=>{
   const limit=x.length>=7?2:x.length>=4?1:0;
   return Math.abs(x.length-y.length)<=limit&&distance(x,y)<=limit;
  }))?'Similar spelling':'';
 }
 function numeric(value,label){
  const raw=clean(value);if(!raw)return null;
  const s=raw.replace(/^\((.+)\)$/,'-$1');
  if(!/^-?\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s))throw Error('Unreadable '+label+' “'+raw+'”.');
  const n=Number(s.replace(/[$,]/g,''));if(!Number.isFinite(n))throw Error('Invalid '+label);return n;
 }
 function day(value){
  const s=clean(value),usa=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const iso=usa?[usa[3],usa[1].padStart(2,'0'),usa[2].padStart(2,'0')].join('-'):s;
  if(/^\d{5}$/.test(s))return new Date(Date.UTC(1899,11,30)+Number(s)*86400000).toISOString().slice(0,10);
  const d=new Date(iso+'T12:00:00Z');return /^\d{4}-\d{2}-\d{2}$/.test(iso)&&Number.isFinite(+d)&&d.toISOString().startsWith(iso)?iso:null;
 }
 function parse(rows,kind){
  const keys=kind==='order'?['order','order number','wo','work order']:kind==='quote'?['quote','quote number']:['inv','invoice','invoice number','inv number','inv no','invoice no','num'];
  const start=rows.slice(0,40).findIndex(row=>row.some(h=>keys.includes(norm(h)))&&row.some(h=>['customer','customer name','customer full name','name'].includes(norm(h))));
  if(start<0)throw Error('Document number and customer headings are missing. Check the report type or export Invoice Detail with column headings.');
  const head=rows[start].map(norm),map=new Map();let skipped=0;
  for(const [i,row] of rows.slice(start+1).entries()){
   const get=(...names)=>{for(const k of names){const v=clean(row[head.indexOf(k)]);if(v)return v;}return '';};
   const doc=get(...keys),customer=get('customer','customer name','customer full name','name');
   const type=norm(get('tran type','transaction type'));
   if(kind!=='quote'&&kind!=='order'&&type&&type!=='invoice'&&type!=='i'){
    if(['credit','credit memo','payment','journal entry','deposit'].includes(type)){skipped++;continue;}
    throw Error('Unknown transaction type on row '+(start+i+2)+': '+type);
   }
   if(!doc&&!customer&&!get('total','amount','part','desc'))continue;
   if(!doc&&row.some(v=>/^total(?:\s|$)/i.test(clean(v))))continue;
   const date=day(get(kind==='quote'?'quote date':kind==='order'?'order date':'invoice date','date','transaction date','convert date','sold date'));
   if(!doc||!customer||!date)throw Error('Check the document number, customer and date on row '+(start+i+2)+'.');
   const total=numeric(get('total','amount','invoice total','total amount'),'document total'),store=get('store number','store','store full name');
   const reference=kind==='quote'?get('inv','invoice number'):get('quote','quote number','quote no');
   const key=JSON.stringify([store,doc,norm(customer),date]);
   if(!map.has(key))map.set(key,{doc,customer,day:date,total,store,reference,parts:[]});
   const d=map.get(key);
   if(d.total!==total||d.reference!==reference)throw Error('Conflicting totals or references on '+doc+'.');
   const part=get('part','part number','sku','item code','item number'),desc=get('desc','description','part description','item','product service'),dimension=get('dimension');
   if(part||desc)d.parts.push({part,desc,dimension,qty:numeric(get('qty','quantity'),'quantity'),total:numeric(get('part total','line total'),'line amount')});
  }
  if(!map.size)throw Error('No documents were found in this file.');
  return {docs:[...map.values()],skipped};
 }
 function compareLines(left,right){
  const group=rows=>{
   const m=new Map();
   for(const p of rows||[]){
    const code=norm(p.part),desc=norm(p.desc),dim=norm(p.dimension);if(!code&&!desc)continue;
    const k=JSON.stringify([code,code?'':desc,dim]);
    const v=m.get(k)||{code,desc,dim,label:[p.part,p.desc,p.dimension].filter(Boolean).join(' · '),qty:0,amount:0};
    v.qty=v.qty==null||p.qty==null?null:v.qty+Number(p.qty);
    v.amount=v.amount==null||p.total==null?null:v.amount+Number(p.total);m.set(k,v);
   }
   return m;
  };
  const a=group(left),b=group(right),pairs=[],lines=[];
  for(const [k,x] of a){if(b.has(k)){pairs.push([x,b.get(k)]);a.delete(k);b.delete(k);}}
  const compatible=(x,y)=>(!x.dim||!y.dim||x.dim===y.dim)&&
   (x.code&&y.code?x.code===y.code:x.desc&&x.desc===y.desc);
  for(const [k,x] of a){
   const candidates=[...b].filter(([,y])=>compatible(x,y));
   if(candidates.length!==1)continue;
   const [id,y]=candidates[0];
   if([...a.values()].filter(other=>compatible(other,y)).length!==1)continue;
   pairs.push([x,y]);a.delete(k);b.delete(id);
  }
  for(const x of a.values())pairs.push([x,null]);for(const y of b.values())pairs.push([null,y]);
  for(const [x,y] of pairs){let result;
   if(!x)result='Invoice only';else if(!y)result='Quote only';
   else if(x.qty==null||y.qty==null)result='Item matches · quantity unavailable';
   else if(Math.abs(x.qty-y.qty)>0.00001)result='Quantity differs';
   else if(x.amount==null||y.amount==null)result='Item and quantity match · amount unavailable';
   else result=Math.round(x.amount*100)===Math.round(y.amount*100)?'Item, quantity and amount match':'Line amount differs';
   if(x&&y&&x.dim!==y.dim)result+=' · dimension unavailable on one document';
   lines.push({label:(x||y).label,x,y,result,shared:!!(x&&y)});
  }return lines;
 }
 return {norm,day,sequence,nameMatch,compareLines,parse};
});
