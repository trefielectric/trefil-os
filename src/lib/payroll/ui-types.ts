import { formatCOP, fromCents, toCents } from "@/lib/finance/money";

export type Amount = string | number;
export type PayrollAction = (action: string, payload: Record<string, unknown>, message: string) => Promise<void>;
export type PayrollPermission = "read" | "manage" | "sensitive" | "attendance" | "decide" | "calculate" | "approve" | "pay" | "rules";

export interface Employee {
  id: string;
  full_name: string;
  document_type?: string | null;
  document_number?: string | null;
  birth_date?: string | null;
  address?: string | null;
  email?: string | null;
  phone?: string | null;
  department: string;
  job_title: string;
  hired_on: string;
  ended_on?: string | null;
  contract_type: string;
  bank_name?: string | null;
  bank_account_type?: string | null;
  bank_account?: string | null;
  bank_holder?: string | null;
  bank_support?: string | null;
  emergency_contacts?: { name: string; relationship: string; phone: string }[];
  affiliations?: Partial<Record<"eps" | "pension" | "arl" | "compensation" | "severance", string>>;
  documents?: { name: string; reference: string }[];
  vacation_balance_on?: string | null;
  vacation_opening_days?: Amount | null;
  vacation_opening_support?: string | null;
  active: boolean;
}

export type Decision = "pending" | "approved" | "rejected" | "cancelled";
export interface Salary {
  id: string;
  employee_id: string;
  effective_on: string;
  monthly_salary: Amount;
  monthly_hours: Amount;
  weekly_hours: Amount;
  minimum_salary_factor: Amount;
  transport_eligible: boolean;
  lunch_cost: Amount;
  periodicity: "semimonthly" | "monthly";
  notes?: string | null;
  status: Decision;
  decision_reason?: string | null;
  decided_at?: string | null;
}

export interface DailyEntry {
  id: string;
  employee_id: string;
  work_date: string;
  present: boolean;
  lunch: boolean;
  check_in?: string | null;
  check_out?: string | null;
  notes?: string | null;
}

export type EventKind = "overtime" | "absence" | "commission" | "fondetrefil" | "permission" | "vacation" | "adjustment";
export interface PayrollEvent {
  leave_mode?: "recover"|"paid"|"unpaid"|null;
  leave_minutes?: number;
  apply_on?:string;
  deadline?:string;
  attachment?:string;
  credits?:{day:string;minutes:number}[];
  id: string;
  employee_id: string;
  kind: EventKind;
  start_on: string;
  end_on?: string | null;
  units?: Amount | null;
  concept: string;
  amount?: Amount | null;
  paid: boolean;
  support?: string | null;
  taken_units?: Amount | null;
  starts_at?: string | null;
  ends_at?: string | null;
  source_ref?: string | null;
  notes?: string | null;
  status: Decision;
  decision_reason?: string | null;
  decided_at?: string | null;
}

export interface Withholding {
  id: string;
  employee_id: string;
  concept: string;
  amount?: Amount | null;
  rate?: Amount | null;
  start_on: string;
  end_on?: string | null;
  support: string;
  active: boolean;
}

export interface LaborRule {
  id: string;
  effective_on: string;
  effective_until?: string | null;
  source: string;
  minimum_salary: Amount;
  transport_allowance: Amount;
  transport_salary_limit?: Amount | null;
  vacation_days_year?: Amount | null;
  vacation_service_days_year?: Amount | null;
  contribution_floor?: Amount | null;
  contribution_ceiling?: Amount | null;
  health_employee_rate: Amount;
  pension_employee_rate: Amount;
  health_employer_rate: Amount;
  pension_employer_rate: Amount;
  arl_rate: Amount;
  compensation_rate: Amount;
  parafiscal_rate: Amount;
  bonus_rate: Amount;
  severance_rate: Amount;
  severance_interest_rate: Amount;
  vacation_rate: Amount;
  ipc_rate?: Amount | null;
  minimum_increase_rate?: Amount | null;
  overtime_rates: Record<string, Amount>;
}

export interface PayrollAudit {
  id: string;
  action: string;
  entity?: string;
  entity_id?: string;
  actor_id?: string;
  occurred_at?: string;
  reason?: string | null;
  prior_value?: Record<string, unknown> | null;
  new_value?: Record<string, unknown> | null;
}

export interface VacationBalance {
  employee_id: string;
  as_of: string;
  complete: boolean;
  accrued?: Amount | null;
  requested: Amount;
  approved: Amount;
  taken: Amount;
  remaining?: Amount | null;
}

export interface PayrollInputs {
  permissions: string[];
  employees: Employee[];
  salaries: Salary[];
  daily: DailyEntry[];
  events: PayrollEvent[];
  withholdings: Withholding[];
  rules: LaborRule[];
  audit?: PayrollAudit[];
  vacation_balances?: VacationBalance[];
}

