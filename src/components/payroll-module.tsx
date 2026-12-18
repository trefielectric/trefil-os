"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CalendarDays,
  CircleDollarSign,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  UsersRound,
} from "lucide-react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LeavePanel } from "./payroll-leave";
import { PlannerPanel, type Planner } from "./payroll-planner";
import { Collaborators } from "./payroll-collaborators";
import { DailyRegister } from "./payroll-daily";
import {
  CalculationPanel,
  LegalObligations,
  PaymentHistory,
  TerminationBalances,
  VacationRegister,
} from "./payroll-period-panels";
import { RulePanel } from "./payroll-rules";
import { SalaryPanels } from "./payroll-salaries";
import { describeError } from "./payroll-ui";
import type {
  PayrollAction,
  PayrollInputs,
  PayrollPeriods,
} from "@/lib/payroll/ui-types";
import styles from "./payroll-module.module.css";

const tabs = [
  { id: "overview", label: "Resumen", Icon: ReceiptText },
  { id: "collaborators", label: "Colaboradores", Icon: UsersRound },
  { id: "daily", label: "Planilla de asistencia", Icon: CalendarDays },
  { id: "leave", label: "Permisos y compensaciones", Icon: CalendarDays },
  { id: "salaries", label: "Liquidar nómina", Icon: CircleDollarSign },
  { id: "history", label: "Histórico de nómina", Icon: ReceiptText },
] as const;

type Tab = (typeof tabs)[number]["id"] | "obligations";
type ModuleProps = {
  client: SupabaseClient;
  organizationId: string;
  openCash?: () => void;
};

export function PayrollModule(props: ModuleProps) {
  return <PayrollWorkspace key={props.organizationId} {...props} />;
}

