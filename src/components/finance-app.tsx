'use client';
import {PlantWorkspace} from './plant-workspace';
import '../app/plant.css';
import { monthlyPayables } from '@/lib/debts/monthly-payables';
import { getDebtCalendar } from '@/lib/debts/engine';
import { JornadaPermissions, PublicWorkspace } from "@/lib/jornada-permissions";
import { PayrollWorkspace } from "./payroll-workspace";

import { type ReactNode, useContext, useCallback, useEffect, useRef, useState } from 'react';
import { Package, LayoutDashboard, ArrowRightLeft, Wallet, Landmark, CheckCheck, ShieldCheck, Bell, Activity, Settings, Search, ChevronDown, ChevronRight, Plus, Download, ArrowUpRight, ArrowDownLeft, ArrowRight, Building2, Menu, X, HardDrive, Check, LockKeyhole, Users, ShoppingCart, Code2, CalendarClock, FileBarChart, Archive, Receipt } from 'lucide-react';
import { createEmptyState, formatCOP, getAccountBalance, deriveAlerts, toCents, fromCents } from '@/lib/finance';
import type { State, Actor, Transaction } from '@/lib/finance';
import { HISTORICAL_CASH_MONTHS, loadHistoricalCash, type HistoricalCashSnapshot } from '@/lib/historical-cash';
import { LOCAL_STORAGE_KEY, LOCAL_WRITER_LOCK, initializeLocalStateStorage, decodeDemoState, inspectDemoState, holdDemoWriterLease } from '@/lib/demo-state';
import { Badge, Empty, MutationFeedbackContext } from './ui';
import { Brand, MobileBrand } from './brand';
import { TransactionDetail, TransactionsView } from './transaction-view';
import { ReconciliationsView, ApprovalsView, AlertsView, AuditView, SettingsView } from './operations-view';

import { DebtsInventoryIntegrations } from './debts-inventory-integrations';
import { DebtReportsView } from './debts-reports-view';
import { InventoryCatalog } from './inventory-catalog';
import { InventoryCashLinks, InventorySupplierOffsets } from './inventory-integrations-view';
import { InventoryReportsView } from './inventory-reports-view';
import { CashHistory } from './cash-history';
import { loadHistoricalPayments, type HistoricalPayments, type HistoricalPaymentsContext } from '@/lib/historical-payments';
import { HistoricalCashWorkspace, type HistoricalCashView } from './historical-cash-workspace';
import '../app/inventario-central/inventory.css';
import { CashModule, type CashModuleTab } from './cash-module';
import { SalesModule } from './sales-module';
import {Portfolio, PortfolioAlerts} from './portfolio';
import { ReportsModule } from './reports-module';
import { AlegraView } from './alegra-view';
import { PublicTeam } from './public-workspace';
import { WorkforceEmbedded } from './workforce-embedded';
import {PersonalInbox,SharedDebts,useInbox} from './personal-inbox';
import { CompanyWorkspace,sharedViews } from './company-workspace';
import { IntegratedSourcesPanel } from './integrated-sources-panel';
import { type View, type Mutation, type ViewProps, visibleAccounts, periodTotals, cashSeries, obligations, kindLabels, roleLabels, dateLabel, canWrite, WORKSPACE_DATE as DEMO_DATE } from './view-helpers';

const STORAGE_KEY=LOCAL_STORAGE_KEY;
const reportPeriods=Array.from({length:3},(_,offset)=>{
  const date=new Date(Date.UTC(Number(DEMO_DATE.slice(0,4)),Number(DEMO_DATE.slice(5,7))-1-offset,1));
  return {value:date.toISOString().slice(0,7),label:new Intl.DateTimeFormat('es-CO',{month:'long',year:'numeric',timeZone:'UTC'}).format(date)};
});
const navItems = [
  {id:'overview',label:'Resumen general',icon:LayoutDashboard},
  {id:'notifications',label:'Notificaciones',icon:Bell},
  {id:'produccion',label:'Producción',icon:Package},
  {id:'nomina',label:'Nómina',icon:Receipt},
  {id:'accounts',label:'Manejo de caja',icon:Wallet},
  {id:'agenda',label:'Agenda financiera',icon:CalendarClock},
  {id:'inventory',label:'Inventarios',icon:Package},
  {id:'sales',label:'Ventas',icon:ShoppingCart},
  {id:'debts',label:'Deudas',icon:Landmark},
  {id:'reports',label:'Informes',icon:FileBarChart},
  {id:'alegra',label:'Histórico Alegra',icon:Archive},
  {id:'reconciliations',label:'Conciliaciones',icon:CheckCheck},
  {id:'approvals',label:'Aprobaciones',icon:ShieldCheck},
  {id:'alerts',label:'Centro de alertas',icon:Bell},
  {id:'audit',label:'Auditoría',icon:Activity},
  {id:'settings',label:'Configuración',icon:Settings},
  {id:'team',label:'Equipo',icon:Users},
] as const;


type PaymentsResult = { guest: boolean; snapshot: HistoricalPayments | null; error?: string };

type HistoricalCashResult = { snapshot: HistoricalCashSnapshot; error?: never } | { snapshot?: never; error: string };

