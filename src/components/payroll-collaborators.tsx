"use client";

import { useId, useState } from "react";
import type {Planner} from "./payroll-planner";
import { Pencil, Plus } from "lucide-react";
import { Badge, Field, Modal } from "./ui";
import {
  EmptyLine, FormDialog, LabeledInput, Panel, Table, formText, formValue,
} from "./payroll-ui";
import {
  can, cop, currentSalaries, formatDate, localToday, type Employee, type PayrollAction, type PayrollInputs,
} from "@/lib/payroll/ui-types";
import styles from "./payroll-module.module.css";

const affiliationFields = [
  ["eps", "EPS"], ["pension", "Fondo de pensión"], ["arl", "ARL"], ["compensation", "Caja de compensación"], ["severance", "Fondo de cesantías"],
] as const;

export function Collaborators({ data, save,intake,pick }: { intake:Planner["intake"];pick:(id:string)=>void; data: PayrollInputs; save: PayrollAction }) {
  const [draft,setDraft]=useState<Planner["intake"][number]>()
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");
  const [employment, setEmployment] = useState("");
  const [detail, setDetail] = useState<Employee | null>(null);
  const [editing, setEditing] = useState<Employee | "new" | null>(null);
  const sensitive = can(data, "sensitive");
  const manage = can(data, "manage");
  const salaries = currentSalaries(data.salaries, localToday());
  const departments = [...new Set(data.employees.map(employee => employee.department))].sort();
  const rows = data.employees.filter(row =>
    (!department || row.department === department) &&
    (!employment || row.active === (employment === "active")) &&
    (!search || `${row.full_name} ${row.job_title} ${row.document_number ?? ""}`.toLocaleLowerCase("es-CO").includes(search.trim().toLocaleLowerCase("es-CO"))));
  return <div className={styles.stack}>
    {!!intake.length&&<Panel title="Fichas del Excel por completar" detail="Verifica cada vínculo antes de activarlo. El salario mensual de referencia requiere registro y aprobación en Salarios."><Table columns={["Nombre","Cargo","Referencia mensual",""]}>{intake.map(t=><tr key={t.id}><td>{t.full_name}</td><td>{t.job_title}</td><td>{cop(t.monthly)}</td><td><button className="button button-secondary" onClick={()=>{setDraft(t);setEditing("new")}}>Completar ficha</button></td></tr>)}</Table></Panel>}
    <Panel title="Base de datos de colaboradores" actions={manage && sensitive && <button className="button button-primary" onClick={() => setEditing("new")}><Plus size={16}/>Nuevo colaborador</button>}>
      <div className={styles.filters}>
        <LabeledInput label="Buscar colaborador" type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Nombre o cargo"/>
        <Field label="Departamento"><select value={department} onChange={event => setDepartment(event.target.value)}>
          <option value="">Todos</option>{departments.map(name => <option key={name}>{name}</option>)}
        </select></Field>
        <Field label="Vinculación"><select value={employment} onChange={event => setEmployment(event.target.value)}>
          <option value="">Todas</option><option value="active">Activos</option><option value="inactive">Inactivos</option>
        </select></Field>
      </div>
      {rows.length ? <Table columns={["Colaborador", "Departamento", "Cargo", "Ingreso", "Salario vigente", "Estado", ""]}>
        {rows.map(row => <tr key={row.id}>
          <td><button className={styles.link} onClick={() => {pick(row.id);setDetail(row)}}>{row.full_name}</button>{row.document_number && <small>{row.document_type} · {row.document_number}</small>}</td>
          <td>{row.department}</td><td>{row.job_title}</td><td>{formatDate(row.hired_on)}</td>
          <td>{salaries.has(row.id) ? cop(salaries.get(row.id)?.monthly_salary) : "—"}</td>
          <td><Badge tone={row.active ? "green" : "neutral"}>{row.active ? "Activo" : "Inactivo"}</Badge></td>
          <td>{manage && <button className="button button-secondary" onClick={() => setEditing(row)}><Pencil size={14}/>Editar</button>}</td>
        </tr>)}
      </Table> : <EmptyLine>{data.employees.length ? "Sin colaboradores para esta búsqueda." : "Aún no hay colaboradores registrados en Nómina."}</EmptyLine>}
    </Panel>
    {sensitive && !!data.audit?.length && <AuditTable rows={data.audit}/>}
    {detail && <EmployeeDetails employee={detail} sensitive={sensitive} onClose={() => setDetail(null)}/>}
    {editing && <EmployeeForm key={editing === "new" ? "new" : editing.id}
      draft={draft} employee={editing === "new" ? undefined : editing} employees={data.employees} sensitive={sensitive} onClose={() => {setDraft(undefined);setEditing(null)}} save={save}/>}
  </div>;
}

