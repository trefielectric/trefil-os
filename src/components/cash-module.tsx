'use client';
import { Wallet, Landmark, FileBarChart2, CheckCheck } from 'lucide-react';
import { AccountsView } from './operations-view';
import { CashView } from './cash-view';
import { PayrollCash } from './payroll-cash';
import { CashReportsView } from './cash-reports-view';
import { CashStatementsView } from './cash-statements-view';
import { CashNativeHistory, type CashNativeHistoryProps } from './cash-native-history';
import type { ViewProps } from './view-helpers';

export type CashModuleTab='operations'|'accounts'|'statements'|'reports';
type CashModuleProps=ViewProps&{
  tab:CashModuleTab;
  onTabChange:(tab:CashModuleTab)=>void;
  historical?:CashNativeHistoryProps;
};

export function CashModule({tab,onTabChange,historical,...props}:CashModuleProps){
  const tabs=[{id:'operations',name:'Operación de caja',icon:Wallet},{id:'accounts',name:'Cuentas y pasarelas',icon:Landmark},{id:'statements',name:'Extractos y conciliación',icon:CheckCheck},{id:'reports',name:'Informes PDF y Excel',icon:FileBarChart2}] as const;
  return <div className="cash-module"><nav className="cash-module-nav" aria-label="Secciones del módulo de Caja">{tabs.map(({id,name,icon:Icon})=><button type="button" key={id} className={tab===id?'active':''} aria-current={tab===id?'page':undefined} onClick={()=>onTabChange(id)}><Icon size={17}/>{name}</button>)}</nav>
    {historical&&<CashNativeHistory tab={tab} {...historical}/>}
    {tab==='operations'&&<><PayrollCash/><CashView {...props} onConfigureAccounts={()=>onTabChange('accounts')}/></>}
    {tab==='accounts'&&<AccountsView {...props}/>}
    {tab==='statements'&&<CashStatementsView {...props}/>}
    {tab==='reports'&&<CashReportsView {...props}/>}
  </div>;
}
