"use client";

import {Quincena} from "./quincena";
import {SalaryDraft,needsDraft} from "./salary-draft";
import type {Planner} from "./payroll-planner";
import { useState } from "react";
import { ArrowRight, Calculator, Check, Download, FileText, Plus } from "lucide-react";
import { Badge, Field } from "./ui";
import { EmptyLine, FormDialog, LabeledInput, Panel, Summary, Table, describeError, formText, formValue } from "./payroll-ui";
import {
  amountCents, approved, cop, copCents, destinationLabels, formatDate, frequencyLabels, linePaymentStatus, localToday,
  periodLabels, periodRange, sumCents, type PayrollAction, type PayrollFrequency, type PayrollInputs, type PayrollItem,
  type PayrollLine, type PayrollPayment, type PayrollPeriod, type PayrollPeriods,
} from "@/lib/payroll/ui-types";
import styles from "./payroll-module.module.css";

type PeriodProps = { data: PayrollPeriods; periodId: string; selectPeriod: (id: string) => void };

function PeriodSelect({ data, periodId, selectPeriod }: PeriodProps) {
  return <Field label="Periodo"><select value={periodId} onChange={event => selectPeriod(event.target.value)}>
    {!data.periods.length && <option value="">Sin periodos registrados</option>}
    {data.periods.map(period => <option key={period.id} value={period.id}>{periodRange(period)} · {frequencyLabels[period.periodicity ?? "semimonthly"]} · {periodLabels[period.status]}</option>)}
  </select></Field>;
}

function PeriodBadge({ period }: { period: PayrollPeriod }) {
  return <Badge tone={period.status === "closed" || period.status === "paid" ? "green" : period.status === "partial" || period.status === "approved" ? "orange" : "blue"}>{periodLabels[period.status]}</Badge>;
}

function PayrollTotals({ period, lines, items, payments }: { period: PayrollPeriod; lines: PayrollLine[]; items: PayrollItem[]; payments: PayrollPayment[] }) {
  const lineIds = new Set(lines.map(line => line.id));
  const transferred = payments.filter(payment => lineIds.has(payment.line_id) && !payment.reversed);
  const paid = sumCents(transferred, row => row.amount);
  const due = sumCents(lines, line => line.net_before_fund) + sumCents(items.filter(item => item.category === "obligation" && lineIds.has(item.line_id)), item => item.amount);
  return <Summary items={[
    { label: "Devengado", value: copCents(sumCents(lines, line => line.earnings)) },
    { label: "Descuentos de empresa", value: copCents(sumCents(lines, line => line.company_deductions)) },
    { label: "Neto antes de Fondetrefil", value: copCents(sumCents(lines, line => line.net_before_fund)) },
    { label: "Descuentos Fondetrefil", value: copCents(sumCents(lines, line => line.fund_deductions)) },
    { label: "Neto al colaborador", value: copCents(sumCents(lines, line => line.net_pay)) },
    { label: "Costo empresarial", value: copCents(sumCents(lines, line => line.business_cost)), detail: "Incluye almuerzo cuando se registró" },
    { label: "Total autorizado", value: approved(period) ? copCents(due) : "Sin aprobar" },
    { label: "Desembolsado en Caja", value: copCents(paid) },
    { label: "Saldo aprobado", value: approved(period) ? copCents(due - paid) : "Sin aprobar" },
  ]}/>;
}

function presetPeriod(today: string, frequency: PayrollFrequency): [string, string] {
  const [year, month, day] = today.split("-").map(Number);
  const monthEnd = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const prefix = today.slice(0, 7);
  if (frequency === "monthly") return [`${prefix}-01`, `${prefix}-${monthEnd}`];
  return day <= 15 ? [`${prefix}-01`, `${prefix}-15`] : [`${prefix}-16`, `${prefix}-${monthEnd}`];
}

