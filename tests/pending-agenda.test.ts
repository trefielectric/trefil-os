import { monthlyPayables } from '../src/lib/debts/monthly-payables';
import test from 'node:test';
import assert from 'node:assert/strict';
import { pendingAgenda, invoiceKey } from '../src/lib/debts/pending-agenda';
import type { State } from '../src/lib/finance/types';

const base = { id: 'a', locationId: 'one', party: 'Energía', invoiceNumber: 'F1',
  contractualDueDate: '2026-04-30', amount: '800000.00', kind: 'fixed_recurring', status: 'paid_supported' };
const fixture = {
  agenda: {
    obligations: [base, base, ...[{locationId:'two'}, {status:'annulled'}, {amount:undefined},
      {kind:'supplier'}, {contractualDueDate:'2026-08-01'}].map((change,i) =>
      ({...base, id:String(i), invoiceNumber:String(i), ...change}))],
    applications: [{transactionId:'x', obligationId:'a', amount:'500000.00'},
      {transactionId:'y', obligationId:'a', amount:'300000.00'}]
  },
  transactions: [{id:'x', status:'posted', date:'2026-05-01'},
    {id:'y', status:'posted', date:'2026-06-01'},
    {id:'z', status:'posted', reversalOf:'y', date:'2026-07-01'}]
} as unknown as State;
function balances(date: string, documents: string[] = []) {
  return pendingAgenda(fixture, date, id => id === 'one', new Set(documents)).map(r => r.remaining);
}
test('Arrastre y abonos efectivos al corte por sede', () => {
  assert.deepEqual(balances('2026-04-30'), ['800000.00']);
  assert.deepEqual(balances('2026-05-31'), ['300000.00']);
  assert.deepEqual(balances('2026-06-30'), ['0.00']);
  assert.deepEqual(balances('2026-07-31'), ['300000.00']);
});
test('Una factura documentada en Deudas no vuelve a sumar en Agenda', () => {
  assert.deepEqual(balances('2026-05-31', [invoiceKey('one',' ENERGÍA ','f1')]), []);
});

test('Resumen y Deudas suman capital y saldo recurrente del mes una sola vez', () => {
  const state = { ...fixture, debts: [{id:'loan',locationId:'one',startDate:'2026-04-01',
    kind:'loan',principal:'1000000.00'}], debtPayments: [] } as unknown as State;
  const may = monthlyPayables(state, '2026-05', id => id === 'one');
  assert.equal(may.total, '1300000.00');
  assert.equal(may.count, 2);
  assert.equal(monthlyPayables(state, '2026-06', id => id === 'one').total, '1000000.00');
  assert.equal(monthlyPayables(state, '2026-05', () => false).total, '0.00');
});

test('Una sola lista de Agenda y recibos, ordenada por fecha y sin facturas repetidas', () => {
  const state = { ...fixture, debts: [], debtPayments: [], debtModule: {
    recurringTemplates: [{id:'tpl',locationId:'one',creditor:'Internet',name:'Conexión'}],
    recurringPayments: [], recurringBills: [{id:'b', templateId:'tpl',reference:'F2',
      invoiceDate:'2026-03-02', receivedDate:'2026-03-03', dueDate:'2026-03-15', amount:'200000.00'}]
  } } as unknown as State;
  const may = monthlyPayables(state,'2026-05',id => id === 'one');
  assert.deepEqual(may.rows.map(r => r.source), ['Recibo','Agenda']);
  assert.equal(may.total,'500000.00');
  assert.equal(may.count,2);
});
