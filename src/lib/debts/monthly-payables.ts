import type { State } from '../finance/types';
import { add, toCents, sub } from '../finance/money';
import * as debtDomain from './engine';
import { invoiceKey, pendingAgenda } from './pending-agenda';

export function monthlyPayables(state: State, month: string, inScope: (location: string) => boolean, asOf?:string, through?:string) {
  const module = debtDomain.getDebtModuleState(state);
  const templates = module.recurringTemplates.filter((row) => inScope(row.locationId));
  const templateIds = new Set(templates.map((row) => row.id));
  const cutoff = asOf ?? debtDomain.debtMonthBounds(month).endDate;
  const dueThrough=through ?? debtDomain.debtMonthBounds(month).endDate;
  const bills = module.recurringBills.filter(row => templateIds.has(row.templateId) &&
    row.receivedDate <= cutoff && row.invoiceDate <= cutoff && row.dueDate <= dueThrough);
  const outstanding = bills.filter(b => debtDomain.getRecurringBillBalance(state, b.id, cutoff) !== '0.00');
  const scopedDebts = state.debts.filter(d => inScope(d.locationId) && d.startDate <= cutoff);
  const documented = new Set(scopedDebts.map(d => invoiceKey(d.locationId, d.creditor, d.supplierInvoice)));
  for (const bill of bills) {
    const template = templates.find(t => t.id === bill.templateId)!;
    documented.add(invoiceKey(template.locationId, template.creditor, bill.reference));
  }
  const agendaRows = pendingAgenda(state, cutoff, inScope, documented, dueThrough);
  const pending = agendaRows.filter(row => row.remaining !== '0.00');
  const rows = [
    ...pending.map(row => ({ ...row, source: 'Agenda', reference: row.invoiceNumber || row.reference })),
    ...outstanding.map(bill => {
      const template = templates.find(t => t.id === bill.templateId)!;
      const remaining = debtDomain.getRecurringBillBalance(state, bill.id, cutoff);
      return { id: bill.id, source: 'Recibo', reference: bill.reference, concept: template.name,
        party: template.creditor, due: bill.dueDate, amount: bill.amount, remaining, applied: sub(bill.amount, remaining) };
    }),
  ].sort((a,b) => a.due.localeCompare(b.due));
  const recurring = add(...rows.map(row => row.remaining));
  const principal = scopedDebts.map(d => debtDomain.getDebtModulePrincipalBalance(state, d.id, cutoff));
  const count = pending.length + outstanding.length + principal.filter(value => toCents(value) > 0n).length;
  return { rows, bills, cutoff, outstanding, agendaRows, pending, recurring, count, total: add(recurring, ...principal) };
}
