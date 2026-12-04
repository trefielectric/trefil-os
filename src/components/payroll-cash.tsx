'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CheckCheck, FileText, Wallet } from 'lucide-react';
import { usePayrollAccess } from '@/lib/payroll/access';
import { formatCOP, fromCents, toCents } from '@/lib/finance/money';
import { localToday } from '@/lib/payroll/ui-types';
import { Badge, Field, Modal } from './ui';

type Destination = 'employee' | 'fund' | 'obligation';
type Target = {
  destination: Destination;
  item_id: string | null;
  line_id: string;
  employee_name: string;
  label: string;
  starts_on: string;
  ends_on: string;
  total: string;
  allocated: string;
};
type Payment = {
  id: string;
  employee_name: string;
  destination: Destination;
  label: string | null;
  amount: string;
  paid_on: string;
  reference: string;
  cash_reference: number;
  transaction_id: string;
  location_id: string;
  support_id: string;
  reconciliation_support_id: string | null;
  status: 'pending' | 'posted' | 'rejected' | 'reversed';
  reconciled: boolean;
  can_decide: boolean;
};
type Location = { id: string; name: string };
type Account = { id: string; name: string; location_id: string; kind: string; ledger_class: string };
type Snapshot = { destinations: Target[]; payments: Payment[]; accounts: Account[] };
type Dialog = { kind: 'register'; target: Target } | { kind: 'reconcile' | 'approve' | 'reject'; payment: Payment };

const remaining = (target: Target) => fromCents(toCents(target.total) - toCents(target.allocated));
const destinationLabels: Record<Destination, string> = {
  employee: 'Colaborador', fund: 'Fondetrefil', obligation: 'Obligación de ley',
};
const statusLabels: Record<Payment['status'], string> = {
  pending: 'Por aprobar en Caja', posted: 'Contabilizado', rejected: 'Rechazado', reversed: 'Reversado',
};

async function readCash(client: SupabaseClient, organizationId: string): Promise<Snapshot> {
  const [snapshot, accounts] = await Promise.all([
    client.rpc('payroll_cash', { p_org: organizationId }),
    client.from('accounts').select('id,name,location_id,kind,ledger_class').eq('organization_id', organizationId)
      .eq('active', true).order('name'),
  ]);
  if (snapshot.error) throw new Error(snapshot.error.message);
  if (accounts.error) throw new Error(accounts.error.message);
  return { ...snapshot.data, accounts: accounts.data };
}

async function uploadSupport(client: SupabaseClient, org: string, location: string, file: File) {
  const extensions: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
  const extension = extensions[file.type];
  if (!extension || file.size < 1 || file.size > 10_485_760) {
    throw new Error('Selecciona un comprobante PDF, JPEG o PNG de hasta 10 MB.');
  }
  const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const sha = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
  const path = org + '/' + location + '/' + crypto.randomUUID() + '/comprobante.' + extension;
  const uploaded = await client.storage.from('financial-supports').upload(path, file, { contentType: file.type });
  if (uploaded.error) throw new Error(uploaded.error.message);
  const registered = await client.rpc('register_financial_support', {
    p_organization_id: org, p_location_id: location, p_object_path: path,
    p_name: file.name, p_mime_type: file.type, p_size_bytes: file.size, p_sha256: sha,
  });
  if (registered.error) throw new Error(registered.error.message);
  return registered.data as string;
}

export function PayrollCash() {
  const access = usePayrollAccess();
  if (access.status !== 'ready' || !access.permissions.includes('payroll.pay')) return null;
  return <PayrollCashDesk key={access.organizationId} client={access.client} organizationId={access.organizationId}
    locations={access.locations} canOpenPayroll={access.permissions.includes('payroll.read')}/>;
}

