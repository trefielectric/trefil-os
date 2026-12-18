'use client';
import {useState,useEffect} from 'react';
import {DebtsModule,type DebtsModuleProps} from './debts-module';
import {todayBogota} from '@/lib/finance/engine';
import {debtOverview} from '@/lib/debts/overview';
import './debt-home.css';

const groups=[
 ['entities','Entidades bancarias','#93e0fc'],
 ['suppliers','Proveedores','#83e3be'],
 ['investors','Inversionistas','#bea7ff'],
 ['recurring','Obligaciones pendientes','#ffca78']
] as const;
type Category=typeof groups[number][0];
const number=new Intl.NumberFormat('es-CO');
function money(n:bigint){
 const v=n<0n?-n:n;
 return (n<0n?'−$ ':'$ ')+number.format(v/100n)+(v%100n?','+String(v%100n).padStart(2,'0'):'');
}
export function DebtHome(props:DebtsModuleProps & {changeLocation:(id:string)=>void;sharedPanel?:React.ReactNode}){
 const [selected,setSelected]=useState<Category|null>(null);
 const select=(key:Category|null)=>{setSelected(key);history.replaceState(null,'',key==='suppliers'?'#deudas/proveedores':'#deudas')};
 useEffect(()=>{const navigate=()=>setSelected(location.hash==='#deudas/proveedores'?'suppliers':null);navigate();window.addEventListener('hashchange',navigate);return()=>window.removeEventListener('hashchange',navigate)},[]);
 const [today,setToday]=useState(todayBogota);
 useEffect(()=>{const refresh=()=>setToday(todayBogota());const id=setInterval(refresh,60000);window.addEventListener('focus',refresh);return ()=>{clearInterval(id);window.removeEventListener('focus',refresh)}},[]);
 const locations=props.state.members.find(m=>m.active&&m.id===props.actor.id)?.locationIds??[];
 const scope=(id:string)=>locations.includes(id)&&(props.location==='all'||props.location===id);
 const {balances,dates,total,missing}=debtOverview(props.state,today,scope);
 const date=today.split('-').reverse().join('/');
 return <>
  <div className="debt-home">
   <header><div><small>TREFILECTRIC · ADMINISTRATIVO</small><h1>Deudas</h1></div><span>Corte al {date}</span></header>
   <nav aria-label="Secciones de Deudas">
    <button type="button" aria-pressed={!selected} onClick={()=>select(null)}>Resumen general</button>
    {groups.map(([key,label])=><button type="button" key={key} aria-pressed={selected===key} onClick={()=>select(key)}>{label}</button>)}
   </nav>
   {!selected&&<>
   <section className="dh-totals">
    <div><small>GRAN TOTAL · DEUDA NETA</small><strong>{money(total)}</strong><span>Saldo al {date} · Sin intereses futuros</span></div>
    {['Vencido','Vence hoy','Próximos 7 días'].map((label,i)=><div key={label}><span>{label}</span><b>{money(dates[i])}</b></div>)}
   </section>
   <section className="dh-ledger">
    <header><h2>Saldo neto por categoría</h2><span>Pesos colombianos</span></header>
    <div style={{overflowX:'auto'}}><table><thead><tr><th>Categoría</th><th>Saldo neto</th><th>Participación</th><th aria-label="Abrir"/></tr></thead>
    <tbody>{groups.map(([key,label,color])=><tr key={key} onClick={()=>select(key)}>
     <th scope="row"><button type="button"><i style={{background:color}}/>{label}</button></th>
     <td><b>{money(balances[key])}</b></td><td>{total>0n?(Number(balances[key])*100/Number(total)).toLocaleString('es-CO',{minimumFractionDigits:2,maximumFractionDigits:2})+' %':'—'}</td><td aria-hidden>›</td>
    </tr>)}</tbody><tfoot><tr><th>Gran total</th><td>{money(total)}</td><td>{total>0n?'100 %':'—'}</td><td/></tr></tfoot></table></div>
   </section>
   {missing>0&&<p>{missing} obligaciones con saldo sin cronograma oficial. Sus vencimientos aún no están incluidos.</p>}
   </>}
   <footer><span>Registros locales · Caja compartida e histórico se consultan por separado.</span>
    <select aria-label="Filtrar por sede" value={props.location} onChange={e=>props.changeLocation(e.target.value)}><option value="all">Todas las sedes</option>{props.state.locations.filter(l=>locations.includes(l.id)).map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select></footer>
  </div>
  {selected&&<DebtsModule key={selected} {...props} homeCategory={selected}/>}
  {props.sharedPanel&&<details className="cw-card" style={{marginTop:16}} open={typeof window!=='undefined'&&window.location.hash!=='#deudas/proveedores'&&window.location.hash.startsWith('#deudas/')}><summary style={{cursor:'pointer'}}>Programación y pagos · Caja compartida</summary>{props.sharedPanel}</details>}
 </>;
}