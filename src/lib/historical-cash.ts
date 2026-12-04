import { publicRpc } from "./supabase/client";

export const HISTORICAL_CASH_MONTHS = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre",
] as const;

export type HistoricalCashRow = [
  bookMonth: number,
  bookDate: string,
  account: string,
  direction: string,
  bookAmount: number | null,
  party: string,
  category: string,
  observation: string,
  sourceKey: string,
  sourceCell: string,
  reportGroup: string,
  reportCategory: string,
  reportAmount: number | null,
  reportDate: string,
  review: string,
];

export type HistoricalCashSnapshot = {
  version: number;
  accounts: string[];
  names: Record<string, string>;
  rows: HistoricalCashRow[];
  tot: (number | null)[][];
  reports: (number | null)[][];
  pending?: Record<string, Record<string, string>>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isMonth(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) &&
    value >= 1 && value <= HISTORICAL_CASH_MONTHS.length;
}

function isAmount(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isFinite(value));
}

function isHistoricalCashRow(
  row: unknown,
  accounts: ReadonlySet<string>,
  sourceNames: Record<string, unknown>,
): row is HistoricalCashRow {
  if (!Array.isArray(row) || row.length !== 15 || !isMonth(row[0])) return false;

  for (let index = 1; index < row.length; index += 1) {
    if (index === 4 || index === 12 ? !isAmount(row[index]) : typeof row[index] !== "string") return false;
  }

  return accounts.has(row[2]) && Object.hasOwn(sourceNames, row[8]) && !!row[9];
}

export function validateHistoricalCashSnapshot(value: unknown): HistoricalCashSnapshot {
  if (value === null) throw new Error("El histórico de Caja no está disponible.");

  const invalid = "El corte de Caja no tiene el formato esperado.";
  if (!isRecord(value) || value.version !== 1 ||
    !Array.isArray(value.accounts) || !value.accounts.length ||
    !value.accounts.every((account) => typeof account === "string" && account.trim()) ||
    !isRecord(value.names) ||
    !Object.values(value.names).every((name) => typeof name === "string" && name.trim())) {
    throw new Error(invalid);
  }

  const accounts = new Set<string>(value.accounts);
  const sourceNames = value.names;
  if (accounts.size !== value.accounts.length || !Array.isArray(value.rows) ||
    !value.rows.every((row) => isHistoricalCashRow(row, accounts, sourceNames)) ||
    !Array.isArray(value.tot) || value.tot.length !== HISTORICAL_CASH_MONTHS.length ||
    !value.tot.every((balances, index) => Array.isArray(balances) &&
      balances.length === accounts.size + 1 && balances[0] === index + 1 && balances.every(isAmount)) ||
    !Array.isArray(value.reports) || value.reports.length !== HISTORICAL_CASH_MONTHS.length ||
    !value.reports.every((balances) => Array.isArray(balances) &&
      balances.length === accounts.size && balances.every(isAmount))) {
    throw new Error(invalid);
  }

  if (value.pending !== undefined && (!isRecord(value.pending) ||
    !Object.entries(value.pending).every(([month, notes]) =>
      isMonth(Number(month)) && String(Number(month)) === month && isRecord(notes) &&
      Object.entries(notes).every(([account, note]) => accounts.has(account) && typeof note === "string"),
    ))) {
    throw new Error(invalid);
  }

  return value as HistoricalCashSnapshot;
}

export async function loadHistoricalCash(): Promise<HistoricalCashSnapshot> {
  return validateHistoricalCashSnapshot(await publicRpc<unknown>("cash_history_public_202611"));
}

export function hasHistoricalCashBookDate(row: HistoricalCashRow): boolean {
  const date = row[1];
  const monthPrefix = `2026-${String(row[0]).padStart(2, "0")}-`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !date.startsWith(monthPrefix)) return false;

  const timestamp = Date.parse(date);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date;
}

function sumKnown(amounts: (number | null)[]): number | null {
  const known = amounts.filter((amount): amount is number => amount !== null);
  return known.length ? known.reduce((sum, amount) => sum + amount, 0) : null;
}

export function getHistoricalCashMonth(snapshot: HistoricalCashSnapshot, month: number) {
  if (!isMonth(month)) throw new RangeError("El corte de Caja abarca de enero a noviembre de 2026.");

  const rows = snapshot.rows.filter((row) => row[0] === month);
  const movements = rows.filter((row) => row[4] !== null);
  const datedMovements = movements.filter(hasHistoricalCashBookDate);
  const notes = snapshot.pending?.[month];
  const balances = snapshot.accounts.map((account, index) => ({
    account,
    book: snapshot.tot[month - 1][index + 1],
    reported: snapshot.reports[month - 1][index],
    pending: notes?.[account] ?? null,
  }));

  const knownClosing = sumKnown(balances.map(({ book }) => book));
  const missingBalanceCount = balances.filter(({ book }) => book === null).length;
  const bookTotal = (direction: string) => sumKnown(
    datedMovements.filter((row) => row[3] === direction).map((row) => row[4]),
  );

  return {
    month,
    rows,
    movementCount: movements.length,
    reviewOnlyCount: rows.length - movements.length,
    dateReviewCount: movements.length - datedMovements.length,
    bookInflows: bookTotal("Entrada"),
    bookOutflows: bookTotal("Salida"),
    balances,
    documentedClosing: missingBalanceCount ? null : knownClosing,
    partialClosing: missingBalanceCount ? knownClosing : null,
    missingBalanceCount,
  };
}