function PayrollCashDesk({ client, organizationId, locations, canOpenPayroll }: {
  client: SupabaseClient; organizationId: string; locations: Location[]; canOpenPayroll: boolean;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [loadError, setLoadError] = useState('');
  const [message, setMessage] = useState('');
  const [dialog, setDialog] = useState<Dialog>();
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    setLoadError('');
    void readCash(client, organizationId).then(data => {
      if (current) setSnapshot(data);
    }).catch((error: Error) => {
      if (current) setLoadError(error.message);
    });
    return () => { current = false; };
  }, [client, organizationId, reload]);

  async function viewSupport(id: string) {
    setLoadError('');
    try {
      const attachment = await client.from('attachments').select('object_path').eq('id', id).single();
      if (attachment.error) throw new Error(attachment.error.message);
      const signed = await client.storage.from('financial-supports').createSignedUrl(attachment.data.object_path, 60);
      if (signed.error) throw new Error(signed.error.message);
      const link = document.createElement('a');
      link.href = signed.data.signedUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.click();
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'No se pudo abrir el comprobante.');
    }
  }

  return <section className="panel" id="nomina-caja" aria-labelledby="payroll-cash-title">
    <div className="panel-header">
      <div><h2 id="payroll-cash-title">Desembolsos de Nómina</h2><p>Registra transferencias efectivas y verifica su conciliación con el extracto.</p></div>
      {canOpenPayroll && <a className="button button-secondary" href="/nomina/"><Wallet size={16}/> Ir a Nómina</a>}
    </div>
    {message && <p className="inline-note" role="status">{message}</p>}
    {loadError && <p className="form-error" role="alert">{loadError} <button type="button" className="button button-secondary" onClick={() => setReload(n => n + 1)}>Reintentar</button></p>}
    {!snapshot && !loadError && <p className="inline-note" role="status">Consultando los saldos aprobados…</p>}
    {snapshot && <div className="table-wrap"><table>
      <caption className="sr-only">Saldos aprobados para desembolso</caption>
      <thead><tr><th>Colaborador</th><th>Destino</th><th>Periodo</th><th>Saldo por registrar</th><th>Acción</th></tr></thead>
      <tbody>
        {snapshot.destinations.length === 0 && <tr><td colSpan={5}>No hay saldos aprobados por registrar.</td></tr>}
        {snapshot.destinations.map(target => <tr key={target.line_id + ':' + (target.item_id ?? target.destination)}>
          <td>{target.employee_name}</td><td>{target.label}</td><td>{target.starts_on} a {target.ends_on}</td>
          <td>{formatCOP(remaining(target))}</td>
          <td><button type="button" className="button button-secondary" onClick={() => setDialog({ kind: 'register', target })}>Registrar desembolso</button></td>
        </tr>)}
      </tbody>
    </table></div>}
    {snapshot && snapshot.payments.length > 0 && <div className="table-wrap"><table>
      <caption className="sr-only">Movimientos de Caja vinculados a nómina</caption>
      <thead><tr><th>Referencia de Caja</th><th>Colaborador y destino</th><th>Fecha</th><th>Importe</th><th>Estado</th><th>Acciones</th></tr></thead>
      <tbody>{snapshot.payments.map(payment => <tr key={payment.id}>
        <td>{payment.cash_reference} · {payment.reference}</td>
        <td>{payment.employee_name} · {payment.label ?? destinationLabels[payment.destination]}</td>
        <td>{payment.paid_on}</td><td>{formatCOP(payment.amount)}</td>
        <td><Badge tone={payment.status === 'posted' ? 'green' : 'orange'}>
          {payment.status === 'posted' && payment.reconciled ? 'Conciliado' : statusLabels[payment.status]}
        </Badge></td>
        <td><div className="heading-buttons">
          <button type="button" className="button button-secondary" onClick={() => void viewSupport(payment.support_id)}><FileText size={15}/> Comprobante</button>
          {payment.reconciliation_support_id && <button type="button" className="button button-secondary" onClick={() => {
            if (payment.reconciliation_support_id) void viewSupport(payment.reconciliation_support_id);
          }}><FileText size={15}/> Soporte de conciliación</button>}
          {payment.status === 'posted' && !payment.reconciled && <button type="button" className="button button-secondary" onClick={() => setDialog({ kind: 'reconcile', payment })}><CheckCheck size={15}/> Conciliar</button>}
          {payment.status === 'pending' && payment.can_decide && <>
            <button type="button" className="button button-secondary" onClick={() => setDialog({ kind: 'approve', payment })}>Aprobar</button>
            <button type="button" className="button button-secondary" onClick={() => setDialog({ kind: 'reject', payment })}>Rechazar</button>
          </>}
        </div></td>
      </tr>)}</tbody>
    </table></div>}
    {snapshot && dialog && <CashDialog dialog={dialog} client={client} organizationId={organizationId} accounts={snapshot.accounts} locations={locations}
      onClose={() => setDialog(undefined)} onSaved={description => {
        setDialog(undefined);
        setMessage(description);
        setReload(n => n + 1);
      }}/>}
  </section>;
}

