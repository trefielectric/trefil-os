"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { activeRule, can, cop, formatDate, localToday, type LaborRule, type PayrollAction, type PayrollInputs } from "@/lib/payroll/ui-types";
import { Badge, Field, Modal } from "./ui";
import { EmptyLine, FormDialog, LabeledInput, Panel, Table, formText, formValue } from "./payroll-ui";
import styles from "./payroll-module.module.css";

const rateFields = [
  ["health_employee_rate", "Salud a cargo del colaborador"], ["pension_employee_rate", "Pensión a cargo del colaborador"],
  ["health_employer_rate", "Salud a cargo de la empresa"], ["pension_employer_rate", "Pensión a cargo de la empresa"],
  ["arl_rate", "ARL"], ["compensation_rate", "Caja de compensación"], ["parafiscal_rate", "Otros parafiscales"],
  ["bonus_rate", "Prima"], ["severance_rate", "Cesantías"], ["severance_interest_rate", "Intereses de cesantías"], ["vacation_rate", "Provisión de vacaciones"],
] as const;
const moneyFields = [
  ["minimum_salary", "Salario mínimo mensual", true], ["transport_allowance", "Auxilio de transporte mensual", true],
  ["transport_salary_limit", "Tope salarial de auxilio de transporte", false], ["contribution_floor", "Piso de cotización mensual", false],
  ["contribution_ceiling", "Tope de cotización mensual", false],
] as const;
const optionalRates = [
  ["vacation_days_year", "Días de vacaciones por año", "0.01", "366", "0.01"],
  ["vacation_service_days_year", "Base de días de servicio por año", "1", "366", "0.01"],
  ["ipc_rate", "IPC (%)", "-100", "100", "0.0001"],
  ["minimum_increase_rate", "Variación decretada del mínimo (%)", "0", "100", "0.0001"],
] as const;

export function RulePanel({ data, save }: { data: PayrollInputs; save: PayrollAction }) {
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<LaborRule | null>(null);
  const today = localToday();
  return <Panel title="Parámetros laborales por vigencia" detail="Registra los valores revisados y su fuente antes de calcular un periodo."
    actions={can(data, "rules") && <button className="button button-primary" onClick={() => setEditing(true)}><Plus size={15}/>Nueva vigencia</button>}>
    {data.rules.length ? <Table columns={["Vigencia", "Fuente", "Salario mínimo", "Auxilio de transporte", "Estado", ""]}>
      {data.rules.map(row => {
        const state = row.effective_on > today ? "Programada" : row.effective_until && row.effective_until < today ? "Finalizada" : "Vigente";
        return <tr key={row.id}>
          <td>{formatDate(row.effective_on)} – {row.effective_until ? formatDate(row.effective_until) : "Abierta"}</td><td>{row.source}</td>
          <td className="amount">{cop(row.minimum_salary)}</td><td className="amount">{cop(row.transport_allowance)}</td>
          <td><Badge tone={state === "Vigente" ? "green" : "neutral"}>{state}</Badge></td>
          <td><button className={styles.link} onClick={() => setSelected(row)}>Ver parámetros</button></td>
        </tr>;
      })}
    </Table> : <EmptyLine>Sin vigencias registradas.</EmptyLine>}
    {selected && <Modal title="Parámetros de la vigencia" subtitle={selected.source} onClose={() => setSelected(null)} wide>
      <dl className={styles.details}>
        {moneyFields.map(([field, label]) => <div key={field}><dt>{label}</dt><dd>{selected[field] == null ? "—" : cop(selected[field])}</dd></div>)}
        {rateFields.map(([field, label]) => <div key={field}><dt>{label}</dt><dd>{selected[field]} %</dd></div>)}
        {optionalRates.map(([field, label]) => <div key={field}><dt>{label}</dt><dd>{selected[field] ?? "—"}</dd></div>)}
        {Object.entries(selected.overtime_rates).map(([label, rate]) => <div key={label}><dt>{label}</dt><dd>{rate} %</dd></div>)}
      </dl>
    </Modal>}
    {editing && <RuleForm previous={activeRule(data.rules, today)} save={save} onClose={() => setEditing(false)}/>}
  </Panel>;
}