export type PayrollFrequency = "semimonthly" | "monthly";
export type PeriodStatus = "draft" | "calculated" | "approved" | "partial" | "paid" | "closed";
export interface PayrollPeriod {
  manual_benefits?: boolean;
  calculated_at?: string;
  benefit_entries?: Record<string,Record<string,string>>;
  id: string;
  starts_on: string;
  ends_on: string;
  status: PeriodStatus;
  periodicity?: PayrollFrequency;
  pending_events?: number;
  basis_days?: Amount;
  approved_at?: string | null;
  approved_by?: string | null;
  approved_by_name?: string | null;
  closed_at?: string | null;
}

export interface PayrollLine {
  benefit_reference?: Record<string,{base:number;rate:number;suggested:number}>;
  id: string;
  period_id: string;
  employee_id: string;
  employee_name: string;
  document_last_four?: string | null;
  department: string;
  position: string;
  salary_monthly: Amount;
  paid_days: Amount;
  earnings: Amount;
  company_deductions: Amount;
  net_before_fund: Amount;
  fund_deductions: Amount;
  net_pay: Amount;
  business_cost: Amount;
  lunch_cost: Amount;
}

export type ItemCategory = "earning" | "deduction" | "fund" | "obligation";
export interface PayrollItem {
  id: string;
  line_id: string;
  category: ItemCategory;
  code: string;
  label: string;
  amount: Amount;
}

export interface PayrollPayment {
  id: string;
  item_id?: string | null;
  line_id: string;
  period_id: string;
  destination: "employee" | "fund" | "obligation";
  amount: Amount;
  reference: string;
  paid_on: string;
  cash_transaction_id: string;
  reconciled: boolean;
  reversed?: boolean;
}

export interface PayrollPeriods {
  periods: PayrollPeriod[];
  lines: PayrollLine[];
  items: PayrollItem[];
  payments: PayrollPayment[];
  can_calculate: boolean;
  can_approve: boolean;
  can_pay: boolean;
}

export const frequencyLabels: Record<PayrollFrequency, string> = { semimonthly: "Quincenal", monthly: "Mensual" };

export const periodLabels: Record<PeriodStatus, string> = {
  draft: "Borrador",
  calculated: "En revisión",
  approved: "Aprobada · pago pendiente",
  partial: "Parcialmente pagada",
  paid: "Pagada",
  closed: "Conciliada y cerrada",
};

export const destinationLabels: Record<PayrollPayment["destination"], string> = {
  employee: "Colaborador",
  fund: "Fondetrefil",
  obligation: "Obligación de ley",
};

export const decisionLabels: Record<Decision, string> = {
  pending: "Pendiente",
  approved: "Aprobada",
  rejected: "Rechazada",
  cancelled: "Cancelada",
};

export const eventLabels: Record<EventKind, string> = {
  overtime: "Hora extra o recargo",
  absence: "Ausencia",
  commission: "Comisión aprobada en Ventas",
  fondetrefil: "Descuento Fondetrefil",
  permission: "Permiso",
  vacation: "Vacaciones",
  adjustment: "Ajuste de nómina",
};

export function can(input: PayrollInputs, permission: PayrollPermission) {
  return input.permissions.includes(`payroll.${permission}`);
}

export function amountCents(amount?: Amount | null) {
  return toCents(String(amount ?? 0));
}

export function cop(amount?: Amount | null) {
  return formatCOP(String(amount ?? 0));
}

export function sumCents<T>(rows: T[], access: (row: T) => Amount | undefined) {
  return rows.reduce((total, row) => total + amountCents(access(row)), 0n);
}

export function copCents(cents: bigint) {
  return cop(fromCents(cents));
}

export function localToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

export function formatDate(value?: string | null) {
  if (!value) return "—";
  if (value.includes("T")) {
    return new Intl.DateTimeFormat("es-CO", { dateStyle: "short", timeZone: "America/Bogota" }).format(new Date(value));
  }
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

export function periodRange(period: PayrollPeriod) {
  return `${formatDate(period.starts_on)} – ${formatDate(period.ends_on)}`;
}

export function approved(period: PayrollPeriod) {
  return Boolean(period.approved_at);
}

export function linePaymentStatus(line: PayrollLine, payments: PayrollPayment[]) {
  const transfers = payments.filter(row => row.line_id === line.id && row.destination === "employee" && !row.reversed);
  const paid = sumCents(transfers, row => row.amount);
  if (amountCents(line.net_pay) === 0n) return "Sin saldo por pagar";
  if (paid === 0n) return "Pago pendiente";
  if (paid < amountCents(line.net_pay)) return "Pago parcial";
  return transfers.every(row => row.reconciled) ? "Pagada y conciliada" : "Pagada · en conciliación";
}

export function activeRule(rules: LaborRule[], date: string) {
  return rules.filter(row => row.effective_on <= date && (!row.effective_until || row.effective_until >= date))
    .toSorted((a, b) => b.effective_on.localeCompare(a.effective_on))[0];
}

export function currentSalaries(salaries: Salary[], date: string) {
  const current = new Map<string, Salary>();
  for (const row of salaries.filter(row => row.status === "approved" && row.effective_on <= date)
    .toSorted((a, b) => b.effective_on.localeCompare(a.effective_on))) {
    if (!current.has(row.employee_id)) current.set(row.employee_id, row);
  }
  return current;
}
