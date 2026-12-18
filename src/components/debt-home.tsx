'use client';
import {useState,useEffect} from 'react';
import {type DebtsModuleProps} from './debts-module';
import {todayBogota} from '@/lib/finance/engine';
import './debt-home.css';

const groups=[
 ['entities','Entidades bancarias','#93e0fc'],
 ['suppliers','Proveedores','#83e3be'],
 ['investors','Inversionistas','#bea7ff'],
 ['recurring','Obligaciones pendientes','#ffca78']
] as const;
type Category=typeof groups[number][0];
export function DebtHome(_props:DebtsModuleProps & {changeLocation:(id:string)=>void;sharedPanel?:React.ReactNode}){
 const [selected,setSelected]=useState<Category|null>(null);
 const select=(key:Category|null)=>{setSelected(key);history.replaceState(null,'',key==='suppliers'?'#deudas/proveedores':'#deudas')};
 useEffect(()=>{const navigate=()=>setSelected(location.hash==='#deudas/proveedores'?'suppliers':null);navigate();window.addEventListener('hashchange',navigate);return()=>window.removeEventListener('hashchange',navigate)},[]);
 const [today,setToday]=useState(todayBogota);
 useEffect(()=>{const refresh=()=>setToday(todayBogota());const id=setInterval(refresh,60000);window.addEventListener('focus',refresh);return ()=>{clearInterval(id);window.removeEventListener('focus',refresh)}},[]);
 const date=today.split('-').reverse().join('/');
 return <>
  <div className="debt-home">
   <header><div><small>TREFILECTRIC · ADMINISTRATIVO</small><h1>Deudas</h1></div><span>Corte al {date}</span></header>
   <nav aria-label="Secciones de Deudas">
    <button type="button" aria-pressed={!selected} onClick={()=>select(null)}>Resumen general</button>
    {groups.map(([key,label])=><button type="button" key={key} aria-pressed={selected===key} onClick={()=>select(key)}>{label}</button>)}
   </nav>
  </div>
 </>;
}
