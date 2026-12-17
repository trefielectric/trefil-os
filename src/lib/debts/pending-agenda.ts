import { getAgendaState } from '../agenda/engine';
import { fromCents, toCents } from '../finance/money';
import type { State } from '../finance/types';

export function invoiceKey(location: string, party: string, invoice?: string) {
  return invoice?.trim() ? JSON.stringify([location, party.trim().toLowerCase(), invoice.trim().toLowerCase()]) : '';
}

export function pendingAgenda(state: State, cutoff: string, inScope: (id: string) => boolean,
  documented: Set<string>, dueThrough = cutoff) {
  const agenda = getAgendaState(state);
  const posted = state.transactions.filter(t => t.status === 'posted' && t.date <= cutoff);
  const reversed = new Set(posted.map(t => t.reversalOf).filter(Boolean));
  const valid = new Set(posted.filter(t => !reversed.has(t.id) && !t.reversalOf).map(t => t.id));
  const paid = new Map<string, bigint>();
  for (const a of agenda.applications) {
    if (valid.has(a.transactionId)) paid.set(a.obligationId, (paid.get(a.obligationId) ?? 0n) + toCents(a.amount));
  }
  documented = new Set(documented);
  const seen = new Set<string>();
  return agenda.obligations.flatMap(row => {
    const due = row.contractualDueDate ?? row.operationalDate;
    if (!inScope(row.locationId) || !due || due > dueThrough || !row.amount ||
      !['fixed_recurring', 'variable_recurring'].includes(row.kind) ||
      !['scheduled', 'pending_payment', 'paid_supported'].includes(row.status)) return [];
    const key = invoiceKey(row.locationId, row.party, row.invoiceNumber);
    if ((key && documented.has(key)) || seen.has(row.id)) return [];
    seen.add(row.id);
    if (key) documented.add(key);
    const applied = paid.get(row.id) ?? 0n;
    const balance = toCents(row.amount) - applied;
    return [{ ...row, amount: row.amount, due, applied: fromCents(applied),
      remaining: fromCents(balance > 0n ? balance : 0n) }];
  }).sort((a,b) => a.due.localeCompare(b.due));
}