function PayrollWorkspace({ client, organizationId, openCash }: ModuleProps) {
  const [tab, setTab] = useState<Tab>("overview");
  const [creating,setCreating]=useState(false);
  const startPeriod=()=>{setTab("salaries");setCreating(true)};
  const [leaveDate, at] = useState("");
  useEffect(() => {
    const route = () => {
      setCreating(location.hash === "#nomina/nuevo-periodo");
      if (location.hash === "#nomina/nuevo-periodo" || location.hash === "#nomina/liquidar") setTab("salaries");
      if (location.hash === "#nomina/permisos") setTab("leave");
    };
    route();
    window.addEventListener("hashchange", route);
    return () => window.removeEventListener("hashchange", route);
  }, []);
  const [person, pick] = useState("");
  const [data, setData] = useState<{
    inputs: PayrollInputs;
    periods: PayrollPeriods;
    planner: Planner;
  }>();
  const [selectedId, setSelectedId] = useState("");
  const [loadError, setLoadError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setLoadError("");
      try {
        const inputsQuery = client.rpc("payroll_inputs", {
          p_organization_id: organizationId,
        });
        const periodsQuery = client.rpc("payroll_periods", {
          p_org: organizationId,
        });
        const [inputs, periods, planner] = await Promise.all([
          signal ? inputsQuery.abortSignal(signal) : inputsQuery,
          signal ? periodsQuery.abortSignal(signal) : periodsQuery,
          client.rpc("payroll_planner", {
            p_org: organizationId,
            p_action: "read",
            p_data: {},
          }),
        ]);
        if (signal?.aborted) return;
        if (planner.error) throw planner.error;
        if (inputs.error) throw inputs.error;
        if (periods.error) throw periods.error;
        setData({
          planner: planner.data as Planner,
          inputs: inputs.data as PayrollInputs,
          periods: periods.data as PayrollPeriods,
        });
      } catch (failure) {
        if (signal?.aborted) return;
        setData(undefined);
        setLoadError(describeError(failure));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [client, organizationId],
  );

  useEffect(() => {
    const abort = new AbortController();
    void load(abort.signal);
    return () => abort.abort();
  }, [load]);

  const save: PayrollAction = async (action, payload, message) => {
    const result = ["leave", "extend", "credit", "undo"].includes(action)
      ? await client.rpc("trefil_leave", {
          p_org: organizationId,
          p_action: action,
          p_data: payload,
        })
      : ["schedule", "complete"].includes(action)
        ? await client.rpc("payroll_planner", {
            p_org: organizationId,
            p_action: action,
            p_data: payload,
          })
        : await client.rpc("payroll_input_action", {
            p_organization_id: organizationId,
            p_action: action,
            p_data: payload,
          });
    if (result.error) throw result.error;
    if (action === "complete" || action === "save_employee") pick(result.data);
    setFeedback(message);
    await load();
  };

  const command: PayrollAction = async (action, payload, message) => {
    const result = await client.rpc("payroll_period_command", {
      p_org: organizationId,
      p_action: action,
      p_payload: payload,
    });
    if (result.error) throw result.error;
    if (action === "create" && typeof result.data === "string")
      setSelectedId(result.data);
    setFeedback(message);
    await load();
  };

  const periodId =
    data?.periods.periods.find((row) => row.id === selectedId)?.id ??
    data?.periods.periods[0]?.id ??
    "";
  const periodProps = data
    ? { data: data.periods, periodId, selectPeriod: setSelectedId }
    : undefined;

  return (
    <section className={styles.root} aria-label="Módulo de Nómina">
      <header className={styles.pageHeading}>
        <div>
          <p>Colaboradores, liquidación y conciliación de pagos.</p>
        </div>
        {data?.periods.can_calculate && tab!=="salaries" && <button type="button" className="button button-primary" onClick={startPeriod}>+ Nuevo periodo</button>}
        <button
          className="button button-secondary"
          onClick={() => setTab("obligations")}
        >
          <ShieldCheck size={14} />
          Reglas y obligaciones de ley
        </button>
        <button
          className="button button-secondary"
          disabled={loading}
          onClick={() => {
            setFeedback("");
            void load();
          }}
        >
          <RefreshCw size={14} />
          Actualizar
        </button>
      </header>
      {data && periodProps ? (
        <>
          <nav className={`${styles.tabs} module-tabs`} aria-label="Secciones de Nómina">
            {tabs.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                aria-current={tab === id ? "page" : undefined}
                onClick={() => {
                  if (id === "leave") {
                    at("");
                    pick("");
                  }
                  setTab(id);
                  setFeedback("");
                }}
              >
                <Icon size={16} />
                {label}
              </button>
            ))}
          </nav>
          {feedback && (
            <p role="status" className={styles.status}>
              {feedback}
            </p>
          )}
          {tab === "leave" && (
            <LeavePanel
              data={data.inputs}
              periods={data.periods}
              save={save}
              org={organizationId}
              planner={data.planner}
              person={person}
              at={leaveDate}
              openStaff={() => setTab("collaborators")}
            />
          )}
          <PlannerPanel
            cross={(id, date) => {
              pick(id);
              at(date);
              setTab("leave");
            }}
            {...periodProps}
            data={data.inputs}
            periods={data.periods}
            planner={data.planner}
            save={save}
            person={person}
            pick={pick}
            go={setTab}
            tab={tab}
          />
          {tab === "collaborators" && (
            <>
              <Collaborators
                data={data.inputs}
                save={save}
                intake={data.planner.intake.filter((r) => !r.employee_id)}
                pick={pick}
              />
              <SalaryPanels
                data={data.inputs}
                save={save}
                periodLines={data.periods.lines.filter(
                  (row) => row.period_id === periodId,
                )}
              />
            </>
          )}
          {tab === "salaries" && (
            <>
              <CalculationPanel inputs={data.inputs} intake={data.planner.intake}
                creating={creating}
                dismiss={()=>{setCreating(false);if(location.hash==="#nomina/nuevo-periodo") history.replaceState(null,"","#nomina/liquidar")}}
                {...periodProps}
                command={command}
                openCash={openCash}
              />
            </>
          )}
          {tab === "obligations" && (
            <>
              <LegalObligations {...periodProps} />
              <VacationRegister inputs={data.inputs} />
              <TerminationBalances
                inputs={data.inputs}
                data={data.periods}
                openCash={openCash}
              />
              <RulePanel data={data.inputs} save={save} />
            </>
          )}
          {tab === "history" && <PaymentHistory {...periodProps} />}
          {tab === "daily" && <DailyRegister data={data.inputs} save={save} />}
        </>
      ) : loading ? (
        <p className={styles.info} role="status">
          Cargando Nómina…
        </p>
      ) : (
        <p className={styles.error} role="alert">
          {loadError || "No fue posible cargar los registros de Nómina."}
        </p>
      )}
    </section>
  );
}
