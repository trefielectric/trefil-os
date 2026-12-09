import { getSupabaseClient, publicRpc } from "./supabase/client";

export const PAYMENT_MONTHS = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
] as const;

export type SourceCell = { workbook: string; sheet: string; range: string };

export type DebtPosition = {
  name: string;
  kind: "Prestamista" | "Inversionista";
  principal: number | null;
  balance: number | null;
  documentedPayment: number | null;
  source: SourceCell;
};

export type CashMatch = {
  cashStatus: "sin_datos" | "sin_coincidencia" | "ambiguo" | "coincidencia";
  cashEvidence: { workbook: string; cell: string } | null;
};

export type ProviderEntry = CashMatch & {
  kind: "purchase" | "payment";
  date: string | null;
  amount: number | null;
  source: SourceCell;
};

export type ProviderPosition = {
  name: string;
  opening: number | null;
  purchases: number | null;
  payments: number | null;
  closing: number | null;
  cashMatches: number;
  entries: ProviderEntry[];
  source: SourceCell;
};

export type PaymentObligation = CashMatch & {
  name: string;
  dueDate: string | null;
  expectedWindow: string | null;
  expected: number | null;
  paidDate: string | null;
  reportedPayment: number | null;
  recordedState: string | null;
  source: SourceCell;
};

export type HistoricalPaymentMonth = {
  month: number;
  debts: DebtPosition[];
  providers: ProviderPosition[];
  obligations: PaymentObligation[];
  notes: string[];
  totals: {
    debtCount: number;
    debtBalance: number | null;
    providerCount: number;
    providerBalance: number | null;
    providerPayments: number | null;
    obligationCount: number;
    expected: number | null;
    reportedPayment: number | null;
  };
};

export type HistoricalPayments = {
  version: 1;
  year: 2026;
  detail: boolean;
  months: HistoricalPaymentMonth[];
};

export type HistoricalPaymentsContext = {
  snapshot: HistoricalPayments;
  month: number;
  onMonthChange: (month: number) => void;
};

export async function loadHistoricalPayments(guest: boolean): Promise<HistoricalPayments | null> {
  const rpc = "control_pagos_snapshot_2026";
  let snapshot: HistoricalPayments | null;
  if (guest) {
    snapshot = await publicRpc<HistoricalPayments | null>(rpc);
  } else {
    const client = getSupabaseClient();
    if (!client) throw new Error("No se pudo conectar con el archivo institucional.");
    const { data, error } = await client.rpc(rpc);
    if (error) throw new Error("No se pudo consultar Control de pagos.");
    snapshot = data;
  }

  if (snapshot === null) throw new Error("No se encontró el corte de Control de pagos para este perfil. Revisa que tenga permiso de Deudas.");
  if (snapshot.version !== 1 || snapshot.year !== 2026 || !Array.isArray(snapshot.months) ||
    !snapshot.months.every((row) => Number.isInteger(row.month) && row.month >= 1 && row.month <= 12 &&
      row.totals && Array.isArray(row.debts) && Array.isArray(row.providers) && Array.isArray(row.obligations) && Array.isArray(row.notes))) {
    throw new Error("El corte de Control de pagos tiene un formato inesperado.");
  }
  return snapshot;
}
