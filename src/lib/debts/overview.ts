import {getDebtCalendar,getDebtModulePrincipalBalance} from './engine';
import {monthlyPayables} from './monthly-payables';
import {toCents} from '../finance/money';
import type {State} from '../finance/types';

export function debtOverview(state: State, today:string, scope:(id:string)=>boolean) {
  const balances={entities:0n,suppliers:0n,investors:0n,recurring:0n};
  const dates=[0n,0n,0n];
  const week=new Date(today+'T12:00:00Z');
  week.setUTCDate(week.getUTCDate()+7);
  const limit=week.toISOString().slice(0,10);
  function due(date:string,remaining:string){
    if(!date || date>limit)return;
    dates[date<today?0:date===today?1:2]+=toCents(remaining);
  }
  const debts=state.debts.filter(d=>scope(d.locationId)&&d.startDate<=today);
  const scheduled=new Set<string>();
  for(const item of getDebtCalendar(state,today)){
    if(!scope(item.locationId)||item.source==='recurring_bill')continue;
    if(item.debtId)scheduled.add(item.debtId);
    due(item.dueDate,item.remaining);
  }
  let missing=0;
  for(const d of debts){
    const amount=toCents(getDebtModulePrincipalBalance(state,d.id,today));
    if(amount>0n&&!scheduled.has(d.id))missing++;
    balances[d.kind==='loan'?'entities':d.kind==='investment'?'investors':'suppliers']+=amount;
  }
  const current=monthlyPayables(state,today.slice(0,7),scope,today);
  balances.recurring=toCents(current.recurring);
  // Preview the entire seven-day window, even when it crosses a month boundary.
  const horizon=monthlyPayables(state,limit.slice(0,7),scope,today,limit);
  for(const row of horizon.rows)due(row.due,row.remaining);
  return {balances,dates,total:Object.values(balances).reduce((a,b)=>a+b,0n),missing};
}