export function CalculationPanel({ data, periodId, selectPeriod, command, openCash, creating, dismiss, inputs, intake }: PeriodProps & {inputs:PayrollInputs;intake:Planner["intake"]; creating?:boolean; dismiss?:()=>void; command: PayrollAction; openCash?: () => void }) {
  const period = data.periods.find(item => item.id === periodId);
  const [draftId,setDraftId]=useState("");
  const sheet=period?.status==="draft"&&period.periodicity==="semimonthly"&&data.can_calculate;
  const basic=period?.status==="draft"&&data.can_calculate&&needsDraft({period,inputs,intake});
  const extraDraft=period?.status==="draft"&&data.can_calculate&&!basic&&intake.some(r=>!r.employee_id);
  const [action, setAction] = useState<"create" | "calculate" | "approve" | "close" | null>(null);
  const lines = data.lines.filter(line => line.period_id === periodId);
  const itemsForPeriod = new Set(lines.map(line => line.id));
  const items = data.items.filter(item => itemsForPeriod.has(item.line_id));
  const payments = data.payments.filter(payment => payment.period_id === periodId);
  const allReconciled = payments.filter(payment => !payment.reversed && payment.destination !== "obligation").every(payment => payment.reconciled);
  const actions = {
    calculate: { title: "Calcular nómina", note: "Se tomarán las condiciones vigentes y las novedades autorizadas del periodo. Revisa los importes antes de aprobar.", message: "Nómina calculada." },
    approve: { title: "Aprobar liquidación", note: "La aprobación fija los valores del periodo y autoriza sus saldos. Los desembolsos se registran en Caja.", message: "Liquidación aprobada." },
    close: { title: "Cerrar periodo", note: "El cierre requiere que los pagos a colaboradores y a Fondetrefil estén cubiertos y conciliados en Caja.", message: "Periodo cerrado." },
  };
  return <Panel title="Liquidación de nómina" actions={data.can_calculate && <button className="button button-primary" onClick={() => setAction("create")}><Plus size={16}/>Nuevo periodo</button>}>
    <div className={`${styles.inset} ${styles.stack}`}>
      <div className={styles.periodRow}>
        <PeriodSelect data={data} periodId={periodId} selectPeriod={selectPeriod}/>
        {period && <PeriodBadge period={period}/>}
        <div className={styles.actions}>
          {period && !sheet && extraDraft && <button className="button button-secondary" onClick={()=>setDraftId(period.id)}>Borrador con precargados</button>}
          {period && !(sheet&&basic) && data.can_calculate && ["draft", "calculated"].includes(period.status) &&
            <button className="button button-secondary" onClick={() => basic?setDraftId(period.id):setAction("calculate")}><Calculator size={15}/>{period.status === "calculated" ? "Recalcular" : "Calcular"}</button>}
          {period?.status === "calculated" && data.can_approve &&
            <button className="button button-primary" disabled={Boolean(period.pending_events)} onClick={() => setAction("approve")}><Check size={15}/>Aprobar</button>}
          {period && approved(period) && period.status !== "closed" && openCash &&
            <button className="button button-secondary" onClick={openCash}>Abrir Caja<ArrowRight size={15}/></button>}
          {period?.status === "paid" && allReconciled && data.can_pay &&
            <button className="button button-secondary" onClick={() => setAction("close")}>Cerrar periodo</button>}
        </div>
      </div>
      {period && sheet && <Quincena key={period.id+":"+((period as PayrollPeriod & {draft_revision?:number}).draft_revision??0)} period={period} inputs={inputs} intake={intake} command={command}/>}
      {period && !sheet && (basic||extraDraft) && (draftId===period.id || Boolean((period as PayrollPeriod & {draft_revision?:number}).draft_revision)) && <SalaryDraft key={period.id} period={period} inputs={inputs} intake={intake} command={command}/>}
      {!sheet && !basic && period?.manual_benefits && <BenefitEditor key={period.id+period.calculated_at} period={period} lines={lines} command={command} editable={data.can_calculate && period.status==="calculated"}/>}
      {period && lines.length > 0 && <PayrollTotals period={period} lines={lines} items={items} payments={payments}/>}
      {period && approved(period) && <p className={styles.subtle}>Aprobada el {formatDate(period.approved_at)} por {period.approved_by_name ?? period.approved_by ?? "usuario autorizado"}.</p>}
      {Boolean(period?.pending_events) && <p className={styles.info} role="status">{period?.pending_events} novedades por decidir antes de aprobar.</p>}
      {period && !sheet && !basic && period.status === "draft" && <p className={styles.subtle}>Calcula el periodo para revisar devengados, deducciones y costos.</p>}
    </div>
    {period && lines.length > 0 && <Table columns={["Colaborador", "Departamento / cargo", "Devengado", "Deducción empresa", "Neto antes del fondo", "Fondetrefil", "Neto final"]}>
      {lines.map(line => <tr key={line.id}>
        <td><strong>{line.employee_name}</strong><small>{line.paid_days} días liquidados</small></td>
        <td>{line.department}<small>{line.position}</small></td>
        <td className="amount">{cop(line.earnings)}</td><td className="amount">{cop(line.company_deductions)}</td>
        <td className="amount">{cop(line.net_before_fund)}</td><td className="amount">{cop(line.fund_deductions)}</td><td className="amount">{cop(line.net_pay)}</td>
      </tr>)}
    </Table>}
    {data.can_calculate && (action === "create" || creating) && <NewPeriod command={command} onClose={() => {setAction(null);dismiss?.()}}/>}
    {action && action !== "create" && period && <FormDialog title={actions[action].title} subtitle={periodRange(period)} onClose={() => setAction(null)} saveLabel={actions[action].title}
      onSave={() => command(action, { period_id: period.id }, actions[action].message)}>
      <p className={`full ${styles.info}`}>{actions[action].note} {sheet && action==="calculate" && "Este cálculo formal usa novedades aprobadas. No incorpora los cambios del borrador quincenal."} {period.manual_benefits && "Prestaciones manuales. Solo se incluirán los valores guardados. Verifica las exclusiones antes de aprobar."}</p>
    </FormDialog>}
  </Panel>;
}

