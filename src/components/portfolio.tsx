"use client";
import {useState,useEffect,useRef} from "react";
import {getSupabaseClient} from "@/lib/supabase/client";
import "./portfolio.css";
type R=Record<string,any>;
const tabs=['Resumen general','Entidades bancarias','Proveedores','Inversionistas','Obligaciones pendientes'], cats=['Bancos','Proveedores','Inversionistas','Obligaciones','Nómina','Fondos'], colors=['#166cad','#007d70','#7451ab','#a15509','#b33d61','#526680'],groups=['Gastos locativos','Servicios contratados','Suscripciones','Obligaciones varias','Fondos pendientes'];
const money=(n:number)=>'$ '+Math.round(n).toLocaleString('es-CO'), fmt=(d:string)=>d?.split('-').reverse().join('/')||'Sin fecha',sum=(a:R[],k='amount')=>a.reduce((s,x)=>s+(+x[k]||0),0),iso=(d:Date)=>d.toISOString().slice(0,10), days=(d:string,n:number)=>iso(new Date(Date.parse(d)+86400000*n)),diff=(a:string,b:string)=>(Date.parse(b)-Date.parse(a))/86400000;
function month(d:string,n:number){let x=new Date(d);let day=x.getUTCDate();x.setUTCDate(1);x.setUTCMonth(x.getUTCMonth()+n);let end=new Date(x);end.setUTCMonth(end.getUTCMonth()+1);end.setUTCDate(0);x.setUTCDate(Math.min(day,end.getUTCDate()));return iso(x)}
async function rpc(p:R={}){const c=getSupabaseClient();if(!c)throw Error('Sin conexión');const {error,data}=await c.rpc('trefil_portfolio',{p});if(error)throw Error(error.message);return data}
function loan(x:R){
 const revisions:R[]=x.events.filter((e:R)=>e.op==='revise'),payments:R[]=x.payments;
 let start=x.issued,base=x.due,n=0,t=x.meta,balance=+t.amount,rev=0,credit=sum(payments,'capital'),interest=sum(payments,'interest'),insurance=sum(payments,'insurance'),out:R[]=[];
 for(let i=0;i<600+revisions.length*600&&balance>0;i++){
 let due=month(base,n),cursor=start,accrued=0,principal=+x.meta.amount-sum(payments.filter(p=>p.day<start),'capital');
 const accrue=(end:string)=>{accrued+=Math.min(balance,Math.max(0,principal))*+t.rate/100*diff(cursor,end)/Math.max(1,diff(start,due));cursor=end};
 const events:R[]=[...payments.filter(p=>p.day>=start&&p.day<due).map(p=>({...p,at:p.day})),...revisions.slice(rev).filter(e=>e.date<due).map(e=>({...e,at:e.date}))].sort((a,b)=>a.at.localeCompare(b.at));
 for(const e of events){accrue(e.at);if('meta' in e){rev++;t={...t,...e.meta};n=0;base=e.meta.due||due;due=base}else principal-=+e.capital}
 accrue(due);
 let count=+t.term-n,fee=Math.round(accrued),r=t.rate/100,ins=+t.insurance||0;
 let quota=t.mode==='Cuota fija'?+t.quota:t.mode==='Solo intereses'?fee:Math.round(r?balance*r/(1-(1+r)**-count):balance/count)+ins;
 let cap=count===1?balance:Math.min(balance,Math.max(0,quota-fee-ins));
 let row={key:String(i),due,capital:Math.max(0,cap-credit),interest:Math.max(0,fee-interest),insurance:Math.max(0,ins-insurance),plan:cap,fee,ending:balance-cap,rate:t.rate};
 credit=Math.max(0,credit-cap);interest=Math.max(0,interest-fee);insurance=Math.max(0,insurance-ins);
 balance-=cap;
 if(credit>0){let extra=Math.min(credit,Math.max(0,sum(payments.filter(p=>p.day<=due),'capital')-(+x.meta.amount-balance)));balance-=extra;credit-=extra;row.ending=balance}
 out.push({...row,amount:row.capital+row.interest+row.insurance});
 n++;start=due;
 }
 return out
}
function build(b:R,end:string){
 const records:R[]=b.records.map((r:R)=>({...r,...b.items.find((i:R)=>i.id===r.debt),id:r.id,today:b.today,events:b.events.filter((e:R)=>e.target===r.id)})), rows:R[]=[];
 function add(x:R,c:number,r:R){let move=x.events.filter((e:R)=>e.op==='move'&&e.meta.key===r.key).pop();if(!move&&x.kind==='bill')move=records.find(y=>y.id===x.parent)?.events.filter((e:R)=>e.op==='move'&&e.meta.key===x.due).pop();rows.push({x,c,name:x.meta.name,ref:x.meta.ref,...r,due:move?.meta.due||r.due,original:r.due})}
 for(const x of records){
 if(x.kind==='series'){
 let s=+x.meta.step,stop=x.events.filter((e:R)=>e.op==='stop').pop()?.date||x.meta.until;
 for(let n=0;n<2400;n++){let due=month(x.due,n*s);if(due>end&&!x.events.some((e:R)=>e.op==='move'&&e.meta.key>=due)||stop&&due>stop)break;
 if(!records.some(y=>y.parent===x.id&&y.due===due))add(x,x.meta.group===groups[4]?5:3,{key:due,due,amount:+x.meta.amount||0,missing:!x.meta.amount,ref:x.meta.group});
 if(!s)break}
 }else if(x.debt){
 if(['bank','investor'].includes(x.kind)){x.plan=loan(x);for(const r of x.plan)if(r.amount>0)add(x,x.kind==='bank'?0:2,r)}
 else if(+x.remaining>0){let parent=records.find(y=>y.id===x.parent);add(x,x.kind==='bill'?parent?.meta.group===groups[4]?5:3:1,{key:'0',due:x.due,amount:+x.remaining,ref:x.kind==='bill'?parent?.meta.group:x.document,destination:parent?.meta.destination})}
 }}
 for(const y of b.items)if(!records.some(x=>x.debt===y.id))for(const r of y.terms||[])if(+r.remaining>0)add({...y,debt:y.id,events:[],meta:{name:y.creditor,ref:y.document}},3,{due:r.due,key:String(r.ord),amount:+r.remaining});
 for(const p of b.payroll)rows.push({...p,c:p.dest==='fund'?5:4,name:p.dest==='fund'?'Fondo de empleados':'Nómina aprobada',ref:fmt(p.due)});
 rows.sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999'));return {records,rows}
}
export function PortfolioAlerts({enabled}:{enabled:boolean}){
 const [msg,set]=useState('');
 useEffect(()=>{if(!enabled)return;let live=true,seen='';async function check(){try{const b=await rpc(),p=b.prefs||{ahead:3,hour:8,cadence:1},hour=+new Intl.DateTimeFormat('es-CO',{timeZone:'America/Bogota',hour:'numeric',hourCycle:'h23'}).format(new Date()),end=days(b.today,p.ahead),a=build(b,end).rows.filter(r=>!r.due||r.due<=end),key=b.today+'-'+a.length+'-'+sum(a);
 if(!live)return;if(!a.length){set('');seen=''}else if(hour>=p.hour&&key!==seen&&a.some(r=>!r.due||r.due===b.today||diff(r.due,b.today)%p.cadence===0)){seen=key;set(a.length+' compromisos hasta el '+fmt(end)+' · '+money(sum(a))+(a.some(x=>x.missing)?' + valores por definir':''))}}catch{}}
 check();let timer=setInterval(check,120000);return()=>{live=false;clearInterval(timer)}},[enabled]);
 return enabled&&msg?<aside className="pfToast"><a href="#agenda" onClick={()=>set('')}>{msg} →</a><button onClick={()=>set('')}>×</button></aside>:null
}
function field(name:string,label:string,type:any='text',v:any='',min:any=undefined,max:any=undefined,step:any=1){return <label key={name}>{label}{Array.isArray(type)?<select name={name} defaultValue={v}>{type.map((s:string)=><option key={s}>{s}</option>)}</select>:<input name={name} type={type} defaultValue={v} required={!label.includes('opcional')} min={min} max={max} step={step}/>}</label>}
function conditions(m:R={},rev=false){return <>{field('rate','Interés mensual (%)','number',m.rate??'',0,100,'any')}{field('term','Plazo (meses)','number',m.term,1,600)}{field('mode','Amortización',['Solo intereses','Cuota fija','Cuota calculada'],m.mode)}{field('quota','Cuota fija con seguro (opcional)','number',m.quota,1)}{field('insurance','Seguro mensual','number',m.insurance||0,0)}{!rev&&field('firstDue','Primer vencimiento','date')}</>}
export function InvestorFields({initial=false}:{initial?:boolean}){const [yes,toggle]=useState(initial);return <><label><input name="investor" type="checkbox" checked={yes} onChange={e=>toggle(e.target.checked)}/> Nuevo préstamo de inversionista</label>{yes&&<><b>Indica el nombre completo del inversionista en Tercero.</b>{field('agreement','Número del contrato')}{field('identity','Tipo y número de documento')}{field('signed','Fecha de firma','date')}{conditions()}</>}</>}

