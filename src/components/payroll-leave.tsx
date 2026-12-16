"use client";
import { useState } from "react";
import {
  can,
  localToday,
  formatDate,
  decisionLabels,
  type PayrollEvent,
  type PayrollInputs,
  type PayrollPeriods,
  type PayrollAction,
} from "@/lib/payroll/ui-types";
import {
  Panel,
  Summary,
  Table,
  FormDialog,
  LabeledInput,
  EmployeeSelect,
  DecisionDialog,
  formText,
} from "./payroll-ui";
import type { Planner } from "./payroll-planner";
import styles from "./payroll-module.module.css";
import { getSupabaseClient } from "@/lib/supabase/client";
const btn = "button button-secondary",
  primary = "button button-primary";
const fmt = (n: number) => Math.floor(n / 60) + " h " + (n % 60) + " min";
const clock = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const credited = (e: PayrollEvent) =>
  e.credits?.reduce((a, c) => a + c.minutes, 0) ?? 0;
const balance = (e: PayrollEvent) => (e.leave_minutes ?? 0) - credited(e);
export function used(data: PayrollInputs, id: string, date: string) {
  return data.events
    .filter((e) => e.employee_id === id && e.status === "approved")
    .reduce(
      (a, e) => a + (e.credits?.find((c) => c.day === date)?.minutes ?? 0),
      0,
    );
}
function extras(
  data: PayrollInputs,
  planner: Planner,
  eid: string,
  date: string,
) {
  const r = data.daily.find(
      (e) => e.employee_id === eid && e.work_date === date,
    ),
    plan = planner.plans.find((p) => p.employee_id === eid && p.since <= date);
  if (!r?.check_in || !r.check_out || !plan) return 0;
  const slot = plan.week[new Date(date + "T12:00").getDay()];
  const assigned = data.events
    .filter(
      (e) =>
        e.employee_id === eid &&
        e.start_on === date &&
        e.kind === "overtime" &&
        ["approved", "pending"].includes(e.status),
    )
    .reduce((a, e) => a + Number(e.units), 0);
  return Math.max(
    0,
    ((clock(r.check_out) - clock(r.check_in) + 1440) % 1440) -
      (slot ? clock(slot[1]) - clock(slot[0]) : 0) -
      Math.round(assigned * 60) -
      used(data, eid, date),
  );
}
type Props = {
  data: PayrollInputs;
  periods: PayrollPeriods;
  planner: Planner;
  save: PayrollAction;
  org: string;
  person: string;
  at: string;
  openStaff: () => void;
};
export function LeavePanel({
  data,
  periods,
  planner,
  save,
  org,
  person,
  at,
  openStaff,
}: Props) {
  const today = localToday(),
    [filter, setFilter] = useState(person),
    [modal, show] = useState(""),
    [id, select] = useState(""),
    [date, setDate] = useState(at || today),
    [mode, setMode] = useState("paid"),
    [hours, toggle] = useState(false),
    [start, setStart] = useState(today),
    [end, setEnd] = useState(today),
    [a, A] = useState(""),
    [b, B] = useState(""),
    [rest, R] = useState(0);
  const rows = data.events.filter(
    (e) => e.kind === "permission" && (!filter || e.employee_id === filter),
  );
  const active = rows.filter(
    (e) => e.leave_mode === "recover" && e.status === "approved",
  );
  const total = active.reduce((a, e) => a + balance(e), 0);
  const selected = rows.find((e) => e.id === id);
  const close = () => show("");
  const available = selected
    ? extras(data, planner, selected.employee_id, date)
    : 0;
  const decide = can(data, "decide"),
    sensitive = can(data, "sensitive");
  const name = (id: string) =>
    data.employees.find((e) => e.id === id)?.full_name;
  const open = (e: PayrollEvent, action: string) => {
    select(e.id);
    show(action);
  };
  async function download(e: PayrollEvent) {
    const result = await getSupabaseClient()?.rpc("trefil_leave", {
      p_org: org,
      p_action: "file",
      p_data: { id: e.id },
    });
    const f = result?.data;
    if (!f?.content) return alert("No se pudo consultar el soporte.");
    const url = URL.createObjectURL(
      new Blob([Uint8Array.from(atob(f.content), (x) => x.charCodeAt(0))], {
        type: "application/octet-stream",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download =
      "Permiso-" +
      e.start_on +
      "." +
      (f.mime === "application/pdf"
        ? "pdf"
        : f.mime === "image/png"
          ? "png"
          : "jpg");
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  return (
    <>
      <Summary
        items={[
          {
            label: "Por aprobar",
            value: rows.filter((e) => e.status === "pending").length,
          },
          {
            label: "Tiempo repuesto",
            value: fmt(active.reduce((a, e) => a + credited(e), 0)),
          },
          { label: "Saldo por reponer", value: fmt(total) },
          {
            label: "Plazos vencidos",
            value: active.filter(
              (e) => balance(e) > 0 && e.deadline && e.deadline < today,
            ).length,
          },
        ]}
      />
      <Panel
        title="Permisos y compensaciones"
        detail="Cada cruce usa minutos de asistencia disponibles. El vencimiento genera un aviso y conserva el saldo."
        actions={
          <>
            <select
              aria-label="Filtrar colaborador"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="">Todo el equipo</option>
              {data.employees.map((e) => (
                <option value={e.id} key={e.id}>
                  {e.full_name}
                </option>
              ))}
            </select>
            {can(data, "attendance") && (
              <button
                className={primary}
                onClick={() => {
                  setMode("paid");
                  toggle(false);
                  setStart(today);
                  setEnd(today);
                  A("");
                  B("");
                  R(0);
                  show("new");
                }}
              >
                ＋ Nuevo permiso
              </button>
            )}
          </>
        }
      >
        {!data.employees.length && (
          <p>
            Completa la ficha del Excel y define su horario antes de registrar
            permisos.{" "}
            <button className={btn} onClick={openStaff}>
              Ir a Colaboradores
            </button>
          </p>
        )}
        {rows.length ? (
          <Table
            columns={[
              "Colaborador / fecha",
              "Permiso",
              "Estado",
              "Repuesto",
              "Pendiente / aplicación",
              "Acciones",
            ]}
          >
            {rows.map((e) => {
              const recover =
                  e.leave_mode === "recover" && e.status === "approved",
                due = recover && balance(e) > 0;
              const settled = periods.lines.some(
                (l) =>
                  l.employee_id === e.employee_id &&
                  periods.periods.some(
                    (p) =>
                      p.id === l.period_id &&
                      p.approved_at &&
                      p.starts_on <= (e.apply_on || e.start_on) &&
                      p.ends_on >= (e.apply_on || e.start_on),
                  ),
              );
              return (
                <tr key={e.id}>
                  <td>
                    {name(e.employee_id)}
                    <small>
                      {formatDate(e.start_on)}{" "}
                      {e.starts_at
                        ? e.starts_at.slice(0, 5) +
                          " – " +
                          e.ends_at?.slice(0, 5)
                        : "Jornada completa"}
                    </small>
                  </td>
                  <td>
                    {e.concept}
                    <small>
                      {e.leave_minutes
                        ? fmt(e.leave_minutes)
                        : e.units + " días"}
                    </small>
                    <details>
                      <summary>Ver detalle</summary>
                      {e.notes}
                      <small>{e.support}</small>
                      {e.attachment && sensitive && (
                        <button className={btn} onClick={() => download(e)}>
                          Descargar soporte
                        </button>
                      )}
                      <p>{e.decision_reason}</p>
                      {e.credits?.map((c) => (
                        <p key={c.day}>
                          {formatDate(c.day)} · {fmt(c.minutes)}{" "}
                          {decide && (
                            <button
                              className={btn}
                              onClick={() => {
                                setDate(c.day);
                                open(e, "undo");
                              }}
                            >
                              Revertir
                            </button>
                          )}
                        </p>
                      ))}
                    </details>
                  </td>
                  <td>
                    {recover
                      ? due
                        ? credited(e)
                          ? "Parcial"
                          : "Por reponer"
                        : "Cumplido"
                      : decisionLabels[e.status]}
                  </td>
                  <td>{recover ? fmt(credited(e)) : "—"}</td>
                  <td>
                    {recover
                      ? fmt(balance(e))
                      : e.apply_on && e.status === "approved"
                        ? settled
                          ? "Descontado"
                          : "Descontar desde " + formatDate(e.apply_on)
                        : "—"}
                    {due && e.deadline && (
                      <small>
                        {e.deadline < today ? "Vencido · " : "Plazo · "}
                        {formatDate(e.deadline)}
                      </small>
                    )}
                  </td>
                  <td>
                    <div className={styles.actions}>
                      {decide && due && (
                        <>
                          <button
                            className={primary}
                            onClick={() => {
                              setDate(at || today);
                              open(e, "credit");
                            }}
                          >
                            Cruzar tiempo
                          </button>
                          <button
                            className={btn}
                            onClick={() => open(e, "extend")}
                          >
                            Plazo
                          </button>
                        </>
                      )}
                      {decide &&
                        (e.status === "pending" ||
                          (e.status === "approved" &&
                            !settled &&
                            !credited(e))) && (
                          <button
                            className={btn}
                            onClick={() => open(e, "decide")}
                          >
                            {e.status === "pending" ? "Decidir" : "Anular"}
                          </button>
                        )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </Table>
        ) : (
          <p>No hay permisos registrados para esta selección.</p>
        )}
      </Panel>
      {modal === "new" && (
        <FormDialog
          title="Nuevo permiso"
          subtitle="Para modificar un permiso, anula el anterior y registra el correcto. Los días completos se calculan según el horario base."
          onClose={close}
          onSave={async (f) => {
            const file = f.get("file") as File | null;
            let content: string | undefined;
            if (file?.size) {
              if (file.size > 2097152)
                throw Error("El archivo supera los 2 MB.");
              content = await new Promise<string>((ok, no) => {
                const reader = new FileReader();
                reader.onload = () => ok(String(reader.result).split(",")[1]);
                reader.onerror = () => no(Error("No se pudo leer el soporte."));
                reader.readAsDataURL(file);
              });
            }
            await save(
              "leave",
              {
                employee_id: f.get("employee_id"),
                mode,
                start_on: start,
                end_on: hours ? start : end,
                a: hours ? a : null,
                b: hours ? b : null,
                rest: hours ? rest : 0,
                reason: formText(f, "reason"),
                due: f.get("due") || null,
                approve: f.has("approve"),
                support: formText(f, "support"),
                content,
                mime: file?.type,
              },
              "Permiso registrado. Recalcula el período abierto si corresponde.",
            );
          }}
        >
          <EmployeeSelect employees={data.employees} defaultValue={filter} />
          <label>
            Tratamiento
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="paid">Remunerado</option>
              <option value="unpaid">No remunerado · descontar</option>
              <option value="recover">Reposición de tiempo</option>
            </select>
          </label>
          <label className="full">
            <input
              type="checkbox"
              checked={hours}
              onChange={(e) => toggle(e.target.checked)}
            />{" "}
            Permiso por horas
          </label>
          <LabeledInput
            label="Fecha inicial"
            type="date"
            value={start}
            onChange={(e) => {
              setStart(e.target.value);
              if (end < e.target.value) setEnd(e.target.value);
            }}
            required
          />
          {hours ? (
            <>
              <LabeledInput
                label="Salida"
                type="time"
                value={a}
                onChange={(e) => A(e.target.value)}
                required
              />
              <LabeledInput
                label="Regreso"
                type="time"
                value={b}
                onChange={(e) => B(e.target.value)}
                required
              />
              <LabeledInput
                label="Descanso incluido (min)"
                type="number"
                min="0"
                value={rest}
                onChange={(e) => R(+e.target.value)}
              />
              <p>
                {a && b && clock(b) - clock(a) > rest
                  ? fmt(clock(b) - clock(a) - rest)
                  : "Revisa la duración"}
              </p>
            </>
          ) : (
            <LabeledInput
              label="Fecha final"
              type="date"
              min={start}
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              required
            />
          )}
          {mode === "recover" && (
            <LabeledInput
              label="Fecha límite opcional"
              name="due"
              type="date"
              min={hours ? start : end}
            />
          )}
          {mode === "unpaid" && (
            <p className="full">
              Verifica que el permiso admita descuento. Al aprobarlo se incluirá
              en el período correspondiente o el siguiente abierto.
            </p>
          )}
          <LabeledInput
            label="Motivo y observaciones"
            name="reason"
            full
            required
            minLength={2}
            maxLength={500}
          />
          <LabeledInput label="Referencia del soporte" name="support" />
          {sensitive && (
            <LabeledInput
              label="Soporte · PDF, PNG o JPG hasta 2 MB"
              type="file"
              name="file"
              accept="application/pdf,image/jpeg,image/png"
            />
          )}
          {decide && (
            <label className="full">
              <input type="checkbox" name="approve" /> Aprobar al guardar
            </label>
          )}
        </FormDialog>
      )}
      {selected && modal === "decide" && (
        <DecisionDialog
          title={selected.concept + " · " + name(selected.employee_id)}
          options={
            selected.status === "pending"
              ? [
                  { value: "approved", label: "Aprobar" },
                  { value: "rejected", label: "Rechazar" },
                ]
              : [{ value: "cancelled", label: "Anular" }]
          }
          onClose={close}
          onSave={(f) =>
            save(
              "decide_event",
              { id, status: f.get("status"), reason: f.get("reason") },
              "Decisión registrada.",
            )
          }
        />
      )}
      {selected && ["credit", "extend", "undo"].includes(modal) && (
        <FormDialog
          key={modal}
          title={
            modal === "credit"
              ? "Cruzar tiempo"
              : modal === "extend"
                ? "Ampliar plazo"
                : "Revertir cruce"
          }
          subtitle={
            name(selected.employee_id) +
            " · Permiso del " +
            formatDate(selected.start_on) +
            " · Saldo " +
            fmt(balance(selected))
          }
          onClose={close}
          onSave={(f) =>
            save(
              modal,
              { id, day: date, minutes: f.get("minutes"), due: f.get("due") },
              "Saldo actualizado.",
            )
          }
        >
          {modal === "credit" ? (
            <>
              <LabeledInput
                label="Día trabajado"
                type="date"
                min={selected.start_on}
                max={today}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                required
              />
              <LabeledInput
                key={date}
                label="Minutos a reponer"
                type="number"
                name="minutes"
                min="1"
                max={Math.min(available, balance(selected))}
                defaultValue={Math.min(available, balance(selected))}
                required
              />
              <p className="full">
                Disponibles {fmt(available)}. El resto queda disponible para
                extras. Usa solo tiempo compensable sin afectar recargos
                obligatorios.
              </p>
            </>
          ) : modal === "extend" ? (
            <LabeledInput
              label="Nuevo plazo"
              type="date"
              name="due"
              min={today}
              required
            />
          ) : (
            <p>Se devolverá al saldo el cruce del {formatDate(date)}.</p>
          )}
        </FormDialog>
      )}
    </>
  );
}
