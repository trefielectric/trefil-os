import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AgendaModule } from '../src/components/agenda-module';
import { DebtsModule } from '../src/components/debts-module';
import { createEmptyState } from '../src/lib/finance/empty';
import { PublicWorkspace } from '../src/lib/jornada-permissions';
import type { HistoricalPaymentsContext } from '../src/lib/historical-payments';

const source = { workbook: 'Prueba.xlsx', sheet: 'Prueba', range: 'A1:B2' };
const state = createEmptyState();
const fail = () => { throw new Error('Rendering historical data must not post or mutate records'); };
const props = { state, actor: state.members[0], location: 'all', mutate: fail, notify: fail };
const cash = { cashStatus: 'sin_datos' as const, cashEvidence: null };

function historical(detail: boolean): HistoricalPaymentsContext {
  return {
    month: 11, onMonthChange: fail,
    snapshot: { version: 1, year: 2026, detail, months: [{
      month: 11, notes: [],
      debts: [{
        name: 'Acreedor de prueba privado', kind: 'Prestamista', principal: 500,
        balance: 200, documentedPayment: null, source,
      }],
      providers: [{
        name: 'Proveedor de prueba privado', opening: 100, purchases: 30, payments: null,
        closing: 130, cashMatches: 0, entries: [], source,
      }],
      obligations: [{
        name: 'Obligación de prueba privada', dueDate: '2026-11-15', expectedWindow: null,
        expected: 130, paidDate: null, reportedPayment: null, recordedState: null, source, ...cash,
      }],
      totals: {
        debtCount: 1, debtBalance: 200, providerCount: 1, providerBalance: 130,
        providerPayments: null, obligationCount: 1, expected: 130, reportedPayment: null,
      },
    }] },
  };
}

function visitor(node: ReactNode) {
  return renderToStaticMarkup(createElement(PublicWorkspace.Provider, { value: true }, node));
}

test('native Deudas and Agenda read the same selected historical month for public visitors', () => {
  const before = JSON.stringify(state);
  const context = historical(true);
  const debts = visitor(createElement(DebtsModule, { ...props, historicalPayments: context }));
  const agenda = visitor(createElement(AgendaModule, { ...props, historicalPayments: context }));
  for (const page of [debts, agenda]) {
    assert.match(page, /Control de pagos/i);
    assert.match(page, /Noviembre de 2026/);
    assert.match(page, /Operación/i);
  }
  assert.match(debts, /Proveedor de prueba privado/);
  assert.match(agenda, /Obligación de prueba privada/);
  assert.equal(JSON.stringify(state), before);
});

test('the native views show monthly totals only when detail is disabled', () => {
  const context = historical(false);
  const debts = visitor(createElement(DebtsModule, { ...props, historicalPayments: context }));
  const agenda = visitor(createElement(AgendaModule, { ...props, historicalPayments: context }));
  for (const page of [debts, agenda]) {
    assert.match(page, /Noviembre de 2026/);
    assert.doesNotMatch(page, /de prueba privad|Prueba.xlsx/);
  }
});
