"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarDays, CircleDollarSign, ReceiptText, RefreshCw, ShieldCheck, UsersRound } from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Collaborators } from "./payroll-collaborators";
import { DailyRegister } from "./payroll-daily";
import { CalculationPanel, LegalObligations, PaymentHistory, TerminationBalances, VacationRegister } from "./payroll-period-panels";
import { RulePanel } from "./payroll-rules";
import { SalaryPanels } from "./payroll-salaries";
import { describeError } from "./payroll-ui";
import type { PayrollAction, PayrollInputs, PayrollPeriods } from "@/lib/payroll/ui-types";
import styles from "./payroll-module.module.css";

const tabs = [
  { id: "collaborators", label: "Colaboradores", Icon: UsersRound },
  { id: "salaries", label: "Salarios", Icon: CircleDollarSign },
  { id: "obligations", label: "Obligaciones de ley", Icon: ShieldCheck },
  { id: "history", label: "Histórico de pagos", Icon: ReceiptText },
  { id: "daily", label: "Registro del colaborador", Icon: CalendarDays },
] as const;

type Tab = typeof tabs[number]["id"];
type ModuleProps = { client: SupabaseClient; organizationId: string; openCash?: () => void };

export function PayrollModule(props: ModuleProps) {
  return <PayrollWorkspace key={props.organizationId} {...props}/>;
}

function PayrollWorkspace({ client, organizationId, openCash }: ModuleProps) {
  const [tab, setTab] = useState<Tab>("collaborators");
  const [data, setData] = useState<{ inputs: PayrollInputs; periods: PayrollPeriods }>();
  const [selectedId, setSelectedId] = useState("");
  const [loadError, setLoadError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setLoadError("");
    try {
      const inputsQuery = client.rpc("payroll_inputs", { p_organization_id: organizationId });
      const periodsQuery = client.rpc("payroll_periods", { p_org: organizationId });
      const [inputs, periods] = await Promise.all([
        signal ? inputsQuery.abortSignal(signal) : inputsQuery,
        signal ? periodsQuery.abortSignal(signal) : periodsQuery,
      ]);
      if (signal?.aborted) return;
      if (inputs.error) throw inputs.error;
      if (periods.error) throw periods.error;
      setData({ inputs: inputs.data as PayrollInputs, periods: periods.data as PayrollPeriods });
    } catch (failure) {
      if (signal?.aborted) return;
      setData(undefined);
      setLoadError(describeError(failure));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [client, organizationId]);

  useEffect(() => {
    const abort = new AbortController();
    void load(abort.signal);
    return () => abort.abort();
  }, [load]);

  const save: PayrollAction = async (action, payload, message) => {
    const result = await client.rpc("payroll_input_action", { p_organization_id: organizationId, p_action: action, p_data: payload });
    if (result.error) throw result.error;
    setFeedback(message);
    await load();
  };

  const command: PayrollAction = async (action, payload, message) => {
    const result = await client.rpc("payroll_period_command", { p_org: organizationId, p_action: action, p_payload: payload });
    if (result.error) throw result.error;
    if (action === "create" && typeof result.data === "string") setSelectedId(result.data);
    setFeedback(message);
    await load();
  };

  const periodId = data?.periods.periods.find(row => row.id === selectedId)?.id ?? data?.periods.periods[0]?.id ?? "";
  const periodProps = data ? { data: data.periods, periodId, selectPeriod: setSelectedId } : undefined;

  return <section className={styles.root} aria-label="Módulo de Nómina">
    <header className={styles.pageHeading}>
      <div><h1>Nómina integral</h1><p>Colaboradores, liquidación y conciliación de pagos.</p></div>
      <button className="button button-secondary" disabled={loading} onClick={() => { setFeedback(""); void load(); }}><RefreshCw size={14}/>Actualizar</button>
    </header>
    {data && periodProps ? <>
      <nav className={styles.tabs} aria-label="Secciones de Nómina">
        {tabs.map(({ id, label, Icon }) => <button key={id} type="button" aria-current={tab === id ? "page" : undefined} onClick={() => { setTab(id); setFeedback(""); }}>
          <Icon size={16}/>{label}
        </button>)}
      </nav>
      {feedback && <p role="status" className={styles.status}>{feedback}</p>}
      {tab === "collaborators" && <Collaborators data={data.inputs} save={save}/>}
      {tab === "salaries" && <>
        <CalculationPanel {...periodProps} command={command} openCash={openCash}/>
        <SalaryPanels data={data.inputs} save={save} periodLines={data.periods.lines.filter(row => row.period_id === periodId)}/>
      </>}
      {tab === "obligations" && <>
        <LegalObligations {...periodProps}/>
        <VacationRegister inputs={data.inputs}/>
        <TerminationBalances inputs={data.inputs} data={data.periods} openCash={openCash}/>
        <RulePanel data={data.inputs} save={save}/>
      </>}
      {tab === "history" && <PaymentHistory {...periodProps}/>}
      {tab === "daily" && <DailyRegister data={data.inputs} save={save}/>}
    </> : loading ? <p className={styles.info} role="status">Cargando Nómina…</p> : <p className={styles.error} role="alert">{loadError || "No fue posible cargar los registros de Nómina."}</p>}
  </section>;
}
