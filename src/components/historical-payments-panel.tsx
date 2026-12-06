"use client";

import { useId, useState, type ReactNode } from "react";
import {
  PAYMENT_MONTHS,
  type CashMatch,
  type DebtPosition,
  type HistoricalPaymentMonth,
  type PaymentObligation,
  type ProviderPosition,
  type SourceCell,
} from "@/lib/historical-payments";

type DebtCategory = "lenders" | "investors" | "suppliers" | "recurring";
type DebtSection = "portfolio" | "documents" | "payments" | "calendar" | "close" | "reports" | "integrations";
type AgendaSection = "panel" | "calendar" | "obligations" | "suppliers" | "verification" | "payments" | "history" | "settings";
type Metric = [label: string, value: string];

const PAGE_SIZE = 12;
const number = new Intl.NumberFormat("es-CO");
const currency = new Intl.NumberFormat("es-CO", {
  style: "currency", currency: "COP", minimumFractionDigits: 0, maximumFractionDigits: 2,
});
const calendarDate = new Intl.DateTimeFormat("es-CO", { timeZone: "UTC", dateStyle: "medium" });

function money(value: number | null) {
  return value == null ? "Sin dato" : currency.format(value);
}

function validDate(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function date(value: string | null) {
  if (!validDate(value)) return "Sin fecha";
  return <time dateTime={value}>{calendarDate.format(new Date(value))}</time>;
}

function sourceKey(source: SourceCell) {
  return [source.workbook, source.sheet, source.range].join(":");
}

function CellReference({ source }: { source: SourceCell }) {
  return <small>{source.workbook}<br />{source.sheet}!{source.range}</small>;
}

export function HistoricalPaymentsPeriod({ months, month, onChange }: {
  months: HistoricalPaymentMonth[];
  month: number;
  onChange: (month: number) => void;
}) {
  const id = useId();
  return <label htmlFor={id}>Mes del corte histórico
    <select id={id} value={month} onChange={event => onChange(Number(event.target.value))}>
      {[...months].sort((left, right) => left.month - right.month).map(row => (
        <option key={row.month} value={row.month}>{PAYMENT_MONTHS[row.month - 1]} de 2026</option>
      ))}
    </select>
  </label>;
}

const evidenceLabels: Record<CashMatch["cashStatus"], string> = {
  sin_datos: "Falta fecha, tercero o importe",
  sin_coincidencia: "Sin coincidencia exacta",
  ambiguo: "Coincidencia múltiple",
  coincidencia: "Coincidencia documental",
};

function CashEvidence({ match }: { match: CashMatch }) {
  return <>{evidenceLabels[match.cashStatus]}{match.cashEvidence &&
    <small>{match.cashEvidence.workbook} · {match.cashEvidence.cell}</small>}</>;
}

function Metrics({ rows }: { rows: Metric[] }) {
  return <dl className="hub-stats">
    {rows.map(([label, value]) => <div key={label}>
      <dt>{label}</dt><dd><strong>{value}</strong></dd>
    </div>)}
  </dl>;
}

function PaymentTable<T>({ caption, headings, rows, renderRow }: {
  caption: string;
  headings: string[];
  rows: T[];
  renderRow: (row: T) => ReactNode;
}) {
  const [page, setPage] = useState(0);
  if (!rows.length) return <p>Sin registros documentados en esta vista del corte.</p>;

  const last = Math.ceil(rows.length / PAGE_SIZE) - 1;
  const current = Math.min(page, last);
  const from = current * PAGE_SIZE;
  return <>
    <div className="hub-table">
      <table>
        <caption>{caption}</caption>
        <thead><tr>{headings.map(heading => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
        <tbody>{rows.slice(from, from + PAGE_SIZE).map(renderRow)}</tbody>
      </table>
    </div>
    {last > 0 && <nav className="hub-pages" aria-label={"Paginación de " + caption}>
      <button type="button" disabled={!current} onClick={() => setPage(current - 1)}>Anterior</button>
      <span>{number.format(from + 1)}–{number.format(Math.min(from + PAGE_SIZE, rows.length))} de {number.format(rows.length)}</span>
      <button type="button" disabled={current === last} onClick={() => setPage(current + 1)}>Siguiente</button>
    </nav>}
  </>;
}

function hasPaymentAmount(value: number | null) {
  return typeof value === "number" && value !== 0;
}

function hasReportedPayment(row: PaymentObligation) {
  return validDate(row.paidDate) || hasPaymentAmount(row.reportedPayment);
}

function ProviderEntries({ provider, paymentsOnly }: { provider: ProviderPosition; paymentsOnly: boolean }) {
  const entries = paymentsOnly
    ? provider.entries.filter(entry => entry.kind === "payment" && (validDate(entry.date) || hasPaymentAmount(entry.amount)))
    : provider.entries;
  if (!entries.length) return null;
  return <details>
    <summary>{number.format(entries.length)} apuntes del libro</summary>
    <ul>{entries.map(entry => <li key={sourceKey(entry.source)}>
      {entry.kind === "purchase" ? "Compra" : "Abono"} · {date(entry.date)} · {money(entry.amount)}
      <br /><CellReference source={entry.source} />
      {entry.kind === "payment" && <><br /><CashEvidence match={entry} /></>}
    </li>)}</ul>
  </details>;
}

function ProviderRows({ rows, paymentsOnly = false }: { rows: ProviderPosition[]; paymentsOnly?: boolean }) {
  const visible = paymentsOnly ? rows.filter(row =>
    hasPaymentAmount(row.payments) || row.entries.some(entry =>
      entry.kind === "payment" && (validDate(entry.date) || hasPaymentAmount(entry.amount))),
  ) : rows;
  return <PaymentTable caption={paymentsOnly ? "Abonos documentados de proveedores" : "Corte mensual de proveedores"} rows={visible}
    headings={paymentsOnly ? ["Proveedor", "Abonos según libro", "Coincidencias en Caja", "Fuente"]
      : ["Proveedor", "Saldo inicial", "Compras", "Abonos según libro", "Saldo al corte", "Coincidencias en Caja", "Fuente"]}
    renderRow={row => <tr key={sourceKey(row.source)}>
      <th scope="row">{row.name}<ProviderEntries provider={row} paymentsOnly={paymentsOnly} /></th>
      {!paymentsOnly && <><td>{money(row.opening)}</td><td>{money(row.purchases)}</td></>}
      <td>{money(row.payments)}</td>
      {!paymentsOnly && <td>{money(row.closing)}</td>}
      <td>{number.format(row.cashMatches)}</td>
      <td><CellReference source={row.source} /></td>
    </tr>} />;
}

function DebtRows({ rows, paymentsOnly }: { rows: DebtPosition[]; paymentsOnly: boolean }) {
  return <PaymentTable
    caption={paymentsOnly ? "Pagos documentados de deuda" : "Posiciones documentadas al corte"}
    rows={paymentsOnly ? rows.filter(row => hasPaymentAmount(row.documentedPayment)) : rows}
    headings={["Tercero", "Tipo", "Capital", "Saldo documentado", "Pago informado", "Fuente"]}
    renderRow={row => <tr key={sourceKey(row.source)}>
      <th scope="row">{row.name}</th><td>{row.kind}</td><td>{money(row.principal)}</td>
      <td>{money(row.balance)}</td><td>{money(row.documentedPayment)}</td>
      <td><CellReference source={row.source} /></td>
    </tr>} />;
}

function AgendaRows({ rows, caption }: { rows: PaymentObligation[]; caption: string }) {
  return <PaymentTable caption={caption} rows={rows}
    headings={["Compromiso", "Vencimiento informado", "Valor previsto", "Fecha de pago informada", "Pago informado",
      "Estado según la fuente", "Cruce con Caja", "Fuente"]}
    renderRow={row => <tr key={sourceKey(row.source)}>
      <th scope="row">{row.name}</th><td>{validDate(row.dueDate) ? date(row.dueDate) : row.expectedWindow ?? "Sin fecha"}</td>
      <td>{money(row.expected)}</td><td>{date(row.paidDate)}</td><td>{money(row.reportedPayment)}</td>
      <td>{row.recordedState ?? "Sin estado registrado"}</td><td><CashEvidence match={row} /></td>
      <td><CellReference source={row.source} /></td>
    </tr>} />;
}

function scheduledObligations(month: HistoricalPaymentMonth) {
  const monthPrefix = "2026-" + String(month.month).padStart(2, "0") + "-";
  return month.obligations.flatMap(row =>
    validDate(row.dueDate) && row.dueDate.startsWith(monthPrefix) ? [{ row, due: row.dueDate }] : [],
  ).sort((left, right) => left.due.localeCompare(right.due)).map(entry => entry.row);
}

function providerMetrics(totals: HistoricalPaymentMonth["totals"]): Metric[] {
  return [
    ["Proveedores en el corte mensual", number.format(totals.providerCount)],
    ["Saldo documentado de proveedores", money(totals.providerBalance)],
    ["Abonos según libro de proveedores", money(totals.providerPayments)],
  ];
}

function agendaMetrics(totals: HistoricalPaymentMonth["totals"]): Metric[] {
  return [
    ["Compromisos documentados", number.format(totals.obligationCount)],
    ["Valor previsto informado", money(totals.expected)],
    ["Pagos informados", money(totals.reportedPayment)],
  ];
}

function debtMetrics(totals: HistoricalPaymentMonth["totals"]): Metric[] {
  return [
    ["Posiciones de prestamistas e inversionistas", number.format(totals.debtCount)],
    ["Saldo documentado de prestamistas e inversionistas", money(totals.debtBalance)],
  ];
}

function categoryMetrics(rows: DebtPosition[]): Metric[] {
  const known = rows.filter(row => row.balance !== null);
  const balance = known.length ? known.reduce((total, row) => total + (row.balance ?? 0), 0) : null;
  return [
    ["Posiciones de la categoría", number.format(rows.length)],
    [known.length < rows.length ? "Saldo parcial de la categoría" : "Saldo documentado de la categoría", money(balance)],
  ];
}

function CutNotes({ notes }: { notes: string[] }) {
  return notes.length > 0 && <ul>{notes.map((note, index) => <li key={index}>{note}</li>)}</ul>;
}

export function HistoricalDebtView({ month, detail, category, section = "portfolio" }: {
  month: HistoricalPaymentMonth;
  detail: boolean;
  category?: DebtCategory;
  section?: DebtSection;
}) {
  const totals = month.totals;
  if (category === "recurring") {
    const agendaSection = section === "calendar" ? "calendar" : section === "payments" ? "payments"
      : section === "integrations" ? "verification" : section === "close" ? "history" : "obligations";
    return <HistoricalAgendaView month={month} detail={detail} section={agendaSection} />;
  }

  const provider = category === "suppliers";
  const payment = section === "payments" || section === "integrations";
  const scoped = detail ? month.debts.filter(row =>
    category === "lenders" ? row.kind === "Prestamista" : category === "investors" ? row.kind === "Inversionista" : true,
  ) : [];
  const metrics = provider ? providerMetrics(totals)
    : detail && category ? categoryMetrics(scoped) : debtMetrics(totals);
  const key = [month.month, category, section].join("-");

  return <section className="hub cash-dashboard" style={{ padding: 0, background: "transparent" }} aria-label="Corte histórico de Deudas">
    <Metrics rows={category ? metrics : [...metrics, ...providerMetrics(totals)]} />
    {detail && (section === "close" || section === "reports") && <CutNotes notes={month.notes} />}
    {detail && section === "calendar" && <p>El libro de esta categoría no registra vencimientos fechados.</p>}
    {detail && section !== "calendar" && section !== "reports" && <>
      {!provider && section !== "integrations" && <DebtRows key={"debt-" + key} rows={scoped} paymentsOnly={payment} />}
      {(provider || !category) && <ProviderRows key={"provider-" + key} rows={month.providers} paymentsOnly={payment} />}
      {category && !provider && section === "integrations" && <p>Sin cruces con Caja documentados para esta categoría.</p>}
    </>}
  </section>;
}

export function HistoricalAgendaView({ month, detail, section = "obligations" }: {
  month: HistoricalPaymentMonth;
  detail: boolean;
  section?: AgendaSection;
}) {
  if (section === "settings") return null;
  if (section === "suppliers") {
    return <section className="hub cash-dashboard" style={{ padding: 0, background: "transparent" }} aria-label="Corte histórico de proveedores en Agenda">
      <Metrics rows={providerMetrics(month.totals)} />
      {detail && <ProviderRows key={month.month} rows={month.providers} />}
    </section>;
  }

  let rows: PaymentObligation[] = [];
  let caption = "Obligaciones y pagos informados";
  if (detail) {
    if (section === "calendar" || section === "panel") {
      const calendar = scheduledObligations(month);
      const pending = section === "panel" ? calendar.filter(row => !hasReportedPayment(row)) : [];
      rows = section === "calendar" ? calendar
        : (pending.length ? pending : calendar.length ? calendar : month.obligations).slice(0, 6);
      caption = section === "calendar" ? "Vencimientos fechados del mes"
        : pending.length ? "Vencimientos del mes con pago pendiente de documentar" : "Compromisos documentados del mes";
    } else if (section === "payments" || section === "verification") {
      rows = month.obligations.filter(row =>
        hasReportedPayment(row) && (section === "payments" || row.cashStatus !== "coincidencia"),
      ).sort((left, right) => (left.paidDate ?? "9999").localeCompare(right.paidDate ?? "9999"));
      caption = section === "payments" ? "Pagos informados en el libro" : "Pagos por cotejar con Caja";
    } else {
      rows = month.obligations;
    }
  }

  return <section className="hub cash-dashboard" style={{ padding: 0, background: "transparent" }} aria-label="Corte histórico de Agenda Financiera">
    <Metrics rows={agendaMetrics(month.totals)} />
    {detail && <>
      {(section === "panel" || section === "history") && <CutNotes notes={month.notes} />}
      <AgendaRows key={[month.month, section].join("-")} rows={rows} caption={caption} />
    </>}
  </section>;
}
