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
  if (guest)
    return (
      <section className={styles.notice}>
        <div>
          <strong>Facturas de la empresa</strong>
          <p>
            Estás en la vista pública. Inicia sesión para ver las facturas
            importadas y buscar por cliente o número.
          </p>
          <a className="button button-primary" href="/facturas/">
            Ver facturas de la empresa
          </a>
        </div>
      </section>
    );
  const pages = result?.ready
    ? Math.max(1, Math.ceil(result.total / result.page_size))
    : 1;
  return (
    <section className={styles.shell} aria-label="Facturas importadas">
      <div className={styles.notice}>
        <div>
          <strong>Facturas de Alegra · Solo lectura</strong>
          {result?.ready && (
            <p>
              {result.count.toLocaleString("es-CO")} facturas del{" "}
              {date(result.first)} al {date(result.last)}.
            </p>
          )}
          <p>
            Los estados y saldos corresponden a la importación. Verifica los
            recaudos posteriores antes de cobrar.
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
        <button
          className="button button-secondary"
          onClick={() => R(retry + 1)}
        >
          Actualizar
        </button>
      </div>
      {error ? (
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