function EmployeeDetails({ employee, onClose, sensitive }: { employee: Employee; onClose: () => void; sensitive: boolean }) {
  const detail = [
    ["Departamento", employee.department], ["Cargo", employee.job_title], ["Tipo de contrato", employee.contract_type],
    ["Fecha de ingreso", formatDate(employee.hired_on)], ["Fecha de retiro", formatDate(employee.ended_on)],
    ...(sensitive ? [
      ["Documento", [employee.document_type, employee.document_number].filter(Boolean).join(" ")],
      ["Fecha de nacimiento", formatDate(employee.birth_date)], ["Dirección", employee.address], ["Correo", employee.email], ["Teléfono", employee.phone],
      ["Banco", employee.bank_name], ["Tipo de cuenta", employee.bank_account_type], ["Número de cuenta", employee.bank_account],
      ["Titular", employee.bank_holder], ["Certificación bancaria", employee.bank_support],
      ...affiliationFields.map(([key, label]) => [label, employee.affiliations?.[key]]),
    ] : []),
  ];
  return <Modal title={employee.full_name} subtitle={employee.active ? "Vinculación activa" : "Vinculación inactiva"} onClose={onClose} wide>
    <div className={styles.stack}>
      <dl className={styles.details}>{detail.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || "—"}</dd></div>)}</dl>
      {sensitive && Boolean(employee.emergency_contacts?.length) && <section>
        <h3>Contactos de emergencia</h3>
        <ul className={styles.detailList}>{employee.emergency_contacts?.map((row, index) => <li key={index}>{row.name} · {row.relationship} · {row.phone}</li>)}</ul>
      </section>}
      {sensitive && Boolean(employee.documents?.length) && <section>
        <h3>Soportes</h3>
        <ul className={styles.detailList}>{employee.documents?.map((row, index) => <li key={index}>{row.name} · {row.reference}</li>)}</ul>
      </section>}
    </div>
  </Modal>;
}

