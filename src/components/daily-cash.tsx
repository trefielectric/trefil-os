"use client";
import {InvestorFields} from './portfolio';
import { useState, useRef, useEffect, type FormEvent } from "react";
import { getSupabaseClient } from "@/lib/supabase/client";
import {
  Wallet,
  Landmark,
  Smartphone,
  Plus,
  RefreshCw,
  ChevronRight,
} from "lucide-react";
import "./commercial.css";
import "./daily-cash.css";

const tabs = [
  "Resumen general",
  "Caja diaria",
  "Ingresos",
  "Gastos",
  "Cierres",
  "Movimientos",
  "Correcciones",
];
const kinds: Record<string, string> = {
  cash: "Efectivo",
  bank: "Bancos",
  nequi: "Nequi",
  wallet: "Otras billeteras",
  other: "Otras cajas",
};
const coins = [
  100000, 50000, 20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50,
];
const today = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Bogota" }).format(
    new Date(),
  );
const money = (v: number) => "$ " + v.toLocaleString("es-CO");
type Account = {
  id: string;
  name: string;
  kind: string;
  active: boolean;
  expiry: string | null;
  locked: string | null;
  opened: string | null;
  base: number;
};
type Bill = {
  id: string;
  customer: string;
  name: string;
  number: string;
  remaining: number;
  as_of: string;
};
type Change = {
  id: string;
  target: string;
  name: string;
  reviewerName?: string;
  reason: string;
  created: string;
  reviewed?: string;
  original: Entry;
  proposal: Entry & { void?: boolean };
  status: string;
  closures?: Entry[];
};
type Concept = {
  link: string;
  id: string;
  direction: number;
  label: string;
  category: string;
};
type Entry = {
  actor: string;
  version: number;
  actual?: number;
  cancelled: boolean;
  support?: string;
  id: string;
  account: string;
  peer: string | null;
  day: string;
  op: string;
  party: string;
  note: string;
  amount: number;
  concept: string;
  author: string;
  counts?: number[];
};
type Book = {
  receipts: { entry: string; number: string; amount: number }[];
  creator: boolean;
  person: string;
  pending: boolean;
  today: string;
  turns: { account: string; day: string }[];
  changes: Change[];
  bills: Bill[];
  debts: import("./personal-inbox").Debt[];
  entries: Entry[];
  accounts: Account[];
  concepts: Concept[];
  register: boolean;
  close: boolean;
  receipt: string | null;
};
type Mode = "box" | "concept" | "move" | "transfer" | "open" | "close" | "";
const sum = (rows: Entry[]) => rows.reduce((s, r) => s + r.amount, 0);
const lines = (rows: Entry[], id: string) =>
  rows
    .filter(
      (r) =>
        !r.cancelled &&
        ["move", "transfer"].includes(r.op) &&
        (r.account === id || r.peer === id),
    )
    .map((r) => (r.account === id ? r : { ...r, amount: -r.amount }));