function NewPeriod({ command, onClose }: { command: PayrollAction; onClose: () => void }) {
  const today = localToday();
  const [frequency, setFrequency] = useState<PayrollFrequency>("semimonthly");
  const [starts, setStarts] = useState(() => presetPeriod(today, "semimonthly")[0]);
  const [ends, setEnds] = useState(() => presetPeriod(today, "semimonthly")[1]);
  const [month, setMonth] = useState(today.slice(0, 7));
  return <FormDialog title="Nuevo periodo de nómina" onClose={onClose}
    onSave={form => {
      const [firstDay, lastDay] = frequency === "monthly" ? presetPeriod(`${month}-01`, frequency) : [starts, ends];
      return command("create", { starts_on: firstDay, ends_on: lastDay, periodicity: frequency, manual_benefits: form.has("manual_benefits"), basis_days: formValue(form, "basis_days") }, "Periodo creado.");
    }}>
    <div className="full" style={{gridColumn:"1 / -1",background:"rgba(72,167,199,.12)",padding:16,borderRadius:12}}>
      <label style={{display:"flex",gap:12,alignItems:"center",fontWeight:700,cursor:"pointer"}}><input style={{width:20,height:20,flexShrink:0,appearance:"auto"}} type="checkbox" name="manual_benefits"/> No incluir prestaciones de ley automáticamente</label>
      <p>Para todos los colaboradores. Al calcular, podrás ingresar manualmente la prima, las cesantías y sus intereses con las bases de Nómina. Los campos vacíos se excluyen.</p>
    </div>
    <Field label="Periodicidad"><select value={frequency} onChange={event => setFrequency(event.target.value as PayrollFrequency)}>
      {Object.entries(frequencyLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></Field>
    {frequency === "monthly" ? <LabeledInput label="Mes completo" type="month" value={month} onChange={event => setMonth(event.target.value)} required/> : <>
      <LabeledInput label="Fecha inicial" type="date" value={starts} onChange={event => setStarts(event.target.value)} required/>
      <LabeledInput label="Fecha final" type="date" min={starts} value={ends} onChange={event => setEnds(event.target.value)} required/>
    </>}
    <LabeledInput label="Días de base de cálculo" name="basis_days" type="number" min="0.01" max="30" step="0.01"
      hint="Base para la liquidación formal. En la planilla quincenal se usa medio salario."/>

  </FormDialog>;
}

export function PaymentHistory({ data, periodId, selectPeriod }: PeriodProps) {
  const [year, setYear] = useState("");
  const [month, setMonth] = useState("");
  const [half, setHalf] = useState("");
  const [department, setDepartment] = useState("");
  const [position, setPosition] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [download, setDownload] = useState(false);
  const [error, setError] = useState("");
  const filteredPeriods = data.periods.filter(item =>
    (!year || item.starts_on.startsWith(year)) &&
    (!month || item.starts_on.slice(5, 7) === month) &&
    (!half || (item.periodicity !== "monthly" && (half === "1" ? item.starts_on.slice(8) === "01" && item.ends_on.slice(8) === "15" : item.starts_on.slice(8) === "16"))) &&
    (!status || item.status === status));
  const period = filteredPeriods.find(item => item.id === periodId) ?? filteredPeriods[0];
  const periodLines = data.lines.filter(line => line.period_id === period?.id);
  const periodPayments = data.payments.filter(payment => payment.period_id === period?.id);
  const itemLineIds = new Set(data.items.filter(item => !category || item.category === category).map(item => item.line_id));
  const lines = periodLines.filter(line =>
    (!department || line.department === department) && (!position || line.position === position) &&
    (!employeeId || line.employee_id === employeeId) && (!category || itemLineIds.has(line.id)));
  const lineIds = new Set(lines.map(line => line.id));
  const items = data.items.filter(item => lineIds.has(item.line_id));
  const payments = periodPayments.filter(payment => lineIds.has(payment.line_id));
  const names = new Map(lines.map(line => [line.id, line.employee_name]));
  const years = [...new Set(data.periods.map(item => item.starts_on.slice(0, 4)))].sort().reverse();
  const departments = [...new Set(periodLines.map(line => line.department))].sort();
  const positions = [...new Set(periodLines.map(line => line.position))].sort();
  const people = [...new Map(periodLines.map(line => [line.employee_id, line.employee_name])).entries()];
  const states = Object.entries(periodLabels);
  const months = Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat("es-CO", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, i, 1))));
  async function exportFile(mode: "consolidated" | "individual" | "cash", line?: PayrollLine) {
    if (!period || download) return;
    setDownload(true);
    setError("");
    try {
      const { downloadPayslip, downloadPayrollConsolidated, downloadPayrollAccounting } = await import("@/lib/payroll/export");
      if (mode === "consolidated") await downloadPayrollConsolidated(period, lines, payments);
      if (mode === "individual" && line) await downloadPayslip(period, line, items, payments);
      if (mode === "cash") await downloadPayrollAccounting(period, lines, items, payments, "cash");
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setDownload(false);
    }
  }
  return <div className={styles.stack}>
    <Panel title="Histórico de liquidaciones" actions={period && lines.length > 0 && <>
      <button className="button button-secondary" disabled={download} onClick={() => { void exportFile("consolidated"); }}><Download size={15}/>Consolidado PDF</button>
      {data.can_pay && approved(period) && <button className="button button-secondary" disabled={download} onClick={() => { void exportFile("cash"); }}><Download size={15}/>Anexo para Caja</button>}
    </>}>
      <div className={styles.filters}>
        <Filter label="Año" value={year} onChange={setYear} items={years.map(item => [item, item])}/>
        <Filter label="Mes" value={month} onChange={setMonth} items={months.map((label, index) => [String(index + 1).padStart(2, "0"), label])}/>
        <Filter label="Quincena" value={half} onChange={setHalf} items={[["1", "Primera"], ["2", "Segunda"]]}/>
        <Filter label="Estado de pago" value={status} onChange={setStatus} items={states}/>
        <PeriodSelect data={{ ...data, periods: filteredPeriods }} periodId={period?.id ?? ""} selectPeriod={id => { selectPeriod(id); setDepartment(""); setPosition(""); setEmployeeId(""); }}/>
        <Filter label="Departamento" value={department} onChange={setDepartment} items={departments.map(item => [item, item])}/>
        <Filter label="Cargo" value={position} onChange={setPosition} items={positions.map(item => [item, item])}/>
        <Filter label="Colaborador" value={employeeId} onChange={setEmployeeId} items={people}/>
        <Filter label="Tipo de concepto" value={category} onChange={setCategory} items={[["earning", "Devengado"], ["deduction", "Deducción de empresa"], ["fund", "Fondetrefil"], ["obligation", "Obligación de ley"]]}/>
      </div>
      {error && <div className={styles.inset}><p className={styles.error} role="alert">{error}</p></div>}
      {period && lines.length > 0 ? <>
        <div className={styles.inset}><PayrollTotals period={period} lines={lines} items={items} payments={payments}/></div>
        <Table columns={["Colaborador", "Área / cargo", "Liquidado", "Autorizado", "Pagado al colaborador", "Saldo", "Estado", ""]}>
          {lines.map(line => {
            const paid = sumCents(payments.filter(payment => payment.line_id === line.id && payment.destination === "employee" && !payment.reversed), payment => payment.amount);
            return <tr key={line.id}>
              <td><strong>{line.employee_name}</strong></td><td>{line.department}<small>{line.position}</small></td>
              <td className="amount">{cop(line.net_pay)}</td><td className="amount">{approved(period) ? cop(line.net_pay) : "—"}</td>
              <td className="amount">{copCents(paid)}</td><td className="amount">{approved(period) ? copCents(amountCents(line.net_pay) - paid) : "—"}</td>
              <td>{approved(period) ? linePaymentStatus(line, payments) : periodLabels[period.status]}</td>
              <td>{approved(period) && <button className="button button-secondary" disabled={download} onClick={() => { void exportFile("individual", line); }}><FileText size={14}/>Comprobante</button>}</td>
            </tr>;
          })}
        </Table>
        {category && <Table columns={["Colaborador", "Concepto", "Valor COP"]}>
          {items.filter(item => item.category === category).map(item => <tr key={item.id}><td>{names.get(item.line_id)}</td><td>{item.label}</td><td className="amount">{cop(item.amount)}</td></tr>)}
        </Table>}
      </> : <EmptyLine>Sin liquidaciones para los filtros seleccionados.</EmptyLine>}
    </Panel>
    {period && <Panel title="Movimientos de Caja" detail={periodRange(period)}>
      {payments.length > 0 ? <Table columns={["Colaborador relacionado", "Destino", "Referencia", "Fecha", "Valor", "Conciliación"]}>
        {payments.map(row => <tr key={row.id}>
          <td>{names.get(row.line_id)}</td><td>{destinationLabels[row.destination]}</td><td>{row.reference}</td>
          <td>{formatDate(row.paid_on)}</td><td className="amount">{cop(row.amount)}</td>
          <td><Badge tone={row.reversed ? "red" : row.reconciled ? "green" : "orange"}>{row.reversed ? "Reversado" : row.reconciled ? "Conciliado" : "Pendiente"}</Badge></td>
        </tr>)}
      </Table> : <EmptyLine>Sin desembolsos de Caja para esta consulta.</EmptyLine>}
    </Panel>}
  </div>;
}

