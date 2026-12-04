'use client';

import {
  getHistoricalCashMonth,
  HISTORICAL_CASH_MONTHS,
  type HistoricalCashSnapshot,
} from '@/lib/historical-cash';
import { CashHistory } from './cash-history';
import type { CashModuleTab } from './cash-module';
import { PublicCashFiles } from './chat-intake';
import { HistoricalCashReports } from './historical-cash-reports';

export interface CashNativeHistoryProps {
  snapshot?: HistoricalCashSnapshot;
  error?: string;
  month: number;
  onMonthChange: (month: number) => void;
  retry: () => void;
}

type MonthData = ReturnType<typeof getHistoricalCashMonth>;

const cop = new Intl.NumberFormat('es-CO', {
  style: 'currency', currency: 'COP', maximumFractionDigits: 3,
});
const count = new Intl.NumberFormat('es-CO');
const amount = (value: number | null) => value === null ? 'Sin dato' : cop.format(value);

export function CashNativeHistory({ tab, snapshot, error, month, onMonthChange, retry }: CashNativeHistoryProps & {
  tab: CashModuleTab;
}) {
  const monthLabel = HISTORICAL_CASH_MONTHS[month - 1];
  const data = snapshot && monthLabel && Number.isInteger(month) ? getHistoricalCashMonth(snapshot, month) : null;

  return (
    <section className="hub panel cash-dashboard" aria-labelledby="native-cash-history-title" style={{ marginBlock: 16 }}>
      <div className="cash-toolbar">
        <div>
          <h2 id="native-cash-history-title">Histórico de Caja</h2>
          <p>Libros e informes de enero a noviembre de 2026 · Solo consulta</p>
        </div>
        <label>
          Mes del histórico
          <select value={monthLabel ? month : ''} onChange={event => onMonthChange(Number(event.target.value))}>
            {!monthLabel && <option value="" disabled>Seleccionar un mes</option>}
            {HISTORICAL_CASH_MONTHS.map((label, index) => (
              <option key={label} value={index + 1}>{label} 2026</option>
            ))}
          </select>
        </label>
      </div>

      {!snapshot ? (
        error ? (
          <div role="alert" className="hub-error">
            <p>{error}</p>
            <button type="button" onClick={retry}>Reintentar</button>
          </div>
        ) : <p role="status">Consultando los libros históricos de Caja…</p>
      ) : !data ? (
        <p>No hay datos históricos para este mes.</p>
      ) : (
        <>
          {tab === 'operations' && (
            <>
              <div className="cash-summary" style={{ marginBlock: 12 }}>
                <div className="cash-summary-card">
                  <span>Movimientos con importe</span>
                  <strong>{count.format(data.movementCount)}</strong>
                  {data.reviewOnlyCount > 0 && <small>{count.format(data.reviewOnlyCount)} sin importe</small>}
                </div>
                <div className="cash-summary-card">
                  <span>Entradas en libros</span>
                  <strong>{amount(data.bookInflows)}</strong>
                </div>
                <div className="cash-summary-card">
                  <span>Salidas en libros</span>
                  <strong>{amount(data.bookOutflows)}</strong>
                </div>
                <div className="cash-summary-card">
                  <span>Fechas por revisar</span>
                  <strong>{count.format(data.dateReviewCount)}</strong>
                </div>
              </div>
              <p>Las entradas y salidas corresponden a movimientos con fecha válida en el mes seleccionado.</p>
              <CashHistory publicData snapshot={snapshot} month={month} />
            </>
          )}
          {tab === 'accounts' && <HistoricalBalances data={data} />}
          {tab === 'statements' && <HistoricalStatements snapshot={snapshot} data={data} />}
          {tab === 'reports' && <HistoricalCashReports snapshot={snapshot} month={month} />}
        </>
      )}
    </section>
  );
}

function HistoricalBalances({ data }: { data: MonthData }) {
  const partial = data.missingBalanceCount > 0;
  return (
    <section>
      <h3>Saldos documentados por cuenta</h3>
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
          <tfoot>
            <tr>
              <th scope="row">{partial ? 'Saldo parcial documentado' : 'Saldo documentado'}</th>
              <td>{amount(data.documentedClosing ?? data.partialClosing)}</td><td>—</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {partial && (
        <p>{count.format(data.missingBalanceCount)} {data.missingBalanceCount === 1 ? 'cuenta tiene' : 'cuentas tienen'} saldo pendiente o sin dato.</p>
      )}
      <details>
        <summary>Ver Excel originales de Caja</summary>
        <PublicCashFiles />
      </details>
    </section>
  );
}

function HistoricalStatements({ snapshot, data }: { snapshot: HistoricalCashSnapshot; data: MonthData }) {
  const accountsWithReport = data.balances.filter(account => account.reported !== null).length;
  const rowsWithReport = data.rows.filter(row => row[12] !== null).length;
  const hasReportData = accountsWithReport > 0 || rowsWithReport > 0;
  const comparison = new Map<string, Map<string, number>>();
  for (const row of data.rows) {
    const sourceName = snapshot.names[row[8]];
    const result = row[14].trim() || 'Sin resultado documentado';
    const group = comparison.get(sourceName) ?? new Map<string, number>();
    group.set(result, (group.get(result) ?? 0) + 1);
    comparison.set(sourceName, group);
  }

  return (
    <section>
      <h3>Revisión de extractos históricos</h3>
      <p>El cruce documental compara las referencias del libro y del informe. La confirmación bancaria se registra en la conciliación operativa.</p>
      <dl className="cash-count-result" style={{ marginBlock: 12 }}>
        <div><dt>Referencias del mes</dt><dd><strong>{count.format(data.rows.length)}</strong></dd></div>
        <div><dt>Referencias con importe en informe</dt><dd><strong>{hasReportData ? count.format(rowsWithReport) : 'Sin dato'}</strong></dd></div>
        <div><dt>Cuentas con saldo en informe</dt><dd><strong>{hasReportData ? `${count.format(accountsWithReport)} de ${count.format(data.balances.length)}` : 'Sin dato'}</strong></dd></div>
      </dl>
      {data.month === 11 && <p>Noviembre solo cuenta con libros de Caja. El informe final no está disponible.</p>}
      <details>
        <summary>Ver resultados de revisión por archivo</summary>
        {comparison.size ? (
          <div className="hub-table">
            <table>
              <thead>
                <tr><th scope="col">Archivo de origen</th><th scope="col">Resultado documentado</th><th scope="col">Referencias</th></tr>
              </thead>
              <tbody>
                {[...comparison.entries()].flatMap(([name, results]) => (
                  [...results.entries()].map(([result, total]) => (
                    <tr key={`${name}:${result}`}><td>{name}</td><td>{result}</td><td>{count.format(total)}</td></tr>
                  ))
                ))}
              </tbody>
            </table>
          </div>
        ) : <p>No hay referencias con las que revisar este mes.</p>}
      </details>
      <details>
        <summary>Ver archivos de soporte de extractos</summary>
        <PublicCashFiles supportOnly />
      </details>
    </section>
  );
}
