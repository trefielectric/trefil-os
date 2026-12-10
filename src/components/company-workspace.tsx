"use client";
import { useEffect, useState } from "react";
import { CommercialHome, CommercialWorkspace } from "./commercial-workspace";
import { CentralInventory } from "./central-inventory";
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
      accounts: "Caja y cuentas",
      transactions: "Movimientos de Caja",
      reports: "Informes de Caja",
    } as Partial<Record<View, string>>
  )[view];
  return (
    <>
      <section className="page-heading">
        <div>
          <div className="eyebrow">TREFIELECTRIC · EMPRESA</div>
          <h1>{title}</h1>
        </div>
        <button className="button button-secondary" onClick={local}>
          {view === "sales"
            ? "Otras funciones y ventas locales"
            : view === "reports"
              ? "Otros informes del navegador"
              : "Abrir herramientas del navegador"}
        </button>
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
      {view === "sales" && <CommercialWorkspace />}
      {view === "inventory" && (
        <>
          <div className="cw">
            <div className="cw-actions">
              {allowed("sales") && (
                <a href="#ventas/pedidos">Ver pedidos y despachos</a>
              )}
              <a href="/inventario-central/documentos/?ingresar=1">
                Conteos y cortes de OneDrive
              </a>
            </div>
            <p>
              Comprueba la fecha del último conteo antes de comprometer
              existencias. Las presentaciones y los totales pueden describir el
              mismo material.
            </p>
          </div>
          <CentralInventory embedded />
        </>
      )}
      {cash && (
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
      )}
      {!cash && view !== "sales" && view !== "inventory" && (
        <p>
          Los libros de Caja requieren acceso a Caja y al archivo de la empresa.
        </p>
      )}
    </>
  );
}