function grid(head:string,rows:any[][]){return <div className="scroll"><table><thead><tr>{head.split('|').map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i}>{r.map((x,j)=><td key={j}>{x}</td>)}</tr>)}</tbody></table>{!rows.length&&<p>Sin registros para esta selección.</p>}</div>}
export function Portfolio({agenda,guest}:{agenda:boolean,guest:boolean}){
 const [b,B]=useState<R>(),[tab,T]=useState(0),[selected,S]=useState(''),[period,M]=useState(''),[day,D]=useState(''),[cat,C]=useState(-1),[dialog,F]=useState<R>(),[error,E]=useState(''),[busy,W]=useState(false),[catalog,K]=useState<R[]>([]),[range,A]=useState('Mes'),[query,Q]=useState('');
 const lock=useRef(false);
 async function refresh(){try{let data=await rpc();B(data);M(m=>m||data.today.slice(0,7))}catch(e:any){E(e.message)}}
 useEffect(()=>{if(guest)return;refresh();window.addEventListener('focus',refresh);window.addEventListener('bogota-day',refresh);return()=>{window.removeEventListener('focus',refresh);window.removeEventListener('bogota-day',refresh)}},[guest]);
 useEffect(()=>{function route(){let h=location.hash.split('/');T(Math.max(0,['','bancos','proveedores','inversionistas','pendientes'].indexOf(h[1])));S(h[2]||'');D('');C(-1);Q('');A('Mes')}route();window.addEventListener('hashchange',route);return()=>window.removeEventListener('hashchange',route)},[agenda]);
 if(guest||!b||!period)return <div className="pf">{guest?'Inicia sesión para consultar la información compartida.':error||'Consultando saldos…'}</div>;
 const today=b.today,first=period+'-01',end=days(month(first,1),-1),{records,rows}=build(b,end>days(today,90)?end:days(today,90)),write=b.write,
 go=(i:number,id='')=>{location.hash='deudas/'+['','bancos','proveedores','inversionistas','pendientes'][i]+'/'+id;T(i);S(id);Q('')},
 list=(kind:string)=>records.filter(x=>x.kind===kind),vendors=list('vendor'),selectedRow=records.find(x=>x.id===selected),loans=list(tab===1?'bank':'investor'),banks=['Davivienda','Bancolombia',...list('bankname').map(x=>x.meta.name)],
 filter=(r:R)=>(cat<0||r.c===cat)&&[r.name,r.ref].join(' ').toLowerCase().includes(query.toLowerCase()),filtered=rows.filter(filter),monthRows=filtered.filter(r=>r.due>=first&&r.due<=end),
 overdue=filtered.filter(r=>r.due&&r.due<today),now=filtered.filter(r=>r.due===today),next=filtered.filter(r=>r.due>today&&r.due<=days(today,7)),cut=filtered.filter(r=>r.due&&r.due<=end),
 ranges:R={'Mes':monthRows,'Vencido':overdue,'Hoy':now,'Próximos 7 días':next,'Hasta fin de mes':cut,'Sin fecha':filtered.filter(x=>!x.due)},
 open=(title:string,params:R,fields:any)=>{E('');F({title,params,fields})},
 amount=field('amount','Valor (COP)','number','',1),date=field('date','Fecha','date',today,undefined,today),due=field('due','Vencimiento','date',today),ref=field('ref','Documento / referencia'),
 changeMonth=(m:string)=>{if(m){M(m);D('');A('Mes')}},
 monthSelect=<div className="bar"><button onClick={()=>changeMonth(month(first,-1).slice(0,7))}>‹</button><input type="month" value={period} onChange={e=>changeMonth(e.target.value)}/><button onClick={()=>changeMonth(month(first,1).slice(0,7))}>›</button><button onClick={()=>changeMonth(today.slice(0,7))}>Hoy</button></div>;
 async function save(p:R){if(lock.current)return;lock.current=true;W(true);E('');
 try{
 if(p.until&&p.until<p.due)throw Error('Verifica el último vencimiento.');
 if(p.mode==='Cuota fija'&&!+p.quota)throw Error('Indica la cuota pactada.');
 if(+p.stock>0){const z=catalog[+p.stock-1];p.item=z.item;p.warehouse=z.warehouse}
 if(p.op==='file'){let s=await rpc({op:'file',id:p.id}),a=document.createElement('a');a.download=p.filename;a.href='data:application/octet-stream;base64,'+s.replace(/\s/g,'');a.click();return}
 if(p.file){let file=p.file;if(file.size>8000000)throw Error('Máximo 8 MB');p.filename=file.name;delete p.file;p.data=await new Promise((resolve,reject)=>{let reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file)})}
 let res=await rpc(p);F(undefined);await refresh();if(p.toCash)location.hash='caja/deuda/'+res.debt+'/'+p.amount+'/0/0'
 }catch(e:any){E(e.message)}finally{W(false);lock.current=false}}
 function pay(r:R){if(!r.x){location.hash='nomina/liquidar';return}
 if(r.x.kind==='series'){open(r.missing?'Definir valor del período':'Preparar pago en Caja',{op:'create',kind:'bill',parent:r.x.id,due:r.original,amount:r.amount,toCash:!r.missing},<><b>{r.name} · {fmt(r.original)}</b>{r.missing?amount:money(r.amount)}<p>{r.x.meta.destination}</p></>);return}
 location.hash=['caja','deuda',r.x.debt,r.capital??r.amount,r.interest||0,r.insurance||0].join('/')}
 function agendaList(a:R[]){return grid('Vence|Categoría|Compromiso|Pendiente|Acciones',a.map(r=>[<strong style={{color:r.due<today?'#b32d40':r.due===today?'#9b5900':''}}>{fmt(r.due)}</strong>,<b style={{color:colors[r.c]}}>{cats[r.c]}</b>,<>{r.name}<small>{r.ref} {r.destination||r.x?.meta.destination}</small>{r.interest!=null&&<small>Capital {money(r.capital)} · Interés {money(r.interest)} · Seguro {money(r.insurance)}</small>}</>,r.missing?'Por definir':money(r.amount),<div className="bar">{(!r.x||r.missing&&write||b?.pay)&&<button onClick={()=>pay(r)}>{!r.x?'Ver nómina':r.missing?'Ingresar valor':'Ir a Caja'}</button>}{write&&r.x?.editable&&<button onClick={()=>open('Reprogramar · '+r.name,{op:'move',id:r.x.id,key:r.key},field('due','Nueva fecha','date',r.due,today))}>Reprogramar</button>}</div>]))}
 const cards=<div className="metrics">{Object.keys(ranges).filter(k=>k!=='Sin fecha'||ranges[k].length).map(k=><button key={k} className={range===k&&!day?'active':''} onClick={()=>{A(k);D('')}}>{k} · {ranges[k].length}<strong>{money(sum(ranges[k]))}</strong></button>)}</div>;
 function docs(x:R){return <><div className="bar"><h3>Soportes</h3>{write&&x.editable&&<button onClick={()=>open('Adjuntar soporte',{op:'doc',id:x.id},<>{field('type','Tipo',x.kind==='bank'?['Extracto','Tabla de amortización','Acuerdo']:['Contrato firmado','Otrosí','Comprobante'])}{field('period','Mes','month',period)}{field('balance','Saldo de capital en extracto (opcional)','number','',0)}<label>PDF, Excel o imagen · 8 MB<input name="file" type="file" required accept=".pdf,.xlsx,.xls,.jpg,.png,.jpeg"/></label></>)}>+ Adjuntar</button>}</div>{grid('Mes|Tipo|Archivo|Diferencia frente al capital al cierre',x.events.filter((e:R)=>e.op==='doc').map(({id,meta:m}:R)=>[m.period,m.type,<button onClick={()=>save({op:'file',id,filename:m.filename})}>{m.filename}</button>,m.balance!=null?money(+m.balance-x.meta.amount+sum(x.payments.filter((p:R)=>p.day.slice(0,7)<=m.period),'capital')):'—']))}</>}
 function detail(x:R){let m=x.meta,revs=x.events.filter((e:R)=>e.op==='revise'),latest=revs.at(-1)?.meta||m;
 return <section key={x.id}><div className="bar"><h2>{m.name} · {m.ref}</h2><button onClick={()=>window.print()}>Imprimir ficha</button>{write&&x.editable&&+x.remaining>0&&<button onClick={()=>open('Renegociar / refinanciar',{op:'revise',id:x.id},<>{field('date','Vigencia','date',today,x.issued,today)}{field('reason','Acuerdo y motivo')}{conditions(latest,true)}</>)}>Renegociar</button>}</div>
 <p>{m.owner||m.identity} · {m.signed?'Firma '+fmt(m.signed):'Desembolso '+fmt(x.issued)} · Inicial {money(m.amount)} · Primer vencimiento {fmt(x.due)} · Capital pendiente <b>{money(x.remaining)}</b></p>
 {grid('Vigencia|Condiciones|Tasa MV|Meses|Modalidad|Cuota|Seguro',[{date:x.issued,meta:m},...revs].map(({date,meta:t})=>[fmt(date),t.reason||'Original',t.rate+' %',t.term,t.mode,t.quota?money(t.quota):'—',money(t.insurance)]))}
 <h3>Pagos registrados en Caja</h3>{grid('Fecha|Capital|Interés|Seguro|Otros|Total',x.payments.map((p:R)=>[fmt(p.day),money(p.capital),money(p.interest),money(p.insurance),money(+p.other + +p.fees),money(p.total)]))}
 <h3>Amortización proyectada · mes vencido</h3>{grid('Fecha base|Tasa MV|Capital|Interés|Saldo proyectado|Por pagar',x.plan.map((p:R)=>[fmt(p.due),p.rate+' %',money(p.plan),money(p.fee),money(p.ending),money(p.amount)]))}
 {docs(x)}<h3>Agenda de pagos</h3>{agendaList(rows.filter(r=>r.x===x))}</section>}
 function purchase(id:string){rpc({op:'catalog'}).catch(()=>[]).then((items:R[])=>{K(items);open('Registrar compra',{op:'create',kind:'supplier',parent:id},<>{date}{due}{ref}{field('description','Descripción')}{field('qty','Cantidad','number','',0.001,undefined,0.001)}{field('price','Valor unitario','number','',0.01,undefined,0.01)}<label>Ingreso a Inventarios<select required name="stock" defaultValue=""><option disabled value="">Selecciona destino</option><option value="0">Sin inventario · servicio</option>{items.map((i,j)=><option key={j} value={j+1}>{i.label}</option>)}</select></label>{!items.length&&<p>Sin artículos habilitados. Revisa catálogo y permisos antes de comprar bienes.</p>}</> as any)})}

 const ledger=(v:R)=>{let items=records.filter(x=>x.debt&&(x.parent===v.id||x===v)),moves:R[]=[];
 for(let x of items){
 moves.push({date:x.issued,x,desc:x.meta.description||'Saldo inicial',buy:x===v?0:+x.meta.amount,delta:+x.meta.amount});
 for(let p of x.payments)moves.push({date:p.day,x,desc:'Abono · Caja',pay:+p.capital,delta:-p.capital});
 for(let e of x.events)if(e.op==='offset')moves.push({date:e.date,x,desc:e.meta.type+' · '+e.meta.ref,offset:+e.meta.amount,delta:-e.meta.amount})}
 let current=moves.filter(r=>r.date>=first&&r.date<=end&&!(r.x===v&&r.delta>0)).sort((a,b)=>a.date.localeCompare(b.date)),total=sum(moves.filter(r=>r.date<=end),'delta'),prior=total-sum(current,'delta');
 return {items,current,total,prior}}
 function vendorsPage(){let closed=b?.closed>=first,v=vendors.find(x=>x.id===selected),a=vendors.map(x=>({...ledger(x),x})),l=v&&ledger(v),balance=l?.prior||0;
 return <><section><div className="bar"><h2>Proveedores · {closed?'Cerrado':'Abierto'}</h2>{monthSelect}{write&&<button className="on" onClick={()=>open('Nuevo proveedor',{op:'create',kind:'vendor'},<>{field('name','Razón social')}{field('nit','NIT / documento')}{date}{field('opening','Saldo inicial','number',0,0)}{due}</>)}>+ Proveedor</button>}{write&&b?.boss&&!closed&&end<=today&&<button onClick={()=>open('Cerrar proveedores',{op:'close',date:first},<p>Se bloquearán compras, abonos y cruces hasta el {fmt(end)}. El saldo pasa al siguiente mes.</p>)}>Cerrar mes</button>}</div>
 {grid('Proveedor|Anterior / inicial|Compras|Abonos|Cruces|Saldo final',[...a.map(z=>[<button onClick={()=>go(2,z.x.id)}>{z.x.meta.name}</button>,money(z.prior),...['buy','pay','offset'].map(k=>money(sum(z.current,k))),money(z.total)]),['Total',money(sum(a,'prior')),...['buy','pay','offset'].map(k=>money(sum(a.flatMap(z=>z.current),k))),money(sum(a,'total'))]])}</section>
 {v&&l&&<section><div className="bar"><h2>{v.meta.name} · {v.meta.nit}</h2>{write&&!closed&&<button className="on" onClick={()=>purchase(v.id)}>+ Compra</button>}</div>
 <p>Acumulado anterior e inicial {money(balance)}</p>
 {grid('Fecha|Documento|Detalle|Cantidad|V. unitario|Movimiento|Saldo',l.current.map(r=>[fmt(r.date),r.x.document,r.desc,r.buy?r.x.meta.qty+' '+(r.x.meta.unit||''):'—',r.buy?money(r.x.meta.price):'—',money(r.delta),money(balance+=r.delta)]))}
 <h3>Compras por producto</h3>{grid('Producto / unidad|Cantidad|Total',Array.from(new Set(l.current.filter(r=>r.buy).map(r=>(r.x.meta.product||r.desc)+' / '+(r.x.meta.unit||'und')))).map(k=>{let z=l.current.filter(r=>r.buy&&(r.x.meta.product||r.desc)+' / '+(r.x.meta.unit||'und')===k);return [k,sum(z.map(r=>r.x.meta),'qty'),money(sum(z,'buy'))]}))}
 <h3>Documentos pendientes a hoy</h3>{agendaList(rows.filter(r=>l.items.includes(r.x)))}
 {write&&!closed&&l.items.filter(x=>x.remaining>0&&x.editable).map(x=><button key={x.id} onClick={()=>open('Cruce sin movimiento de caja',{op:'offset',id:x.id},<>{field('type','Concepto',['Chatarra','Devolución','Nota crédito'])}{ref}{date}{amount}</>)}>Cruce · {x.document}</button>)}</section>}</>}
 let totals=cats.map((_,i)=>i<3?sum(records.filter(x=>x.debt&&(i===0?x.kind==='bank':i===1?['vendor','supplier'].includes(x.kind):x.kind==='investor')),'remaining'):sum(cut.filter(r=>r.c===i))),net=totals.reduce((a,b)=>a+b,0),visible=day?filtered.filter(r=>r.due===day):ranges[range],offset=(new Date(first).getUTCDay()+6)%7;
 return <div className="pf">
 <div className="mast"><small>TREFILECTRIC · ADMINISTRATIVO</small><div className="bar"><h1>{agenda?'Agenda financiera':'Deudas'}</h1><span>Corte al {fmt(today)}</span></div>
 {!agenda&&<div className="bar">{tabs.map((s,i)=><button key={s} className={tab===i?'on':''} onClick={()=>go(i)}>{s}</button>)}</div>}</div>
 {error&&!dialog&&<p role="alert">{error}</p>}
 {agenda?<><section><div className="bar"><h2>{new Date(first).toLocaleDateString('es-CO',{month:'long',year:'numeric',timeZone:'UTC'})}</h2>{monthSelect}<button onClick={()=>open('Alertas recurrentes · hora de Colombia',{op:'alerts'},<>{field('ahead','Días de anticipación','number',b.prefs?.ahead??3,0,90)}{field('hour','Desde la hora (0–23)','number',b.prefs?.hour??8,0,23)}{field('cadence','Repetir cada (días)','number',b.prefs?.cadence??1,1,7)}<p>En Trefil OS mientras la sesión esté abierta y quede saldo.</p></>)}>Alertas</button><button onClick={()=>go(4)}>+ Obligación</button></div>
 <div className="bar"><button className={cat===-1?'on':''} onClick={()=>C(-1)}>Todas</button>{cats.map((s,i)=><button key={s} style={{borderBottom:'3px solid '+colors[i]}} className={cat===i?'on':''} onClick={()=>C(i)}>{s}</button>)}<input placeholder="Buscar compromiso" value={query} onChange={e=>Q(e.target.value)}/></div>
 <div className="scroll"><div className="calendar">{'Lun Mar Mié Jue Vie Sáb Dom'.split(' ').map(s=><b key={s}>{s}</b>)}{Array.from({length:offset},(_,i)=><i key={'p'+i}/>)}{Array.from({length:+end.slice(-2)},(_,i)=>{let d=days(first,i),a=monthRows.filter(r=>r.due===d);return <button key={d} className={day===d?'active':today===d?'today':''} onClick={()=>D(day===d?'':d)}>{i+1}{today===d?' · Hoy':''}{!!a.length&&<><strong>{money(sum(a))}</strong>{cats.map((s,j)=>a.some(r=>r.c===j)&&<small key={s} style={{color:colors[j]}}>● {s}</small>)}{a.some(r=>r.missing)&&<small>Por definir</small>}</>}</button>})}</div></div></section></>:tab===0?<section><div className="bar"><h2>Deuda neta · {money(net)}</h2><button className="on" onClick={()=>location.hash='agenda'}>Agenda financiera →</button></div><p>Capital actual sin intereses futuros y obligaciones hasta el {fmt(end)} · {cut.filter(x=>x.missing).length} por definir</p>{grid('Categoría|Saldo neto|Participación|Vencido|Hoy|Próximos 7 días',cats.map((s,i)=>[<button style={{color:colors[i]}} onClick={()=>go(Math.min(4,i+1))}>{s} ›</button>,money(totals[i]),(net?100*totals[i]/net:0).toFixed(2)+' %',...[overdue,now,next].map(a=>money(sum(a.filter(r=>r.c===i))))]))}</section>:tab===2?vendorsPage():tab===4?<section><div className="bar"><h2>Obligaciones pendientes</h2>{monthSelect}{write&&<button className="on" onClick={()=>open('Nueva obligación',{op:'create',kind:'series'},<>{field('name','Beneficiario / concepto')}{field('group','Categoría',groups)}{field('destination','Dónde y cómo se paga')}{due}{field('step','Cada cuántos meses (0 = una vez)',['0','1','2','3','6','12'])}{field('amount','Valor fijo (opcional, vacío si varía)','number','',1)}{field('until','Finaliza (opcional)','date')}</>)}>+ Obligación</button>}<button onClick={()=>location.hash='agenda'}>Agenda financiera →</button></div>
 {grid('Concepto|Grupo|Destino|Frecuencia|Valor|Fin',list('series').map(x=>[x.meta.name,x.meta.group,x.meta.destination,+x.meta.step?'Cada '+x.meta.step+' mes(es)':'Única',x.meta.amount?money(x.meta.amount):'Variable',x.events.filter((e:R)=>e.op==='stop').pop()?.date||x.meta.until||(write&&x.editable?<button onClick={()=>open('Finalizar recurrencia',{op:'stop',id:x.id},field('date','Último día','date',today,today))}>Finalizar</button>:'—')]))}
 <h3>Hasta {fmt(end)} · incluye Nómina y fondos pendientes</h3>{agendaList(cut.filter(r=>r.c>=3))}</section>:<><section><div className="bar"><h2>{tabs[tab]}</h2>{write&&(tab===1?<><button onClick={()=>open('Nueva entidad',{op:'create',kind:'bankname'},field('name','Entidad'))}>+ Entidad</button><button className="on" onClick={()=>open('Nuevo crédito',{op:'create',kind:'bank'},<>{field('name','Entidad',banks)}{field('owner','Titular · persona o empresa y documento')}{ref}{date}{amount}{conditions()}</>)}>+ Crédito</button></>:<button className="on" onClick={()=>location.hash='caja/inversion'}>+ Inversionista desde Caja</button>)}<button onClick={()=>location.hash='agenda'}>Agenda financiera →</button></div>
 {grid('Nombre|Documento|Inicial|Capital actual|Próximo pago',loans.map(x=>[<button onClick={()=>go(tab,x.id)}>{x.meta.name} ›</button>,x.document,money(x.meta.amount),money(x.remaining),fmt(rows.find(r=>r.x===x)?.due)]))}</section>{selectedRow?.plan&&detail(selectedRow)}</>}
 {(agenda||tab===0)&&<section>{cards}<div className="bar"><h2>{day?fmt(day):range} · {money(sum(visible))}</h2>{day&&<button onClick={()=>D('')}>Ver todos</button>}</div>{agendaList(visible)}</section>}
 {dialog&&<div className="veil"><form key={dialog.title} onSubmit={e=>{e.preventDefault();let data=Object.fromEntries(Array.from(new FormData(e.currentTarget)).filter(([,v])=>v!==''));if(data.firstDue)data.due=data.firstDue;save({...dialog.params,...data})}}><h2>{dialog.title}</h2>{dialog.fields}{error&&<p role="alert">{error}</p>}<div className="bar"><button type="button" disabled={busy} onClick={()=>{F(undefined);E('')}}>Cancelar</button><button className="on" disabled={busy}>{busy?'Guardando…':'Confirmar'}</button></div></form></div>}
 </div>}