const viewPermission:Record<View,string> = {
  produccion:'',nomina:'payroll_read',notifications:'',overview:'finance_view',transactions:'finance_view',accounts:'cash_view',agenda:'agenda_view',
  inventory:'inventory_view',sales:'sales_view',debts:'debts_view',reports:'reports_view',
  alegra:'alegra_read',reconciliations:'finance_view',approvals:'finance_approve',alerts:'finance_view',
  audit:'reports_view',settings:'people_manage',team:'',
};
export function FinanceApp() {
  const capabilities=useContext(JornadaPermissions);

  const guest=useContext(PublicWorkspace);
  const uploadsHref=guest?'/cargas/':'/cargas/?ingresar=1';
  const inbox=useInbox(!guest);
  const allowed=(id:View)=>id==="produccion"?!guest:id==="nomina"?!guest:id==="notifications"?!guest:guest||!viewPermission[id]||capabilities.includes(viewPermission[id]);
  const [state,setState]=useState<State|null>(null);
  const current=useRef<State|null>(null);
  const [actorId,setActorId]=useState('');
  const [target,setTarget]=useState('');
  const business=!guest&&(target==='negocios/restaurante'?'Restaurante':target==='negocios/lloradero'?'El Lloradero':'');
  const [opened,setOpened]=useState<Record<string,boolean>>({});
  const [businessTab,setBusinessTab]=useState('Resumen');
  useEffect(()=>{try{const stored=JSON.parse(localStorage.getItem('trefil:nav:v2')||'{}');if(stored&&typeof stored==='object')setOpened(stored)}catch{}},[]);
  const [requestedView,setView]=useState<View>('overview');
  const view=allowed(requestedView)?requestedView:(navItems.find(item=>allowed(item.id)&&item.id!=='alegra')?.id??'team');
  const [localView,setLocalView]=useState<View|null>(null);
  const hasShared=!guest&&sharedViews.some(v=>v===view);
  const shared=hasShared&&localView!==view;
  const historicalView=guest&&(view==='overview'||view==='transactions'||view==='accounts'||view==='reports')?view:null;
  const publicCashDashboard=historicalView!==null&&historicalView!=='accounts';
  const shouldLoadHistoricalCash=historicalView!==null;
  const [historicalCash,setHistoricalCash]=useState<HistoricalCashResult|null>(null);
  const [historicalMonth,setHistoricalMonth]=useState<number>(HISTORICAL_CASH_MONTHS.length);
  const [allHistoricalMovements,setAllHistoricalMovements]=useState(false);
  const historicalRequest=useRef<Promise<HistoricalCashSnapshot>|null>(null);
  const needsHistoricalPayments=false;
  const [historicalPayments,setHistoricalPayments]=useState<PaymentsResult|null>(null);
  const [paymentsMonth,setPaymentsMonth]=useState<number|null>(null);
  const paymentRequest=useRef<{guest:boolean;result:Promise<HistoricalPayments|null>}|null>(null);
  const [cashTab,setCashTab]=useState<CashModuleTab>('operations');
  const [location,setLocation]=useState('all');
  const [period,setPeriod]=useState(DEMO_DATE.slice(0,7));
  const [search,setSearch]=useState('');
  const [toast,setToast]=useState('');
  const [error,setError]=useState('');
  const [actionError,setActionError]=useState('');
  const clearActionError=useCallback(()=>setActionError(''),[]);
  const [profileOpen,setProfileOpen]=useState(false);
  const [sidebarOpen,setSidebarOpen]=useState(false);
  const [detail,setDetail]=useState<Transaction|null>(null);
  const searchRef=useRef<HTMLInputElement>(null);
  const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const canPersist=useRef(false);
  const hasWriterLock=useRef(false);
  const lastSnapshot=useRef<string|null>(null);
  const readOnlyReason=useRef('Esperando el control de escritura del espacio local.');
  useEffect(()=>{
    if(!shouldLoadHistoricalCash||historicalCash)return;
    let active=true;
    historicalRequest.current??=loadHistoricalCash();
    void historicalRequest.current.then(
      snapshot=>{if(active)setHistoricalCash({snapshot});},
      reason=>{if(active)setHistoricalCash({error:reason instanceof Error?reason.message:'No se pudo consultar el histórico de Caja.'});},
    );
    return ()=>{active=false;};
  },[shouldLoadHistoricalCash,historicalCash]);
  useEffect(()=>{
    if(!needsHistoricalPayments || historicalPayments?.guest===guest)return;
    let active=true;
    if(paymentRequest.current?.guest!==guest){
      paymentRequest.current={guest,result:loadHistoricalPayments(guest)};
    }
    void paymentRequest.current.result.then(
      snapshot=>{if(active)setHistoricalPayments({guest,snapshot});},
      reason=>{if(active)setHistoricalPayments({
        guest,snapshot:null,error:reason instanceof Error?reason.message:'No se pudo cargar Control de pagos.',
      });},
    );
    return ()=>{active=false;};
  },[needsHistoricalPayments,guest,historicalPayments]);
  const notify=useCallback((message:string)=>{setToast(message);if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(()=>setToast(''),5500);},[]);
  useEffect(()=>{
    const navigate=()=>{setLocalView(null);const [section,tab]=window.location.hash.slice(1).split('/');setTarget(section+'/'+(tab||''));setBusinessTab('Resumen');if(section==='transactions'){window.history.replaceState(null,'','#caja/movimientos');setView('accounts')}else if(section==='caja'){setView('accounts');if(['operations','accounts','statements','reports'].includes(tab))setCashTab(tab as CashModuleTab);}else if(section==='inventarios'){setView('inventory');}else if(section==='ventas'){setView('sales');}else if(section==='deudas'){setView('debts');}else if(section==='equipo'){setView('team');}else if(navItems.some(item=>item.id===section)){setView(section as View);}};
    navigate();window.addEventListener('hashchange',navigate);return()=>window.removeEventListener('hashchange',navigate);
  },[]);
  useEffect(()=>{
    let disposed=false;
    const show=(snapshot:State,resetActor=false)=>{
      current.current=snapshot;setState(snapshot);
      if(resetActor)setActorId(snapshot.members.find(member=>member.role==='owner'&&member.active)?.id??snapshot.members.find(member=>member.active)?.id??'');
    };
    if(guest){
      const empty=createEmptyState();empty.members[0].name='Visitante de prueba';
      show(empty,true);return;
    }
    const stopWriting=(message:string)=>{hasWriterLock.current=false;canPersist.current=false;readOnlyReason.current=message;setError(message);};
    const readSnapshot=(initialize=false):State=>{
      let snapshot=createEmptyState();canPersist.current=true;
      try{
        if(initialize){
          snapshot=initializeLocalStateStorage(localStorage);
          lastSnapshot.current=localStorage.getItem(STORAGE_KEY);
          return snapshot;
        }
        const raw=localStorage.getItem(STORAGE_KEY);lastSnapshot.current=raw;
        if(raw!==null){
          const checked=decodeDemoState(raw);
          if(checked.ok&&checked.state.organization.id==='local-trefil-electric')snapshot=checked.state;
          else stopWriting((checked.ok?'La copia no pertenece al espacio local.':checked.error)+' La copia original se conservó. Se muestra una vista vacía de solo lectura; revisa la copia antes de registrar operaciones.');
        }
      }catch{stopWriting('No se pudo leer, validar o guardar el espacio local. Esta vista es de solo lectura y conserva la copia anterior. Revisa el almacenamiento antes de registrar operaciones.');}
      return snapshot;
    };
    show(readSnapshot(),true);
    let lockManager:typeof navigator.locks|undefined;
    try{lockManager=navigator.locks;}catch{/* A restricted browser remains read-only. */}
    const lease=holdDemoWriterLease(lockManager,{
      onWriter:()=>{
        if(disposed)return;
        // Re-read only after acquiring the lock, never from a stale boot snapshot.
        const fresh=readSnapshot(true);
        if(!canPersist.current){show(fresh,true);return;}
        // Opening a local page is not an authenticated sign-in or a financial event.
        hasWriterLock.current=true;readOnlyReason.current='';setError('');show(fresh,true);
      },
      onReadOnly:reason=>{
        if(disposed)return;
        hasWriterLock.current=false;
        const message=reason==='busy'?'Otra pestaña controla la escritura. Esta pestaña es de solo lectura y recibe sus cambios. Cierra la pestaña que registra operaciones y recarga esta para tomar el control.':reason==='unsupported'?'Este navegador no ofrece el bloqueo de pestañas requerido. El espacio local es de solo lectura; abre la aplicación en un navegador compatible mediante HTTPS o localhost.':'No se pudo obtener el control de escritura. Esta vista es de solo lectura; cierra otras pestañas y recarga en un navegador compatible.';
        const detail=!canPersist.current&&readOnlyReason.current?readOnlyReason.current+' '+message:message;
        readOnlyReason.current=detail;setError(detail);
      },
    },LOCAL_WRITER_LOCK);
    const onKey=(event:KeyboardEvent)=>{if((event.metaKey||event.ctrlKey)&&event.key==='k'){event.preventDefault();searchRef.current?.focus();}};
    const onStorage=(event:StorageEvent)=>{
      try{if(event.storageArea!==localStorage)return;}catch{stopWriting('El almacenamiento dejó de estar disponible. Esta vista permanece en solo lectura; revisa la configuración del navegador y recarga.');return;}
      if(event.key!==STORAGE_KEY&&event.key!==null)return;
      if(hasWriterLock.current)stopWriting('La copia cambió fuera de la pestaña autorizada. Se detuvieron las escrituras para evitar sobrescribir operaciones. Conserva la copia y recarga después de cerrar otras versiones de la aplicación.');
      if(event.newValue===null){setError('El almacenamiento local cambió o fue eliminado fuera de esta pestaña. Se conserva la vista anterior en solo lectura; revisa la copia antes de recargar.');canPersist.current=false;return;}
      const checked=decodeDemoState(event.newValue);
      if(checked.ok&&checked.state.organization.id==='local-trefil-electric'){lastSnapshot.current=event.newValue;show(checked.state);notify('Datos locales actualizados desde la pestaña que controla la escritura.');}
      else{canPersist.current=false;setError((checked.ok?'La copia no pertenece al espacio local.':checked.error)+' Se conservó la última vista válida y no se sobrescribió la copia. Revisa la copia antes de registrar operaciones.');}
    };
    window.addEventListener('keydown',onKey);window.addEventListener('storage',onStorage);
    return()=>{disposed=true;hasWriterLock.current=false;lease.release();window.removeEventListener('keydown',onKey);window.removeEventListener('storage',onStorage);if(timer.current)clearTimeout(timer.current);};
  },[notify,guest]);
  const mutate:Mutation=(operation,message)=>{
    setActionError('');
    const fail=(message:string)=>{setActionError(message);notify(message);return false;};
    if(guest && current.current){
      try {
        const next=operation(current.current);const checked=inspectDemoState(next);
        if(!checked.ok)return fail(checked.error);
        current.current=next;setState(next);notify(message);return true;
      }catch(reason){return fail(reason instanceof Error?reason.message:'No se pudo completar la prueba.');}
    }
    const writePermissions:Partial<Record<View,string[]>>={
      accounts:['cash_register','cash_close'],agenda:['agenda_manage'],inventory:['inventory_register','inventory_approve'],
      sales:['sales_register','sales_approve'],debts:['debts_register','debts_approve'],approvals:['finance_approve'],
      settings:['people_manage'],reports:['reports_export']
    };
    if(!(writePermissions[view]??['finance_edit','finance_approve']).some(code=>capabilities.includes(code)))return fail('Tu permiso para este módulo es de consulta.');
    if(!current.current)return fail('El espacio local todavía no está listo.');
    if(!hasWriterLock.current||!canPersist.current)return fail(readOnlyReason.current||'El espacio local está en solo lectura. Cierra otras pestañas y recarga para volver a registrar.');
    try{
      if(localStorage.getItem(STORAGE_KEY)!==lastSnapshot.current){
        hasWriterLock.current=false;canPersist.current=false;
        readOnlyReason.current='La copia guardada cambió fuera de esta pestaña. Se bloqueó el registro para conservar todas las operaciones; cierra otras versiones y recarga después de revisar la copia.';
        setError(readOnlyReason.current);return fail(readOnlyReason.current);
      }
      const next=operation(current.current);
      const checked=inspectDemoState(next);
      if(!checked.ok)return fail(checked.error+' La operación no se guardó y la copia anterior permanece intacta.');
      const serialized=JSON.stringify(next);
      try{localStorage.setItem(STORAGE_KEY,serialized);}catch{
        canPersist.current=false;hasWriterLock.current=false;readOnlyReason.current='No se pudo guardar la operación. La copia anterior permanece intacta. Exporta la vista disponible y revisa el almacenamiento antes de volver a registrar.';
        setError(readOnlyReason.current);return fail(readOnlyReason.current);
      }
      lastSnapshot.current=serialized;current.current=next;setState(next);notify(message);return true;
    }catch(e){return fail(e instanceof Error?e.message:'No se pudo completar la operación.');}
  };
  if(!state)return <div className="boot-screen"><Brand/><span className="loading-line"/><p>Preparando tu centro de operaciones…</p></div>;
  const actor:Actor=state.members.find(m=>m.id===actorId&&m.active)??state.members.find(m=>m.active)??{id:'readonly',name:'Sin acceso',role:'auditor'};
  const alerts=deriveAlerts(state,DEMO_DATE);
  const openAlerts=alerts.filter(a=>a.status!=='resolved');
  const pending=state.transactions.filter(t=>t.status==='pending');
  const counts:Partial<Record<View,number>>=shared?{}:{approvals:pending.length,alerts:openAlerts.length};
  const go=(id:View)=>{if(allowed(id))setTarget('');if(id==='transactions'){if(!allowed('accounts'))return;setLocalView(null);setView('accounts');window.location.hash='caja/movimientos';return}if(!allowed(id)){notify('Tu perfil no tiene acceso a este módulo.');return;}setLocalView(null);setView(id);setSearch('');setSidebarOpen(false);window.history.replaceState(null,'',id==='accounts'?'#caja/'+cashTab:id==='inventory'?'#inventarios':id==='sales'?'#ventas':id==='debts'?'#deudas':id==='team'?'#equipo':'#'+id);if(id==='sales')window.dispatchEvent(new HashChangeEvent('hashchange'));};
  counts.notifications=inbox.count;
  const item=(key:View)=>{const opt=navItems.find(n=>n.id===key);if(!opt||!allowed(key))return null;const Icon=opt.icon;const active=!business&&view===key&&!(key==='sales'&&['ventas/externos','ventas/cartera'].includes(target))&&!(key==='produccion'&&target==='produccion/compras');return <button onClick={()=>go(key)} className={'nav-item '+(active?'active':'')} aria-current={active?'page':undefined}><Icon size={18}/><span>{opt.label}</span>{!!counts[key]&&<b>{counts[key]}</b>}</button>};
  const shortcut=(name:string,url:string)=>{
    const Icon=url.startsWith('negocios/')?Building2:url==='ventas/externos'?Users:url==='ventas/cartera'?Wallet:Package;
    return <button type="button" className={'nav-item '+(target===url?'active':'')} aria-current={target===url?'page':undefined} onClick={()=>{setSearch('');setSidebarOpen(false);window.history.replaceState(null,'','#'+url);window.dispatchEvent(new HashChangeEvent('hashchange'))}}><Icon size={17}/><span>{name}</span></button>
  };
  const group=(title:string,items:ReactNode[])=>{
    if(!items.some(Boolean))return null;
    const expanded=opened[title]??['Finanzas','Negocios aparte'].includes(title);
    return <div className="te-group"><button type="button" className="te-toggle" aria-expanded={expanded} onClick={()=>{const next={...opened,[title]:!expanded};setOpened(next);try{localStorage.setItem('trefil:nav:v2',JSON.stringify(next))}catch{}}}>{title}<ChevronDown size={14}/></button>
    {expanded&&<nav aria-label={title}>{items.map((node,i)=>node?<div key={i}>{node}</div>:null)}</nav>}</div>
  };
  const openCash=(tab:CashModuleTab)=>{setTarget('');if(!allowed('accounts'))return;setCashTab(tab);setView('accounts');setSearch('');setSidebarOpen(false);window.history.replaceState(null,'','#caja/'+tab);};
  const props:ViewProps={state,actor,location,mutate,notify};
  const hasAccounts=visibleAccounts(state,location).some(account=>account.active);
  const exportReport=()=>openCash('reports');
  const changeHistoricalMonth=(month:number)=>{
    setAllHistoricalMovements(month===0);
    if(month!==0)setHistoricalMonth(month);
  };
  const retryHistoricalCash=()=>{
    historicalRequest.current=null;
    setHistoricalCash(null);
  };
  const loadedPayments=historicalPayments?.guest===guest?historicalPayments:null;
  const paymentSnapshot=loadedPayments?.snapshot;
  const defaultPaymentMonth=paymentSnapshot?.months.reduce((latest,row)=>
    row.totals.providerCount>0?Math.max(latest,row.month):latest,0)||paymentSnapshot?.months.at(-1)?.month;
  const selectedPaymentMonth=paymentsMonth??defaultPaymentMonth;
  const paymentsContext:HistoricalPaymentsContext|undefined=paymentSnapshot&&selectedPaymentMonth?{
    snapshot:paymentSnapshot,month:selectedPaymentMonth,onMonthChange:setPaymentsMonth,
  }:undefined;
  const retryHistoricalPayments=()=>{
    paymentRequest.current=null;
    setHistoricalPayments(null);
  };
  const historicalWorkspace=historicalView&&<HistoricalCashWorkspace
    view={historicalView}
    month={historicalView==='transactions'&&allHistoricalMovements?0:historicalMonth}
    onMonthChange={changeHistoricalMonth}
    onNavigate={go}
    snapshot={historicalCash?.snapshot}
    error={historicalCash?.error}
    retry={retryHistoricalCash}
  />;
  return <MutationFeedbackContext.Provider value={{message:actionError,clear:clearActionError}}><div className="app-shell">
    {sidebarOpen&&<button className="mobile-overlay" aria-label="Cerrar menú" onClick={()=>setSidebarOpen(false)}/>}
    <aside className={'sidebar '+(sidebarOpen?'sidebar-open':'')}>
      <style>{`
.sidebar .te-logo{flex:none;border-radius:11px;background:white;color:#52667f;padding:9px 6px;text-align:center;margin-bottom:16px}
.te-logo>div{display:flex;justify-content:center;align-items:center;height:61px}
.te-logo i,.te-logo em{display:block;flex:none;background:white url(/brand/trefielectric-logo.jpg) no-repeat}
.te-logo i{width:56px;height:60px;background-position:center -6px;background-size:96px}
.te-logo em{width:128px;height:35px;background-size:143px;background-position:center -106px}
.te-logo small{display:block;margin-top:6px;border-top:1px solid #e7ebf2;padding-top:8px;font-size:10px;letter-spacing:.3px;font-weight:600;color:#52667f}
.sidebar .te-group{flex:none;border-top:1px solid #ffffff19;margin-top:5px;padding-top:4px}
.sidebar .te-toggle{display:flex;align-items:center;justify-content:space-between;cursor:pointer;width:100%;padding:11px 10px;font:inherit;font-size:9px;letter-spacing:1.5px;font-weight:650;text-transform:uppercase;color:#bed2ea;border-radius:7px;background:none;border:0}
.sidebar .te-toggle:hover{background:#ffffff10}
.te-toggle svg{transition:transform .18s}
.te-toggle[aria-expanded=false] svg{transform:rotate(-90deg)}
.cw .cw-actions button.nav-item{width:auto;color:inherit}.cw .cw-actions button.nav-item.active{color:#ffe426}.sidebar .te-group nav{gap:1px}
.sidebar .te-group .nav-item{min-height:36px;padding:8px 10px;font-size:12px}
.sidebar .te-group .nav-item.active{color:#f8e62b;background:#f8e62b12;box-shadow:inset 3px 0 #f8e62b}
.sidebar .sidebar-bottom{padding-top:14px}
`}</style>
      <div className="te-logo"><div role="img" aria-label="TrefiElectric +15 años"><i/><em/></div><small>Trefil OS - Gestión empresarial</small></div>
      <nav aria-label="Navegación principal">{item('overview')}{item('notifications')}{item('reports')}</nav>
      {group('Finanzas',[item('accounts'),item('agenda'),item('debts'),!guest&&allowed('sales')&&shortcut('Cartera','ventas/cartera'),item('reconciliations')])}
      {group('Comercial',[item('sales'),!guest&&allowed('sales')&&shortcut('Vendedores externos','ventas/externos'),item('alegra')])}
      {group('Operación',[item('produccion'),item('inventory'),allowed('produccion')&&shortcut('Compra de material','produccion/compras')])}
      {group('Equipo y nómina',[item('team'),item('nomina'),!guest&&<a className="nav-item" href="/usuario/"><CalendarClock size={17}/><span>Mi jornada</span></a>])}
      {!guest&&group('Negocios aparte',[shortcut('Restaurante','negocios/restaurante'),shortcut('El Lloradero','negocios/lloradero')])}
      {group('Control y gestión',[<a className="nav-item" href="/control-administrativo/"><LockKeyhole size={17}/><span>Control Administrativo</span></a>,item('approvals'),item('alerts'),item('audit')])}
      {group('Sistema',[item('settings'),<a className="nav-item" href={uploadsHref}><Code2 size={17}/><span>Bandeja de cargas</span></a>,<a className="nav-item" href="/desarrolladores/"><Code2 size={17}/><span>Desarrolladores</span></a>])}
      <div className="sidebar-bottom"><div className="phase-card"><span className="phase-icon">↗</span><strong>Hecho para tu operación.</strong><p>Una base financiera.<br/>Todo un ecosistema por delante.</p><button onClick={()=>go('settings')}>Ver hoja de ruta <ArrowUpRight size={14}/></button></div><button className="backup-sidebar" onClick={()=>go('settings')}><HardDrive size={16}/><span>Respaldo sin verificar</span><i/></button><div className="sidebar-divider"/><button className="profile-button" onClick={()=>setProfileOpen(!profileOpen)} aria-expanded={profileOpen}><span className="avatar">TE</span><span><strong>{guest?"Visitante":shared?"Mi cuenta":roleLabels[actor.role]}</strong><small>{guest?"Perfil público":shared?"Sesión institucional":"Perfil local"}</small></span><ChevronDown size={14}/></button></div>
      {profileOpen&&<div className="profile-menu"><a className="text-button" href="/equipo/">{guest?'Equipo':'Mi cuenta y contraseña'}</a><a className="text-button" href="/usuario/">Mi jornada</a>{!guest&&!shared&&<><div className="eyebrow">ESPACIO LOCAL</div><p className="local-profile-note">Este perfil identifica cambios en este navegador. Equipo, Producción y Control Administrativo utilizan tu cuenta institucional.</p></>}<button onClick={()=>{go('settings');setProfileOpen(false);}}><span>Ver configuración</span><Settings size={15}/></button>{!guest&&<a className="text-button" href="/acceso/?ingresar=1"><LockKeyhole size={15}/> Acceso institucional</a>}</div>}

    </aside>
    <div className="main-shell">
      <header className="topbar"><div className="breadcrumbs"><button className="icon-button mobile-menu" aria-label="Abrir menú" onClick={()=>setSidebarOpen(true)}><Menu size={21}/></button><MobileBrand/><strong>{business||navItems.find(i=>i.id===view)?.label}</strong></div><div className="topbar-actions">{!business&&!shared&&!publicCashDashboard&&<><div className="global-search"><Search size={16}/><input ref={searchRef} placeholder="Buscar movimientos…" aria-label="Buscar movimientos" value={search} onChange={e=>{setSearch(e.target.value);go('transactions');}}/><kbd>⌘ K</kbd></div><span className="topbar-separator"/><button className="notification-button icon-button" hidden={!allowed('alerts')} aria-label={'Ver '+(allowed('alerts')?openAlerts.length:0)+' alertas'} onClick={()=>go('alerts')}><Bell size={20}/>{allowed('alerts')&&openAlerts.length>0&&<i/>}</button></>}<span className="avatar avatar-small">TE</span></div></header>
      <main id="main-content" data-module={business?'negocios':view}>
        {business?<><section className="page-heading"><div><div className="eyebrow">NEGOCIOS APARTE</div><h1>{business}</h1></div></section>
        <div className="cw"><nav className="cw-actions" aria-label="Negocios aparte">{shortcut('Restaurante','negocios/restaurante')}{shortcut('El Lloradero','negocios/lloradero')}</nav>
        <nav className="cw-actions" aria-label={business}>{['Resumen','Caja','Ingresos y gastos','Informes'].map(t=><button key={t} aria-current={t===businessTab?'page':undefined} onClick={()=>setBusinessTab(t)}>{t}</button>)}</nav>
        <section className="panel" style={{padding:24}}><h2>{businessTab} · {business}</h2><p>Sección pendiente de configuración. Aquí no se registran movimientos de Trefielectric.</p></section></div></>:<>
        {!shared && view!=='agenda'&&view!=='debts' && <section className="page-heading">
          <div>
            <div className="eyebrow">TREFIELECTRIC · {guest ? 'VISTA PÚBLICA' : 'EMPRESA'}</div>
            <h1>{navItems.find(i=>i.id===view)?.label ?? 'Movimientos de Caja'}</h1>
          </div>
          {view!=='produccion' && view!=='nomina' && view!=='notifications' && (
            <>{!publicCashDashboard&&<div className="heading-buttons">{!['inventory','sales','debts','agenda','reports','alegra','team'].includes(view)&&<button className="button button-secondary" onClick={exportReport}><Download size={16}/><span>Exportar reporte</span></button>}{canWrite(actor)&&!['accounts','inventory','sales','debts','agenda','reports','alegra','team'].includes(view)&&<button className="button button-primary" onClick={()=>openCash(hasAccounts?'operations':'accounts')}><Plus size={18}/>{hasAccounts?'Ir a Caja':'Crear primera cuenta'}</button>}</div>}</>
          )}
        </section>}
        <PortfolioAlerts enabled={!guest&&allowed('debts')&&allowed('agenda')}/>{view==='produccion'?<PlantWorkspace key={target==="produccion/compras"?"compras":"planta"} area="produccion" embedded/>:view==='nomina'?<PayrollWorkspace/>:view==='notifications'?<PersonalInbox {...inbox}/>:shared?<CompanyWorkspace view={view} allowed={allowed} go={go} local={()=>setLocalView(view)}/>:<>
        {hasShared&&<div className="cw"><div className="cw-actions"><button className="primary" onClick={()=>setLocalView(null)}>Volver a los datos de la empresa</button><span>Las operaciones de esta vista se guardan solo en este navegador.</span></div></div>}
        {view!=='agenda'&&view!=='debts'&&<>{guest?(!publicCashDashboard&&<div className="demo-bar"><span><i/> PERFIL PÚBLICO <b>Los cambios de prueba se descartan al salir.</b></span></div>):<div className="demo-bar"><span><i/> ESPACIO LOCAL <b>Las operaciones locales se conservan por separado de los registros compartidos</b></span><button onClick={()=>go('settings')}>Estado de implementación <ArrowRight size={13}/></button></div>}</>}
        {error&&<div className="error-banner" role="alert">{error}<button aria-label="Cerrar aviso de almacenamiento" onClick={()=>setError('')}><X size={16}/></button></div>}
        {view!=='team'&&view!=='agenda'&&view!=='debts'&&!publicCashDashboard&&<div className="context-bar"><div className="context-date"><CalendarIcon/><span>Al <strong>{new Intl.DateTimeFormat('es-CO',{dateStyle:'long',timeZone:'America/Bogota'}).format(new Date(DEMO_DATE+'T12:00:00Z'))}</strong></span><span className="context-dot">·</span><span>COP <span className="muted">/</span> Bogotá</span></div><div className="context-filters"><label><Building2 size={14}/><select aria-label="Filtrar por sede" value={location} onChange={e=>setLocation(e.target.value)}><option value="all">Todas las sedes</option>{state.locations.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select></label>{['overview','transactions'].includes(view)&&<label><select aria-label="Período del reporte" value={period} onChange={e=>setPeriod(e.target.value)}>{reportPeriods.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</select></label>}</div></div>}
        {publicCashDashboard&&historicalWorkspace}
        {!guest&&['overview','transactions'].includes(view)&&allowed('accounts')&&<section className="panel" style={{padding:18,marginBottom:16}}><strong>Histórico de Caja</strong><p>Los indicadores locales no incluyen el histórico de enero a noviembre de 2026.</p><a className="button button-primary" href={uploadsHref+'#caja-historica'}>Ver movimientos y saldos históricos</a></section>}
        {view==='overview'&&!guest&&<><section className="panel cw" style={{padding:18,marginBottom:16}}><h2>Negocios aparte</h2><div className="cw-actions">{shortcut('Restaurante','negocios/restaurante')}{shortcut('El Lloradero','negocios/lloradero')}</div></section><IntegratedSourcesPanel allowAlegra={capabilities.includes('alegra_read')} allowInventory={capabilities.includes('inventory_view')}/><Overview {...props} period={period} go={go} onDetail={setDetail}/></>}
        {view==='transactions'&&!guest&&<TransactionsView {...props} period={period} search={search} onSearch={setSearch} onDetail={setDetail} onCreate={()=>openCash('operations')}/>}
        {view==='accounts'&&!guest&&<div className="hub" style={{minHeight:0,maxWidth:'100%',padding:'0 18px'}}><CashHistory expanded/><h2>Operación manual de este navegador</h2><p>Los registros locales se muestran aparte del histórico compartido.</p></div>}
        {view==='accounts'&&<CashModule
          {...props}
          tab={cashTab}
          onTabChange={openCash}
          historical={historicalView==='accounts'?{
            snapshot:historicalCash?.snapshot,
            error:historicalCash?.error,
            month:historicalMonth,
            onMonthChange:changeHistoricalMonth,
            retry:retryHistoricalCash,
          }:undefined}
        />}
        {needsHistoricalPayments&&guest&&loadedPayments&&!loadedPayments.snapshot&&!loadedPayments.error&&
          <p className="panel" style={{padding:16}}>El corte de Control de pagos 2026 está pendiente de publicación para visitantes.</p>}
        {(view==='agenda'||view==='debts')&&<Portfolio key={view} agenda={view==='agenda'} guest={guest}/>}
        {view==='inventory'&&<InventoryCatalog embedded/>}
        {view==='sales'&&<SalesModule {...props}/>} 
        {needsHistoricalPayments&&loadedPayments?.error&&<div className="panel" style={{padding:16}} role="alert">
          <p>{loadedPayments.error}</p><button type="button" onClick={retryHistoricalPayments}>Reintentar Control de pagos</button>
        </div>}
        {view==='reports'&&!guest&&<ReportsModule {...props}/>}
        {view==='alegra'&&<AlegraView/>}
        {view==='reconciliations'&&<ReconciliationsView {...props}/>}
        {view==='approvals'&&!guest&&allowed('accounts')&&<div className="cw"><div className="cw-actions"><a href="#caja/revision">Correcciones de caja</a></div></div>}
        {view==='approvals'&&<ApprovalsView {...props} onDetail={setDetail}/>}
        {view==='alerts'&&<AlertsView {...props}/>}
        {view==='audit'&&<AuditView {...props}/>}
        {view==='settings'&&<SettingsView {...props}/>}
        {view==='team'&&(guest?<PublicTeam/>:<WorkforceEmbedded/>)}
        </>}
        </>}
        <footer className="page-footer"><span><ShieldCheck size={13}/> Trefil Electric · Trazabilidad en cada decisión</span><span>Fase 01 <i/> Finanzas y control</span></footer>
      </main>
    </div>
    {detail&&<TransactionDetail {...props} transaction={state.transactions.find(t=>t.id===detail.id)??detail} onClose={()=>setDetail(null)}/>}
    {toast&&<div className="toast" role="status"><span className="toast-icon"><Check size={17}/></span><p>{toast}</p><button className="icon-button" aria-label="Cerrar notificación" onClick={()=>setToast('')}><X size={15}/></button></div>}
  </div></MutationFeedbackContext.Provider>;
}
function CalendarIcon(){return <svg width="15" height="15" viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="3" y="4" width="14" height="13" rx="2" stroke="currentColor" strokeWidth="1.4"/><path d="M6 2v4M14 2v4M3 8h14" stroke="currentColor" strokeWidth="1.4"/></svg>;}

function Overview(props:ViewProps&{period:string;go:(v:View)=>void;onDetail:(t:Transaction)=>void}){
  const {state,location,period,go,onDetail}=props;
  const totals=periodTotals(state,location,period,DEMO_DATE);
  const allowedLocations=new Set(state.members.find(m=>m.active&&m.id===props.actor.id)?.locationIds??[]);
  const {total:debtTotal,count:payableCount,pending:agendaPending}=monthlyPayables(state,period,id=>allowedLocations.has(id)&&(location==='all'||id===location));
  const accounts=visibleAccounts(state,location);
  const alerts=deriveAlerts(state,DEMO_DATE).filter(a=>a.status!=='resolved');
  const latest=state.transactions.filter(t=>t.kind!=='opening'&&(location==='all'||t.locationId===location)&&t.date.startsWith(period)).sort((a,b)=>b.date.localeCompare(a.date)||b.createdAt.localeCompare(a.createdAt)).slice(0,5);
  const official=getDebtCalendar(state,DEMO_DATE,location==='all'?{}:{locationId:location}).filter(row=>row.remaining!=='0.00');const officialDebtIds=new Set(official.map(row=>row.debtId));
  const upcoming=[...agendaPending.map(row=>({id:'agenda:'+row.id,creditor:row.party,date:row.due,amount:row.remaining,description:row.concept})),...official.map(row=>({id:row.id,creditor:row.creditor,date:row.dueDate,amount:row.remaining,description:row.concept})),...obligations(state,location,DEMO_DATE).filter(row=>!officialDebtIds.has(row.debt.id)).map(row=>({id:`legacy:${row.debt.id}:${row.row.period}`,creditor:row.debt.creditor,date:row.row.date,amount:row.remaining,description:`Cuota proyectada ${row.row.period}`}))].sort((a,b)=>a.date.localeCompare(b.date)).slice(0,3);
  return <>
    <section className="stat-grid" aria-label="Indicadores financieros">
      <div className="stat-card stat-featured"><div className="stat-top"><span>Dinero disponible</span><Wallet size={17}/></div><div className="metric-value">{formatCOP(totals.available)}</div><div className="stat-bottom"><span><i/>{accounts.filter(account=>account.active).length} cuentas activas</span><span className="metric-unit">COP</span></div><div className="featured-pattern" aria-hidden="true"/></div>
      <div className="stat-card"><div className="stat-top"><span>Ingresos del período</span><span className="metric-icon green"><ArrowDownLeft size={17}/></span></div><div className="metric-value">{formatCOP(totals.income)}</div><div className="stat-bottom"><span className="green-text">Ingresos registrados</span><span className="metric-unit">COP</span></div></div>
      <div className="stat-card"><div className="stat-top"><span>Gastos del período</span><span className="metric-icon coral"><ArrowUpRight size={17}/></span></div><div className="metric-value">{formatCOP(totals.expenses)}</div><div className="stat-bottom"><span className="muted">Egresos operativos</span><span className="metric-unit">COP</span></div></div>
      <div className="stat-card"><div className="stat-top"><span>Obligaciones por pagar</span><span className="metric-icon neutral"><Landmark size={17}/></span></div><div className="metric-value">{formatCOP(debtTotal)}</div><div className="stat-bottom"><span className="muted">{payableCount} pendientes · {period}</span><button className="text-button" aria-label="Ver deudas" onClick={()=>go('debts')}><ArrowUpRight size={16}/></button></div></div>
    </section>
    <div className="overview-middle"><CashChart {...props}/><section className="panel accounts-panel"><div className="panel-header"><div><h2>Manejo de caja <span className="count-tag">{accounts.length}</span></h2><p>Disponibilidad por cuenta</p></div><button className="icon-button" aria-label="Ver todas las cuentas" onClick={()=>go('accounts')}><ArrowUpRight size={18}/></button></div><div className="account-list">{!accounts.length&&<Empty title="Sin cuentas registradas" description="Crea tus cajas y cuentas. Empezarán con saldo cero." action={<button className="button button-secondary" onClick={()=>go('accounts')}>Configurar cuentas <ArrowRight size={14}/></button>}/>} {accounts.map((a,index)=><button className="account-list-row" key={a.id} onClick={()=>go('accounts')}><span className={'bank-mark bank-'+index}>{a.kind==='cash'?<Wallet size={19}/>:a.kind==='personal'?<Building2 size={18}/>:a.kind==='wallet'?'N':'B'}</span><span className="account-name"><strong>{a.name}</strong><small>{a.kind==='personal'?'Uso empresarial temporal':a.lastFour?'•••• '+a.lastFour:'Efectivo · Sede principal'}</small></span><span className="account-value">{formatCOP(getAccountBalance(state,a.id))}</span></button>)}</div><div className="panel-total"><span>Saldo consolidado</span><strong>{formatCOP(totals.available)}</strong></div></section></div>
    <div className="overview-lower"><section className="panel recent-panel"><div className="panel-header"><div><h2>Últimos movimientos</h2><p>El pulso de tu tesorería</p></div><button className="text-button" onClick={()=>go('transactions')}>Ver todos <ArrowRight size={15}/></button></div>{latest.length?<div className="table-scroll"><table className="data-table compact-table"><thead><tr><th>Movimiento</th><th>Fecha</th><th>Estado</th><th className="align-right">Valor</th></tr></thead><tbody>{latest.map(t=><tr key={t.id}><td><button className="transaction-title" onClick={()=>onDetail(t)}><MovementIcon kind={t.kind}/><span><strong>{t.description}</strong><small>{t.party+' · '+kindLabels[t.kind]}</small></span></button></td><td className="muted nowrap">{dateLabel(t.date,true)}</td><td><Badge tone={t.status==='posted'?'green':t.status==='pending'?'orange':'red'}>{t.reversedBy?'Reversado':t.status==='posted'?'Registrado':t.status==='pending'?'Por aprobar':'Rechazado'}</Badge></td><td className={'align-right amount '+(t.kind==='income'?'green-text':'')}>{t.kind==='income'?'+ ':''}{formatCOP(t.amount)}</td></tr>)}</tbody></table></div>:<Empty title="Un período sin movimientos" description="Los registros de este período aparecerán aquí."/>}</section>
    <section className="panel obligations-panel"><div className="panel-header"><div><h2>Próximas obligaciones</h2><p>Vencimientos documentados y proyecciones identificadas</p></div><span className="small-icon"><Landmark size={17}/></span></div><div className="obligation-list">{!upcoming.length&&<Empty title="Sin obligaciones registradas" description="Las deudas e inversiones que registres aparecerán aquí."/>}{upcoming.map(o=><button key={o.id} onClick={()=>go('debts')} className="obligation-row"><span className="date-tile"><b>{o.date.slice(8)}</b><small>{dateLabel(o.date,true).replace(/^\d+\s*/,'').replace('.','').toUpperCase()}</small></span><span><strong>{o.creditor}</strong><small>{o.description}</small></span><b>{formatCOP(o.amount)}</b></button>)}</div><button className="panel-footer-link" onClick={()=>go('debts')}>Ver plan de obligaciones <ArrowRight size={15}/></button></section></div>
    <section className="attention-strip"><span className="attention-icon"><Bell size={19}/></span><div><strong>{state.transactions.length?'Tu operación necesita atención.':'Configuración pendiente.'}</strong><p>{alerts.length} avisos abiertos · Revisa respaldos, recuperación y los controles pendientes.</p></div><button className="button button-secondary" onClick={()=>go('alerts')}>Revisar alertas <ArrowRight size={15}/></button></section>
  </>;
}
export function MovementIcon({kind}:{kind:Transaction['kind']}){return <span className={'movement-icon '+(kind==='income'?'movement-income':kind==='transfer'?'movement-transfer':'movement-expense')}>{kind==='income'?<ArrowDownLeft size={17}/>:kind==='transfer'?<ArrowRightLeft size={16}/>:<ArrowUpRight size={17}/>}</span>;}
function CashChart({state,location,period}:ViewProps&{period:string}){
  const [mode,setMode]=useState<'balance'|'net'>('balance');
  const series=cashSeries(state,location,period,DEMO_DATE);
  const lastDay=series.lastDay;
  const currentDay=series.actualThrough;
  const values=(mode==='balance'?series.balances:series.net).map(toCents);
  // Conversion to Number is confined to chart pixel coordinates; ledger math remains BigInt.
  const display=values.map(v=>Number(v/100n));const min=Math.min(0,...display);const max=Math.max(1,...display)*1.12;const span=max-min;
  const x=(d:number)=>56+d/lastDay*640;const y=(n:number)=>195-(n-min)/span*160;
  const path=(start:number,end:number)=>display.slice(start,end+1).map((v,i)=>(i?'L':'M')+x(i+start).toFixed(1)+' '+y(v).toFixed(1)).join(' ');
  const actual=path(0,currentDay);const projected=path(currentDay,lastDay);const area=actual+' L'+x(currentDay)+' 195 L56 195 Z';
  const final=fromCents(values[values.length-1]);const actualValue=fromCents(values[currentDay]);
  if(!state.transactions.some(transaction=>transaction.status==='posted'&&(location==='all'||transaction.locationId===location)))return <section className="panel chart-panel"><div className="panel-header"><div><h2>Evolución de caja</h2><p>Saldo registrado: {formatCOP('0.00')}</p></div></div><Empty title="Tu historial empieza en cero" description="La gráfica se construirá a partir de tus movimientos registrados."/></section>;
  return <section className="panel chart-panel"><div className="panel-header"><div><h2>Evolución de caja</h2><p>El recorrido de tu liquidez</p></div><div className="chart-tabs"><button className={mode==='balance'?'selected':''} onClick={()=>setMode('balance')}>Saldo</button><button className={mode==='net'?'selected':''} onClick={()=>setMode('net')}>Flujo neto</button></div></div><div className="chart-value"><strong>{formatCOP(actualValue)}</strong><span><i/>Registrado <span className="chart-legend-dash"/> Proyectado</span></div><div className="cash-chart"><svg viewBox="0 0 720 235" role="img" aria-label={(mode==='balance'?'Saldo':'Flujo neto')+' al corte '+formatCOP(actualValue)+'. Proyección al cierre '+formatCOP(final)+', descontando obligaciones programadas.'}><defs><linearGradient id="chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--brand-navy)" stopOpacity=".22"/><stop offset="100%" stopColor="var(--brand-navy)" stopOpacity=".015"/></linearGradient></defs>{[0,.25,.5,.75,1].map(r=>{const value=min+span*r;return <g key={r}><line x1="56" y1={y(value)} x2="696" y2={y(value)} stroke="#e6ebf2" strokeDasharray="3 5"/><text x="42" y={y(value)+4} textAnchor="end">{new Intl.NumberFormat('es-CO',{notation:'compact',maximumFractionDigits:0}).format(value)}</text></g>;})}<path d={area} fill="url(#chart-fill)"/><path d={actual} fill="none" stroke="var(--brand-navy)" strokeWidth="2.7" strokeLinejoin="round"/>{currentDay<lastDay&&<path d={projected} fill="none" stroke="#879bb8" strokeWidth="2" strokeDasharray="5 5"/>}<line x1={x(currentDay)} y1="20" x2={x(currentDay)} y2="195" stroke="#b7c5d8" strokeDasharray="3 4"/><circle cx={x(currentDay)} cy={y(display[currentDay])} r="5" fill="var(--brand-navy)" stroke="white" strokeWidth="3"/>{[1,5,10,15,20,25,lastDay].filter((d,i,a)=>a.indexOf(d)===i).map(d=><text key={d} x={x(d)} y="220" textAnchor="middle">{String(d).padStart(2,'0')+' '+(period.endsWith('11')?'nov':period.endsWith('10')?'oct':'sep')}</text>)}</svg></div><div className="chart-footnote"><span><i/>Proyección: solo cuotas futuras del mes, desde el corte.</span><span>Sin ingresos futuros estimados</span></div></section>;
}
