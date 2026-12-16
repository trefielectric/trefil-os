"use client";
import { useEffect, useState, useCallback, useRef } from "react";
import { getSupabaseClient } from "@/lib/supabase/client";
type Notice = {
  key: string;
  title: string;
  day: string;
  route: string;
  done: boolean;
  read: boolean;
  stamp?: string;
};
type Feed = { today: string; items: Notice[] };
export function useInbox(enabled: boolean) {
  const [data, S] = useState<Feed>(),
    [error, E] = useState(""),
    seq = useRef(0);
  const refresh = useCallback(
    async (key?: string) => {
      const client = getSupabaseClient();
      if (!client || !enabled) return;
      const n = ++seq.current;
      try {
        const r = await client.rpc("trefil_inbox", { p_seen: key ?? null });
        if (n !== seq.current) return;
        if (r.error) throw Error(r.error.message);
        S(r.data);window.dispatchEvent(new CustomEvent("bogota-day",{detail:r.data.today}));
        E("");
      } catch (e) {
        if (n === seq.current)
          E(
            e instanceof Error ? e.message : "No se pudo consultar la bandeja.",
          );
      }
    },
    [enabled],
  );
  useEffect(() => {
    if (!enabled) {
      S(undefined);
      return;
    }
    const sync = () => {
      if (!document.hidden) void refresh();
    };
    sync();
    const timer = setInterval(sync, 60000);
    window.addEventListener("focus", sync);
    window.addEventListener("hashchange", sync);
    window.addEventListener("cash-update", sync);
    return () => {
      seq.current++;
      clearInterval(timer);
      window.removeEventListener("focus", sync);
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("cash-update", sync);
    };
  }, [enabled, refresh]);
  return {
    data,
    error,
    refresh,
    count: data?.items.filter((x) => !x.read).length ?? 0,
  };
}
export function PersonalInbox({
  data,
  error,
  refresh,
  count,
}: ReturnType<typeof useInbox>) {
  const [tab, T] = useState("Todas");
  const types = [
    "Todas",
    "Sin leer",
    "Vencidas",
    "Para hoy",
    "Próximas",
    "Realizadas",
    "Historial",
  ];
  const status = (x: Notice) =>
    x.done
      ? "Realizadas"
      : x.day < data!.today
        ? "Vencidas"
        : x.day === data!.today
          ? "Para hoy"
          : "Próximas";
  const list = data?.items
    .filter(
      (x) =>
        tab === "Todas" ||
        tab === "Historial" ||
        (tab === "Sin leer" ? !x.read : status(x) === tab),
    )
    .sort((a, b) =>
      tab === "Historial"
        ? b.day.localeCompare(a.day)
        : Number(a.done) - Number(b.done) ||
          Number(a.read) - Number(b.read) ||
          (a.done ? -1 : 1) * a.day.localeCompare(b.day),
    );
  return (
    <div className="cw">
      <div className="cw-actions">
        <h1>Notificaciones · {count} sin leer</h1>
        <button onClick={() => refresh()}>Actualizar</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <p>
            Hoy en Colombia · {data.today}. Leer un aviso no cambia el estado de
            la tarea o el pago.
          </p>
          <div className="cw-actions">
            {types.map((t) => (
              <button
                aria-current={tab === t ? "page" : undefined}
                key={t}
                onClick={() => T(t)}
              >
                {t}
              </button>
            ))}
          </div>
          <section className="cw-card">
            {!list?.length && <p>Sin avisos en esta sección.</p>}
            {list?.map((x) => (
              <div className="cw-row" key={x.key}>
                <div>
                  <strong>
                    {!x.read ? "● " : ""}
                    {x.title}
                  </strong>
                  <small>
                    {status(x)} · {x.day}
                    {x.stamp
                      ? " · " +
                        new Date(x.stamp).toLocaleString("es-CO", {
                          timeZone: "America/Bogota",
                        })
                      : ""}
                  </small>
                </div>
                {!x.read && (
                  <button onClick={() => refresh(x.key)}>
                    Marcar como leída
                  </button>
                )}
                <a href={x.route}>Abrir →</a>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
export type Debt = {
  id: string;
  creditor: string;
  document: string;
  due: string;
  principal: number;
  remaining: number;
  payments: {
    entry: string;
    day: string;
    total: number;
    capital: number;
    interest: number;
    insurance: number;
    fees: number;
    other: number;
  }[];
};
export function SharedDebts({ agenda = false }: { agenda?: boolean }) {
  const [data, S] = useState<{ items: Debt[]; write: boolean; pay: boolean }>(),
    [error, E] = useState(""),
    [busy, B] = useState(false);
  async function load(p_new?: Record<string, unknown>) {
    B(true);
    E("");
    try {
      const client = getSupabaseClient();
      if (!client) throw Error("Sin conexión.");
      const r = await client.rpc("trefil_obligations", {
        p_new: p_new ?? null,
      });
      if (r.error) throw Error(r.error.message);
      S(r.data);
      if (p_new) window.dispatchEvent(new Event("cash-update"));
      return true;
    } catch (e) {
      E(e instanceof Error ? e.message : "Revisa la conexión.");
      return false;
    } finally {
      B(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  return (
    <div className="cw">
      <section className="cw-card">
        <h2>Obligaciones compartidas · Manejo de caja</h2>
        <p>
          Solo estas obligaciones se cruzan con la caja compartida. Los
          registros locales y el histórico se conservan por separado.
        </p>
        {error && <p role="alert">{error}</p>}
        {data?.write && !agenda && (
          <details>
            <summary>＋ Registrar obligación o cuota</summary>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const f = e.currentTarget;
                if (await load(Object.fromEntries(new FormData(f)))) f.reset();
              }}
            >
              <div className="cw-grid">
                <label>
                  Acreedor
                  <input
                    name="creditor"
                    required
                    minLength={2}
                    maxLength={120}
                  />
                </label>
                <label>
                  Documento y número de cuota
                  <input name="document" required maxLength={100} />
                </label>
                <label>
                  Capital pendiente en COP
                  <input type="number" min="1" name="principal" required />
                </label>
                <label>
                  Vencimiento
                  <input type="date" name="due" required />
                </label>
              </div>
              <button disabled={busy}>Guardar obligación</button>
            </form>
          </details>
        )}
        {data?.items.map((o) => (
          <div className="cw-row" key={o.id}>
            <div>
              <strong>
                {o.creditor} · {o.document}
              </strong>
              <small>
                Vence {o.due} · Capital pendiente ${" "}
                {Number(o.remaining).toLocaleString("es-CO")}
              </small>
              {o.payments.map((p) => (
                <small key={p.entry}>
                  {p.day} · Pago $ {p.total} · Capital {p.capital} · Intereses{" "}
                  {p.interest} · Seguros {p.insurance} · Comisiones {p.fees} ·
                  Otros {p.other}
                </small>
              ))}
            </div>
            {data.pay && Number(o.remaining) > 0 && (
              <a href={"#caja/deuda/" + o.id}>Registrar pago en caja</a>
            )}
          </div>
        ))}
        <button disabled={busy} onClick={() => load()}>
          Actualizar obligaciones
        </button>
      </section>
    </div>
  );
}
