"use client";
import { used } from "./payroll-leave";
import { useState } from "react";
import {
  can,
  localToday,
  activeRule,
  cop,
  formatDate,
  periodRange,
  periodLabels,
  decisionLabels,
  sumCents,
  copCents,
  type PayrollInputs,
  type PayrollPeriods,
  type PayrollAction,
  type Employee,
} from "@/lib/payroll/ui-types";
import {
  Panel,
  Table,
  Summary,
  LabeledInput,
  FormDialog,
  formText,
  DecisionDialog,
} from "./payroll-ui";
import styles from "./payroll-module.module.css";
type Slot = [string, string, number] | null;
export type Planner = {
  intake: {
    id: string;
    full_name: string;
    job_title: string;
    monthly: number;
    employee_id: string | null;
  }[];
  plans: { employee_id: string; since: string; week: Slot[] }[];
};
const days = [
  "Domingo",
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
];
const min = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
const hrs = (m: number) => Math.floor(m / 60) + " h " + (m % 60) + " min";
const btn = "button button-secondary",
  primary = "button button-primary";
type Props = {
  cross: (id: string, date: string) => void;
  data: PayrollInputs;
  periods: PayrollPeriods;
  planner: Planner;
  save: PayrollAction;
  periodId: string;
  person: string;
  pick: (id: string) => void;
  go: (tab: "daily" | "salaries" | "history" | "collaborators") => void;
  tab: string;
  selectPeriod: (id: string) => void;
};
export function PlannerPanel({
  cross,
  data,
  periods,
  planner,
  save,
  periodId,
  person,
  pick,
  go,
  tab,
  selectPeriod,
}: Props) {
  const [date, setDate] = useState(localToday),
    [modal, show] = useState(""),
    [individual, setIndividual] = useState(false);
  const today = localToday(),
    day = tab === "daily" ? date : today;
  const staff = data.employees,
    p =
      staff.find((e) => e.id === person) ??
      staff.find((e) => e.active) ??
      staff[0];
  const period = periods.periods.find((r) => r.id === periodId),
    lines = periods.lines.filter((r) => r.period_id === periodId);
  const find = (id: string) =>
    planner.plans.find((r) => r.employee_id === id && r.since <= day);
  const roster = staff.filter(
    (e) => e.hired_on <= day && (!e.ended_on || e.ended_on >= day),
  );
  const entry = (e: Employee) =>
    data.daily.find((d) => d.employee_id === e.id && d.work_date === day);
  function stats(e: Employee) {
    const plan = find(e.id),
      slot = plan?.week[new Date(day + "T12:00").getDay()],
      r = entry(e),
      a = r?.check_in,
      b = r?.check_out;
    const worked =
      a && b
        ? Math.max(0, ((min(b) - min(a) + 1440) % 1440) - (slot?.[2] ?? 0))
        : 0;
    const extra = plan
      ? Math.max(0, worked - (slot ? min(slot[1]) - min(slot[0]) - slot[2] : 0))
      : 0;
    const events = data.events.filter(
      (t) =>
        t.kind === "overtime" &&
        t.employee_id === e.id &&
        t.start_on === day &&
        ["approved", "pending"].includes(t.status),
    );
    return {
      plan,
      slot,
      r,
      worked,
      extra,
      events,
      recovered: used(data, e.id, day),
      left:
        Math.round(
          ((extra - used(data, e.id, day) - Math.round(sumUnits(events) * 60)) /
            60) *
            100,
        ) / 100,
    };
  }
  function sumUnits(rows: PayrollInputs["events"]) {
    return rows.reduce((a, t) => a + Number(t.units), 0);
  }
  const close = () => show("");
  const change = (id: string) => {
    pick(id);
    show("");
  };
  const selector = p && (
    <select
      aria-label="Seleccionar colaborador"
      value={p.id}
      onChange={(e) => change(e.target.value)}
    >
      {staff.map((e) => (
        <option key={e.id} value={e.id}>
          {e.full_name}
        </option>
      ))}
    </select>
  );
  const intake = planner.intake.filter((r) => !r.employee_id);
  if (tab === "overview")
    return (
      <>
        <Summary
          items={[
            {
              label: "Colaboradores activos",
              value: staff.filter((e) => e.active).length,
            },
            {
              label: "Entradas de hoy",
              value: roster.filter((e) => entry(e)?.check_in).length,
            },
            {
              label: "Novedades pendientes",
              value: data.events.filter((e) => e.status === "pending").length,
            },
            {
              label: "Neto calculado",
              value: lines.length
                ? copCents(sumCents(lines, (l) => l.net_pay))
                : "Sin calcular",
              detail: period && periodRange(period),
            },
          ]}
        />
        <Panel
          title={"Seguimiento · " + formatDate(today)}
          detail={
            intake.length
              ? intake.length +
                " fichas del Excel por completar en Colaboradores."
              : "Asistencia y liquidación del período seleccionado."
          }
          actions={
            <>
              <button className={btn} onClick={() => go("collaborators")}>
                Colaboradores
              </button>
              <button className={primary} onClick={() => go("daily")}>
                Abrir planilla
              </button>
            </>
          }
        >
          {intake.length > 0 && (
            <Table
              columns={[
                "Colaborador · Excel",
                "Cargo",
                "Salario mensual de referencia",
                "Estado",
              ]}
            >
              {intake.map((row) => (
                <tr key={row.id}>
                  <td>{row.full_name}</td>
                  <td>{row.job_title}</td>
                  <td>{cop(row.monthly)}</td>
                  <td>
                    <button className={btn} onClick={() => go("collaborators")}>
                      Fichas por completar
                    </button>
                  </td>
                </tr>
              ))}
            </Table>
          )}
          {!staff.length ? (
            <p>
              Completa las fichas y configura horarios, salarios y reglas antes
              de liquidar.
            </p>
          ) : (
            <Table
              columns={[
                "Colaborador",
                "Área",
                "Entrada",
                "Salida",
                "Extras sugeridas",
                "Neto",
                "",
              ]}
            >
              {roster.map((e) => (
                <tr key={e.id}>
                  <td>{e.full_name}</td>
                  <td>{e.department}</td>
                  <td>{entry(e)?.check_in || "—"}</td>
                  <td>{entry(e)?.check_out || "—"}</td>
                  <td>{find(e.id) ? hrs(stats(e).extra) : "Sin horario"}</td>
                  <td>
                    {lines.some((l) => l.employee_id === e.id)
                      ? cop(lines.find((l) => l.employee_id === e.id)?.net_pay)
                      : "—"}
                  </td>
                  <td>
                    <button
                      className={btn}
                      onClick={() => {
                        pick(e.id);
                        go("salaries");
                      }}
                    >
                      Ajustar
                    </button>
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Panel>
      </>
    );
  if (!p)
    return tab === "daily" || tab === "salaries" ? (
      <Panel title="Primero completa las fichas">
        <button className={primary} onClick={() => go("collaborators")}>
          Ir a Colaboradores
        </button>
      </Panel>
    ) : null;
  const s = stats(p),
    ref = planner.intake.find((x) => x.employee_id === p.id),
    rates = Object.keys(activeRule(data.rules, day)?.overtime_rates ?? {});
  const schedule = planner.plans.find((r) => r.employee_id === p.id);
  if (tab === "collaborators")
    return (
      <Panel
        title="Horario base individual"
        actions={selector}
        detail={
          p.job_title +
          (ref ? " · Referencia mensual del Excel " + cop(ref.monthly) : "")
        }
      >
        {schedule ? (
          <>
            <p>Última configuración desde {formatDate(schedule.since)}</p>
            <Table columns={["Día", "Ingreso", "Salida", "Descanso"]}>
              {[1, 2, 3, 4, 5, 6, 0].map((j) => (
                <tr key={j}>
                  <td>{days[j]}</td>
                  <td>{schedule.week[j]?.[0] ?? "Descanso"}</td>
                  <td>{schedule.week[j]?.[1]}</td>
                  <td>{schedule.week[j] && schedule.week[j]![2] + " min"}</td>
                </tr>
              ))}
            </Table>
          </>
        ) : (
          <p>Horario pendiente de configurar.</p>
        )}
        <div className={styles.actions}>
          {can(data, "manage") && (
            <button className={primary} onClick={() => show("schedule")}>
              Configurar horario
            </button>
          )}
          <button className={btn} onClick={() => go("salaries")}>
            Liquidar
          </button>
          <button
            className={btn}
            onClick={() => {
              setIndividual(true);
              go("history");
            }}
          >
            Histórico individual
          </button>
        </div>
        {modal === "schedule" && (
          <FormDialog
            title={"Horario · " + p.full_name}
            subtitle="Deja ambas horas vacías en días de descanso. La vigencia debe ser posterior al último registro de asistencia."
            onClose={close}
            onSave={async (f) => {
              const week = days.map((_, j) => {
                const a = formText(f, "a" + j),
                  b = formText(f, "b" + j),
                  r = Number(f.get("r" + j));
                if (!a && !b) return null;
                if (!a || !b || min(b) - min(a) <= r)
                  throw Error("Revisa el horario del " + days[j]);
                return [a, b, r];
              });
              await save(
                "schedule",
                { employee_id: p.id, week, since: f.get("since") },
                "Horario guardado.",
              );
            }}
          >
            <LabeledInput
              label="Vigente desde"
              type="date"
              name="since"
              min={p.hired_on}
              defaultValue={today}
              required
              full
            />
            {[1, 2, 3, 4, 5, 6, 0].map((j) => (
              <div className="field full" key={j}>
                <strong>{days[j]}</strong>
                <div className={styles.actions}>
                  <input
                    aria-label="Entrada"
                    type="time"
                    name={"a" + j}
                    defaultValue={schedule?.week[j]?.[0]}
                  />
                  <input
                    aria-label="Salida"
                    type="time"
                    name={"b" + j}
                    defaultValue={schedule?.week[j]?.[1]}
                  />
                  <input
                    aria-label="Descanso en minutos"
                    placeholder="Descanso (min)"
                    type="number"
                    min="0"
                    name={"r" + j}
                    defaultValue={schedule?.week[j]?.[2]}
                  />
                </div>
              </div>
            ))}
          </FormDialog>
        )}
      </Panel>
    );
  if (tab === "daily")
    return (
      <Panel
        title="Registro diario"
        detail="Trabajo neto de descanso. Revisa el tipo de recargo y envía las extras a aprobación en Novedades."
        actions={
          <input
            aria-label="Fecha de asistencia"
            type="date"
            max={today}
            value={date}
            onChange={(e) => {
              if (e.target.value && e.target.validity.valid)
                setDate(e.target.value);
            }}
          />
        }
      >
        <Table
          columns={[
            "Colaborador",
            "Horario base",
            "Entrada",
            "Salida",
            "Trabajo",
            "Extras",
            "Acciones",
          ]}
        >
          {roster.map((e) => {
            const { plan, slot, r, worked, extra, events, left, recovered } =
              stats(e);
            return (
              <tr key={e.id}>
                <td>{e.full_name}</td>
                <td>
                  <button
                    className={styles.link}
                    onClick={() => {
                      pick(e.id);
                      go("collaborators");
                    }}
                  >
                    {slot
                      ? slot[0] + " – " + slot[1]
                      : plan
                        ? "Descanso"
                        : "Configurar"}
                  </button>
                </td>
                <td>
                  {r?.check_in?.slice(0, 5) ??
                    (r && !r.present ? "Ausente" : "—")}
                </td>
                <td>{r?.check_out?.slice(0, 5) ?? "—"}</td>
                <td>{r?.check_out ? hrs(worked) : "—"}</td>
                <td>
                  {plan && r?.check_out ? hrs(extra) : "—"}
                  {recovered > 0 && <small>Repuesto · {hrs(recovered)}</small>}
                  {data.events
                    .filter(
                      (t) =>
                        t.employee_id === e.id &&
                        t.kind === "permission" &&
                        t.status === "approved" &&
                        t.start_on === day,
                    )
                    .map((t) => (
                      <small key={t.id}>{t.concept}</small>
                    ))}
                  {events.map((t) => (
                    <small key={t.id}>
                      {t.units} h · {decisionLabels[t.status]}
                    </small>
                  ))}
                </td>
                <td>
                  {can(data, "attendance") && (
                    <>
                      <button
                        className={btn}
                        onClick={() => {
                          pick(e.id);
                          show("punch");
                        }}
                      >
                        {r ? "Editar" : "Registrar"}
                      </button>
                      {left > 0 && can(data, "decide") && (
                        <button
                          className={btn}
                          onClick={() => cross(e.id, day)}
                        >
                          Cruzar permiso
                        </button>
                      )}
                      {left > 0 &&
                        (rates.length ? (
                          <button
                            className={primary}
                            onClick={() => {
                              pick(e.id);
                              show("extra");
                            }}
                          >
                            Enviar extras
                          </button>
                        ) : (
                          <small>Configura recargos en Reglas</small>
                        ))}
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </Table>
        {modal === "punch" && (
          <FormDialog
            title={p.full_name}
            subtitle={
              formatDate(day) +
              " · Puedes guardar la entrada y completar la salida después."
            }
            onClose={close}
            onSave={async (f) => {
              const a = formText(f, "a"),
                b = formText(f, "b");
              if (!a || a === b) throw Error("Revisa las horas");
              await save(
                "save_daily",
                {
                  employee_id: p.id,
                  work_date: day,
                  present: true,
                  lunch: s.r?.lunch ?? false,
                  notes: s.r?.notes,
                  check_in: a,
                  check_out: b,
                  reason: f.get("reason"),
                },
                "Asistencia guardada.",
              );
            }}
          >
            <LabeledInput
              label="Entrada"
              name="a"
              type="time"
              defaultValue={s.r?.check_in?.slice(0, 5)}
              required
            />
            <LabeledInput
              label="Salida"
              name="b"
              type="time"
              defaultValue={s.r?.check_out?.slice(0, 5)}
            />
            {s.r && (
              <LabeledInput
                label="Motivo de actualización"
                name="reason"
                required
              />
            )}
          </FormDialog>
        )}
        {modal === "extra" && (
          <FormDialog
            title={"Extras · " + p.full_name}
            subtitle={formatDate(day) + " · Horas disponibles " + s.left}
            onClose={close}
            onSave={(f) =>
              save(
                "save_event",
                {
                  employee_id: p.id,
                  start_on: day,
                  kind: "overtime",
                  concept: f.get("concept"),
                  units: f.get("units"),
                  source_ref: s.r?.id,
                },
                "Horas pendientes de aprobación.",
              )
            }
          >
            <label>
              Recargo
              <select name="concept" required>
                {rates
                  .filter((r) => !s.events.some((t) => t.concept === r))
                  .map((r) => (
                    <option key={r}>{r}</option>
                  ))}
              </select>
            </label>
            <LabeledInput
              label="Horas"
              name="units"
              type="number"
              step=".01"
              min=".01"
              max={s.left}
              defaultValue={s.left}
              required
            />
          </FormDialog>
        )}
      </Panel>
    );
  if (tab === "history")
    return (
      <Panel
        title="Archivo de nómina"
        detail="Consulta todos los períodos de una persona o el consolidado por fecha."
        actions={
          <>
            <button
              className={individual ? btn : primary}
              onClick={() => setIndividual(false)}
            >
              Por fecha
            </button>
            <button
              className={individual ? primary : btn}
              onClick={() => setIndividual(true)}
            >
              Por colaborador
            </button>
          </>
        }
      >
        {individual ? (
          <>
            {selector}
            <Table columns={["Período", "Estado", "Neto", "Archivo"]}>
              {periods.periods.map((r) => {
                const l = periods.lines.find(
                  (t) => t.period_id === r.id && t.employee_id === p.id,
                );
                return (
                  l && (
                    <tr key={r.id}>
                      <td>{periodRange(r)}</td>
                      <td>{periodLabels[r.status]}</td>
                      <td>{cop(l.net_pay)}</td>
                      <td>
                        {r.approved_at && (
                          <button
                            className={btn}
                            onClick={async () => {
                              try {
                                const { downloadPayslip } =
                                  await import("@/lib/payroll/export");
                                await downloadPayslip(
                                  r,
                                  l,
                                  periods.items.filter(
                                    (x) => x.line_id === l.id,
                                  ),
                                  periods.payments.filter(
                                    (x) => x.line_id === l.id,
                                  ),
                                );
                              } catch {
                                alert("No se pudo generar el comprobante.");
                              }
                            }}
                          >
                            Comprobante
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                );
              })}
            </Table>
          </>
        ) : (
          <p>Selecciona año, mes y quincena en el consolidado.</p>
        )}
      </Panel>
    );
  if (tab !== "salaries" || !period) return null;
  const a = period.starts_on > p.hired_on ? period.starts_on : p.hired_on,
    b = p.ended_on && p.ended_on < period.ends_on ? p.ended_on : period.ends_on;
  const line = lines.find((l) => l.employee_id === p.id),
    edit = can(data, "manage") && !period.approved_at && a <= b;
  const events = data.events.filter(
    (e) =>
      e.employee_id === p.id &&
      (e.apply_on ?? e.start_on) >= a &&
      (e.apply_on ?? e.start_on) <= b,
  );
  const discounts = data.withholdings.filter(
    (w) =>
      w.active &&
      w.employee_id === p.id &&
      w.start_on <= a &&
      (!w.end_on || w.end_on >= b),
  );
  return (
    <Panel
      title="Liquidación individual"
      actions={selector}
      detail="Los ajustes requieren recalcular el período. El neto muestra el último cálculo guardado."
    >
      <div className={styles.actions}>
        <select
          aria-label="Quincena"
          value={period.id}
          onChange={(e) => selectPeriod(e.target.value)}
        >
          {periods.periods.map((r) => (
            <option key={r.id} value={r.id}>
              {periodRange(r)}
            </option>
          ))}
        </select>
        {edit && (
          <>
            <button className={primary} onClick={() => show("adjustment")}>
              ＋ Agregar ingreso
            </button>
            <button className={btn} onClick={() => show("discount")}>
              − Agregar descuento
            </button>
          </>
        )}
      </div>
      {line && (
        <Summary
          items={[
            { label: "A favor", value: cop(line.earnings) },
            { label: "Empresa", value: cop(line.company_deductions) },
            { label: "Fondetrefil", value: cop(line.fund_deductions) },
            { label: "Neto calculado", value: cop(line.net_pay) },
          ]}
        />
      )}
      {!period.approved_at && (
        <Table columns={["Concepto", "Valor / horas", "Estado", ""]}>
          {events.map((e) => (
            <tr key={e.id}>
              <td>{e.concept}</td>
              <td>{e.amount ? cop(e.amount) : e.units}</td>
              <td>{decisionLabels[e.status]}</td>
              <td>
                {can(data, "decide") &&
                  ["pending", "approved"].includes(e.status) && (
                    <button className={btn} onClick={() => show(e.id)}>
                      Revisar
                    </button>
                  )}
              </td>
            </tr>
          ))}
          {discounts.map((w) => (
            <tr key={w.id}>
              <td>{w.concept}</td>
              <td>{w.amount ? cop(w.amount) : w.rate + "%"}</td>
              <td>Retención activa</td>
              <td>
                {edit && w.start_on === a && w.end_on === b && (
                  <button className={btn} onClick={() => show(w.id)}>
                    Retirar
                  </button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}
      {line && (
        <details>
          <summary>Desglose calculado</summary>
          {periods.items
            .filter((t) => t.line_id === line.id && t.category !== "obligation")
            .map((t) => (
              <p key={t.id}>
                {t.label} · {t.category === "earning" ? "+" : "−"}{" "}
                {cop(t.amount)}
              </p>
            ))}
        </details>
      )}
      {["adjustment", "discount"].includes(modal) && (
        <FormDialog
          title={
            (modal === "discount" ? "Descuento" : "Ingreso") +
            " · " +
            p.full_name
          }
          subtitle={periodRange(period)}
          onClose={close}
          onSave={(f) => {
            const kind =
                modal === "discount" ? formText(f, "kind") : "adjustment",
              w = kind === "company";
            return save(
              w ? "save_withholding" : "save_event",
              {
                employee_id: p.id,
                kind,
                start_on: a,
                end_on: w ? b : a,
                concept: formText(f, "concept"),
                amount: f.get("amount"),
                support: formText(f, "support"),
              },
              w
                ? "Descuento registrado para este período. Recalcula la nómina."
                : "Novedad pendiente de aprobación.",
            );
          }}
        >
          {modal === "discount" && (
            <label>
              Destino
              <select name="kind">
                <option value="company">Empresa · solo este período</option>
                <option value="fondetrefil">Fondetrefil</option>
              </select>
            </label>
          )}
          <LabeledInput
            label="Concepto"
            name="concept"
            required
            maxLength={100}
          />
          <LabeledInput
            label="Valor en COP"
            type="number"
            name="amount"
            min="1"
            required
          />
          <LabeledInput
            label="Referencia del soporte"
            name="support"
            required
          />
        </FormDialog>
      )}
      {events
        .filter((e) => e.id === modal)
        .map((e) => (
          <DecisionDialog
            key={e.id}
            title={e.concept}
            options={
              e.status === "approved"
                ? [{ value: "cancelled", label: "Cancelar" }]
                : [
                    { value: "approved", label: "Aprobar" },
                    { value: "rejected", label: "Rechazar" },
                  ]
            }
            onClose={close}
            onSave={(f) =>
              save(
                "decide_event",
                { id: e.id, status: f.get("status"), reason: f.get("reason") },
                "Decisión guardada. Recalcula el período.",
              )
            }
          />
        ))}
      {discounts
        .filter((w) => w.id === modal)
        .map((w) => (
          <FormDialog
            key={w.id}
            title={"Retirar " + w.concept}
            onClose={close}
            onSave={(f) =>
              save(
                "save_withholding",
                { ...w, active: false, reason: f.get("reason") },
                "Retención retirada. Recalcula el período.",
              )
            }
          >
            <LabeledInput label="Motivo" name="reason" required />
          </FormDialog>
        ))}
    </Panel>
  );
}
