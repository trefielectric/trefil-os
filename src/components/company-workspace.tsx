"use client";
import { useEffect, useState } from "react";
import { DailyCash } from "./daily-cash";
import { CommercialHome, CommercialWorkspace } from "./commercial-workspace";
import { InventoryCatalog } from "./inventory-catalog";
import { loadCompanyCash } from "./cash-history";
import {
  HistoricalCashWorkspace,
  type HistoricalCashView,
} from "./historical-cash-workspace";
import {
  HISTORICAL_CASH_MONTHS,
  type HistoricalCashSnapshot,
} from "@/lib/historical-cash";
import type { View } from "./view-helpers";
export const sharedViews = [
  "overview",
  "sales",
  "inventory",
  "accounts",
  "transactions",
  "reports",
] as const;
export function CompanyWorkspace({
  view,
  allowed,
  go,
  local,
}: {
  view: View;
  allowed: (v: View) => boolean;
  go: (v: View) => void;
  local: () => void;
}) {
  const [month, M] = useState<number>(HISTORICAL_CASH_MONTHS.length),
    [all, A] = useState(false),
    [data, S] = useState<HistoricalCashSnapshot>(),
    [err, E] = useState(""),
    [retry, R] = useState(0);
  const cash =
    allowed("accounts") &&
    ["overview", "transactions", "accounts", "reports"].includes(view);
  useEffect(() => {
    if (!cash) return;
    let live = true;
    S(undefined);
    E("");
    loadCompanyCash()
      .then((v) => {
        if (live) S(v);
      })
      .catch((e) => {
        if (live) E(e.message);
      });
    return () => {
      live = false;
    };
  }, [cash, retry]);
  const title = (
    {
      overview: "Actividad de la empresa",
      sales: "Ventas",
      inventory: "Inventarios",
      accounts: "Manejo de caja",
      transactions: "Movimientos de Caja",
      reports: "Informes de Caja",
    } as Partial<Record<View, string>>
  )[view];
  const historyPanel = cash ? (
    <>
      <div className="cw cw-cash">
        <h2>Caja por fecha de corte</h2>
        <p>
          Libros de enero a noviembre de 2026. Cada mes muestra sus propios
          movimientos y saldos. Noviembre tiene pendiente Ventas / Nequi. El
          cierre no representa la disponibilidad de hoy.
        </p>
        {allowed("sales") && (
          <div className="cw-actions">
            <a href="#ventas/cartera">
              Revisar cartera y aplicar ingresos contabilizados
            </a>
          </div>
        )}
      </div>
      <HistoricalCashWorkspace
        internal
        view={view as HistoricalCashView}
        month={view === "transactions" && all ? 0 : month}
        onMonthChange={(m) => {
          A(!m);
          if (m) M(m);
        }}
        onNavigate={go}
        snapshot={data}
        error={err}
        retry={() => R((n) => n + 1)}
      />
    </>
  ) : null;
  return (
    <>
      <section className="page-heading">
        <div>
          <div className="eyebrow">TREFIELECTRIC · EMPRESA</div>
          <h1>{title}</h1>
        </div>
        {view !== "inventory" && view !== "sales" && view !== "accounts" && (
          <button className="button button-secondary" onClick={local}>
            {view === "reports"
              ? "Otros informes del navegador"
              : "Abrir herramientas del navegador"}
          </button>
        )}
      </section>
      {view === "overview" && (
        <>
          <div className="cw">
            <div className="cw-actions">
              <a href="/usuario/">Mi jornada</a>
              {allowed("inventory") && (
                <a href="#inventarios">Revisar existencias</a>
              )}
              {allowed("debts") && <a href="#deudas">Ver compromisos</a>}
              <a href="/produccion/">Producción</a>
            </div>
          </div>
          {allowed("sales") && <CommercialHome />}
        </>
      )}
      {view === "sales" && <CommercialWorkspace local={local} />}
      {view === "inventory" && <InventoryCatalog embedded />}
      {cash && view === "accounts" && (
        <>
          <DailyCash />
          <details>
            <summary style={{ cursor: "pointer", fontWeight: 650 }}>
              Herramientas locales
            </summary>
            <p>
              Los registros guardados en este navegador se consultan por
              separado.
            </p>
            <button className="button button-secondary" onClick={local}>
              Abrir herramientas del navegador
            </button>
          </details>
        </>
      )}
      {cash &&
        (view === "accounts" ? (
          <details>
            <summary style={{ cursor: "pointer", fontWeight: 650 }}>
              Histórico de Caja · enero a noviembre de 2026
            </summary>
            {historyPanel}
            <details><summary>Consultar movimientos históricos</summary><HistoricalCashWorkspace internal view="transactions" month={all?0:month} onMonthChange={m=>{A(!m);if(m)M(m)}} onNavigate={go} snapshot={data} error={err} retry={()=>R(n=>n+1)}/></details>
          </details>
        ) : (
          historyPanel
        ))}
      {!cash && view !== "sales" && view !== "inventory" && (
        <p>
          Los libros de Caja requieren acceso a Caja y al archivo de la empresa.
        </p>
      )}
    </>
  );
}
