"use client";

import { useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { Save } from "lucide-react";
import { Badge, Field, Modal } from "./ui";
import { decisionLabels, type Decision, type Employee } from "@/lib/payroll/ui-types";
import styles from "./payroll-module.module.css";

export function Panel({ title, detail, actions, children }: { title: string; detail?: string; actions?: ReactNode; children: ReactNode }) {
  return <section className={`${styles.panel} module-card`}>
    <header className={styles.panelHeader}>
      <div><h2>{title}</h2>{detail && <p className={styles.subtle}>{detail}</p>}</div>
      <div className={styles.actions}>{actions}</div>
    </header>
    {children}
  </section>;
}

export function Table({ columns, children }: { columns: string[]; children: ReactNode }) {
  return <div className={styles.tableWrap}>
    <table className={styles.table}>
      <thead><tr>{columns.map((title, index) => <th scope="col" key={title || index} aria-label={title ? undefined : "Acciones"}>{title}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>;
}

export function EmptyLine({ children }: { children: ReactNode }) {
  return <p className={styles.empty}>{children}</p>;
}

export function Summary({ items }: { items: { label: string; value: ReactNode; detail?: ReactNode }[] }) {
  return <dl className={`${styles.summary} module-summary`}>{items.map(item => <div key={item.label}>
    <dt>{item.label}</dt><dd>{item.value}</dd>{item.detail && <small>{item.detail}</small>}
  </div>)}</dl>;
}

export function DecisionBadge({ status }: { status: Decision }) {
  return <Badge tone={status === "approved" ? "green" : status === "pending" ? "orange" : status === "rejected" ? "red" : "neutral"}>
    {decisionLabels[status]}
  </Badge>;
}

export function LabeledInput({ label, hint, full, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; full?: boolean }) {
  return <Field label={label} hint={hint} full={full}><input {...props}/></Field>;
}

export function EmployeeSelect({ employees, defaultValue }: { employees: Employee[]; defaultValue?: string }) {
  return <Field label="Colaborador"><select name="employee_id" required defaultValue={defaultValue ?? ""}>
    <option value="">Selecciona un colaborador</option>
    {employees.map(item => <option key={item.id} value={item.id}>{item.full_name}{item.active ? "" : " · Inactivo"}</option>)}
  </select></Field>;
}

export function CheckField({ name, label, defaultChecked }: { name: string; label: string; defaultChecked?: boolean }) {
  return <label className={styles.check}><input name={name} type="checkbox" defaultChecked={defaultChecked}/><span>{label}</span></label>;
}

export function formText(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}

export function formValue(form: FormData, name: string) {
  return formText(form, name) || null;
}

export function formCheck(form: FormData, name: string) {
  return form.get(name) === "on";
}

export function describeError(error: unknown) {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message;
  return "No se pudo completar la acción.";
}

export function FormDialog({ title, subtitle, onClose, onSave, children, saveLabel = "Guardar" }: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  onSave: (form: FormData) => Promise<void>;
  children: ReactNode;
  saveLabel?: string;
}) {
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working) return;
    const form = new FormData(event.currentTarget);
    setWorking(true);
    setError("");
    try {
      await onSave(form);
      onClose();
    } catch (failure) {
      setError(describeError(failure));
    } finally {
      setWorking(false);
    }
  }
  return <Modal title={title} subtitle={subtitle} onClose={() => { if (!working) onClose(); }} wide>
    <form className={styles.form} onSubmit={submit} aria-busy={working}>
      {children}
      {error && <p className={`full ${styles.error}`} role="alert">{error}</p>}
      <div className={styles.formActions}>
        <button type="button" className="button button-secondary" disabled={working} onClick={onClose}>Cancelar</button>
        <button className="button button-primary" disabled={working}><Save size={15}/>{working ? "Guardando…" : saveLabel}</button>
      </div>
    </form>
  </Modal>;
}

export function DecisionDialog({ title, options, onClose, onSave }: {
  title: string;
  options: { value: "approved" | "rejected" | "cancelled"; label: string }[];
  onClose: () => void;
  onSave: (form: FormData) => Promise<void>;
}) {
  return <FormDialog title={title} onClose={onClose} onSave={onSave} saveLabel="Registrar decisión">
    <Field label="Decisión"><select name="status" defaultValue="" required>
      <option value="" disabled>Selecciona una decisión</option>
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select></Field>
    <Field label="Motivo" full><textarea name="reason" required minLength={3}/></Field>
  </FormDialog>;
}