function Filter({ label, value, onChange, items }: { label: string; value: string; onChange: (value: string) => void; items: [string, string][] }) {
  return <Field label={label}><select value={value} onChange={event => onChange(event.target.value)}>
    <option value="">Todos</option>{items.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
  </select></Field>;
}

export function LegalObligations({ data, periodId, selectPeriod }: PeriodProps) {
  const period = data.periods.find(item => item.id === periodId);
  const lines = data.lines.filter(line => line.period_id === periodId);
  const lineMap = new Map(lines.map(line => [line.id, line]));
  const [concept, setConcept] = useState("");
  const [loadingDownload, setLoadingDownload] = useState(false);
  const [error, setError] = useState("");
  const obligations = data.items.filter(item => item.category === "obligation" && lineMap.has(item.line_id));
  const rows = obligations.filter(item => !concept || item.code === concept);
  const rowIds = new Set(rows.map(item => item.id));
  const payments = data.payments.filter(payment => payment.period_id === periodId && payment.item_id && rowIds.has(payment.item_id));
  const accrued = sumCents(rows, row => row.amount);
  const paid = sumCents(payments.filter(payment => !payment.reversed), row => row.amount);
  async function download() {
    if (!period || loadingDownload) return;
    setLoadingDownload(true);
    setError("");
    try {
      const { downloadPayrollAccounting } = await import("@/lib/payroll/export");
      await downloadPayrollAccounting(period, lines, rows, payments, "obligations");
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setLoadingDownload(false);
    }
  }
  return <Panel title="Causación y pagos" detail="Incluye aportes, prestaciones y provisiones de vacaciones por periodo."
    actions={rows.length > 0 && <button className="button button-secondary" disabled={loadingDownload} onClick={() => { void download(); }}><Download size={15}/>Exportar obligaciones</button>}>
    <div className={styles.filters}>
      <PeriodSelect data={data} periodId={periodId} selectPeriod={id => { selectPeriod(id); setConcept(""); }}/>
      <Filter label="Concepto" value={concept} onChange={setConcept} items={[...new Map(obligations.map(item => [item.code, item.label])).entries()]}/>
    </div>
    {error && <div className={styles.inset}><p className={styles.error} role="alert">{error}</p></div>}
    {rows.length > 0 ? <>
      <div className={styles.inset}><Summary items={[
        { label: "Valor causado", value: copCents(accrued) },
        { label: "Pagado en Caja", value: copCents(paid) },
        { label: "Saldo", value: copCents(accrued - paid) },
      ]}/></div>
      <Table columns={["Colaborador", "Concepto", "Causado", "Pagado", "Saldo", "Referencias de Caja"]}>
        {rows.map(item => {
          const transactions = payments.filter(payment => payment.item_id === item.id && !payment.reversed);
          const amountPaid = sumCents(transactions, payment => payment.amount);
          return <tr key={item.id}>
            <td>{lineMap.get(item.line_id)?.employee_name}</td><td>{item.label}</td><td className="amount">{cop(item.amount)}</td>
            <td className="amount">{copCents(amountPaid)}</td><td className="amount">{copCents(amountCents(item.amount) - amountPaid)}</td>
            <td>{transactions.map(payment => payment.reference).join(", ") || "—"}</td>
          </tr>;
        })}
      </Table>
    </> : <EmptyLine>Sin obligaciones calculadas para esta consulta.</EmptyLine>}
  </Panel>;
}

export function VacationRegister({ inputs }: { inputs: PayrollInputs }) {
  const names = new Map(inputs.employees.map(employee => [employee.id, employee.full_name]));
  const balances = inputs.vacation_balances ?? [];
  const days = (value?: number | string | null) => value == null ? "Por completar" : Number(value).toLocaleString("es-CO", { maximumFractionDigits: 2 });
  return <Panel title="Saldo de vacaciones">
    {balances.length ? <Table columns={["Colaborador", "Fecha de corte", "Causados", "Solicitados", "Aprobados pendientes", "Disfrutados", "Disponibles"]}>
      {balances.map(row => <tr key={row.employee_id}>
        <td>{names.get(row.employee_id) ?? "Colaborador"}</td><td>{formatDate(row.as_of)}</td><td>{days(row.accrued)}</td>
        <td>{days(row.requested)}</td><td>{days(row.approved)}</td><td>{days(row.taken)}</td><td>{days(row.remaining)}</td>
      </tr>)}
    </Table> : <EmptyLine>Sin saldos de vacaciones disponibles.</EmptyLine>}
  </Panel>;
}

export function TerminationBalances({ inputs, data, openCash }: { inputs: PayrollInputs; data: PayrollPeriods; openCash?: () => void }) {
  const retired = inputs.employees.filter(employee => employee.ended_on);
  const authorizedPeriods = new Set(data.periods.filter(approved).map(period => period.id));
  const obligationsByLine = new Map<string, PayrollItem[]>();
  for (const item of data.items.filter(item => item.category === "obligation")) {
    const list = obligationsByLine.get(item.line_id);
    if (list) list.push(item);
    else obligationsByLine.set(item.line_id, [item]);
  }
  return <Panel title="Saldos por terminación" detail="Aportes y prestaciones aprobadas que se han causado en Nómina hasta el retiro. Los pagos se registran en Caja."
    actions={openCash && retired.length > 0 && <button className="button button-secondary" onClick={openCash}>Abrir Caja<ArrowRight size={14}/></button>}>
    {retired.length ? <Table columns={["Colaborador", "Fecha de retiro", "Obligaciones aprobadas", "Pagado", "Saldo pendiente", "Referencias de Caja"]}>
      {retired.map(employee => {
        const lines = data.lines.filter(line => line.employee_id === employee.id && authorizedPeriods.has(line.period_id));
        const ids = new Set(lines.map(line => line.id));
        const obligations = lines.flatMap(line => obligationsByLine.get(line.id) ?? []);
        const transferred = data.payments.filter(payment => ids.has(payment.line_id) && payment.destination === "obligation" && !payment.reversed);
        const due = sumCents(obligations, item => item.amount);
        const paid = sumCents(transferred, payment => payment.amount);
        return <tr key={employee.id}>
          <td>{employee.full_name}</td><td>{formatDate(employee.ended_on)}</td><td>{obligations.length ? copCents(due) : "Sin causación aprobada"}</td>
          <td>{copCents(paid)}</td><td>{obligations.length ? copCents(due - paid) : "—"}</td>
          <td>{transferred.map(payment => payment.reference).join(", ") || "—"}</td>
        </tr>;
      })}
    </Table> : <EmptyLine>Sin colaboradores con fecha de retiro registrada.</EmptyLine>}
  </Panel>;
}

function BenefitEditor({period,lines,command,editable}:{period:PayrollPeriod;lines:PayrollLine[];command:PayrollAction;editable:boolean}){
 const [open,setOpen]=useState(false);
 const codes=["bonus","severance","severance_interest"];
 const labels=["Prima","Cesantías","Intereses sobre cesantías"];
 const entries=period.benefit_entries??{};
 return <div className={styles.stack}><strong>Prestaciones manuales · todos los colaboradores</strong>
 {!lines.length?<p>Selecciona Calcular para obtener las bases. Los valores de referencia no se incluyen automáticamente.</p>:<>
 <Table columns={["Colaborador",...labels]}>{lines.map(l=><tr key={l.id}><td>{l.employee_name}</td>{codes.map(c=><td key={c}>{entries[l.employee_id]?.[c]?cop(entries[l.employee_id][c]):"Excluida"}<small>Referencia {cop(l.benefit_reference?.[c]?.suggested)}</small></td>)}</tr>)}</Table>
 {editable&&<button className="button button-secondary" onClick={()=>setOpen(true)}>Ingresar valores manuales</button>}
 {open&&<FormDialog title="Prestaciones por colaborador" subtitle="En blanco se excluye el concepto. Los valores están en COP." saveLabel="Guardar y recalcular" onClose={()=>setOpen(false)} onSave={async form=>{
 const values:Record<string,Record<string,string>>={};
 for(const l of lines){const row:Record<string,string>={};for(const c of codes){const v=String(form.get(l.id+c)??"");if(v)row[c]=v;}values[l.employee_id]=row;}
 await command("calculate",{period_id:period.id,version:period.calculated_at,benefit_entries:values},"Prestaciones guardadas y nómina recalculada.");
 }}>
 {lines.map(l=><fieldset key={l.id} className="full"><legend>{l.employee_name}</legend>{codes.map((c,i)=>{const r=l.benefit_reference?.[c];return <LabeledInput key={c} label={labels[i]} name={l.id+c} type="number" min="0" step="0.01" defaultValue={entries[l.employee_id]?.[c]??""} hint={"Base "+cop(r?.base)+" · "+r?.rate+" % · Referencia "+cop(r?.suggested)}/>})}</fieldset>)}
 </FormDialog>}
 </>}
 </div>
}
