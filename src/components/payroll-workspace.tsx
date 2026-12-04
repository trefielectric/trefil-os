'use client';

import { useContext } from 'react';
import { ArrowLeft, LockKeyhole } from 'lucide-react';
import { JornadaPermissions } from '@/lib/jornada-permissions';
import { usePayrollAccess } from '@/lib/payroll/access';
import { PayrollModule } from './payroll-module';

export function PayrollWorkspace() {
  const access = usePayrollAccess();
  const capabilities = useContext(JornadaPermissions);
  const canRead = access.status === 'ready' && access.permissions.includes('payroll.read');
  const canOpenCash = access.status === 'ready' &&
    access.permissions.includes('payroll.pay') &&
    capabilities.includes('cash_view');
  const openCash = canOpenCash ? () => window.location.assign('/#caja/operations') : undefined;

  const messages = {
    inactive: 'No pudimos comprobar el acceso institucional.',
    checking: 'Comprobando tu acceso institucional…',
    mfa_required: 'Verifica tu identidad con doble factor para abrir Nómina.',
    denied: 'Tu cuenta no tiene acceso a Nómina.',
    unavailable: 'No pudimos consultar los permisos de Nómina. Inténtalo de nuevo.',
    ready: 'Tu cuenta no tiene permiso para consultar Nómina.',
  };

  return (
    <main className="payroll-workspace">
      <nav className="payroll-workspace-nav" aria-label="Navegación de Nómina">
        <a className="button button-secondary" href="/"><ArrowLeft size={16} /> Espacio de trabajo</a>
      </nav>
      {canRead ? (
        <PayrollModule client={access.client} organizationId={access.organizationId} openCash={openCash} />
      ) : (
        <section className="panel payroll-workspace-state">
          <h1>Nómina</h1>
          <p role="status">{messages[access.status]}</p>
          {access.status === 'mfa_required' && (
            <a className="button button-primary" href="/acceso/?nomina=1">
              <LockKeyhole size={16} /> Verificar doble factor
            </a>
          )}
          {access.status === 'unavailable' && (
            <button className="button button-secondary" onClick={() => window.location.reload()}>Reintentar</button>
          )}
        </section>
      )}
    </main>
  );
}