function CashDialog({ dialog, client, organizationId, accounts, locations, onClose, onSaved }: {
  dialog: Dialog; client: SupabaseClient; organizationId: string; accounts: Account[]; locations: Location[];
  onClose: () => void; onSaved: (description: string) => void;
}) {
  const register = dialog.kind === 'register';
  const reconcile = dialog.kind === 'reconcile';
  const [accountId, setAccountId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [supportFile, setSupportFile] = useState<File>();
  const [evidence, setEvidence] = useState<{ file: File; location: string; id: string }>();
  const account = accounts.find(a => a.id === accountId);
  const cashAccounts = accounts.filter(a => ['bank', 'cash', 'wallet', 'personal'].includes(a.kind));
  const counterparts = register && account ? accounts.filter(a =>
    a.location_id === account.location_id && a.kind === 'ledger'
    && a.ledger_class === (dialog.target.destination === 'employee' ? 'expense' : 'liability')) : [];
  const title = register ? 'Registrar desembolso' : reconcile ? 'Conciliar desembolso' :
    dialog.kind === 'approve' ? 'Aprobar movimiento de Caja' : 'Rechazar movimiento de Caja';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const value = (name: string) => String(fields.get(name) ?? '').trim();
    setBusy(true);
    setError('');
    try {
      if (dialog.kind === 'approve' || dialog.kind === 'reject') {
        const result = await client.rpc('decide_financial_transaction', {
          p_id: dialog.payment.transaction_id, p_approve: dialog.kind === 'approve', p_reason: value('reason'),
        });
        if (result.error) throw new Error(result.error.message);
        onSaved(dialog.kind === 'approve' ? 'Desembolso contabilizado en Caja.' : 'Registro de Caja rechazado.');
        return;
      }
      const location = register ? account?.location_id : dialog.payment.location_id;
      const file = supportFile;
      if (!location || !(file instanceof File) || !file.size) throw new Error('Selecciona la sede y el comprobante.');
      let support = evidence?.file === file && evidence.location === location ? evidence.id : undefined;
      if (!support) {
        support = await uploadSupport(client, organizationId, location, file);
        setEvidence({ file, location, id: support });
      }
      const payload = dialog.kind === 'register' ? {
        line_id: dialog.target.line_id, item_id: dialog.target.item_id, destination: dialog.target.destination,
        account_id: accountId, counterpart_id: value('counterpart'), support_id: support, reference: value('reference'),
        paid_on: value('paid_on'), amount: value('amount').replace(',', '.'),
      } : { payment_id: dialog.payment.id, reason: value('reason'), support_id: support };
      const result = await client.rpc('payroll_cash_command', {
        p_org: organizationId, p_action: dialog.kind, p_data: payload,
      });
      if (result.error) throw new Error(result.error.message);
      onSaved(register ? 'Desembolso registrado en el libro de Caja.' : 'Desembolso conciliado con soporte.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo guardar el movimiento.');
    } finally { setBusy(false); }
  }

  return <Modal title={title} subtitle={register ? dialog.target.employee_name + ' · ' + dialog.target.label : dialog.payment.reference}
    onClose={() => { if (!busy) onClose(); }}>
    <form onSubmit={event => void submit(event)}>
      <div className="form-grid">
        {register && <>
          <Field label="Cuenta de Caja" full><select required value={accountId} onChange={event => setAccountId(event.target.value)}>
            <option value="">Seleccionar cuenta</option>{cashAccounts.map(a => <option key={a.id} value={a.id}>{[a.name, locations.find(location => location.id === a.location_id)?.name].filter(Boolean).join(' · ')}</option>)}
          </select></Field>
          <Field label={dialog.target.destination === 'employee' ? 'Cuenta de gasto' : 'Cuenta de pasivo'} full>
            <select key={accountId} name="counterpart" required disabled={!account || !counterparts.length}>
              <option value="">Seleccionar cuenta contable</option>{counterparts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
          {(!cashAccounts.length || (account && !counterparts.length)) &&
            <p className="inline-note">La sede necesita una cuenta de Caja y la cuenta contable correspondiente en el libro institucional.</p>}
          <Field label="Fecha efectiva"><input name="paid_on" type="date" required max={localToday()} min={dialog.target.starts_on} defaultValue={localToday()}/></Field>
          <Field label="Valor en COP"><input name="amount" inputMode="decimal" pattern="[0-9]+([.,][0-9]{1,2})?" required
            defaultValue={remaining(dialog.target)}/></Field>
          <Field label="Referencia bancaria única" full><input name="reference" required minLength={3} maxLength={120}/></Field>
        </>}
        {!register && <Field label={reconcile ? 'Verificación contra el extracto' : 'Justificación'} full>
          <textarea name="reason" required minLength={8} maxLength={500} rows={3}/>
        </Field>}
        {(register || reconcile) && <Field label={register ? 'Comprobante de desembolso' : 'Soporte de conciliación'} full hint="PDF, PNG o JPEG. Máximo 10 MB.">
          <input name="support" type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" required
            onChange={event => setSupportFile(event.target.files?.[0])}/>
        </Field>}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions"><button type="button" className="button button-secondary" onClick={onClose} disabled={busy}>Cancelar</button>
        <button className="button button-primary" type="submit" disabled={busy || (register && !counterparts.length)}>{busy ? 'Guardando…' : title}</button>
      </div>
    </form>
  </Modal>;
}
