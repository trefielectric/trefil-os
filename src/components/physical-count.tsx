"use client";
import {useState} from "react";
import {getSupabaseClient} from "@/lib/supabase/client";
import type {Worksheet} from "exceljs";

type Line={code:string;product:string;unit:string;serial:string;qty:number;events:number;item:string;lot:string|null};
type Sheet={id:string;responsible:string;rows:Line[]};
type Plan=Sheet & {values:(number|null)[]};
type Context={wh:{id:string;name:string};type:string;title:string;refresh:()=>void};
const columns=["Código","Producto · referencia · variante","Unidad","Lote","Saldo sistema","Conteo físico","ID producto","ID lote"];
const cells=(r:Line)=>[r.code,r.product,r.unit,r.serial,r.qty,null,r.item,r.lot??"-"];
const delta=(n:number,q:number)=>Number((n-q).toFixed(6));
const format=(n:number)=>n.toLocaleString("es-CO",{maximumFractionDigits:6});
const today=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Bogota"}).format(new Date());
function save(data:ArrayBuffer,name:string){
 const url=URL.createObjectURL(new Blob([data],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
 const a=document.createElement("a"); a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
export function readCounts(ws:Worksheet,rows:Line[]){
 if(ws.rowCount!==rows.length+7||ws.columnCount!==8)throw Error("No agregues ni elimines filas o columnas.");
 return rows.map((row,i)=>{
 const line=ws.getRow(8+i);
 cells(row).forEach((expected,j)=>{if(j!==5&&line.getCell(j+1).value!==expected)throw Error("Producto, lote o saldo alterado en la fila "+(8+i));});
 const v=line.getCell(6).value;
 if(v==null)return null;
 if(typeof v!=="number"||!Number.isFinite(v)||v<0||v>999999999999||+v.toFixed(6)!==v)throw Error("Fila "+(8+i)+": escribe un número no negativo con hasta seis decimales, sin fórmulas.");
 return v;
 });
}
export function PhysicalCount({wh,type,title,refresh}:Context){
 const [date,setDate]=useState(today),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[plan,setPlan]=useState<Plan>();
 async function rpc(id?:string,counts?:(number|null)[]){
 const client=getSupabaseClient(); if(!client)throw Error("Conexión no disponible.");
 const {data,error}=await client.rpc("inventory_count_excel",{p_wh:wh.id,p_type:type,p_date:date,p_id:id??null,p_counts:counts??null});
 if(error)throw Error(error.message);
 return data;
 }
 async function run(fn:()=>Promise<void>){
 setBusy(true);setMessage("");
 try{await fn()}catch(e){setMessage(e instanceof Error?e.message:"No se pudo procesar la plantilla.")}finally{setBusy(false)}
 }
 async function download(){
 const {Workbook}=await import("exceljs");
 const doc:Sheet=await rpc();
 const book=new Workbook(),ws=book.addWorksheet("Conteo",{views:[{state:"frozen",ySplit:7}]});
 [24,55,18,21,21,21,42,42].forEach((width,i)=>{ws.getColumn(i+1).width=width});
 ws.getColumn(7).hidden=ws.getColumn(8).hidden=true;
 const labels=["TREFIL OS   /   INVENTARIO FÍSICO   ·   v1",title+"   /   "+wh.name,"Corte: "+date+"    ·    Responsable: "+doc.responsible,doc.id,"Diligencia únicamente las celdas amarillas.  0 = sin existencias.  Vacío = conservar saldo.","No agregues ni elimines filas. Una fila por producto y lote. Guarda como .xlsx."];
 labels.forEach((label,i)=>{ws.mergeCells(i+1,1,i+1,6);ws.getCell(i+1,1).value=label;ws.getRow(i+1).height=22});
 ws.getCell("G1").value=type;ws.getCell("H1").value=wh.id;
 ws.addRow(columns);
 for(const i of [1,2,7]){
 const row=ws.getRow(i);row.height=25;
 row.eachCell(c=>{c.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF16384D"}};c.font={bold:true,color:{argb:"FFFFFFFF"}}});
 }
 for(const r of doc.rows){
 const row=ws.addRow(cells(r));row.height=32;row.getCell(2).alignment={wrapText:true};
 const c=row.getCell(6);c.protection={locked:false};c.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFFFE78A"}};
 c.dataValidation={type:"decimal",operator:"between",formulae:[0,999999999999],allowBlank:true,showErrorMessage:true,error:"Solo cantidades iguales o mayores a cero."};
 }
 await ws.protect(crypto.randomUUID(),{spinCount:1000,selectUnlockedCells:true});
 save(await book.xlsx.writeBuffer(),"Conteo "+title+" "+wh.name+" "+date+".xlsx");
 }
 async function preview(file:File){
 setPlan(undefined);
 if(file.size>5000000||!file.name.toLowerCase().endsWith(".xlsx"))throw Error("Selecciona un Excel .xlsx de hasta 5 MB.");
 const {Workbook}=await import("exceljs");const b=new Workbook();await b.xlsx.load(await file.arrayBuffer());
 const ws=b.getWorksheet("Conteo");
 if(!ws||ws.getCell("G1").value!==type||ws.getCell("H1").value!==wh.id||ws.getCell("A2").value!==title+"   /   "+wh.name)throw Error("Selecciona la bodega y el inventario indicados en la plantilla original.");
 const doc:Sheet=await rpc(ws.getCell("A4").text);
 if(ws.getCell("A3").text!=="Corte: "+date+"    ·    Responsable: "+doc.responsible)throw Error("Verifica fecha y responsable.");
 const values=readCounts(ws,doc.rows);
 if(values.every(v=>v===null))throw Error("No hay cantidades diligenciadas.");
 setPlan({...doc,values});
 }
 const changes=plan?.rows.flatMap((r,i)=>{
 const n=plan.values[i];return n===null||(n===r.qty&&r.events>0)?[]:[{...r,n,d:delta(n,r.qty)}];
 })??[];
 async function report(){
 const {Workbook}=await import("exceljs");const b=new Workbook(),w=b.addWorksheet("Diferencias");
 w.addRow([title,wh.name,date,plan?.id]);w.addRow([...columns.slice(0,6),"Diferencia"]);
 changes.forEach(r=>w.addRow([...cells(r).slice(0,5),r.n,r.d]));w.columns.forEach(c=>c.width=26);
 save(await b.xlsx.writeBuffer(),"Diferencias "+wh.name+" "+date+".xlsx");
 }
 return <details className="inventory-catalog-movement">
 <summary style={{cursor:"pointer",fontWeight:700}}>Actualización masiva de inventario · Excel</summary>
 <h3>{title} · {wh.name}</h3>
 <p>Descarga la plantilla con los saldos actuales. Llena solo las celdas amarillas. El cero reemplaza el saldo y una celda vacía lo conserva.</p>
 <fieldset disabled={busy} style={{border:0,padding:0}}>
 <div className="inventory-catalog-heading-actions">
 <label>Fecha de corte <input type="date" value={date} max={today()} onChange={e=>{setDate(e.target.value);setPlan(undefined);setMessage("")}}/></label>
 <button type="button" disabled={!date} onClick={()=>run(download)}>Descargar plantilla Excel</button>
 <label>Cargar plantilla diligenciada <input type="file" accept=".xlsx" onChange={e=>{const f=e.target.files?.[0];e.target.value="";if(f)void run(()=>preview(f))}}/></label>
 </div>
 {plan&&<>
 <p>{plan.rows.length} filas · {changes.filter(r=>r.d>0).length} aumentos · {changes.filter(r=>r.d<0).length} disminuciones · {plan.values.filter(v=>v===null).length} vacías · {plan.values.filter((v,i)=>v===plan.rows[i].qty).length} sin diferencia · 0 errores</p>
 <div className="hub-table" style={{maxHeight:320,overflow:"auto"}}><table><thead><tr>{[...columns.slice(0,6),"Diferencia"].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>
 {changes.map(r=><tr key={r.item+r.lot}><td>{r.code}</td><td>{r.product}</td><td>{r.unit}</td><td>{r.serial}</td><td>{r.events?format(r.qty):"Inicial"}</td><td>{format(r.n)}</td><td>{format(r.d)}</td></tr>)}
 </tbody></table></div>
 <div className="inventory-catalog-heading-actions">
 <button type="button" onClick={()=>setPlan(undefined)}>Cancelar</button>
 <button type="button" onClick={()=>run(report)}>Descargar diferencias</button>
 <button type="button" disabled={!changes.length} onClick={()=>run(async()=>{
 const result=await rpc(plan.id,plan.values);if(result?.applied!==plan.id)throw Error("No se confirmó la operación. Verifica los saldos.");
 setPlan(undefined);refresh();setMessage("Actualización registrada · "+result.applied);
 })}>Confirmar actualización ({changes.length})</button></div>
 </>}
 </fieldset>
 <p role="status">{busy?"Procesando…":message}</p>
 </details>
}
