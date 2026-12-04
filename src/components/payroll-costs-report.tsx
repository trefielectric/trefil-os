'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { todayBogota } from '@/lib/finance/engine';
import { usePayrollAccess } from '@/lib/payroll/access';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Empty, Field } from './ui';

type CostRow = {
  period_start: string;
  period_end: string;
  department: string;
  position: string;
  concept: string;
  amount: `${number}`;
};
type DateRange = { start: string; end: string };
type Result = { status: 'loading' | 'error' } | { status: 'ready'; rows: CostRow[] };
const costFormat = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', minimumFractionDigits: 2 });

export function PayrollCostsReport() {
  const access = usePayrollAccess();
  if (access.status !== 'ready' || !access.permissions.includes('payroll.costs')) return null;
  return <CostReport key={access.organizationId} client={access.client} organizationId={access.organizationId} />;
}

function CostReport({ client, organizationId }: { client: SupabaseClient; organizationId: string }) {
  const today = todayBogota();
  const [range, setRange] = useState({ start: today.slice(0, 7) + '-01', end: today });
  const [query, setQuery] = useState<DateRange>(range);
  const [result, setResult] = useState<Result>({ status: 'loading' });
  const [department, setDepartment] = useState('');
  const [position, setPosition] = useState('');

  useEffect(() => {
    const request = new AbortController();
    async function load() {
      try {
        const response = await client.rpc('payroll_costs', {
          p_organization_id: organizationId,
          p_start_date: query.start,
          p_end_date: query.end,
        }).abortSignal(request.signal);
        if (request.signal.aborted) return;
        if (response.error || !Array.isArray(response.data)) {
          setResult({ status: 'error' });
          return;
        }
        setResult({ status: 'ready', rows: response.data as CostRow[] });
      } catch {
        if (!request.signal.aborted) setResult({ status: 'error' });
      }
    }
    void load();
    return () => request.abort();
  }, [client, organizationId, query]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResult({ status: 'loading' });
    setDepartment('');
    setPosition('');
    setQuery({ ...range });
  }

  const allRows = result.status === 'ready' ? result.rows : [];
  const departments = [...new Set(allRows.map(row => row.department))];
  const inDepartment = allRows.filter(row => !department || row.department === department);
  const positions = [...new Set(inDepartment.map(row => row.position))];
  const rows = inDepartment.filter(row => !position || row.position === position);

  return (
    <section className="panel" aria-label="Costos laborales" aria-busy={result.status === 'loading'}>
      <div className="panel-header"><div>
        <h2>Costos laborales</h2>
        <p>Importes de nóminas aprobadas, consolidados por departamento, cargo y concepto.</p>
      </div></div>
      <form className="reports-fields" onSubmit={submit}>
        <Field label="Corte desde"><input type="date" required value={range.start} max={range.end} onChange={event => setRange(current => ({ ...current, start: event.target.value }))} /></Field>
        <Field label="Corte hasta"><input type="date" required value={range.end} min={range.start} max={today} onChange={event => setRange(current => ({ ...current, end: event.target.value }))} /></Field>
        <button className="button button-secondary" type="submit">Consultar costos</button>
      </form>
      {result.status === 'loading' && <p className="reports-error" role="status">Consultando costos laborales…</p>}
      {result.status === 'error' && <p className="form-error reports-error" role="alert">No pudimos consultar los costos laborales. Comprueba el período y vuelve a consultar.</p>}
      {result.status === 'ready' && allRows.length === 0 && (
        <Empty title="Aún no hay costos aprobados" description="Selecciona un intervalo que incluya el corte de una quincena aprobada." />
      )}
      {result.status === 'ready' && allRows.length > 0 && <>
        <div className="reports-fields">
          <Field label="Departamento"><select value={department} onChange={event => { setDepartment(event.target.value); setPosition(''); }}><option value="">Todos los departamentos</option>{departments.map(value => <option key={value}>{value}</option>)}</select></Field>
          <Field label="Cargo"><select value={position} onChange={event => setPosition(event.target.value)}><option value="">Todos los cargos</option>{positions.map(value => <option key={value}>{value}</option>)}</select></Field>
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <caption className="sr-only">Costos por quincena con corte entre {query.start} y {query.end}</caption>
            <thead><tr><th>Quincena</th><th>Departamento</th><th>Cargo</th><th>Concepto</th><th className="align-right">Costo (COP)</th></tr></thead>
            <tbody>{rows.map(row => (
              <tr key={JSON.stringify([row.period_start, row.period_end, row.department, row.position, row.concept])}>
                <td>{row.period_start} al {row.period_end}</td><td>{row.department}</td><td>{row.position}</td><td>{row.concept}</td>
                <td className="amount align-right">{costFormat.format(row.amount)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </>}
    </section>
  );
}
