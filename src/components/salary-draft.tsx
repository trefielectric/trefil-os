"use client";
import {useState} from "react";
import type {Planner} from "./payroll-planner";
import {amountCents,copCents,type PayrollAction,type PayrollInputs,type PayrollPeriod} from "@/lib/payroll/ui-types";

type DraftRow={days:string;bonus?:string;severance?:string;interest?:string};
type Period=PayrollPeriod & {salary_draft?:Record<string,DraftRow>;draft_revision?:number};
type Props={period:Period;inputs:PayrollInputs;intake:Planner["intake"]};
export function needsDraft({period:p,inputs,intake}:Props){
 const covers=inputs.rules.some(r=>r.effective_on<=p.starts_on&&(!r.effective_until||r.effective_until>=p.ends_on));
 return !covers||inputs.rules.some(r=>r.effective_on>p.starts_on&&r.effective_on<=p.ends_on)||(!inputs.employees.some(e=>e.hired_on<=p.ends_on&&(!e.ended_on||e.ended_on>=p.starts_on))&&intake.some(r=>!r.employee_id));
}
export function roster({period:p,inputs,intake}:Props){
 const rows=intake.filter(r=>!r.employee_id).map(r=>({id:"i:"+r.id,name:r.full_name,monthly:amountCents(r.monthly),source:"Precarga"}));
 for(const e of inputs.employees){
  if(e.hired_on>p.ends_on||(e.ended_on&&e.ended_on<p.starts_on)||(!e.active&&!e.ended_on))continue;
  const dates=inputs.salaries.filter(s=>s.employee_id===e.id&&s.status==="approved"&&s.effective_on<=p.ends_on).sort((a,b)=>b.effective_on.localeCompare(a.effective_on));
  const start=e.hired_on>p.starts_on?e.hired_on:p.starts_on;
  const salary=dates.find(s=>s.effective_on<=start);
  if(salary&&salary.periodicity!==p.periodicity)continue;
  const ref=intake.find(r=>r.employee_id===e.id);
  const changed=dates.some(s=>s.effective_on>start);
  rows.push({id:"e:"+e.id,name:e.full_name,monthly:changed?0n:amountCents(salary?.monthly_salary??ref?.monthly),source:changed?"Revisar cambio salarial":salary?"Salario aprobado":"Referencia"});
 }
 return rows;
}
export function salaryPart(monthly:bigint,days:string){
 return (monthly*BigInt(Math.round(Number(days)*100))+1500n)/3000n;
}
export function SalaryDraft(props:Props & {command:PayrollAction}){
 const {period:p,command}=props;
 const people=roster(props);
 const [values,setValues]=useState<Record<string,DraftRow>>(p.salary_draft??{});
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState("");
 const fields=["days","bonus","severance","interest"] as const;
 const labels=["Días","Prima","Cesantías","Intereses"];
 const entries:Record<string,DraftRow>={};
 let total=0n;
 const rows=people.map(person=>{
  const v=values[person.id]??{days:String(p.basis_days??"")};
  entries[person.id]=v;
  const valid=v.days!==""&&Number(v.days)>=0&&Number(v.days)<=30&&person.monthly>0n;
  const part=valid?salaryPart(person.monthly,v.days):0n;
  total+=part;
  const inputs=fields.map((key,i)=><td key={key}><input style={{width:i?122:84}} type="number" aria-label={labels[i]+" · "+person.name} required={!i} min="0" max={i?999999999999:30} step="0.01" placeholder="Pendiente" value={v[key]??""} onChange={event=>{
   const next:DraftRow={...v,[key]:event.target.value};
   if(key!=="days"&&!event.target.value)delete next[key];
   setValues({...values,[person.id]:next});setMessage("Cambios sin guardar");
  }}/></td>);
  return <tr key={person.id}><td>{person.name}<br/><small>{person.source}</small></td><td>{person.monthly>0n?copCents(person.monthly):"Pendiente"}</td>{inputs[0]}<td>{valid?copCents(part):"Pendiente"}</td>{inputs.slice(1)}</tr>;
 });
 return <form onSubmit={async e=>{
  e.preventDefault();setBusy(true);
  try{await command("salary_draft",{period_id:p.id,revision:p.draft_revision??0,entries},"Borrador salarial guardado.");setMessage("Borrador guardado");}
  catch(err){setMessage(err instanceof Error?err.message:"No se pudo guardar el borrador.");}
  finally{setBusy(false)}
 }}>
 <h3>Borrador salarial · {people.length} colaboradores</h3>
 <p>Salario mensual × días ÷ 30. Revisa los días por persona. Las prestaciones se guardan por separado. Aportes, novedades y deducciones quedan pendientes de liquidación.</p>
 <fieldset disabled={busy} style={{border:0,minWidth:0,padding:0}}>
 <div style={{overflowX:"auto"}}><table style={{width:"100%",textAlign:"left",whiteSpace:"nowrap"}}><thead><tr>{["Colaborador","Base mensual","Días","Base del periodo",...labels.slice(1)].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{rows}</tbody></table></div>
 <p><strong>Subtotal salarial {copCents(total)}</strong> · No es el neto a pagar.</p>
 {people.length>0?<button className="button button-primary">Guardar borrador</button>:<p>Sin colaboradores para este periodo.</p>}
 <p role="status">{message}</p></fieldset></form>
}
