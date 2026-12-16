"use client";

import { useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { divideRounded, fromCents } from "@/lib/finance/money";
import {
  activeRule, amountCents, can, cop, copCents, currentSalaries, formatDate, localToday, sumCents,
  type PayrollAction, type PayrollInputs, type PayrollLine, type Salary, type Withholding,
} from "@/lib/payroll/ui-types";
import { Field } from "./ui";
import {
  CheckField, DecisionBadge, DecisionDialog, EmployeeSelect, EmptyLine, FormDialog, LabeledInput, Panel, Summary,
  Table, formCheck, formText, formValue,
} from "./payroll-ui";
import styles from "./payroll-module.module.css";

type Props = { data: PayrollInputs; save: PayrollAction; periodLines: PayrollLine[] };

export function SalaryPanels({ data, save, periodLines }: Props) {
  const [salary, setSalary] = useState<{ employeeId?: string; suggested?: string; date?: string } | null>(null);
  const [deciding, setDeciding] = useState<string | null>(null);
  const [withholding, setWithholding] = useState<"new" | Withholding | null>(null);
  const [grouping, setGrouping] = useState<"department" | "position" | "employee">("department");
  const today = localToday();
  const current = currentSalaries(data.salaries, today);
  const workers = data.employees.filter(item => item.active && current.has(item.id));
  const names = new Map(data.employees.map(item => [item.id, item.full_name]));
  const groups = new Map<string, { label: string; people: typeof workers }>();
  for (const employee of workers) {
    const label = grouping === "department" ? employee.department : grouping === "position" ? employee.job_title : employee.full_name;
    const key = grouping === "employee" ? employee.id : label;
    const entry = groups.get(key);
    if (entry) entry.people.push(employee);
    else groups.set(key, { label, people: [employee] });
  }
  return <div className={styles.stack}>
    <Panel title="Estructura salarial" actions={can(data, "manage") && <button className="button button-primary" disabled={!data.employees.length} onClick={() => setSalary({})}><Plus size={15}/>Proponer salario</button>}>
      <div className={styles.filters}>
        <Field label="Nivel de consulta"><select value={grouping} onChange={event => setGrouping(event.target.value as typeof grouping)}>
          <option value="department">Departamento</option><option value="position">Cargo</option><option value="employee">Colaborador</option>
        </select></Field>
      </div>
      {groups.size ? <Table columns={["Grupo", "Colaboradores", "Masa salarial mensual", "Jornada", "Hora ordinaria de referencia", "Devengado calculado", "Costo calculado"]}>
        {[...groups.entries()].map(([key, { label, people }]) => {
          const ids = new Set(people.map(row => row.id));
          const related = periodLines.filter(row => ids.has(row.employee_id));
          const salaries = people.map(row => current.get(row.id)!);
          const hours = [...new Set(salaries.map(row => String(row.weekly_hours)))];
          const hourly = [...new Set(salaries.map(row => row.monthly_hours ? copCents(divideRounded(amountCents(row.monthly_salary) * 100n, amountCents(row.monthly_hours))) : "—"))];
          return <tr key={key}>
            <td>{label}</td><td>{people.length}</td><td className="amount">{copCents(sumCents(salaries, row => row.monthly_salary))}</td>
            <td>{hours.length === 1 ? `${hours[0]} h semanales` : "Varias jornadas"}</td><td>{hourly.length === 1 ? hourly[0] : "Varias tarifas"}</td>
            <td className="amount">{related.length ? copCents(sumCents(related, row => row.earnings)) : "—"}</td>
            <td className="amount">{related.length ? copCents(sumCents(related, row => row.business_cost)) : "—"}</td>
          </tr>;
        })}
      </Table> : <EmptyLine>Aún no hay salarios aprobados vigentes.</EmptyLine>}
    </Panel>
    <Simulator data={data} startProposal={(employeeId, suggested, date) => setSalary({ employeeId, suggested, date })}/>
    <Panel title="Historial salarial y propuestas" detail="Cada modificación conserva su vigencia y queda registrada con la decisión de quien la valida.">
      {data.salaries.length ? <Table columns={["Colaborador", "Vigencia", "Salario mensual", "Jornada", "Periodicidad", "Estado", ""]}>
        {data.salaries.map(row => <tr key={row.id}>
          <td>{names.get(row.employee_id) ?? "Colaborador"}</td><td>{formatDate(row.effective_on)}</td>
          <td className="amount">{cop(row.monthly_salary)}</td><td>{row.weekly_hours} h semanales<small>{row.monthly_hours} h mensuales</small></td>
          <td>{row.periodicity === "monthly" ? "Mensual" : "Quincenal"}</td>
          <td><DecisionBadge status={row.status}/>{row.decision_reason && <small>{row.decision_reason}</small>}</td>
          <td>{row.status === "pending" && can(data, "approve") && <button className="button button-secondary" onClick={() => setDeciding(row.id)}>Decidir</button>}</td>
        </tr>)}
      </Table> : <EmptyLine>Sin condiciones salariales registradas.</EmptyLine>}
    </Panel>
    <Panel title="Retenciones manuales" detail="Las retenciones de empresa se aplican según su vigencia en la liquidación."
      actions={can(data, "manage") && <button className="button button-secondary" disabled={!data.employees.length} onClick={() => setWithholding("new")}><Plus size={15}/>Nueva retención</button>}>
      {data.withholdings.length ? <Table columns={["Colaborador", "Concepto", "Valor / tasa", "Vigencia", "Soporte", "Estado", ""]}>
        {data.withholdings.map(row => <tr key={row.id}>
          <td>{names.get(row.employee_id) ?? "Colaborador"}</td><td>{row.concept}</td><td>{row.rate == null ? cop(row.amount) : `${row.rate} %`}</td>
          <td>{formatDate(row.start_on)} – {row.end_on ? formatDate(row.end_on) : "Sin fin"}</td><td>{row.support}</td>
          <td>{row.active ? "Activa" : "Inactiva"}</td><td>{can(data, "manage") && <button className="button button-secondary" onClick={() => setWithholding(row)}><Pencil size={14}/>Editar</button>}</td>
        </tr>)}
      </Table> : <EmptyLine>Sin retenciones registradas.</EmptyLine>}
    </Panel>
    {salary && <SalaryForm data={data} employeeId={salary.employeeId} suggested={salary.suggested} date={salary.date} save={save} onClose={() => setSalary(null)}/>}
    {deciding && <DecisionDialog title="Decidir propuesta salarial" options={[{ value: "approved", label: "Aprobar" }, { value: "rejected", label: "Rechazar" }]} onClose={() => setDeciding(null)}
      onSave={form => save("decide_salary", { id: deciding, status: formText(form, "status"), reason: formText(form, "reason") }, "Decisión salarial registrada.")}/>}
    {withholding && <WithholdingForm data={data} row={withholding === "new" ? undefined : withholding} save={save} onClose={() => setWithholding(null)}/>}
  </div>;
}

function Simulator({ data, startProposal }: { data: PayrollInputs; startProposal: (employeeId: string, amount: string, date: string) => void }) {
  const [mode, setMode] = useState<"ipc" | "minimum" | "custom">("custom");
  const [custom, setCustom] = useState("");
  const [date, setDate] = useState(localToday);
  const [department, setDepartment] = useState("");
  const [position, setPosition] = useState("");
  const rule = activeRule(data.rules, date);
  const rate = mode === "ipc" ? rule?.ipc_rate : mode === "minimum" ? rule?.minimum_increase_rate : custom;
  const rateString = String(rate ?? "");
  const validRate = /^-?\d+(\.\d{1,4})?$/.test(rateString) && Number(rateString) >= -100 && Number(rateString) <= 1000;
  const salaries = currentSalaries(data.salaries, localToday());
  const workers = data.employees.filter(row => row.active && salaries.has(row.id));
  const departments = [...new Set(workers.map(row => row.department))].sort();
  const positions = [...new Set(workers.map(row => row.job_title))].sort();
  const projections = workers.filter(row => (!department || row.department === department) && (!position || row.job_title === position))
    .map(employee => {
      const salary = salaries.get(employee.id)!;
      const base = amountCents(salary.monthly_salary);
      // In this scenario the new floor affects only salaries that fall below it.
      const threshold = rule ? divideRounded(amountCents(rule.minimum_salary) * BigInt(Math.round(Number(salary.minimum_salary_factor) * 10000)), 10000n) : undefined;
      const suggestion = !validRate ? undefined
        : mode === "minimum" ? threshold == null ? undefined : base < threshold ? threshold : base
        : base + divideRounded(base * BigInt(Math.round(Number(rateString) * 10000)), 1000000n);
      return { employee, salary, base, threshold, suggestion };
    });
  const currentTotal = projections.reduce((sum, row) => sum + row.base, 0n);
  const delta = projections.reduce((sum, row) => sum + (row.suggestion == null ? 0n : row.suggestion - row.base), 0n);
  return <Panel title="Simulador de incrementos" detail="Compara escenarios por cargo y departamento. Los cambios pasan por una propuesta individual con fecha y aprobación.">
    <div className={styles.filters}>
      <Field label="Indicador"><select value={mode} onChange={event => setMode(event.target.value as typeof mode)}>
        <option value="custom">Porcentaje libre</option><option value="ipc">IPC</option><option value="minimum">Variación decretada del mínimo</option>
      </select></Field>
      <LabeledInput label="Vigencia del escenario" type="date" value={date} onChange={event => setDate(event.target.value)}/>
      {mode === "custom" && <LabeledInput label="Aumento (%)" type="number" min="-100" max="1000" step="0.01" value={custom} onChange={event => setCustom(event.target.value)}/>}
      <Field label="Departamento"><select value={department} onChange={event => setDepartment(event.target.value)}><option value="">Todos</option>{departments.map(row => <option key={row}>{row}</option>)}</select></Field>
      <Field label="Cargo"><select value={position} onChange={event => setPosition(event.target.value)}><option value="">Todos</option>{positions.map(row => <option key={row}>{row}</option>)}</select></Field>
    </div>
    <div className={`${styles.inset} ${styles.stack}`}>
      {mode !== "custom" && <p className={styles.subtle}>{validRate && rule ? `${rateString} % · Vigencia ${formatDate(rule.effective_on)} · Fuente ${rule.source}` : "Sin indicador registrado para la fecha seleccionada."}</p>}
      <Summary items={[
        { label: "Salario base del grupo", value: copCents(currentTotal), detail: "Mensual" },
        { label: "Costo salarial adicional mensual", value: validRate ? copCents(delta) : "—" },
        { label: "Costo salarial adicional anual", value: validRate ? copCents(delta * 12n) : "—" },
      ]}/>
    </div>
    {projections.length ? <Table columns={["Colaborador", "Departamento / cargo", "Salario actual", "Sugerido", "Diferencia mensual", "Diferencia anual", ""]}>
      {projections.map(({ employee, base, threshold, suggestion }) => {
        const below = suggestion != null && threshold != null && suggestion < threshold;
        return <tr key={employee.id}>
          <td>{employee.full_name}</td><td>{employee.department}<small>{employee.job_title}</small></td>
          <td className="amount">{copCents(base)}</td><td>{suggestion == null ? "—" : copCents(suggestion)}{below && <small>Inferior al mínimo aplicable</small>}</td>
          <td>{suggestion == null ? "—" : copCents(suggestion - base)}</td><td>{suggestion == null ? "—" : copCents((suggestion - base) * 12n)}</td>
          <td>{suggestion != null && can(data, "manage") && <button className="button button-secondary" onClick={() => startProposal(employee.id, fromCents(suggestion), date)}>Crear propuesta</button>}</td>
        </tr>;
      })}
    </Table> : <EmptyLine>El simulador usa salarios vigentes previamente aprobados.</EmptyLine>}
  </Panel>;
}

function SalaryForm({ data, employeeId, suggested, date, save, onClose }: {
  data: PayrollInputs; employeeId?: string; suggested?: string; date?: string; save: PayrollAction; onClose: () => void;
}) {
  const [effective, setEffective] = useState(date || localToday());
  const [monthly, setMonthly] = useState(suggested ?? "");
  const [factor, setFactor] = useState("");
  const previous: Salary | undefined = employeeId ? currentSalaries(data.salaries, localToday()).get(employeeId) : undefined;
  const multiplier = Number(factor || previous?.minimum_salary_factor || 1);
  const rule = activeRule(data.rules, effective);
  const below = rule && monthly && Number(monthly) < Number(rule.minimum_salary) * multiplier;
  return <FormDialog title="Propuesta salarial individual" subtitle="La condición empezará en la fecha indicada después de la aprobación." onClose={onClose}
    onSave={form => {
      if (below) throw new Error("El salario propuesto es inferior al mínimo aplicable.");
      return save("save_salary", {
        employee_id: formText(form, "employee_id"), effective_on: formText(form, "effective_on"),
        monthly_salary: formText(form, "monthly_salary"), monthly_hours: formText(form, "monthly_hours"), weekly_hours: formText(form, "weekly_hours"),
        minimum_salary_factor: formText(form, "minimum_salary_factor"), transport_eligible: formCheck(form, "transport_eligible"),
        lunch_cost: formText(form, "lunch_cost"), periodicity: formText(form, "periodicity"), notes: formValue(form, "notes"),
      }, "Propuesta registrada para aprobación.");
    }}>
    <EmployeeSelect employees={data.employees} defaultValue={employeeId}/>
    <LabeledInput label="Vigencia desde" name="effective_on" type="date" value={effective} onChange={event => setEffective(event.target.value)} required/>
    <LabeledInput label="Salario mensual (COP)" name="monthly_salary" type="number" min="0.01" step="0.01" value={monthly} onChange={event => setMonthly(event.target.value)} required/>
    <LabeledInput label="Factor de salario mínimo" name="minimum_salary_factor" type="number" min="0.0001" max="1" step="0.0001"
      defaultValue={previous?.minimum_salary_factor ?? "1"} onChange={event => setFactor(event.target.value)} hint="Usa 1 para jornada completa. Justifica un factor inferior." required/>
    <LabeledInput label="Horas de jornada semanal" name="weekly_hours" type="number" min="1" max="168" step="0.01" defaultValue={previous?.weekly_hours} required/>
    <LabeledInput label="Divisor mensual de horas" name="monthly_hours" type="number" min="1" max="744" step="0.01" defaultValue={previous?.monthly_hours} required/>
    <Field label="Periodicidad"><select name="periodicity" defaultValue={previous?.periodicity ?? "semimonthly"}><option value="semimonthly">Quincenal</option><option value="monthly">Mensual</option></select></Field>
    <LabeledInput label="Costo de almuerzo por día (COP)" name="lunch_cost" type="number" min="0" step="0.01" defaultValue={previous?.lunch_cost ?? "0"} required/>
    <CheckField label="Cumple las condiciones del auxilio de transporte" name="transport_eligible" defaultChecked={previous?.transport_eligible}/>
    <Field label="Motivo y reglas particulares" full><textarea name="notes" required/></Field>
    {below ? <p className={`full ${styles.error}`}>El salario ingresado está por debajo del mínimo aplicable.</p>
      : rule && <p className={`full ${styles.info}`}>Salario mínimo mensual de referencia: {cop(rule.minimum_salary)}.</p>}
  </FormDialog>;
}

function WithholdingForm({ data, row, save, onClose }: { data: PayrollInputs; row?: Withholding; save: PayrollAction; onClose: () => void }) {
  const [mode, setMode] = useState(row?.rate != null ? "rate" : "amount");
  return <FormDialog title={row ? "Editar retención" : "Nueva retención"} onClose={onClose}
    onSave={form => save("save_withholding", {
      id: row?.id, employee_id: formText(form, "employee_id"), concept: formText(form, "concept"),
      amount: mode === "amount" ? formText(form, "amount") : null, rate: mode === "rate" ? formText(form, "rate") : null,
      start_on: formText(form, "start_on"), end_on: formValue(form, "end_on"), support: formText(form, "support"),
      active: formCheck(form, "active"), reason: formValue(form, "reason"),
    }, "Retención guardada.")}>
    <EmployeeSelect employees={data.employees} defaultValue={row?.employee_id}/>
    <LabeledInput label="Concepto" name="concept" defaultValue={row?.concept} required/>
    <Field label="Forma de cálculo"><select value={mode} onChange={event => setMode(event.target.value)}><option value="amount">Importe fijo</option><option value="rate">Porcentaje</option></select></Field>
    <LabeledInput key={mode} label={mode === "amount" ? "Importe por periodo (COP)" : "Porcentaje (%)"} name={mode}
      type="number" min="0.01" max={mode === "rate" ? "100" : undefined} step="0.01" defaultValue={mode === "rate" ? row?.rate ?? undefined : row?.amount ?? undefined} required/>
    <LabeledInput label="Vigente desde" name="start_on" type="date" defaultValue={row?.start_on ?? localToday()} required/>
    <LabeledInput label="Vigente hasta" name="end_on" type="date" defaultValue={row?.end_on ?? undefined}/>
    <LabeledInput label="Referencia de soporte" name="support" defaultValue={row?.support} required={!row || can(data, "sensitive")} hint={row && !can(data, "sensitive") ? "Si queda vacío, se conserva el soporte existente." : undefined}/>
    <CheckField label="Retención activa" name="active" defaultChecked={row?.active ?? true}/>
    <Field label="Motivo" full><textarea name="reason" required={Boolean(row)}/></Field>
  </FormDialog>;
}