function RuleForm({ previous, save, onClose }: { previous?: LaborRule; save: PayrollAction; onClose: () => void }) {
  const [rates, setRates] = useState(() => Object.entries(previous?.overtime_rates ?? {}).map(([name, rate], key) => ({ key, name, rate: String(rate) })));
  const [nextKey, setNextKey] = useState(rates.length);
  return <FormDialog title="Nueva vigencia de parámetros" subtitle="Cuando una vigencia anterior queda abierta, termina el día anterior a la nueva." onClose={onClose}
    onSave={form => {
      const multipliers = rates.map(row => [formText(form, `rate_name_${row.key}`), Number(formText(form, `rate_value_${row.key}`))] as const);
      if (new Set(multipliers.map(([name]) => name)).size !== multipliers.length) throw new Error("Cada tipo de extra o recargo debe tener un nombre único.");
      const vacation = formValue(form, "vacation_days_year");
      const service = formValue(form, "vacation_service_days_year");
      if (Boolean(vacation) !== Boolean(service)) throw new Error("Completa los dos parámetros de causación de vacaciones.");
      return save("save_rule", {
        effective_on: formText(form, "effective_on"), effective_until: formValue(form, "effective_until"),
        source: formText(form, "source"), reason: formText(form, "reason"), overtime_rates: Object.fromEntries(multipliers),
        ...Object.fromEntries([...moneyFields, ...rateFields, ...optionalRates].map(([field]) => [field, formValue(form, field)])),
      }, "Vigencia registrada.");
    }}>
    <LabeledInput label="Vigente desde" name="effective_on" type="date" required/>
    <LabeledInput label="Vigente hasta" name="effective_until" type="date"/>
    <LabeledInput label="Fuente oficial y revisión" name="source" required full/>
    {moneyFields.map(([field, label, required]) => <LabeledInput key={field} label={`${label} (COP)`} name={field} type="number" min={field === "minimum_salary" || field === "transport_salary_limit" || field === "contribution_ceiling" ? "0.01" : "0"} step="0.01" defaultValue={previous?.[field] ?? undefined} required={required}/>)}
    <fieldset className={styles.group}>
      <legend>Aportes y provisiones</legend>
      <div className={styles.form}>{rateFields.map(([field, label]) => <LabeledInput key={field} label={`${label} (%)`} name={field}
        type="number" min="0" max="100" step="0.0001" defaultValue={previous?.[field] ?? undefined} required/>)}</div>
    </fieldset>
    <fieldset className={styles.group}>
      <legend>Vacaciones e indicadores salariales</legend>
      <div className={styles.form}>{optionalRates.map(([field, label, min, max, step]) => <LabeledInput key={field} label={label} name={field}
        type="number" min={min} max={max} step={step} defaultValue={previous?.[field] ?? undefined}/>)}</div>
    </fieldset>
    <fieldset className={styles.group}>
      <legend>Horas extras y recargos</legend>
      {rates.map(row => <div key={row.key} className={`${styles.rows} ${styles.documentRows}`}>
        <LabeledInput label="Tipo de hora extra o recargo" name={`rate_name_${row.key}`} defaultValue={row.name} required/>
        <LabeledInput label="Porcentaje sobre la hora ordinaria" name={`rate_value_${row.key}`} hint="125 % equivale a 1,25 horas ordinarias." type="number"
          min="0.0001" max="1000" step="0.0001" defaultValue={row.rate} required/>
        <button type="button" className="button button-secondary" onClick={() => setRates(list => list.filter(item => item.key !== row.key))}>Quitar</button>
      </div>)}
      <button type="button" className="button button-secondary" onClick={() => { setRates(list => [...list, { key: nextKey, name: "", rate: "" }]); setNextKey(nextKey + 1); }}><Plus size={14}/>Añadir tipo</button>
    </fieldset>
    <Field label="Motivo o referencia de validación" full><textarea name="reason" required/></Field>
  </FormDialog>;
}
