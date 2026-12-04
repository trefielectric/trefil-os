"use client";

import { useState } from "react";
import { Pencil, Plus } from "lucide-react";
import {
  activeRule, can, cop, eventLabels, formatDate, localToday, type DailyEntry, type EventKind, type PayrollAction, type PayrollEvent, type PayrollInputs,
} from "@/lib/payroll/ui-types";
import { Field } from "./ui";
import {
  CheckField, DecisionBadge, DecisionDialog, EmployeeSelect, EmptyLine, FormDialog, LabeledInput, Panel, Table,
  formCheck, formText, formValue,
} from "./payroll-ui";
import styles from "./payroll-module.module.css";

const operations: EventKind[] = ["overtime", "absence", "permission", "vacation"];
const economic: EventKind[] = ["commission", "fondetrefil", "adjustment"];
export function DailyRegister({ data, save }: { data: PayrollInputs; save: PayrollAction }) {
  const [day, setDay] = useState<"new" | DailyEntry | null>(null);
  const [event, setEvent] = useState(false);
  const [deciding, setDeciding] = useState<PayrollEvent | null>(null);
  const [taken, setTaken] = useState<PayrollEvent | null>(null);
  const [employeeId, setEmployeeId] = useState("");
  const [month, setMonth] = useState("");
  const allowed = [...(can(data, "attendance") ? operations : []), ...(can(data, "manage") ? economic : [])];
  const names = new Map(data.employees.map(row => [row.id, row.full_name]));
  const select = (id: string, start: string, end = start) => (!employeeId || id === employeeId) && (!month || (start.slice(0, 7) <= month && end.slice(0, 7) >= month));
  const dayRows = data.daily.filter(row => select(row.employee_id, row.work_date));
  const eventRows = data.events.filter(row => select(row.employee_id, row.start_on, row.end_on ?? row.start_on));
  return <div className={styles.stack}>
    <Panel title="Registro del colaborador" actions={can(data, "attendance") &&
      <button className="button button-primary" disabled={!data.employees.length} onClick={() => setDay("new")}><Plus size={15}/>Registrar jornada</button>}>
      <div className={styles.filters}>
        <Field label="Colaborador"><select value={employeeId} onChange={row => setEmployeeId(row.target.value)}><option value="">Todos</option>
          {data.employees.map(row => <option key={row.id} value={row.id}>{row.full_name}</option>)}
        </select></Field>
        <LabeledInput label="Mes de registro" type="month" value={month} onChange={row => setMonth(row.target.value)}/>
      </div>
      {dayRows.length ? <Table columns={["Fecha", "Colaborador", "Asistencia", "Almuerzo", "Ingreso", "Salida", "Observación", ""]}>
        {dayRows.map(row => <tr key={row.id}>
          <td>{formatDate(row.work_date)}</td><td>{names.get(row.employee_id) ?? "Colaborador"}</td><td>{row.present ? "Asistió" : "No asistió"}</td>
          <td>{row.lunch ? "Sí" : "No"}</td><td>{row.check_in?.slice(0, 5) ?? "—"}</td><td>{row.check_out?.slice(0, 5) ?? "—"}</td><td>{row.notes || "—"}</td>
          <td>{can(data, "attendance") && <button className="button button-secondary" onClick={() => setDay(row)}><Pencil size={14}/>Editar</button>}</td>
        </tr>)}
      </Table> : <EmptyLine>Sin registros diarios para esta consulta.</EmptyLine>}
    </Panel>
    <Panel title="Novedades y solicitudes" detail="Las novedades aprobadas alimentan la liquidación. La asistencia y el almuerzo se registran por jornada."
      actions={allowed.length > 0 && <button className="button button-secondary" disabled={!data.employees.length} onClick={() => setEvent(true)}><Plus size={15}/>Nueva novedad</button>}>
      {eventRows.length ? <Table columns={["Colaborador", "Tipo y concepto", "Vigencia", "Tiempo / valor", "Soporte", "Estado", ""]}>
        {eventRows.map(row => <tr key={row.id}>
          <td>{names.get(row.employee_id) ?? "Colaborador"}</td><td>{eventLabels[row.kind]}<small>{row.concept}</small></td>
          <td>{formatDate(row.start_on)}{row.end_on && row.end_on !== row.start_on && ` – ${formatDate(row.end_on)}`}
            {row.starts_at && row.ends_at && <small>{row.starts_at.slice(0, 5)} – {row.ends_at.slice(0, 5)}</small>}</td>
          <td>{row.units == null ? row.amount == null ? "—" : cop(row.amount) : `${row.units} ${row.kind === "overtime" ? "h" : "días"}`}</td>
          <td>{row.support || row.source_ref || "—"}</td><td><DecisionBadge status={row.status}/>{row.decision_reason && <small>{row.decision_reason}</small>}</td>
          <td><div className={styles.actions}>
            {can(data, "decide") && (row.status === "pending" || (row.status === "approved" && row.taken_units == null && ["permission", "vacation"].includes(row.kind))) &&
              <button className="button button-secondary" onClick={() => setDeciding(row)}>Decidir</button>}
            {can(data, "attendance") && row.status === "approved" && row.kind === "vacation" && row.taken_units == null &&
              (row.end_on ?? row.start_on) <= localToday() && <button className="button button-secondary" onClick={() => setTaken(row)}>Confirmar disfrute</button>}
          </div></td>
        </tr>)}
      </Table> : <EmptyLine>Sin novedades para esta consulta.</EmptyLine>}
    </Panel>
    {day && <DailyForm data={data} row={day === "new" ? undefined : day} employeeId={employeeId} save={save} onClose={() => setDay(null)}/>}
    {event && <EventForm data={data} kinds={allowed} employeeId={employeeId} save={save} onClose={() => setEvent(false)}/>}
    {deciding && <DecisionDialog title={`Decidir ${eventLabels[deciding.kind].toLocaleLowerCase("es-CO")}`}
      options={deciding.status === "pending" ? [{ value: "approved", label: "Aprobar" }, { value: "rejected", label: "Rechazar" }, { value: "cancelled", label: "Cancelar solicitud" }] : [{ value: "cancelled", label: "Cancelar solicitud" }]}
      onClose={() => setDeciding(null)} onSave={form => save("decide_event", {
        id: deciding.id, status: formText(form, "status"), reason: formText(form, "reason"),
      }, "Decisión registrada.")}/>}
    {taken && <FormDialog title="Confirmar disfrute de vacaciones" onClose={() => setTaken(null)} onSave={form => save("mark_vacation_taken", {
      id: taken.id, units: formText(form, "units"), reason: formText(form, "reason"),
    }, "Días disfrutados registrados.")}>
      <LabeledInput label="Días disfrutados" name="units" type="number" min="0" max={taken.units ?? undefined} step="0.01" defaultValue={taken.units ?? undefined} required/>
      <LabeledInput label="Motivo o soporte" name="reason" required/>
    </FormDialog>}
  </div>;
}

