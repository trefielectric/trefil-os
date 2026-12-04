"use client";
import { useContext, useEffect, useState } from "react";
import { PublicWorkspace } from "@/lib/jornada-permissions";
import { getSupabaseClient } from "@/lib/supabase/client";
import { DataTable } from "./alegra-view";
import styles from "./alegra-view.module.css";

type Result =
  | { ready: false }
  | {
      ready: true;
      first: string;
      last: string;
      count: number;
      total: number;
      page: number;
      page_size: number;
      items: Record<string, unknown>[];
    };
const sampleInvoices = [
  {
    id: "demo-001",
    number: "DEMO-001",
    customer: "Cliente de ejemplo A",
    issued_on: "2026-01-12",
    due_on: "2026-01-26",
    total: "125000",
    balance: "0",
    status: "Cobrada",
  },
  {
    id: "demo-002",
    number: "DEMO-002",
    customer: "Cliente de ejemplo B",
    issued_on: "2026-01-14",
    due_on: "2026-01-28",
    total: "275000",
    balance: "275000",
    status: "Por cobrar",
  },
];

const date = (s: string) =>
  new Date(s + "T12:00:00Z").toLocaleDateString("es-CO", {
    dateStyle: "medium",
    timeZone: "UTC",
  });
export function InvoiceHistory() {
  const guest = useContext(PublicWorkspace);
  const [query, Q] = useState(""),
    [page, P] = useState(1),
    [retry, R] = useState(0);
  const [result, setResult] = useState<Result>(),
    [error, E] = useState("");
  useEffect(() => {
    if (guest) return;
    let active = true;
    setResult(undefined);
    E("");
    const timer = setTimeout(
      async () => {
        try {
          const client = getSupabaseClient();
          if (!client)
            throw Error("No está disponible la conexión institucional.");
          const { data, error } = await client.rpc("sales_invoice_history", {
            p_search: query.trim(),
            p_page: page,
          });
          if (error)
            throw Error(
              error.code === "42501"
                ? "Inicia sesión con una cuenta que tenga permiso para consultar el histórico de Alegra."
                : "No se pudieron consultar las facturas. Vuelve a intentarlo.",
            );
          if (!data || typeof data.ready !== "boolean")
            throw Error("Respuesta incompleta al consultar facturas.");
          if (active) setResult(data);
        } catch (e) {
          if (active)
            E(
              e instanceof Error
                ? e.message
                : "No se pudo consultar el histórico.",
            );
        }
      },
      query ? 220 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [guest, query, page, retry]);
  const term = query.trim().toLocaleLowerCase("es-CO");
  const demoRows = guest
    ? sampleInvoices.filter(({ number, customer, status }) =>
        [number, customer, status].some((value) =>
          value.toLocaleLowerCase("es-CO").includes(term),
        ),
      )
    : [];
  const pages = result?.ready
    ? Math.max(1, Math.ceil(result.total / result.page_size))
    : 1;
  return (
    <section
      className={styles.shell}
      aria-label={guest ? "Facturas de ejemplo" : "Facturas importadas"}
    >
      <div className={styles.notice}>
        <div>
          <strong>
            {guest ? "Facturas de ejemplo" : "Facturas de Alegra · Solo lectura"}
          </strong>
          {!guest && result?.ready && (
            <p>
              {result.count.toLocaleString("es-CO")} facturas del{" "}
              {date(result.first)} al {date(result.last)}.
            </p>
          )}
          <p>
            {guest
              ? "Los clientes, importes y estados de esta vista son ficticios."
              : "Los estados y saldos corresponden a la importación. Verifica los recaudos posteriores antes de cobrar."}
          </p>
        </div>
      </div>
      <div className={styles.toolbar}>
        <label style={{ display: "grid", gap: 6, flex: 1 }}>
          Buscar por número de factura, cliente o estado
          <input
            style={{
              padding: 12,
              border: "1px solid #abb8c7",
              borderRadius: 8,
              width: "100%",
            }}
            type="search"
            maxLength={120}
            value={query}
            onChange={(e) => {
              Q(e.target.value);
              P(1);
            }}
            placeholder="Número, cliente o estado"
          />
        </label>
        {!guest && (
          <button
            className="button button-secondary"
            onClick={() => R(retry + 1)}
          >
            Actualizar
          </button>
        )}
      </div>
      {guest ? (
        <section className={styles.panel}>
          <header className={styles.panelHeader}>
            <h2>Facturas</h2>
            <span role="status">
              {demoRows.length} {demoRows.length === 1 ? "resultado" : "resultados"}
            </span>
          </header>
          <DataTable kind="invoices" rows={demoRows} />
        </section>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : !result ? (
        <p role="status">Consultando facturas…</p>
      ) : !result.ready ? (
        <p>Todavía no hay una importación finalizada.</p>
      ) : (
        <section className={styles.panel}>
          <header className={styles.panelHeader}>
            <h2>Facturas</h2>
            <span>{result.total.toLocaleString("es-CO")} resultados</span>
          </header>
          <DataTable kind="invoices" rows={result.items} />
          <footer className={styles.pager}>
            <button disabled={page <= 1} onClick={() => P(page - 1)}>
              Anterior
            </button>
            <span>
              Página {page} de {pages}
            </span>
            <button disabled={page >= pages} onClick={() => P(page + 1)}>
              Siguiente
            </button>
          </footer>
        </section>
      )}
    </section>
  );
}
