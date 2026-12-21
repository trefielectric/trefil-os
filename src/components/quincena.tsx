"use client";
import {useRef,useState} from "react";
import {createPortal} from "react-dom";
import {roster} from "./salary-draft";
import type {Planner} from "./payroll-planner";
import {formatDate,periodRange,type PayrollPeriod,type PayrollAction,type PayrollInputs} from "@/lib/payroll/ui-types";

type Entry=Record<string,string>;
type Period=PayrollPeriod & {salary_draft?:Record<string,Entry>;draft_revision?:number;sheet_month_days?:number;sheet_pay_date?:string|null};
type Props={period:Period;command:PayrollAction;inputs:PayrollInputs;intake:Planner["intake"];dirty?:(v:boolean)=>void};
const labels:Entry={daily:"Pago diario manual (COP)",days:"Días trabajados",monthly:"Salario mensual",normal:"Horas extra normales",holiday:"Horas dominicales o festivas",extra:"Bonos extra",health:"Salud",absence:"Ausencia injustificada",saving:"Ahorro",quick:"Presta Ya!",credit:"Abono a créditos",finance:"Intereses a créditos",bonus:"Prima",severance:"Cesantías",interest:"Intereses sobre cesantías"};
const company=["health","absence"],fund=["saving","quick","credit","finance"],deductions=[...company,...fund];
const money=(n:bigint)=>new Intl.NumberFormat("es-CO",{minimumFractionDigits:n%100n?2:0,maximumFractionDigits:2}).format(Number(n)/100);
const units=(v:string)=>BigInt(Math.round((Number(v)||0)*100));
const round=(n:bigint,d:bigint)=>(n+d/2n)/d;
export function sheetAmounts(v:Entry,days:number,full=false){
 const temp=v.admin==="2",divisor=BigInt(days),monthly=temp?units(v.daily)*divisor:units(v.monthly),base=temp?round(units(v.daily)*units(v.days),100n):full?round(monthly*units(v.days),3000n):round(monthly,2n);
 const day=round(monthly,divisor),hour=round(monthly,divisor*8n),special=round(monthly,divisor*4n);
 const normal=round(monthly*units(v.normal),divisor*800n),holiday=round(monthly*units(v.holiday),divisor*400n);
 const favor=base+normal+holiday+units(v.extra);
 const discounts=deductions.reduce((n,k)=>n+units(v[k]),0n);
 return {base,day,hour,special,normal,holiday,favor,discounts,net:favor-discounts};
}
export function Quincena(props:Props){
 const {period:p,command,inputs,intake}=props;
 const [entries,update]=useState<Record<string,Entry>>(p.salary_draft??{});
 const [date,setDate]=useState(p.sheet_pay_date??"");
 const [days,setDays]=useState(String(p.sheet_month_days??30));
 const [status,setStatus]=useState("");
 const [busy,setBusy]=useState(false);
 const [selected,pick]=useState("");
 const [edit,setEdit]=useState<Entry>({});
 const [printing,show]=useState(false);
 const dialog=useRef<HTMLDialogElement>(null);
 const full=p.periodicity==="monthly";
 const maxDays=1+(Date.parse(p.ends_on)-Date.parse(p.starts_on))/86400000;
 const [remove,setRemove]=useState(false),[reason,explain]=useState("");
 const changed=()=>{props.dirty?.(true);setStatus("Cambios sin guardar · Guarda la planilla para confirmar")};
 const validDays=Number.isInteger(+days)&&+days>=1&&+days<=31;
 const month=validDays?+days:30;
 const all=roster({...props,period:p as PayrollPeriod}).map(r=>{
  const employee=inputs.employees.find(x=>"e:"+x.id===r.id);
  const title=employee?.job_title??intake.find(x=>"i:"+x.id===r.id)?.job_title??"";
  const admin=/^(presidente|ger administrativo|ger ventas|recursos humanos)$/i.test(title.trim())||/administrativ/i.test(employee?.department??"");
  const v:Entry={days:String(p.basis_days??15),admin:admin?"1":"0",monthly:String(Number(r.monthly)/100),...entries[r.id]};
  return {...r,title,v,doc:employee?.document_number?.slice(-4),...sheetAmounts(v,month,full)};
 }).sort((a,b)=>Number(b.v.admin)-Number(a.v.admin)||a.name.localeCompare(b.name,"es"));
 const people=all.filter(r=>!r.v.reason),excluded=all.filter(r=>r.v.reason);
 const current=all.find(r=>r.id===selected);
 const a=sheetAmounts(edit,month,full);
 function open(r:typeof people[number],receipt:boolean,remove=false,temp=false){setRemove(remove);explain("");
  pick(r.id);setEdit(temp?{...r.v,admin:"2",days:r.v.admin==="2"?r.v.days:""}:{...r.v});show(receipt);dialog.current?.showModal();
 }
 function fields(keys:string[]){return <div className="qnGrid">{keys.map(k=><label key={k}>{labels[k]}
  <input type="number" min={["monthly","days","daily"].includes(k)?0.01:0} required={["monthly","days","daily"].includes(k)} step="0.01" max={k==="days"?(edit.admin==="2"?maxDays:30):["normal","holiday"].includes(k)?744:999999999999} placeholder="0" value={edit[k]??""} onChange={e=>setEdit({...edit,[k]:e.target.value})}/></label>)}</div>}
 function line(label:string,n:bigint){return <div key={label} className="qnRow"><span>{label}</span><b>{money(n)}</b></div>}
 async function save(){
  setBusy(true);setStatus("");
  try{
   const data=Object.fromEntries(all.map(r=>[r.id,Object.fromEntries(Object.entries(r.v).filter(([,v])=>v!==""))]));
   await command("salary_draft",{period_id:p.id,revision:p.draft_revision??0,entries:data,version:p.calculated_at??null,pay_date:date,...(full?{}:{month_days:+days})},"Planilla guardada.");
   props.dirty?.(false);setStatus("Planilla guardada");
  }catch(e){setStatus(e&&typeof e==="object"&&"message" in e?String(e.message):"No se pudo guardar la planilla.");}finally{setBusy(false)}
 }
 return <section className="qn">
 <style>{`
 .qn,.qnDialog{font-size:14px;font-variant-numeric:tabular-nums;min-width:0}
 .qnRow,.qnBar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:9px 0}
 .qnGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(170px,100%),1fr));gap:12px;margin:10px 0 18px}
 .qnGrid label,.qnBar label{display:grid;gap:6px;font-weight:600;font-size:13px}
 .qnGrid input,.qnGrid select,.qnBar input{width:100%;min-width:0;padding:9px;border:1px solid #c4d5df;background:#fff9e5;color:#16394b;border-radius:8px}
 .qnScroll{overflow:auto;margin:14px 0 22px}.qn table{width:100%;white-space:nowrap;border-collapse:collapse}
 .qn th,.qn td{text-align:right;padding:11px 13px;border-bottom:1px solid #92a9ba44}
 .qn th:first-child,.qn td:first-child{text-align:left}.qn th,.qn tr:last-child.qnTotal{background:#54a7cc1a;font-weight:700}
 .qn small{display:block}.qnName{background:none;color:inherit;border:0;text-decoration:underline;text-underline-offset:4px;font-weight:700;cursor:pointer}
 .qnDialog{width:min(670px,96vw);max-height:92dvh;border:none;border-radius:16px;padding:22px;color:#17354a;background:white;margin:auto;overflow:auto}
 .qnDialog::backdrop{background:#0a1b2ca6}.qnDialog h3{margin:16px 0 6px}.qnDialog summary{cursor:pointer;margin:14px 0}
 .qnDialog .qnRow b{color:#095e80}
 @media print{body:has(.qnDialog[open])>*:not(.qnDialog){display:none!important}.qnDialog[open]{position:static!important;max-height:none;width:100%;overflow:visible}.qnDialog button,.qnDialog::backdrop{display:none!important}}
 `}</style>
 <div className="qnBar"><div><h2>Nómina general</h2>{periodRange(p)} · COP</div>
 <label>Fecha de pago<input type="date" value={date} disabled={busy} onChange={e=>{setDate(e.target.value);changed()}}/></label>
 {!full&&<label>Días del mes<input type="number" min="1" max="31" value={days} disabled={busy} onChange={e=>{setDays(e.target.value);changed()}}/></label>}
 <button type="button" className="button button-primary" disabled={!validDays||busy||!all.length} onClick={save}>{busy?"Guardando…":"Guardar planilla"}</button></div>
 {p.calculated_at&&<p>Guardar volverá a abrir el borrador. Recalcula antes de aprobar.</p>}
 <div className="qnBar"><b>Temporales</b><label>Seleccionar colaborador<select disabled={busy} value="" onChange={e=>{const r=people.find(x=>x.id===e.target.value);if(r)open(r,false,false,true)}}><option value="">+ Temporal por día</option>{people.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label><span>Tarifa diaria × días trabajados</span></div>
 <p role="status">{validDays?status:"Indica de 1 a 31 días. Los cálculos provisionales usan 30 días."}</p>
 <div className="qnScroll"><table><thead><tr><th>Grupo</th><th>A favor</th><th>Descuentos</th><th>Neto a pagar</th></tr></thead><tbody>
 {["Administrativos","Operativos","Temporales","Total general"].map((label,i)=>{
  const group=people.filter(r=>i===3||r.v.admin===["1","0","2"][i]);
  return <tr key={label} className="qnTotal"><td>{label} · {group.length}</td>{(["favor","discounts","net"] as const).map(k=><td key={k}>{money(group.reduce((n,r)=>n+r[k],0n))}</td>)}</tr>})}
 </tbody></table></div>
 <h3>Liquidación {full?"mensual":"quincenal"}</h3>
 <p>Selecciona un colaborador para editar novedades. El grupo y la tarifa se aplican solo a este período.</p>
 <div className="qnScroll"><table><thead><tr>{["Colaborador","Pago base","Extras","Bonos","A favor","Descuentos","Neto a pagar",""].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>
 {people.map(r=><tr key={r.id}><td><button type="button" disabled={busy} className="qnName" onClick={()=>open(r,false)}>{r.name}</button><small>{r.title} · {r.v.admin==="2"?("Temporal · "+r.v.days+" días × "+money(units(r.v.daily))):r.v.admin==="1"?"Administrativo":"Operativo"}</small>{r.v.admin!=="2"&&!Number(r.v.monthly)&&<small>Revisar salario</small>}</td>
 <td>{money(r.base)}</td><td>{money(r.normal+r.holiday)}</td><td>{money(units(r.v.extra))}</td><td>{money(r.favor)}</td><td>{money(r.discounts)}</td><td><b>{money(r.net)}</b></td><td><button type="button" className="button button-secondary" disabled={busy||!validDays||!r.base} onClick={()=>open(r,true)}>Comprobante</button> <button type="button" className="button button-secondary" disabled={busy} onClick={()=>open(r,false,true)}>Excluir</button></td></tr>)}
 </tbody></table></div>
 {!!excluded.length&&<details open><summary>Excluidos de esta liquidación · {excluded.length}</summary>{excluded.map(r=><div className="qnRow" key={r.id}><b>{r.name}</b><span style={{overflowWrap:"anywhere"}}>{r.v.reason}</span><button className="button button-secondary" type="button" disabled={busy} onClick={()=>{const v={...r.v};delete v.reason;update({...entries,[r.id]:v});changed()}}>Reincorporar</button></div>)}</details>}
 <small>Planilla de trabajo. Guardar no aprueba la nómina ni registra pagos. Las prestaciones se guardan aparte.</small>
 {typeof document!=="undefined"&&createPortal(<dialog ref={dialog} className="qnDialog">
 <div className="qnBar"><b>{remove?"Excluir de esta liquidación":printing?"Comprobante de nómina · Borrador":"Novedades del período"}</b><button type="button" className="button button-secondary" onClick={()=>dialog.current?.close()}>Cerrar</button></div>
 {current&&<><h2>{current.name}</h2><p>{current.title}{current.doc?" · Documento ••••"+current.doc:""} · {periodRange(p)}</p>
 {remove?<form onSubmit={e=>{e.preventDefault();if(!reason.trim())return;update({...entries,[current.id]:{...current.v,reason:reason.trim()}});changed();dialog.current?.close()}}>
 <p>Se retirará del total de este período. Su ficha y las demás liquidaciones se conservan.</p>
 <label>Motivo de exclusión<textarea required maxLength={500} rows={4} style={{width:"100%",padding:10,margin:"12px 0",border:"1px solid #a5b7c1",borderRadius:8,color:"#17354a",background:"white"}} value={reason} onChange={e=>explain(e.target.value)}/></label>
 <button disabled={!reason.trim()} className="button button-primary">Confirmar exclusión</button></form>:printing?<><p>Fecha de pago prevista · {date?formatDate(date):"Pendiente"}</p>
 <h3>A favor del colaborador</h3>{line(edit.admin==="2"?"Temporal · "+(edit.days||0)+" días × "+money(a.day):full?"Salario del mes":"Quincena",a.base)}{line("Extra normal",a.normal)}{line("Extra dominical o festiva",a.holiday)}{line("Bonos extra",units(edit.extra))}{line("Total a favor",a.favor)}
 <h3>Deducciones</h3>{deductions.map(k=>line(labels[k]+(company.includes(k)?" · Empresa":" · Fondetrefil"),units(edit[k])))}
 {line("Total descuentos",a.discounts)}<hr/>{line("Neto a pagar",a.net)}<br/><p>Firma del colaborador _______________________</p>
 <button className="button button-primary" type="button" onClick={()=>window.print()}>Imprimir</button></>:
 <form onSubmit={e=>{e.preventDefault();update({...entries,[current.id]:edit});changed();dialog.current?.close()}}>
 <div className="qnGrid"><label>Grupo<select value={edit.admin} onChange={e=>setEdit({...edit,admin:e.target.value,days:e.target.value==="2"?"":String(p.basis_days)})}><option value="1">Administrativo</option><option value="0">Operativo</option><option value="2">Temporal</option></select></label></div>
 <h3>Salario y novedades</h3><small>El salario de referencia solo cambia en esta planilla.</small>{fields([...(edit.admin==="2"?["daily","days"]:full?["monthly","days"]:["monthly"]),"normal","holiday","extra"])}
 {line(edit.admin==="2"?"Temporal · "+(edit.days||0)+" días × "+money(a.day):full?"Salario del mes":"Quincena",a.base)}{line("Valor del día",a.day)}{line("Hora normal · "+money(a.hour)+" × "+(edit.normal||0),a.normal)}{line("Hora dominical o festiva · "+money(a.special)+" × "+(edit.holiday||0),a.holiday)}
 <h3>Descuentos de empresa</h3>{fields(company)}
 <h3>Fondetrefil</h3>{fields(fund)}
 <details><summary>Prestaciones manuales · fuera del neto</summary>{fields(["bonus","severance","interest"])}</details>
 <hr/>{line("Total a favor",a.favor)}{line("Total descuentos",a.discounts)}{line("Neto a pagar",a.net)}
 <button className="button button-primary">Aplicar a la planilla</button>
 </form>}</>}
 </dialog>,document.body)}
 </section>
}