function EmployeeForm({ draft,employee, employees, sensitive, onClose, save }: {
  draft?:Planner["intake"][number]; employee?: Employee; employees: Employee[]; sensitive: boolean; onClose: () => void; save: PayrollAction;
}) {
  const groupId = useId();
  const [nextKey, setNextKey] = useState(100);
  const [contacts, setContacts] = useState(() => (employee?.emergency_contacts ?? []).map((row, index) => ({ ...row, key: index })));
  const [documents, setDocuments] = useState(() => (employee?.documents ?? []).map((row, index) => ({ ...row, key: index })));
  const [active, setActive] = useState(employee?.active ?? true);
  const departments = [...new Set(employees.map(row => row.department))].sort();
  const positions = [...new Set(employees.map(row => row.job_title))].sort();
  const saveForm = async (form: FormData) => {
    const payload: Record<string, unknown> = {
      id: employee?.id, full_name: formText(form, "full_name"), department: formText(form, "department"),
      job_title: formText(form, "job_title"), hired_on: formText(form, "hired_on"), ended_on: active ? null : formValue(form, "ended_on"),
      contract_type: formText(form, "contract_type"), active, reason: formValue(form, "reason"),
    };
    if (sensitive) {
      for (const field of ["document_type", "document_number", "birth_date", "address", "email", "phone", "bank_name", "bank_account_type", "bank_account", "bank_holder", "bank_support", "vacation_balance_on", "vacation_opening_days", "vacation_opening_support"]) {
        payload[field] = formValue(form, field);
      }
      payload.emergency_contacts = contacts.map(row => ({
        name: formText(form, `contact_name_${row.key}`), relationship: formText(form, `contact_relationship_${row.key}`), phone: formText(form, `contact_phone_${row.key}`),
      }));
      payload.documents = documents.map(row => ({ name: formText(form, `document_name_${row.key}`), reference: formText(form, `document_reference_${row.key}`) }));
      payload.affiliations = Object.fromEntries(affiliationFields.map(([field]) => [field, formValue(form, field)]));
      const changedBank = ["bank_name", "bank_account_type", "bank_account", "bank_holder", "bank_support"]
        .some(field => (payload[field] ?? null) !== (employee?.[field as "bank_name"] ?? null));
      if (changedBank && (!payload.bank_support || !payload.reason)) throw new Error("Registra la certificación bancaria y el motivo del cambio.");
    }
    await save(draft?"complete":"save_employee", {...payload,intake:draft?.id}, employee ? "Ficha actualizada." : "Colaborador registrado.");
  };
  return <FormDialog title={employee ? "Editar colaborador" : "Nuevo colaborador"} onClose={onClose} onSave={saveForm}>
    <LabeledInput label="Nombres y apellidos" name="full_name" defaultValue={employee?.full_name??draft?.full_name} required full autoComplete="off"/>
    <LabeledInput label="Departamento" name="department" defaultValue={employee?.department} list={`${groupId}-departments`} required/>
    <datalist id={`${groupId}-departments`}>{departments.map(row => <option key={row} value={row}/>)}</datalist>
    <LabeledInput label="Cargo" name="job_title" defaultValue={employee?.job_title??draft?.job_title} list={`${groupId}-positions`} required/>
    <datalist id={`${groupId}-positions`}>{positions.map(row => <option key={row} value={row}/>)}</datalist>
    <LabeledInput label="Fecha de ingreso" name="hired_on" type="date" defaultValue={employee?.hired_on} required/>
    <LabeledInput label="Tipo de contrato" name="contract_type" defaultValue={employee?.contract_type} required/>
    <label className={styles.check}><input type="checkbox" checked={active} onChange={event => setActive(event.target.checked)}/><span>Vinculación activa</span></label>
    {!active && <LabeledInput label="Fecha de retiro" name="ended_on" type="date" defaultValue={employee?.ended_on ?? undefined} required/>}
    {sensitive && <>
      <LabeledInput label="Tipo de documento" name="document_type" defaultValue={employee?.document_type ?? undefined} required/>
      <LabeledInput label="Número de documento" name="document_number" defaultValue={employee?.document_number ?? undefined} required autoComplete="off"/>
      <LabeledInput label="Fecha de nacimiento" name="birth_date" type="date" defaultValue={employee?.birth_date ?? undefined}/>
      <LabeledInput label="Teléfono" name="phone" type="tel" defaultValue={employee?.phone ?? undefined} autoComplete="off"/>
      <LabeledInput label="Correo electrónico" name="email" type="email" defaultValue={employee?.email ?? undefined} autoComplete="off"/>
      <LabeledInput label="Dirección" name="address" defaultValue={employee?.address ?? undefined} autoComplete="off"/>
      <fieldset className={styles.group}>
        <legend>Datos bancarios</legend>
        <div className={styles.form}>
          <LabeledInput label="Entidad bancaria" name="bank_name" defaultValue={employee?.bank_name ?? undefined} autoComplete="off"/>
          <LabeledInput label="Tipo de cuenta" name="bank_account_type" defaultValue={employee?.bank_account_type ?? undefined}/>
          <LabeledInput label="Número de cuenta" name="bank_account" inputMode="numeric" defaultValue={employee?.bank_account ?? undefined} autoComplete="off"/>
          <LabeledInput label="Titular de la cuenta" name="bank_holder" defaultValue={employee?.bank_holder ?? undefined} autoComplete="off"/>
          <LabeledInput label="Referencia de certificación bancaria" name="bank_support" defaultValue={employee?.bank_support ?? undefined} full/>
        </div>
      </fieldset>
      <fieldset className={styles.group}>
        <legend>Contactos de emergencia</legend>
        {contacts.map(row => <div className={styles.rows} key={row.key}>
          <LabeledInput label="Nombre" name={`contact_name_${row.key}`} defaultValue={row.name} required autoComplete="off"/>
          <LabeledInput label="Parentesco" name={`contact_relationship_${row.key}`} defaultValue={row.relationship} required/>
          <LabeledInput label="Teléfono" type="tel" name={`contact_phone_${row.key}`} defaultValue={row.phone} required autoComplete="off"/>
          <button type="button" className="button button-secondary" onClick={() => setContacts(list => list.filter(item => item.key !== row.key))}>Quitar</button>
        </div>)}
        <button type="button" className="button button-secondary" onClick={() => { setContacts(list => [...list, { key: nextKey, name: "", relationship: "", phone: "" }]); setNextKey(nextKey + 1); }}><Plus size={14}/>Añadir contacto</button>
      </fieldset>
      <fieldset className={styles.group}>
        <legend>Saldo inicial de vacaciones</legend>
        <div className={styles.form}>
          <LabeledInput label="Fecha de corte" name="vacation_balance_on" type="date" defaultValue={employee?.vacation_balance_on ?? undefined}/>
          <LabeledInput label="Días disponibles al corte" name="vacation_opening_days" type="number" min="0" step="0.01" defaultValue={employee?.vacation_opening_days ?? undefined}/>
          <LabeledInput label="Referencia del soporte de saldo" name="vacation_opening_support" defaultValue={employee?.vacation_opening_support ?? undefined} full/>
        </div>
      </fieldset>
      <fieldset className={styles.group}>
        <legend>Afiliaciones y soportes</legend>
        <div className={styles.form}>{affiliationFields.map(([key, label]) => <LabeledInput key={key} label={label} name={key} defaultValue={employee?.affiliations?.[key]}/>)}</div>
        <div className={styles.detailList}>
          {documents.map(row => <div className={`${styles.rows} ${styles.documentRows}`} key={row.key}>
            <LabeledInput label="Documento" name={`document_name_${row.key}`} defaultValue={row.name} required/>
            <LabeledInput label="Referencia de soporte" name={`document_reference_${row.key}`} defaultValue={row.reference} required/>
            <button type="button" className="button button-secondary" onClick={() => setDocuments(list => list.filter(item => item.key !== row.key))}>Quitar</button>
          </div>)}
          <button type="button" className="button button-secondary" onClick={() => { setDocuments(list => [...list, { key: nextKey, name: "", reference: "" }]); setNextKey(nextKey + 1); }}><Plus size={14}/>Añadir soporte</button>
        </div>
      </fieldset>
    </>}
    <Field label="Motivo del registro o cambio" full hint="Obligatorio para un cambio bancario y al editar una ficha."><textarea name="reason" required={Boolean(employee)}/></Field>
  </FormDialog>;
}

