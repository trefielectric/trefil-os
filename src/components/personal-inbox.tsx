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
const alerts = [
  ["next", "🔵 Próximos a vencer"],
  ["today", "🟡 Pagos del día"],
  ["late", "🔴 Vencidos"],
  ["paid", "🟢 Pagos realizados"],
  ["unscheduled", "🟠 Sin programar"],
] as const;
function alertFor(key: string) {
  return alerts.find(([id]) =>
    id === "paid" ? key.startsWith("paid:") : key.startsWith("due:" + id + ":"),
  );
}
type Feed = {
  preferences?: { days: number; muted: string[] };
  today: string;
  items: Notice[];
};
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
        S(r.data);
        window.dispatchEvent(
          new CustomEvent("bogota-day", { detail: r.data.today }),
        );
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
  const [message, setMessage] = useState("");
  const types = [
    "Todas",
    "Sin leer",
    "Vencidas",
    "Para hoy",
    "Próximas",
    "Realizadas",
    "Sin programar",
    "Historial",
  ];
  const status = (x: Notice) =>
    x.key.startsWith("due:unscheduled:")
      ? "Sin programar"
      : x.done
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
        <strong>{count} sin leer</strong>
        <button onClick={() => refresh()}>Actualizar</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          {data.preferences && (
            <details className="cw-card">
              <summary>Configurar avisos de Deudas</summary>
              <form
                key={JSON.stringify(data.preferences)}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = new FormData(e.currentTarget);
                  const client = getSupabaseClient();
                  if (!client) {
                    setMessage("Sin conexión.");
                    return;
                  }
                  const result = await client.rpc("trefil_obligations", {
                    p_new: {
                      action: "preferences",
                      days: Number(form.get("days")),
                      muted: alerts
                        .filter(([id]) => !form.has(id))
                        .map(([id]) => id),
                    },
                  });
                  setMessage(
                    result.error
                      ? result.error.message
                      : "Preferencias guardadas.",
                  );
                  if (!result.error) await refresh();
                }}
              >
                <label>
                  Anticipación en días
                  <input
                    required
                    type="number"
                    name="days"
                    min={1}
                    max={90}
                    defaultValue={data.preferences.days}
                  />
                </label>
                {alerts.map(([id, label]) => (
                  <label key={id} className="cw-check">
                    <input
                      type="checkbox"
                      name={id}
                      defaultChecked={!data.preferences!.muted.includes(id)}
                    />
                    {label}
                  </label>
                ))}
                <button className="primary">Guardar avisos</button>
                <span role="status">{message}</span>
              </form>
            </details>
          )}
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
                    {alertFor(x.key)?.[1].split(" ")[0]} {x.title}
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
  due: string | null;
  revision: number;
  canPlan: boolean;
  terms?: {
    ord: number;
    due: string | null;
    amount: number;
    remaining: number;
  }[];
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
  const [data, S] = useState<{
      items: Debt[];
      write: boolean;
      pay: boolean;
      today: string;
    }>(),
    [error, E] = useState(""),
    [busy, B] = useState(false);
  const loading = useRef(false);
  async function load(p_new?: Record<string, unknown>) {
    if (loading.current) return false;
    loading.current = true;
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
      loading.current = false;
      B(false);
    }
  }
  useEffect(() => {
    const update = () => {
      if (!document.hidden) void load();
    };
    update();
    const timer = setInterval(update, 60000);
    window.addEventListener("focus", update);
    window.addEventListener("cash-update", update);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", update);
      window.removeEventListener("cash-update", update);
    };
  }, []);
  return (
    <div className="cw">
      <section className="cw-card">
        <h2>
          {agenda ? "Compromisos programados" : "Programación de pagos"} · Caja
          compartida
        </h2>
        <p>
          {data?.today} · Colombia. Los pagos se realizan en Manejo de caja. Los
          abonos cubren primero el capital más antiguo.{" "}
          <a href="#notifications">Avisos</a>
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
                  Vencimiento (opcional, deja vacío para programar después)
                  <input type="date" name="due" />
                </label>
              </div>
              <button disabled={busy}>Guardar obligación</button>
            </form>
          </details>
        )}
        {data && !data.items.some((o) => !agenda || o.due) && (
          <p>
            {agenda
              ? "Sin compromisos programados."
              : "Sin obligaciones compartidas."}
          </p>
        )}
        {data?.items
          .filter((o) => !agenda || o.due)
          .map((o) => (
            <div className="cw-row" key={o.id}>
              <div>
                <strong>
                  {o.creditor} · {o.document}
                </strong>
                <small>
                  {Number(o.remaining) === 0
                    ? "🟢 Cumplido"
                    : !o.due
                      ? "🟠 Por programar"
                      : o.due < data.today
                        ? "🔴 Vencido"
                        : o.due === data.today
                          ? "🟡 Hoy"
                          : "🔵 Programado"}{" "}
                  {o.due} · Capital pendiente ${" "}
                  {Number(o.remaining).toLocaleString("es-CO")}
                </small>
                {o.terms?.map((t) => (
                  <div key={o.revision + "-" + t.ord} className="cw-actions">
                    <span>
                      Cuota {t.ord} · {t.due ?? "Sin fecha"} ·{" "}
                      {Number(t.remaining) === 0
                        ? "Cumplida"
                        : "Pendiente $" +
                          Number(t.remaining).toLocaleString("es-CO")}{" "}
                      de ${Number(t.amount).toLocaleString("es-CO")}
                    </span>
                    {o.canPlan && t.remaining > 0 && (
                      <details>
                        <summary>{t.due ? "Reprogramar" : "Programar"}</summary>
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            const date = new FormData(e.currentTarget).get(
                              "date",
                            );
                            await load({
                              action: t.due ? "move" : "schedule",
                              date,
                              id: o.id,
                              revision: o.revision,
                              ord: t.ord,
                              remaining: o.remaining,
                            });
                          }}
                        >
                          <label>
                            Fecha del compromiso
                            <input
                              required
                              name="date"
                              type="date"
                              min={data.today}
                            />
                          </label>
                          <button disabled={busy} className="primary">
                            Guardar en Agenda financiera
                          </button>
                        </form>
                      </details>
                    )}
                  </div>
                ))}
                {o.canPlan && o.due && o.remaining > 0 && (
                  <details key={"plan" + o.revision}>
                    <summary>Renegociar</summary>
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const f = new FormData(e.currentTarget);
                        await load({
                          action: "renew",
                          id: o.id,
                          revision: o.revision,
                          remaining: o.remaining,
                          date: f.get("date"),
                          months: Number(f.get("months")),
                        });
                      }}
                    >
                      <p>
                        Reemplaza los vencimientos pendientes por cuotas
                        mensuales del capital restante. Conserva los pagos y no
                        añade intereses.
                      </p>
                      <label>
                        Primer vencimiento
                        <input
                          required
                          name="date"
                          type="date"
                          min={data.today}
                        />
                      </label>
                      <label>
                        Cuotas mensuales
                        <input
                          required
                          name="months"
                          type="number"
                          min={1}
                          max={Math.min(360, o.remaining)}
                        />
                      </label>
                      <button disabled={busy} className="primary">
                        Confirmar nuevo plan
                      </button>
                    </form>
                  </details>
                )}
                {o.payments.map((p) => (
                  <small key={p.entry}>
                    {p.day} · Pago $ {p.total} · Capital {p.capital} · Intereses{" "}
                    {p.interest} · Seguros {p.insurance} · Comisiones {p.fees} ·
                    Otros {p.other}
                  </small>
                ))}
              </div>
              {data.pay && Number(o.remaining) > 0 && (
                <a href={"#caja/deuda/" + o.id}>Pagar en Manejo de caja</a>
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