function DailyForm({ data, row, employeeId, save, onClose }: {
  data: PayrollInputs; row?: DailyEntry; employeeId: string; save: PayrollAction; onClose: () => void;
}) {
  return <FormDialog title={row ? "Editar jornada" : "Registrar jornada"} onClose={onClose}
    onSave={form => save("save_daily", {
      employee_id: row?.employee_id ?? formText(form, "employee_id"), work_date: row?.work_date ?? formText(form, "work_date"),
      present: formCheck(form, "present"), lunch: formCheck(form, "lunch"), check_in: formValue(form, "check_in"),
      check_out: formValue(form, "check_out"), notes: formValue(form, "notes"), reason: formValue(form, "reason"),
    }, "Jornada guardada.")}>
    {row ? <p className={`full ${styles.info}`}>{data.employees.find(employee => employee.id === row.employee_id)?.full_name} · {formatDate(row.work_date)}</p>
      : <><EmployeeSelect employees={data.employees} defaultValue={employeeId}/><LabeledInput label="Fecha" name="work_date" type="date" defaultValue={localToday()} required/></>}
    <CheckField label="Asistió" name="present" defaultChecked={row?.present ?? true}/>
    <CheckField label="Recibió almuerzo" name="lunch" defaultChecked={row?.lunch}/>
    <LabeledInput label="Hora de entrada" name="check_in" type="time" defaultValue={row?.check_in?.slice(0, 5)}/>
    <LabeledInput label="Hora de salida" name="check_out" type="time" defaultValue={row?.check_out?.slice(0, 5)}/>
    <Field label="Observación" full><textarea name="notes" defaultValue={row?.notes ?? undefined}/></Field>
    <LabeledInput label="Motivo de la corrección" name="reason" full required={Boolean(row)}/>
  </FormDialog>;
}