function AuditTable({ rows }: { rows: NonNullable<PayrollInputs["audit"]> }) {
  const [selected, setSelected] = useState<typeof rows[number]>();
  return <Panel title="Bitácora de cambios">
    <Table columns={["Fecha", "Registro", "Motivo", "Responsable", ""]}>
      {rows.map(row => <tr key={row.id}>
        <td>{formatDate(row.occurred_at)}</td><td>{row.entity ?? row.action ?? "—"}</td>
        <td>{row.reason || "—"}</td><td className="monospace">{row.actor_id ?? "—"}</td>
        <td><button className={styles.link} onClick={() => setSelected(row)}>Ver cambios</button></td>
      </tr>)}
    </Table>
    {selected && <Modal title="Detalle de auditoría" onClose={() => setSelected(undefined)} wide>
      <div className={styles.stack}>
        <p>{selected.reason || "Sin motivo adicional"}</p>
        <section><h3>Valor anterior</h3><pre className={styles.audit}>{selected.prior_value ? JSON.stringify(selected.prior_value, null, 2) : "—"}</pre></section>
        <section><h3>Valor nuevo</h3><pre className={styles.audit}>{selected.new_value ? JSON.stringify(selected.new_value, null, 2) : "—"}</pre></section>
      </div>
    </Modal>}
  </Panel>;
}
