import type { Metadata } from 'next';
import { PayrollWorkspace } from '@/components/payroll-workspace';
import './workspace.css';

export const metadata: Metadata = {
  title: 'Nómina · Trefil OS',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function PayrollPage() {
  return <PayrollWorkspace />;
}
