"use client";

import { useEffect, useId, useState } from "react";
import {
  PAYMENT_MONTHS,
  loadHistoricalPayments,
  type CashMatch,
  type ProviderPosition,
  type HistoricalPaymentMonth,
  type HistoricalPayments,
  type SourceCell,
} from "@/lib/historical-payments";

type Area = "debts" | "agenda";
type LoadResult = { guest: boolean } & (
  { snapshot: HistoricalPayments | null; error?: never } |
  { snapshot?: never; error: string }
);

const number = new Intl.NumberFormat("es-CO");
const currency = new Intl.NumberFormat("es-CO", {
  style: "currency",
  currency: "COP",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const calendarDate = new Intl.DateTimeFormat("es-CO", { timeZone: "UTC", dateStyle: "medium" });

function money(value: number | null) {
  return value == null ? "Sin dato" : currency.format(value);
}

function date(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return "Sin fecha";
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) return "Sin fecha";
  return <time dateTime={value}>{calendarDate.format(parsed)}</time>;
}

function sourceKey(source: SourceCell) {
  return [source.workbook, source.sheet, source.range].join(":");
}

function CellReference({ source }: { source: SourceCell }) {
  return <small>{source.workbook}<br />{source.sheet}!{source.range}</small>;
}

export function HistoricalPaymentsPanel({ area, guest }: { area: Area; guest: boolean }) {
  const periodId = useId();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<LoadResult | null>(null);
  const [month, setMonth] = useState<number | null>(null);
  const current = result?.guest === guest ? result : null;

  useEffect(() => {
    if (!open || current) return;
    let active = true;
    void loadHistoricalPayments(guest).then(
      snapshot => { if (active) setResult({ guest, snapshot }); },
      (reason: unknown) => {
        if (active) setResult({ guest, error: reason instanceof Error ? reason.message : "No se pudo consultar Control de pagos." });
      },
    );
    return () => { active = false; };
  }, [open, guest, current]);

  const snapshot = current?.snapshot;
  const months = [...(snapshot?.months ?? [])].sort((left, right) => left.month - right.month);
  const latest = area === "debts"
    ? months.filter(row => row.totals.providerCount > 0).at(-1) ?? months.at(-1)
    : months.at(-1);
  const selected = months.find(row => row.month === month) ?? latest;

  return (
    <details className="panel" style={{ padding: 18, marginTop: 16 }} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary><strong>Histórico de Control de pagos · 2026</strong></summary>
      {open && <div className="hub cash-dashboard" style={{ background: "transparent", padding: "16px 0 0" }}>
        {!current && <p role="status">Consultando el histórico de Control de pagos…</p>}
        {current?.error && <div role="alert">
          <p>{current.error}</p>
          <button type="button" onClick={() => setResult(null)}>Reintentar</button>
        </div>}
        {current?.snapshot === null && <p>El histórico de Control de pagos no está disponible para esta vista.</p>}
        {snapshot && !selected && <p>Sin cortes documentados de Control de pagos.</p>}
        {snapshot && selected && <>
          <div className="hub-filters">
            <label htmlFor={periodId}>Mes del corte histórico
              <select id={periodId} value={selected.month} onChange={event => setMonth(Number(event.target.value))}>
                {months.map(row => <option key={row.month} value={row.month}>{PAYMENT_MONTHS[row.month - 1]} de {snapshot.year}</option>)}
              </select>
            </label>
          </div>
          {selected.notes.length > 0 && <ul>{selected.notes.map(note => <li key={note}>{note}</li>)}</ul>}
          {area === "debts"
            ? <HistoricalDebtView month={selected} detail={snapshot.detail} />
            : <HistoricalAgendaView month={selected} detail={snapshot.detail} />}
        </>}
      </div>}
    </details>
  );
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

function ProviderEntries({ provider }: { provider: ProviderPosition }) {
  if (!provider.entries.length) return null;
  return <details>
    <summary>{number.format(provider.entries.length)} apuntes del libro</summary>
    <ul>{provider.entries.map(entry => <li key={sourceKey(entry.source)}>
      {entry.kind === "purchase" ? "Compra" : "Abono"} · {date(entry.date)} · {money(entry.amount)}
      <br /><CellReference source={entry.source} />
      {entry.kind === "payment" && <><br /><CashEvidence match={entry} /></>}
    </li>)}</ul>
  </details>;
}

function HistoricalDebtView({ month, detail }: { month: HistoricalPaymentMonth; detail: boolean }) {
  const totals = month.totals;
  return <>
    <dl className="hub-stats">
      <div><dt>Posiciones de prestamistas e inversionistas</dt><dd><strong>{number.format(totals.debtCount)}</strong></dd></div>
      <div><dt>Saldo documentado de prestamistas e inversionistas</dt><dd><strong>{money(totals.debtBalance)}</strong></dd></div>
      <div><dt>Proveedores en el corte mensual</dt><dd><strong>{number.format(totals.providerCount)}</strong></dd></div>
      <div><dt>Saldo documentado de proveedores</dt><dd><strong>{money(totals.providerBalance)}</strong></dd></div>
      <div><dt>Abonos según libro de proveedores</dt><dd><strong>{money(totals.providerPayments)}</strong></dd></div>
    </dl>
    {detail && <>
      {!!month.debts.length && <div className="hub-table">
        <table>
          <caption>Posiciones de prestamistas e inversionistas</caption>
          <thead><tr>
            <th scope="col">Tercero</th><th scope="col">Tipo</th><th scope="col">Capital</th>
            <th scope="col">Saldo documentado</th><th scope="col">Pago informado</th><th scope="col">Fuente</th>
          </tr></thead>
          <tbody>{month.debts.map(row => <tr key={sourceKey(row.source)}>
            <th scope="row">{row.name}</th><td>{row.kind}</td><td>{money(row.principal)}</td>
            <td>{money(row.balance)}</td><td>{money(row.documentedPayment)}</td>
            <td><CellReference source={row.source} /></td>
          </tr>)}</tbody>
        </table>
      </div>}
      {!!month.providers.length && <div className="hub-table">
        <table>
          <caption>Corte mensual de proveedores</caption>
          <thead><tr>
            <th scope="col">Proveedor</th><th scope="col">Saldo inicial</th><th scope="col">Compras</th>
            <th scope="col">Abonos según libro</th><th scope="col">Saldo al corte</th><th scope="col">Coincidencias en Caja</th><th scope="col">Fuente</th>
          </tr></thead>
          <tbody>{month.providers.map(row => <tr key={sourceKey(row.source)}>
            <th scope="row">{row.name}<ProviderEntries provider={row} /></th><td>{money(row.opening)}</td><td>{money(row.purchases)}</td>
            <td>{money(row.payments)}</td><td>{money(row.closing)}</td><td>{number.format(row.cashMatches)}</td>
            <td><CellReference source={row.source} /></td>
          </tr>)}</tbody>
        </table>
      </div>}
    </>}
  </>;
}

function HistoricalAgendaView({ month, detail }: { month: HistoricalPaymentMonth; detail: boolean }) {
  const totals = month.totals;
  const obligations = [...month.obligations].sort((left, right) =>
    (left.dueDate ?? "9999").localeCompare(right.dueDate ?? "9999"),
  );
  return <>
    <dl className="hub-stats">
      <div><dt>Compromisos documentados</dt><dd><strong>{number.format(totals.obligationCount)}</strong></dd></div>
      <div><dt>Valor previsto informado</dt><dd><strong>{money(totals.expected)}</strong></dd></div>
      <div><dt>Pagos informados</dt><dd><strong>{money(totals.reportedPayment)}</strong></dd></div>
    </dl>
    <p>Los pagos históricos se consultan según su fuente. La confirmación en Caja requiere un egreso vinculado con soporte.</p>
    {detail && !!obligations.length && <div className="hub-table">
      <table>
        <caption>Obligaciones y pagos del mes</caption>
        <thead><tr>
          <th scope="col">Compromiso</th><th scope="col">Vencimiento informado</th><th scope="col">Valor previsto</th>
          <th scope="col">Fecha de pago informada</th><th scope="col">Pago informado</th>
          <th scope="col">Estado según la fuente</th><th scope="col">Cruce con Caja</th><th scope="col">Fuente</th>
        </tr></thead>
        <tbody>{obligations.map(row => <tr key={sourceKey(row.source)}>
          <th scope="row">{row.name}</th><td>{row.dueDate ? date(row.dueDate) : row.expectedWindow ?? "Sin fecha"}</td><td>{money(row.expected)}</td>
          <td>{date(row.paidDate)}</td><td>{money(row.reportedPayment)}</td>
          <td>{row.recordedState ?? "Sin estado registrado"}</td><td><CashEvidence match={row} /></td><td><CellReference source={row.source} /></td>
        </tr>)}</tbody>
      </table>
    </div>}
  </>;
}