async function rpc(
  day: string | null,
  action = "read",
  body: Record<string, unknown> = {},
): Promise<Book> {
  const client = getSupabaseClient();
  if (!client) throw Error("Conexión a Caja no disponible.");
  if(action==="move"&&body.investor==="on"){
 if(body.mode==="Cuota fija"&&!Number(body.quota))throw Error("Indica la cuota acordada.");
 const {data,error}=await client.rpc('trefil_portfolio',{p:{op:'create',kind:'investor',cash:body,date:day,ref:body.agreement,identity:body.identity,signed:body.signed,rate:body.rate,term:body.term,mode:body.mode,quota:body.quota,insurance:body.insurance,due:body.firstDue}});
 if(error)throw Error(error.message);return data;
 }
 const { data, error } = await client.rpc("trefil_daily_cash", {
    p_day: day,
    p_action: action,
    p_data: body,
  });
  if (error) throw Error(error.message);
  if (!data?.accounts?.length) throw Error("No hay cajas habilitadas.");
  return data;
}
export function DailyCash() {
  const [day, date] = useState(today),
    [book, set] = useState<Book>(),
    [tab, T] = useState(0),
    [id, A] = useState(""),
    [kind, K] = useState(""),
    [mode, M] = useState<Mode>(""),
    [dir, D] = useState(1),
    [category, C] = useState(""),
    [concept, P] = useState(""),
    [busy, B] = useState(false),
    [error, E] = useState(""),
    [notice, N] = useState(""),
    [rev, R] = useState(0),
    [counts, Q] = useState<string[]>([]),
    [real, V] = useState("");
  const [server, serverDate] = useState(today),
    [editing, edit] = useState<Entry>(),
    [filter, F] = useState(""),
    [shortcut, L] = useState(""),
    [customer, U] = useState(""),
    [voided, X] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    function route() {
      const [, action, value, when] = location.hash.split("/");
      if (!location.hash.startsWith("#caja")) return;
      reset();
      L("");
      if(action==="inversion"){T(1);L("inversion")}else if (action === "movimientos") T(5);
      else if (action === "revision") T(6);
      else if (action === "dia") {
        T(1);
        A(value);
        if (/^\d{4}-\d{2}-\d{2}$/.test(when)) date(when);
      } else if (action === "factura" || action === "deuda") {
        T(1);
        try{L(action + "/" + decodeURIComponent(value)+"/"+location.hash.split("/").slice(3).join("/"))}catch{E("Referencia no válida.")}
      } else T(0);
    }
    route();
    window.addEventListener("hashchange", route);
    return () => window.removeEventListener("hashchange", route);
  }, []);
  useEffect(() => {
    const tick = (e:Event) => {
      const current=(e as CustomEvent<string>).detail;
      if (current && current!==server) {
        serverDate(current);date(current);reset();R(v=>v+1)
      }
    }
    window.addEventListener('bogota-day',tick)
    return ()=>window.removeEventListener('bogota-day',tick)
  }, [server]);
  const lock = useRef(false),
    request = useRef({ key: "", id: "" });
  const month = day.slice(0, 7);
  useEffect(() => {
    let live = true;
    set(undefined);
    E("");
    rpc(
      first.current && !location.hash.startsWith("#caja/dia/")
        ? null
        : month + "-01",
    )
      .then((b) => {
        if (live) {
          set(b);
          serverDate(b.today);
          if (first.current && !location.hash.startsWith("#caja/dia/"))
            date(b.today);
          first.current = false;
        }
      })
      .catch((e) => {
        if (live) E(e.message);
      });
    return () => {
      live = false;
    };
  }, [month, rev]);
  const reload = () => {
    if (!busy) {
      reset();
      R((v) => v + 1);
    }
  };
  function reset() {
    edit(undefined);
    X(false);
    U("");
    M("");
    N("");
    E("");
    Q([]);
    V("");
    C("");
    P("");
  }
  function go(n: number, account?: string) {
    if (busy) return;
    reset();
    T(n);
    if (n !== 1) L("");
    if (account) A(account);
  }
  if (!book)
    return (
      <div className="cw">
        {error ? (
          <p role="alert">
            {error} <button onClick={reload}>Reintentar</button>
          </p>
        ) : (
          <p role="status">Consultando cajas…</p>
        )}
      </div>
    );
  const enabled = (a: Account) => a.active && (!a.expiry || a.expiry >= server);
  const { accounts, entries, concepts, register, close } = book;
  const acc = accounts.find((a) => a.id === id) ?? accounts[0],
    accName = (v: string | null) => accounts.find((a) => a.id === v)?.name;
  const daily = tab === 1 || tab === 4;
  const all = lines(entries, acc.id),
    rows = all.filter((r) => r.day === day),
    moves = entries.filter((r) => r.op === "move" && !r.cancelled),
    opened = acc.opened && acc.opened <= day,
    locked = !!acc.locked && acc.locked >= day;
  const canDate = book.creator || day === server;
  const turned = book.turns.some((x) => x.day === day && x.account === acc.id);
  const valid = enabled(acc) && opened && !locked && canDate && turned,
    closing = entries.find(
      (r) => r.op === "close" && r.account === acc.id && r.day === day,
    );
  const base = acc.base + sum(all.filter((r) => r.day < day)),
    expected = base + sum(rows);
  const active = accounts.filter(
    (a) => a.opened && a.opened.slice(0, 7) <= month,
  );
  const totalBase = active.reduce((s, a) => s + a.base, 0);
  const balance = (a: Account) => a.base + sum(lines(entries, a.id));
  const metrics = daily ? rows : moves,
    inc = sum(metrics.filter((r) => r.amount > 0)),
    spent = -sum(metrics.filter((r) => r.amount < 0)) || 0;
  const direction =
    mode === "move" ? dir : tab === 2 ? 1 : tab === 3 ? -1 : dir;
  const catalog = concepts.filter((c) => c.direction === direction),
    groups = [...new Set(catalog.map((c) => c.category))],
    group = category || groups[0],
    options = catalog.filter((c) => c.category === group);
  const link = concepts.find((c) => c.id === concept)?.link;
  const [moduleName, key,cap,int,ins] = shortcut.split("/");const split:Record<string,number>={capital:Number(cap)||0,interest:Number(int)||0,insurance:Number(ins)||0};
  const linkedBill = book.bills.find((x) => x.id === key);
  const linkedDebt = book.debts.find((x) => x.id === key);
  const payConcept = concepts.find(
    (c) => c.link === (moduleName === "factura" ? "bill" : "debt"),
  );
  function linkPicker(sign: number) {
    return (
      <label>
        Vinculación
        <select name="link">
          <option value="none">Sin vínculo</option>
          <option value={sign > 0 ? "bill" : "debt"}>
            {sign > 0 ? "Facturas de cartera" : "Deudas"}
          </option>
        </select>
      </label>
    );
  }
  const cash = acc.kind === "cash",
    actual = cash
      ? coins.reduce((s, c, i) => s + c * Number(counts[i] || 0), 0)
      : Number(real),
    filled = cash ? counts.some((c) => c !== "") : real !== "";
  const pending = accounts.length - active.length;
  const week = Math.floor((Number(day.slice(-2)) - 1) / 7);
  const weekly = all.filter(
    (r) => Math.floor((Number(r.day.slice(-2)) - 1) / 7) === week,
  );
  const weekIn = sum(weekly.filter((r) => r.amount > 0)),
    weekOut = Math.abs(sum(weekly.filter((r) => r.amount < 0)));
  const forType = accounts.filter((a) => !kind || a.kind === kind);
  const desc = (e: Entry) => {
    const c = concepts.find((c) => c.id === e.concept);
    return c ? c.category + " / " + c.label : "Traslado interno";
  };
  function start(op: Mode, s = 1, cat = "") {
    reset();
    M(op);
    D(s);
    C(cat);
  }
  async function save(
    op: Mode | "turn" | "approve" | "reject" | "change" | "configure",
    body: Record<string, unknown>,
  ) {
    if (lock.current) return;
    lock.current = true;
    B(true);
    E("");
    N("");
    let token = "";
    try {
      const key = JSON.stringify([day, op, body]);
      if (request.current.key !== key)
        request.current = { key, id: crypto.randomUUID() };
      token = request.current.id;
      const next = await rpc(day, op, { ...body, id: token });
      if (next.receipt !== token)
        throw Error("No se confirmó el registro. Actualiza para comprobarlo.");
      set(next);
      window.dispatchEvent(new Event("cash-update"));
      if (op === "move") {
        L("");
        if (
          location.hash.startsWith("#caja/factura/") ||
          location.hash.startsWith("#caja/deuda/")
        )
          history.replaceState(null, "", "#caja/dia/" + acc.id + "/" + day);
      }
      request.current.key = "";
      if (op === "concept" && mode === "move") {
        P(token);
        C(String(body.category));
      } else {
        reset();
        if (op === "box") {
          K(String(body.kind));
          A(token);
        }
      }
      N(
        (
          {
            turn: "Turno abierto.",
            change: next.pending
              ? "Solicitud enviada al CREADOR."
              : "Corrección registrada.",
            approve: "Corrección aprobada.",
            reject: "Solicitud rechazada.",
            configure: "Vinculación actualizada.",
            box: "Caja creada. Abre la caja para confirmar su saldo inicial.",
            concept: "Concepto creado.",
            open: "Apertura confirmada.",
            move: "Movimiento registrado.",
            transfer: "Traslado registrado.",
            close: "Cierre confirmado.",
          } as Record<string, string>
        )[op] +
          " · " +
          token.slice(0, 8),
      );
    } catch (e) {
      E(
        e instanceof Error
          ? e.message
          : "Error de conexión. Actualiza antes de reintentar.",
      );
    } finally {
      B(false);
      lock.current = false;
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    if (mode === "box") {
      void save("box", f);
      return;
    }
    if (mode === "concept") {
      void save("concept", { ...f, direction, category: group });
      return;
    }
    const body: Record<string, unknown> = { ...f, account: acc.id };
    if (editing) {
      void save("change", {
        ...body,
        target: editing.id,
        version: editing.version,
        void: voided,
      });
      return;
    }
    if (link === "bill" && mode === "move")
      body.allocations = book?.bills
        .filter((b) => Number(f["bill_" + b.id]) > 0)
        .map((b) => ({ bill: b.id, amount: Number(f["bill_" + b.id]) }));
    void save(mode, body);
  }
  function detail(e: Entry) {
    const account = accounts.find((a) => a.id === e.account);
    const direct =
      (!account?.locked || account.locked < e.day) &&
      (e.day === server || book!.creator) &&
      book!.turns.some((x) => x.account === e.account && x.day === e.day);
    const change = book!.changes.some(
      (c) => c.target === e.id && c.status === "pending",
    );
    return (
      <details key={e.id} className="dc-detail">
        <summary>
          <span>
            {e.op === "transfer"
              ? e.amount < 0
                ? "A " + accName(e.peer)
                : "De " + accName(e.account)
              : e.party}
            <small>
              {desc(e)} · {daily ? e.note : accName(e.account) + " · " + e.day}
            </small>
          </span>
          <strong>{money(Math.abs(e.amount))}</strong>
        </summary>
        <small>
          {book!.receipts
            .filter((r) => r.entry === e.id)
            .map((r) => (
              <small key={r.number}>
                Factura {r.number} · {money(r.amount)}
              </small>
            ))}
          {e.author} · {e.day} · {e.note} · {e.support} · Ref. {e.id} · Versión{" "}
          {e.version}
        </small>
        {e.op === "move" &&
          register &&
          (e.actor === book!.person || book!.creator) && (
            <button
              disabled={busy || change}
              onClick={() => {
                const c = concepts.find((c) => c.id === e.concept)!;
                start("move", c.direction, c.category);
                P(c.id);
                edit(e);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            >
              {change
                ? "Corrección pendiente"
                : direct
                  ? "Editar o anular"
                  : "Solicitar corrección"}
            </button>
          )}
      </details>
    );
  }
  const picker = (
    <label>
      Categoría
      <select
        value={group}
        onChange={(e) => {
          C(e.target.value);
          P("");
        }}
      >
        {groups.map((c) => (
          <option key={c}>{c}</option>
        ))}
      </select>
    </label>
  );
  const titles: Record<string, string> = {
    open: "Confirmar saldo de apertura",
    box: "Nueva caja",
    move: dir === 1 ? "Nueva entrada" : "Nueva salida",
    transfer: "Traslado entre cajas",
    concept:
      direction === 1 ? "Nuevo concepto de ingreso" : "Nuevo concepto de gasto",
  };
  const form = mode && mode !== "close" && (
    <section className="cw-card" key={mode + (editing?.id ?? dir)}>
      <h2>{editing ? "Corrección de movimiento" : titles[mode]}</h2>
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          {mode === "box" ? (
            <div className="cw-grid">
              <label>
                Tipo de caja
                <select name="kind" defaultValue={kind || "cash"}>
                  {Object.entries(kinds).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Nombre de la caja
                <input
                  name="label"
                  required
                  maxLength={60}
                  placeholder="Ej. Nequi ventas, Caja planta o Banco principal"
                />
              </label>
            </div>
          ) : mode === "concept" ? (
            <div className="cw-grid">
              {picker}
              {linkPicker(direction)}
              <label>
                Nombre del concepto
                <input name="label" required maxLength={80} />
              </label>
            </div>
          ) : (
            <>
              <p>
                {editing ? accName(editing.account) : acc.name} ·{" "}
                {editing?.day ?? day}{" "}
                {mode === "open"
                  ? "· Verifica el saldo anterior antes de confirmar. La apertura se registra una sola vez."
                  : ""}
              </p>
              {mode === "move" && (
                <>
                  {editing && (
                    <>
                      <p>
                        Original · {desc(editing)} ·{" "}
                        {money(Math.abs(editing.amount))} · {editing.party}
                      </p>
                      <label>
                        Motivo de corrección
                        <input
                          required
                          minLength={3}
                          maxLength={500}
                          name="reason"
                        />
                      </label>
                      <label className="cw-check">
                        <input
                          type="checkbox"
                          checked={voided}
                          onChange={(e) => X(e.target.checked)}
                        />
                        Anular y revertir el movimiento y su aplicación
                      </label>
                      {editing.support ? (
                        <small>
                          Para cambiar el importe o el titular de un pago
                          vinculado, anúlalo y regístralo de nuevo.
                        </small>
                      ) : (
                        <label>
                          Tipo
                          <select
                            disabled={voided}
                            value={dir}
                            onChange={(e) => {
                              D(Number(e.target.value));
                              P("");
                              C("");
                            }}
                          >
                            <option value={1}>Entrada</option>
                            <option value={-1}>Salida</option>
                          </select>
                        </label>
                      )}
                    </>
                  )}
                  <fieldset disabled={busy || voided || !!editing?.support}>
                    <div className="cw-grid">
                      {picker}
                      <label>
                        Concepto
                        <select
                          name="concept"
                          required
                          value={concept}
                          onChange={(e) => {
                            P(e.target.value);
                            U("");
                          }}
                        >
                          <option value="">Seleccionar concepto</option>
                          {options.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <details>
                      <summary>＋ Nuevo concepto en {group}</summary>
                      <div className="cw-actions">
                        <input
                          aria-label="Nuevo concepto"
                          name="newLabel"
                          maxLength={80}
                          placeholder="Nombre del concepto"
                        />
                        <button
                          type="button"
                          onClick={(e) => {
                            const input =
                              e.currentTarget.form!.elements.namedItem(
                                "newLabel",
                              ) as HTMLInputElement;
                            if (input.value.trim())
                              void save("concept", {
                                label: input.value,
                                category: group,
                                direction,
                              }).then(() => {
                                input.value = "";
                              });
                          }}
                        >
                          Crear concepto
                        </button>
                      </div>
                    </details>
                  </fieldset>
                  {editing?.support && (
                    <input
                      type="hidden"
                      name="concept"
                      value={editing.concept}
                    />
                  )}
                  {!editing && link === "bill" && (
                    <>
                      <label>
                        Cliente con saldo validado
                        <select
                          required
                          value={customer}
                          onChange={(e) => U(e.target.value)}
                        >
                          <option value="">Selecciona un cliente</option>
                          {[
                            ...new Map(
                              book.bills.map((x) => [x.customer, x.name]),
                            ).entries(),
                          ].map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </label>
                      {!book.bills.length && (
                        <p>
                          Sin facturas disponibles. Valida primero el saldo en
                          Ventas → Cartera.
                        </p>
                      )}
                      {book.bills
                        .filter((b) => b.customer === customer)
                        .map((b) => (
                          <label key={b.id}>
                            Factura {b.number} · Saldo {money(+b.remaining)} ·
                            Corte {b.as_of}
                            <input
                              type="number"
                              min={0}
                              max={b.remaining}
                              name={"bill_" + b.id}
                              placeholder="Abono en pesos"
                            />
                          </label>
                        ))}
                      <small>
                        El valor de la entrada debe coincidir con la suma de los
                        abonos.
                      </small>
                    </>
                  )}
                  {!editing&&mode==="move"&&direction===1&&link==="none"&&<InvestorFields initial={moduleName==="inversion"}/>}{!editing && link === "debt" && (
                    <>
                      <label>
                        Obligación
                        <select
                          name="debt"
                          required
                          defaultValue={linkedDebt?.id ?? ""}
                        >
                          <option value="">Seleccionar obligación</option>
                          {book.debts.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.creditor} · {o.document} ·{" "}
                              {money(+o.remaining)}
                            </option>
                          ))}
                        </select>
                      </label>
                      {!book.debts.length && (
                        <p>
                          No hay obligaciones compartidas disponibles. Revisa
                          Deudas y tus permisos.
                        </p>
                      )}
                      <div className="cw-grid">
                        {Object.entries({
                          capital: "Capital",
                          interest: "Intereses",
                          insurance: "Seguros",
                          fees: "Comisiones",
                          other: "Otros cargos",
                        }).map(([k, v]) => (
                          <label key={k}>
                            {v}
                            <input
                              type="number"
                              name={k}
                              min={0}
                              required
                              defaultValue={linkedDebt?split[k]||0:0}
                            />
                          </label>
                        ))}
                      </div>
                    </>
                  )}
                  {!editing && link && link !== "none" && (
                    <>
                      <label>
                        Referencia única del soporte
                        <input
                          required
                          minLength={3}
                          maxLength={120}
                          name="support"
                        />
                      </label>
                      <label className="cw-check">
                        <input
                          type="checkbox"
                          name="verified"
                          value="true"
                          required
                        />
                        Verifiqué el titular, el soporte y los valores.
                      </label>
                    </>
                  )}
                  <label>
                    Nombre del tercero
                    <input
                      required
                      name="party"
                      maxLength={120}
                      readOnly={!!editing?.support}
                      defaultValue={
                        editing?.party ??
                        linkedBill?.name ??
                        linkedDebt?.creditor
                      }
                    />
                  </label>
                </>
              )}
              {mode === "transfer" && (
                <label>
                  Destino
                  <select required name="peer">
                    <option value="">Selecciona otra caja abierta</option>
                    {accounts
                      .filter(
                        (a) =>
                          a.id !== acc.id &&
                          enabled(a) &&
                          a.opened &&
                          a.opened <= day &&
                          (!a.locked || a.locked < day),
                      )
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </select>
                  <small>
                    Solo registra el traslado interno. La operación bancaria se
                    realiza por separado.
                  </small>
                </label>
              )}
              <div className="cw-grid">
                <label>
                  Valor en COP
                  <input
                    type="number"
                    min={mode === "open" ? 0 : 1}
                    max={9999999999999}
                    required
                    name="amount"
                    defaultValue={
                      editing ? Math.abs(editing.amount) : linkedDebt&&link==="debt"?(split.capital+split.interest+split.insurance||undefined):undefined
                    }
                    readOnly={!!editing?.support}
                  />
                </label>
                <label>
                  {mode === "open"
                    ? "Referencia del soporte"
                    : "Observación o referencia"}
                  <input
                    name="note"
                    defaultValue={editing?.note}
                    maxLength={500}
                    required={mode === "open"}
                    minLength={mode === "open" ? 3 : undefined}
                  />
                </label>
              </div>
            </>
          )}
          <div className="cw-actions">
            <button type="button" onClick={reset}>
              Cancelar
            </button>
            <button type="submit" className="primary">
              {busy
                ? "Guardando…"
                : mode === "open"
                  ? "Confirmar apertura"
                  : mode === "box"
                    ? "Crear caja"
                    : mode === "transfer"
                      ? "Registrar traslado"
                      : mode === "concept"
                        ? "Guardar concepto"
                        : editing
                          ? "Enviar corrección"
                          : "Guardar movimiento"}
            </button>
          </div>
        </fieldset>
      </form>
    </section>
  );
  return (
    <div className="cw daily-cash">
      <nav className="cw-actions" aria-label="Manejo de caja">
        {tabs.map((label, i) => (
          <button
            key={label}
            disabled={busy}
            aria-current={i === tab ? "page" : undefined}
            onClick={() => go(i)}
          >
            {label}
          </button>
        ))}
      </nav>
      <div className="cw-actions">
        {daily && (
          <label>
            Caja
            <select
              disabled={busy}
              value={acc.id}
              onChange={(e) => go(tab, e.target.value)}
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {kinds[a.kind]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {daily ? "Fecha" : "Periodo"}
          <input
            type={daily ? "date" : "month"}
            min={daily ? "2026-12-01" : "2026-12"}
            max={daily ? server : server.slice(0, 7)}
            value={daily ? day : month}
            disabled={busy}
            onChange={(e) => {
              if (!e.target.value || !e.target.validity.valid) return;
              reset();
              date(
                daily
                  ? e.target.value
                  : e.target.value === server.slice(0, 7)
                    ? server
                    : e.target.value + "-01",
              );
            }}
          />
        </label>
        <button disabled={busy} onClick={reload}>
          <RefreshCw size={15} /> Actualizar
        </button>
        {tab === 0 && register && close && (
          <button
            className="primary"
            disabled={busy}
            onClick={() => start("box")}
          >
            <Plus size={17} /> Nueva caja
          </button>
        )}
        {tab === 1 && valid && register && (
          <button disabled={busy} onClick={() => start("transfer")}>
            Trasladar
          </button>
        )}
        {(tab === 2 || tab === 3) && register && (
          <button
            disabled={busy}
            className="primary"
            onClick={() => start("concept", direction)}
          >
            ＋ Nuevo concepto
          </button>
        )}
      </div>
      {daily && (
        <div className="cw-actions">
          <small>Semana {Math.ceil(+day.slice(-2) / 7)}</small>
          {Array.from(
            { length: 7 },
            (_, i) =>
              month +
              "-" +
              String(Math.floor((+day.slice(-2) - 1) / 7) * 7 + 1 + i).padStart(
                2,
                "0",
              ),
          )
            .filter(
              (v) =>
                v <= server &&
                new Date(v + "T12:00:00Z").getUTCMonth() ===
                  +month.slice(-2) - 1,
            )
            .map((v) => (
              <button
                disabled={busy}
                key={v}
                aria-current={v === day ? "page" : undefined}
                onClick={() => {
                  reset();
                  date(v);
                }}
              >
                {new Date(v + "T12:00:00Z").toLocaleDateString("es-CO", {
                  weekday: "short",
                  day: "numeric",
                  timeZone: "UTC",
                })}
              </button>
            ))}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && (
        <p role="status" className="cw-success">
          {notice}
        </p>
      )}
      {daily && !canDate && (
        <p>
          Solo consulta. Únicamente el CREADOR puede operar una fecha anterior.
        </p>
      )}
      {daily &&
        opened &&
        !locked &&
        canDate &&
        !turned &&
        enabled(acc) &&
        (register || close) && (
          <div className="cw-card">
            <p>Saldo inicial · {money(base)}</p>
            <button
              className="primary"
              disabled={busy}
              onClick={() => save("turn", { account: acc.id })}
            >
              Abrir turno del {day}
            </button>
          </div>
        )}
      {daily && shortcut && !mode && (
        <section className="cw-card">
          <p>
            {moduleName==="inversion"?"Registra un ingreso con concepto sin vínculo y marca Nuevo préstamo de inversionista.":linkedBill
              ? "Factura " + linkedBill.number + " · " + linkedBill.name
              : linkedDebt
                ? linkedDebt.creditor + " · " + linkedDebt.document
                : "Sin saldo disponible o sin permiso para registrar el pago."}
          </p>
          {moduleName==="inversion"&&<button disabled={!valid||busy||!register} onClick={()=>{const c=concepts.find(x=>x.direction===1&&x.link==="none");if(c){start("move",1,c.category);P(c.id)}}}>Registrar ingreso en {acc.name}</button>}{payConcept && (linkedBill || linkedDebt) && (
            <button
              disabled={!valid || busy || !register}
              onClick={() => {
                start("move", payConcept.direction, payConcept.category);
                P(payConcept.id);
                U(linkedBill?.customer ?? "");
              }}
            >
              Continuar con {acc.name}
            </button>
          )}
        </section>
      )}
      {form}
      {tab === 5 && (
        <section className="cw-card">
          <h2>Movimientos del periodo</h2>
          <label>
            Buscar por fecha, caja, tercero, categoría, referencia o responsable
            <input value={filter} onChange={(e) => F(e.target.value)} />
          </label>
          {entries
            .filter(
              (e) =>
                ["move", "transfer"].includes(e.op) &&
                !e.cancelled &&
                [
                  e.day,
                  accName(e.account),
                  accName(e.peer),
                  e.party,
                  desc(e),
                  e.author,
                  e.id,
                  e.support,
                ]
                  .join(" ")
                  .toLowerCase()
                  .includes(filter.toLowerCase()),
            )
            .map((e) => (
              <div key={e.id}>
                <small>
                  {e.op === "transfer"
                    ? accName(e.account) + " → " + accName(e.peer)
                    : e.amount > 0
                      ? "Entrada"
                      : "Salida"}
                </small>
                {detail(e)}
              </div>
            ))}
        </section>
      )}
      {tab === 6 && (
        <section className="cw-card">
          <h2>Solicitudes e historial</h2>
          {!book.changes.length && (
            <p>No hay correcciones visibles para tu perfil.</p>
          )}
          {book.changes.map((c) => (
            <div key={c.id} className="cw-row">
              <div>
                <strong>
                  {c.status === "pending"
                    ? "Pendiente"
                    : c.status === "approved"
                      ? "Aprobada"
                      : "Rechazada"}{" "}
                  · {accName(c.original.account)} · {c.original.day}
                </strong>
                <p>
                  {c.name} ·{" "}
                  {new Date(c.created).toLocaleString("es-CO", {
                    timeZone: "America/Bogota",
                  })}{" "}
                  · {c.reason}
                </p>
                <p>
                  Original · {c.original.party} · {desc(c.original)} ·{" "}
                  {money(c.original.amount)} · {c.original.note}
                </p>
                <p>
                  {c.proposal.void
                    ? "Anular movimiento"
                    : "Propuesta · " +
                      c.proposal.party +
                      " · " +
                      desc(c.proposal) +
                      " · " +
                      money(
                        Number(c.proposal.amount) *
                          (concepts.find((x) => x.id === c.proposal.concept)
                            ?.direction ?? 1),
                      ) +
                      " · " +
                      c.proposal.note}
                </p>
                <small>
                  {c.target} · {c.reviewerName}{" "}
                  {c.reviewed &&
                    new Date(c.reviewed).toLocaleString("es-CO", {
                      timeZone: "America/Bogota",
                    })}
                </small>
                {c.closures?.map((x) => (
                  <small key={x.id}>
                    Cierre anterior {x.day} · {money(x.amount)} · Real{" "}
                    {money(x.actual ?? x.amount)}
                  </small>
                ))}
              </div>
              {book.creator && c.status === "pending" && (
                <>
                  <button
                    disabled={busy}
                    onClick={() => save("approve", { target: c.id })}
                  >
                    Aprobar
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => save("reject", { target: c.id })}
                  >
                    Rechazar
                  </button>
                </>
              )}
            </div>
          ))}
        </section>
      )}

      {daily && !enabled(acc) && (
        <p role="alert">
          Solo consulta. La caja está inactiva o la autorización está vencida.
        </p>
      )}
      {daily && !opened && (
        <section className="cw-card">
          <h2>{acc.name} · Sin saldo de apertura para esta fecha</h2>
          <p>
            {acc.opened
              ? "Apertura registrada el " + acc.opened
              : "Confirma el saldo inicial con su soporte. El histórico se conserva por separado."}
          </p>
          {canDate && !acc.opened && enabled(acc) && close && !mode && (
            <button className="primary" onClick={() => start("open")}>
              Registrar apertura
            </button>
          )}
        </section>
      )}
      {(!daily || opened) && (
        <>
          <div className="cw-metrics">
            {[
              daily ? "Saldo inicial" : "Apertura y altas",
              daily ? "Entradas" : "Ingresos del mes",
              daily ? "Salidas" : "Gastos del mes",
              daily
                ? "Saldo esperado"
                : pending
                  ? "Disponible parcial"
                  : "Total disponible",
            ].map((label, i) => (
              <div key={label} className="cw-card">
                <small>{label}</small>
                <b>
                  {!daily && !active.length
                    ? "—"
                    : money(
                        [
                          daily ? base : totalBase,
                          inc,
                          spent,
                          daily ? expected : totalBase + inc - spent,
                        ][i],
                      )}
                </b>
              </div>
            ))}
          </div>
          {!daily && (
            <small>
              {pending > 0
                ? pending +
                  (pending === 1 ? " caja" : " cajas") +
                  " sin apertura en este periodo. "
                : ""}
              Los traslados internos se excluyen de los ingresos y gastos del
              mes.
            </small>
          )}
          {tab === 0 && (
            <>
              <div className="cw-actions">
                <button
                  aria-current={!kind ? "page" : undefined}
                  onClick={() => K("")}
                >
                  Todas · {accounts.length}
                </button>
                {Object.entries(kinds).map(([k, v]) => (
                  <button
                    key={k}
                    aria-current={kind === k ? "page" : undefined}
                    onClick={() => K(k)}
                  >
                    {v} · {accounts.filter((a) => a.kind === k).length}
                  </button>
                ))}
              </div>
              <div className="cw-grid">
                {Object.entries(kinds)
                  .filter(([k]) => forType.some((a) => a.kind === k))
                  .map(([k, label]) => {
                    const list = forType.filter((a) => a.kind === k),
                      ready = list.filter((a) => active.includes(a)),
                      Icon =
                        k === "cash"
                          ? Wallet
                          : k === "bank"
                            ? Landmark
                            : Smartphone;
                    return (
                      <section className="cw-card" key={k}>
                        <h2 className="cw-actions">
                          <Icon size={20} />
                          {label}
                        </h2>
                        <small>
                          {ready.length
                            ? money(ready.reduce((s, a) => s + balance(a), 0)) +
                              " · " +
                              ready.length +
                              " con apertura"
                            : "Sin aperturas"}
                        </small>
                        {list.map((a) => (
                          <div className="cw-row" key={a.id}>
                            <span>
                              <strong>{a.name}</strong>
                              <small>
                                {!enabled(a)
                                  ? "Solo consulta"
                                  : !active.includes(a)
                                    ? "Pendiente de apertura"
                                    : a.locked
                                      ? "Cierre hasta " + a.locked
                                      : "Abierta"}
                              </small>
                            </span>
                            <button
                              onClick={() => {
                                go(1, a.id);
                                if (
                                  a.opened &&
                                  a.opened.slice(0, 7) === month &&
                                  day < a.opened
                                )
                                  date(a.opened);
                              }}
                            >
                              {active.includes(a)
                                ? money(balance(a))
                                : "Ver caja"}{" "}
                              <ChevronRight size={16} />
                            </button>
                          </div>
                        ))}
                      </section>
                    );
                  })}
              </div>
              {!forType.length && <p>No hay cajas de este tipo.</p>}
              <section className="cw-card">
                <h2>Flujo neto del mes · {money(inc - spent)}</h2>
                <p>
                  Saldo de las cajas con apertura confirmada. El filtro por tipo
                  solo cambia la lista de cajas.
                </p>
                <div className="cw-actions">
                  <button onClick={() => go(2)}>Ver ingresos</button>
                  <button onClick={() => go(3)}>Ver gastos</button>
                </div>
              </section>
            </>
          )}
          {tab === 1 && (
            <>
              <details className="cw-card">
                <summary>
                  Resumen de la semana {week + 1} · {acc.name}
                </summary>
                <div className="cw-row">
                  <span>Entradas · {money(weekIn)}</span>
                  <span>Salidas · {money(weekOut)}</span>
                  <strong>Variación · {money(weekIn - weekOut)}</strong>
                </div>
              </details>
              <div className="cw-grid">
                {[1, -1].map((s) => {
                  const items = rows.filter((r) => r.amount * s > 0);
                  return (
                    <section className="cw-card" key={s}>
                      <div className="cw-actions">
                        <h2>{s > 0 ? "Entradas" : "Salidas"}</h2>
                        {valid && register && (
                          <button
                            disabled={busy}
                            onClick={() => start("move", s)}
                          >
                            ＋ {s > 0 ? "Entrada" : "Salida"}
                          </button>
                        )}
                      </div>
                      {items.length ? (
                        items.map(detail)
                      ) : (
                        <p>Sin movimientos este día.</p>
                      )}
                      <div className="cw-row">
                        <strong>Total</strong>
                        <b>{money(Math.abs(sum(items)))}</b>
                      </div>
                    </section>
                  );
                })}
              </div>
              <div className="cw-card cw-actions">
                <strong>
                  {closing
                    ? "Caja cerrada"
                    : locked
                      ? "Bloqueada por cierre posterior"
                      : "Pendiente de cierre"}
                </strong>
                <button onClick={() => go(4)}>Revisar cierre →</button>
              </div>
            </>
          )}
          {(tab === 2 || tab === 3) && (
            <div className="cw-grid">
              <section className="cw-card">
                <h2>{tabs[tab]} por categoría</h2>
                {groups.map((g) => {
                  const items = catalog.filter((c) => c.category === g);
                  const value = (c: Concept) =>
                    Math.abs(sum(moves.filter((r) => r.concept === c.id)));
                  return (
                    <details key={g} className="dc-detail">
                      <summary>
                        {g} · {money(items.reduce((s, c) => s + value(c), 0))}
                      </summary>
                      {items.map((c) => (
                        <div className="cw-row" key={c.id}>
                          <span>
                            {c.label}
                            <small>
                              {c.link === "bill"
                                ? "Cartera"
                                : c.link === "debt"
                                  ? "Deudas"
                                  : "Sin vínculo"}
                            </small>
                          </span>
                          {book.creator && (
                            <button
                              disabled={busy}
                              onClick={() =>
                                save("configure", {
                                  target: c.id,
                                  link:
                                    c.link === "none"
                                      ? direction === 1
                                        ? "bill"
                                        : "debt"
                                      : "none",
                                })
                              }
                            >
                              {c.link !== "none"
                                ? "Desvincular"
                                : direction === 1
                                  ? "Vincular a cartera"
                                  : "Vincular a deudas"}
                            </button>
                          )}
                          <strong>{money(value(c))}</strong>
                        </div>
                      ))}
                      {register && (
                        <button
                          disabled={busy}
                          onClick={() => start("concept", direction, g)}
                        >
                          ＋ Agregar concepto
                        </button>
                      )}
                    </details>
                  );
                })}
              </section>
              <section className="cw-card">
                <h2>Detalle del mes</h2>
                {moves.some((r) => r.amount * direction > 0) ? (
                  moves.filter((r) => r.amount * direction > 0).map(detail)
                ) : (
                  <p>Sin registros este mes.</p>
                )}
              </section>
            </div>
          )}
          {tab === 4 && (
            <div className="cw-grid">
              <section className="cw-card">
                <h2>
                  {cash ? "Arqueo de efectivo" : "Conciliación de cuenta"}
                </h2>
                {cash ? (
                  coins.map((c, i) => (
                    <label key={c} className="dc-count">
                      {money(c)}
                      <input
                        aria-label={"Cantidad de " + c}
                        type="number"
                        min="0"
                        max="99999999"
                        placeholder="0"
                        disabled={!valid || busy || !close}
                        value={closing?.counts?.[i] ?? counts[i] ?? ""}
                        onChange={(e) => {
                          const next = counts.slice();
                          next[i] = e.target.value;
                          Q(next);
                        }}
                      />
                    </label>
                  ))
                ) : (
                  <label>
                    Saldo real en COP
                    <input
                      type="number"
                      min={0}
                      disabled={!valid || busy || !close}
                      value={closing?.amount ?? real}
                      onChange={(e) => V(e.target.value)}
                    />
                  </label>
                )}
              </section>
              <section className="cw-card">
                <h2>
                  {acc.name} · {day}
                </h2>
                <p>Esperado · {money(expected)}</p>
                <p>
                  Real ·{" "}
                  {closing
                    ? money(closing.actual ?? closing.amount)
                    : filled
                      ? money(actual)
                      : "—"}
                </p>
                <h2>
                  Diferencia ·{" "}
                  {closing
                    ? money((closing.actual ?? closing.amount) - expected)
                    : filled
                      ? money(actual - expected)
                      : "—"}
                </h2>
                {closing ? (
                  <p>
                    Cierre confirmado por {closing.author} · {closing.id}
                  </p>
                ) : locked ? (
                  <p>Existe un cierre posterior.</p>
                ) : close && valid ? (
                  <>
                    <p>
                      Verifica el saldo. Al confirmar se bloquean los
                      movimientos de esta fecha y anteriores.
                    </p>
                    {mode !== "close" ? (
                      <button
                        disabled={
                          busy ||
                          !filled ||
                          expected !== actual ||
                          counts.some((v) => +v < 0 || !Number.isInteger(+v))
                        }
                        onClick={() => M("close")}
                      >
                        Revisar y cerrar
                      </button>
                    ) : (
                      <div className="cw-actions">
                        <button disabled={busy} onClick={() => M("")}>
                          Cancelar
                        </button>
                        <button
                          className="primary"
                          disabled={busy || !filled || expected !== actual}
                          onClick={() =>
                            save("close", {
                              account: acc.id,
                              amount: actual,
                              counts: cash
                                ? coins.map((_, i) => +(counts[i] || 0))
                                : null,
                            })
                          }
                        >
                          Confirmar cierre de {money(actual)}
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <p>Solo consulta.</p>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