function EventForm({ data, kinds, employeeId, save, onClose }: {
  data: PayrollInputs; kinds: EventKind[]; employeeId: string; save: PayrollAction; onClose: () => void;
}) {
  const [kind, setKind] = useState(kinds[0]);
  const [starts, setStarts] = useState(localToday);
  const showPaymentOption = kind === "permission" || kind === "absence";
  const [paid, setPaid] = useState(true);
  const needsUnits = kind === "overtime" || kind === "vacation" || (showPaymentOption && !paid);
  const rule = activeRule(data.rules, starts);
  const rates = Object.entries(rule?.overtime_rates ?? {});
  const financial = economic.includes(kind);
  return <FormDialog title="Nueva novedad o solicitud" subtitle="Registra el evento para que se revise antes de aplicarlo a nómina." onClose={onClose}
    onSave={form => save("save_event", {
      employee_id: formText(form, "employee_id"), kind, start_on: formText(form, "start_on"), end_on: formValue(form, "end_on"),
      units: formValue(form, "units"), concept: formText(form, "concept"), amount: formValue(form, "amount"),
      paid: showPaymentOption ? paid : true, support: formValue(form, "support"), notes: formValue(form, "notes"),
      source_ref: formValue(form, "source_ref"), starts_at: formValue(form, "starts_at"), ends_at: formValue(form, "ends_at"),
    }, "Novedad registrada para revisión.")}>
    <EmployeeSelect employees={data.employees} defaultValue={employeeId}/>
    <Field label="Tipo"><select value={kind} onChange={row => { setKind(row.target.value as EventKind); setPaid(true); }}>
      {kinds.map(item => <option key={item} value={item}>{eventLabels[item]}</option>)}
    </select></Field>
    <LabeledInput label="Fecha inicial" name="start_on" type="date" value={starts} onChange={row => setStarts(row.target.value)} required/>
    {!financial && kind !== "overtime" && <LabeledInput label="Fecha final" name="end_on" type="date" min={starts} required={kind === "vacation"}/>}
    {kind === "permission" && <>
      <LabeledInput label="Hora inicial del permiso" name="starts_at" type="time"/>
      <LabeledInput label="Hora final del permiso" name="ends_at" type="time"/>
    </>}
    {kind === "overtime" ? <Field label="Tipo de extra o recargo"><select name="concept" defaultValue="" required>
      <option value="" disabled>{rates.length ? "Selecciona una tarifa vigente" : "Sin tarifas vigentes para esta fecha"}</option>
      {rates.map(([name, rate]) => <option key={name} value={name}>{name} · {rate} %</option>)}
    </select></Field> : <LabeledInput label="Concepto o motivo" name="concept" required/>}
    {showPaymentOption && <label className={styles.check}><input type="checkbox" checked={paid} onChange={row => setPaid(row.target.checked)}/><span>Con remuneración</span></label>}
    {needsUnits && <LabeledInput key={kind} label={kind === "overtime" ? "Horas a reconocer" : "Días"} name="units" type="number" min="0.01" max={kind === "overtime" ? "24" : undefined} step="0.01" required/>}
    {financial && <LabeledInput label="Valor aprobado (COP)" name="amount" type="number" min="0.01" step="0.01" required/>}
    {kind === "commission" && <LabeledInput label="Referencia única de Ventas" name="source_ref" required/>}
    <LabeledInput label="Referencia de soporte" name="support" required={kind === "fondetrefil"}/>
    <Field label={kind === "permission" || kind === "absence" || kind === "vacation" ? "Motivo y detalles de la solicitud" : "Observaciones"} full><textarea name="notes" required={kind === "permission" || kind === "absence" || kind === "vacation"}/></Field>
    {kind === "fondetrefil" && <p className={`full ${styles.info}`}>La integración con Fondetrefil está pendiente. Usa un soporte verificable para el ajuste individual.</p>}
  </FormDialog>;
}
