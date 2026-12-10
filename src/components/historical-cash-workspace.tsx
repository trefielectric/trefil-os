'use client';

import { ArrowRight, ArrowDownLeft, ArrowUpRight, ListChecks, Wallet } from 'lucide-react';
import {
  getHistoricalCashMonth,
  hasHistoricalCashBookDate,
  HISTORICAL_CASH_MONTHS,
  type HistoricalCashSnapshot,
} from '@/lib/historical-cash';
import { CashHistory } from './cash-history';
import { PublicCashFiles } from './chat-intake';
import { HistoricalCashReports } from './historical-cash-reports';
import { dateLabel } from './view-helpers';

export type HistoricalCashView = 'overview' | 'transactions' | 'accounts' | 'reports';

const cop = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 3,
});
const count = new Intl.NumberFormat('es-CO');
const amount = (value: number | null) => value === null ? 'Sin dato' : cop.format(value);

export function HistoricalCashWorkspace({
  view, month, onMonthChange, onNavigate, snapshot, error, retry, internal=false,
}: {
  internal?: boolean;
  view: HistoricalCashView;
  month: number;
  onMonthChange: (month: number) => void;
  onNavigate: (view: HistoricalCashView) => void;
  snapshot?: HistoricalCashSnapshot;
  error?: string;
  retry: () => void;
}) {
  if (!snapshot) {
    return (
      <div className="hub panel cash-dashboard">
        {error ? (
          <div className="hub-error" role="alert">
            <p>{error}</p>
            <button type="button" onClick={retry}>Reintentar</button>
          </div>
        ) : <p role="status">Consultando el histórico de Caja…</p>}
      </div>
    );
  }

  const data = getHistoricalCashMonth(snapshot, month || HISTORICAL_CASH_MONTHS.length);
  if (!data) return <div className="hub panel cash-dashboard"><p>No hay datos para este período.</p></div>;

  const monthName = HISTORICAL_CASH_MONTHS[month - 1];
  const close = data.documentedClosing ?? data.partialClosing;
  const closeLabel = data.documentedClosing === null && data.partialClosing !== null
    ? 'Saldo parcial documentado' : 'Saldo de libro documentado';

  return (
    <div className="hub panel cash-dashboard">
      <div className="hub-filters">
        <label>
          Mes del libro
          <select value={month} onChange={event => onMonthChange(Number(event.target.value))}>
            {view === 'transactions' && <option value={0}>Todos los meses</option>}
            {HISTORICAL_CASH_MONTHS.map((label, index) => <option key={label} value={index + 1}>{label} 2026</option>)}
          </select>
        </label>
        {view === 'accounts' && !internal && <a href="#archivos-caja">Ver Excel originales</a>}
      </div>

      {view === 'overview' && (
        <>
          <section className="stat-grid" aria-label="Indicadores históricos de Caja">
            <article className="stat-card stat-featured">
              <div className="stat-top"><span>{closeLabel}</span><Wallet size={17} /></div>
              <div className="metric-value">{amount(close)}</div>
              <div className="stat-bottom"><span>{data.missingBalanceCount > 0 ? `${count.format(data.missingBalanceCount)} cuentas sin saldo documentado` : `Corte de ${monthName.toLowerCase()}`}</span></div>
            </article>
            <article className="stat-card">
              <div className="stat-top"><span>Entradas en libros</span><ArrowDownLeft size={17} /></div>
              <div className="metric-value">{amount(data.bookInflows)}</div>
            </article>
            <article className="stat-card">
              <div className="stat-top"><span>Salidas en libros</span><ArrowUpRight size={17} /></div>
              <div className="metric-value">{amount(data.bookOutflows)}</div>
            </article>
            <article className="stat-card">
              <div className="stat-top"><span>Movimientos con importe</span><ListChecks size={17} /></div>
              <div className="metric-value">{count.format(data.movementCount)}</div>
              {data.dateReviewCount > 0 && <div className="stat-bottom"><span>{count.format(data.dateReviewCount)} con fecha por revisar</span></div>}
            </article>
          </section>
          <p>Las entradas y salidas incluyen los movimientos con fecha válida en el mes del libro.</p>
          <div className="hub-actions">
            <button type="button" onClick={() => onNavigate('accounts')}>Ver saldos por cuenta</button>
            <button type="button" onClick={() => onNavigate('reports')}>Consultar informe del mes</button>
          </div>
          <RecentCashMovements rows={data.rows} onNavigate={() => onNavigate('transactions')} />
        </>
      )}

      {view === 'transactions' && <CashHistory expanded publicData snapshot={snapshot} month={month} />}

      {view === 'accounts' && (
        <>
          <section>
            <h2>Saldos por cuenta · {monthName} 2026</h2>
            <div className="hub-table">
              <table>
                <thead>
                  <tr><th scope="col">Cuenta</th><th scope="col">Saldo del libro</th><th scope="col">Disponible en informe</th></tr>
                </thead>
                <tbody>
                  {data.balances.map(balance => (
                    <tr key={balance.account}>
                      <th scope="row">{balance.account}</th>
                      <td>{balance.pending ?? amount(balance.book)}</td>
                      <td>{amount(balance.reported)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p><strong>{closeLabel}</strong> · {amount(close)}</p>
            {month === 11 && <p>En noviembre solo hay libros de Caja. El saldo de Ventas / Nequi está pendiente de revisión.</p>}
          </section>
          {internal ? <a href="/cargas/?ingresar=1#caja-historica">Consultar soportes de Caja</a> : <PublicCashFiles />}
        </>
      )}

      {view === 'reports' && <HistoricalCashReports snapshot={snapshot} month={month} />}
    </div>
  );
}

function RecentCashMovements({ rows, onNavigate }: {
  rows: HistoricalCashSnapshot['rows'];
  onNavigate: () => void;
}) {
  const latest = rows.filter(row => row[4] !== null && hasHistoricalCashBookDate(row))
    .sort((left, right) => right[1].localeCompare(left[1]))
    .slice(0, 5);
  return (
    <section className="panel recent-panel" style={{ marginTop: 20 }}>
      <div className="panel-header">
        <div><h2>Movimientos recientes</h2><p>Referencias con importe y fecha del mes</p></div>
        <button type="button" onClick={onNavigate}>Ver movimientos <ArrowRight size={15} aria-hidden="true" /></button>
      </div>
      {latest.length ? (
        <div className="hub-table">
          <table>
            <thead>
              <tr><th scope="col">Fecha</th><th scope="col">Cuenta</th><th scope="col">Concepto</th><th scope="col">Importe en libro</th></tr>
            </thead>
            <tbody>
              {latest.map(row => (
                <tr key={`${row[8]}:${row[9]}`}>
                  <td>{dateLabel(row[1], true)}</td>
                  <td>{row[2]}</td>
                  <td>{row[6] || row[7] || row[5] || row[3] || 'Sin concepto'}</td>
                  <td>{amount(row[4])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p>No hay movimientos con importe y fecha válida en este mes.</p>}
    </section>
  );
}
