"use client";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { todayBogota } from "@/lib/finance";
import { Modal } from "./ui";
import { loadCompanyCash } from "./cash-history";
import type { HistoricalCashSnapshot } from "@/lib/historical-cash";
import { relatedCards, canOrder } from "@/lib/commercial-directory";
import "./commercial.css";

type Person = {
  key: string;
  name: string;
  doc: string;
  phone: string;
  email: string;
  city: string;
  tariff: string;
  address: string;
  terms: string;
  source_detail: string;
  status: string;
  origin: string;
};
type Stock = {
  unit: string;
  warehouse: string;
  physical: number;
  reserved: number;
  revision: number;
  date: string;
};
type Product = {
  kind?:string;
  key: string;
  name: string;
  code: string;
  unit: string;
  origin: string;
  price: number | null;
  evidence: string;
  physical: string | null;
  factor: number | null;
  stock: Stock[] | null;
};
type Line = {
  key: string;
  qty: number;
  price: number;
  name: string;
  code: string;
  unit: string;
  total: number;
};
const labels = {
  quote: "Cotización",
  order: "Por reservar",
  reserved: "Por despachar",
  dispatched: "Por facturar",
  invoiced: "Facturado",
  cancelled: "Anulado",
};
type Order = {
  channel:string; serial:string;
  id: string;
  seq: number;
  customer: string;
  customer_name: string;
  stage: keyof typeof labels;
  created: string;
  lines: Line[];
  note: string;
  total: number;
  warehouse: string;
  invoice: string;
};
type Bill = {
  id: string;
  customer: string;
  number: string;
  issued: string;
  opening: number;
  as_of: string;
  remaining: number;
  proof?: string;
  applications?: {
    ref: number;
    date: string;
    amount: number;
    active: boolean;
  }[];
};
type Invoice = {
  id: string;
  number: string;
  customer: string;
  issued_on: string;
  due_on: string;
  total: number;
  balance: number;
  status: string;
  linked: boolean;
  owner: string | null;
};
type Desk = {
  sellers:Record<string,string>;
  rights: Record<
    | "alegra"
    | "inventory"
    | "drive"
    | "write"
    | "approve"
    | "stock"
    | "cash"
    | "map",
    boolean
  >;
  cut: string;
  invoices: number | null;
  open: number | null;
  customers: Person[];
  products: Product[];
  orders: Order[];
  bills: Bill[];
  prices: { lista: string; codigo: string; precio: string; vigente: string }[];
  receipts:
    | { id: string; ref: number; date: string; party: string; amount: number }[]
    | null;
};
const money = (v: number) =>
  v.toLocaleString("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 2,
  });
const count = (v: number) => v.toLocaleString("es-CO");
const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
const match = (q: string, ...s: (string | null | undefined)[]) =>
  norm(s.join(" ")).includes(norm(q));
const errorText = (e: unknown) =>
  e instanceof Error
    ? e.message
    : "No se pudo consultar la empresa. Vuelve a intentar.";
async function rpc<T>(action: string, data: object = {}): Promise<T> {
  const client = getSupabaseClient();
  if (!client) throw Error("Falta la conexión institucional.");
  const r = await client.rpc("commercial_workspace", {
    p_action: action,
    p_data: data,
  });
  if (r.error)
    throw Error(
      r.error.code === "23505"
        ? "Ya existe este registro o vínculo. Actualiza y revisa el original."
        : r.error.message,
    );
  return r.data as T;
}
function useDesk() {
  const [d, set] = useState<Desk>(),
    [err, E] = useState(""),
    [rev, R] = useState(0);
  useEffect(() => {
    let live = true;
    const client = getSupabaseClient();
    let n = 0;
    const load = () => {
      const id = ++n;
      rpc<Desk>("desk")
        .then((data) => {
          if (live && id === n) {
            set(data);
            E("");
          }
        })
        .catch((e) => {
          if (live && id === n) {
            set(undefined);
            E(errorText(e));
          }
        });
    };
    let uid: string | undefined;
    const sub = client?.auth.onAuthStateChange((event, session) => {
      const prev = uid;
      uid = session?.user.id;
      if (event === "SIGNED_OUT" || (event === "SIGNED_IN" && prev !== uid)) {
        n++;
        set(undefined);
        queueMicrotask(load);
      }
    });
    load();
    window.addEventListener("focus", load);
    return () => {
      live = false;
      sub?.data.subscription.unsubscribe();
      window.removeEventListener("focus", load);
    };
  }, [rev]);
  return { d, err, rev, reload: () => R((x) => x + 1) };
}
const sum = (b: Bill[]) => b.reduce((s, x) => s + Number(x.remaining), 0);
function Card({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: string;
  children: ReactNode;
}) {
  return (
    <section className="cw-card">
      <h2>{title}</h2>
      {sub && <p>{sub}</p>}
      {children}
    </section>
  );
}
function Row({
  title,
  sub,
  children,
}: {
  title: string;
  sub: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="cw-row">
      <div>
        <strong>{title}</strong>
        <small>{sub}</small>
      </div>
      <div className="cw-actions">{children}</div>
    </div>
  );
}
function Search({
  q,
  set,
  hint,
}: {
  q: string;
  set: (s: string) => void;
  hint: string;
}) {
  return (
    <input
      type="search"
      placeholder={hint}
      aria-label={hint}
      value={q}
      onChange={(e) => set(e.target.value)}
    />
  );
}
function List<T>({
  items,
  render,
  limit = 18,
}: {
  items: T[];
  render: (x: T) => ReactNode;
  limit?: number;
}) {
  const [n, N] = useState(limit);
  return (
    <>
      {items.length ? (
        <small>
          {count(items.length)}{" "}
          {items.length === 1 ? "resultado" : "resultados"}
        </small>
      ) : (
        <p>Sin coincidencias en los registros disponibles.</p>
      )}
      {items.slice(0, n).map(render)}
      {items.length > n && (
        <button onClick={() => N(n + limit)}>Ver más</button>
      )}
    </>
  );
}
function CableSheet({ p }: { p: Product }) {
  const index =
    p.origin === "Alegra"
      ? ["82", "64", "65", "66", "67", "68", "69", "70"].indexOf(p.code)
      : Number(/^ENC00([1-8])(?:-M|-R50|-R100)?$/.exec(p.code)?.[1] || 0) - 1;
  if (index < 0) return null;
  const series = index < 4 ? 2 : 3,
    gauge = [10, 12, 14, 16][index % 4],
    strands = [24, 19, 14, 9][index % 4];
  if (!norm(p.name).includes("encauchetado" + series + "x" + gauge))
    return null;
  return (
    <>
      {p.unit === "Unidad" && (
        <strong>
          Confirma cuántos metros representa una unidad antes de cotizar.
        </strong>
      )}
      <details>
        <summary>
          Ficha técnica · {series} × #{gauge}
        </summary>
        <p>
          {series} conductores de cobre multifilar. Cada conductor tiene{" "}
          {strands} hilos de 0,28 mm de diámetro ({series * strands} en total).
          Aislantes en{" "}
          {series === 2 ? "negro y blanco" : "negro, blanco y verde"}. Cubierta
          negra acanalada.
        </p>
        <p>
          La ficha de Trefielectric del 20 de noviembre de 2026 indica venta por
          metro lineal. Confirma la presentación. La sección efectiva, tensión,
          corriente y temperatura siguen pendientes de validación.
        </p>
      </details>
    </>
  );
}
function StockInfo({ p }: { p: Product }) {
  return (
    <>
      <CableSheet p={p} />
      {p.price != null && (
        <small>
          {p.evidence} · Referencia {money(p.price)} por {p.unit}. Verifica la
          tarifa vigente.
        </small>
      )}
      {p.stock?.map((b) => (
        <small key={b.warehouse}>
          {p.physical} · {b.warehouse} · Último conteo {b.date || "sin fecha"} ·
          Físico {count(b.physical)} · Reservado {count(b.reserved)} ·
          Disponible según registros {count(b.physical - b.reserved)} {b.unit}.{" "}
          {p.origin === "Alegra" &&
            "Equivalencia por " +
              p.unit +
              " = " +
              p.factor +
              " " +
              b.unit +
              ". "}
          Verifica el corte antes de ofrecer.
        </small>
      ))}
      {!p.stock?.length && (
        <small>
          {p.physical
            ? "Sin conteo visible para esta referencia."
            : "Equivalencia de bodega pendiente o sin acceso a inventario."}
        </small>
      )}
    </>
  );
}
function Stats({ d, open }: { d: Desk; open: (s: string) => void }) {
  return (
    <div className="cw-metrics">
      <button onClick={() => open("clientes")}>
        <small>Fichas disponibles</small>
        <b>{count(d.customers.length)}</b>
        <small>Buscar cliente</small>
      </button>
      <button onClick={() => open("pedidos")}>
        <small>Pedidos por completar</small>
        <b>
          {count(
            d.orders.filter((o) =>
              ["order", "reserved", "dispatched"].includes(o.stage),
            ).length,
          )}
        </b>
        <small>Continuar operación</small>
      </button>
      {d.rights.alegra && (
        <button onClick={() => open("facturas")}>
          <small>Facturas de Alegra</small>
          <b>{count(d.invoices ?? 0)}</b>
          <small>
            Hasta {d.cut} · {count(d.open ?? 0)} con saldo por revisar
          </small>
        </button>
      )}
      <button onClick={() => open("cartera")}>
        <small>Cartera validada en esta vista</small>
        <b>{d.bills.length ? money(sum(d.bills)) : "Por conciliar"}</b>
        <small>{d.bills.length} facturas con saldo revisado</small>
      </button>
    </div>
  );
}
export function CommercialHome() {
  const { d, err, reload } = useDesk();
  return (
    <div className="cw">
      <div className="cw-actions">
        <a className="primary" href="#ventas/nuevo">
          ＋ Nueva OP
        </a>
        <a href="#ventas/clientes">Buscar cliente</a>
        <a href="#ventas/productos">Consultar productos</a>
        <a href="#ventas/facturas">Buscar factura</a>
      </div>
      {d ? (
        <Stats
          d={d}
          open={(s) => {
            location.hash = "ventas/" + s;
          }}
        />
      ) : (
        <p>
          {err || "Consultando Ventas…"}{" "}
          {err && <button onClick={reload}>Reintentar</button>}
        </p>
      )}
    </div>
  );
}
type Dialog =
  | {
      kind: "create";
      stage: "quote" | "order";
      customer?: string;
      product?: Product;
    }
  | { kind: "new" }
  | { kind: "link"; bill: Invoice; customer?: string }
  | { kind: "apply"; bill: Bill }
  | { kind: "map"; product: Product }
  | { kind: "action"; action: string; o: Order };
type Send = (op: string, arg: Record<string, unknown>) => void;
const tf=['Trefielectric','Wired','Ventas Página Trefil'];
const tabs=[['inicio','Resumen general'],['facturas','Ventas Trefil'],['externos','Vendedores externos'],['rec','Ventas Recmetales'],['maq','Venta maquinaria']];
const aux=[['clientes','Clientes'],['productos','Lista de precios'],['pedidos','Todas las OP'],['cartera','Cartera'],['archivo','Histórico de Alegra']];
const routes=['facturas','tienda','wired','web'];
const serial=(o:Order)=>o.serial||'V-'+o.seq;
const source=(c:string)=>c==='Recmetales'?'materia_prima':c==='Existentes'?'maquinaria_activos':c==='Fabricación'?'pedido':'producto_terminado';
const stockTitle=(c:string)=>({materia_prima:'Materia prima',maquinaria_activos:'Propiedad, planta y equipo',pedido:'Fabricación sobre pedido · Sin existencias',producto_terminado:'Producto terminado'})[source(c)];
function Ledger({d,open,create}:{d:Desk;open:(id:string)=>void;create:ReactNode}){
 const [channel,set]=useState(''),[query,search]=useState(''),[state,status]=useState(''),[reverse,sort]=useState(false);
 const all=d.orders.filter(x=>x.invoice&&tf.includes(x.channel)).map(x=>{const b=d.bills.find(y=>y.id==='t:'+x.id);return {...x,date:b?.issued||x.created.slice(0,10),due:b?.remaining}}).sort((a,b)=>b.date.localeCompare(a.date)||serial(b).localeCompare(serial(a),'es',{numeric:true}));
 const sum=(a:typeof all)=>money(a.reduce((n,x)=>n+Math.round(x.total*100),0)/100);
 const label=(x:typeof all[number])=>x.due==null?'Por verificar':x.due===0?'Pagada':x.due<x.total?'Parcial':'Pendiente';
 const rows=all.filter(x=>(!channel||channel===x.channel)&&(!state||state===label(x))&&match(query,x.invoice,x.customer_name,serial(x)));
 if(reverse)rows.reverse();
 const due=rows.every(x=>x.due!=null)?rows.reduce((n,x)=>n+(x.due??0),0):null;
 return <>
 <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))',gap:12,margin:'18px 0'}}>{[...tf,''].map(c=>{const a=all.filter(x=>!c||x.channel===c);return <button key={c} onClick={()=>set(c)} style={{padding:18,textAlign:'left',borderRadius:12,background:c===channel?'#214662':'#242a33',color:'#c6e7fa',border:'1px solid #405364'}}>{c||'Total general TF'} · {a.length}<strong style={{display:'block',fontSize:21,marginTop:8}}>{sum(a)}</strong></button>})}</div>
 <Card title="Listado de facturas" sub="Serie TF · Trefielectric, Wired y Ventas Página Trefil">
 <div className="cw-actions">{create}<button onClick={()=>location.hash='ventas/porfacturar'}>Vincular factura</button></div>
 <div className="cw-actions"><Search q={query} set={search} hint="Factura o cliente"/><select aria-label="Canal" value={channel} onChange={e=>set(e.target.value)}><option value="">Todos los canales</option>{tf.map(c=><option key={c}>{c}</option>)}</select><select aria-label="Estado" value={state} onChange={e=>status(e.target.value)}><option value="">Todos los estados</option>{['Pagada','Parcial','Pendiente','Por verificar'].map(c=><option key={c}>{c}</option>)}</select><button onClick={()=>sort(!reverse)}>{reverse?'Más antiguas':'Más recientes'}</button><button onClick={()=>{search('');set('');status('');sort(false)}}>Limpiar</button></div>
 <p>{rows.length} facturas · Facturado {sum(rows)} {due!==null&&<> · Recaudado {money(rows.reduce((n,x)=>n+x.total,0)-due)} · Por cobrar {money(due)}</>}</p>
 <div style={{overflowX:'auto'}}><table style={{width:'100%',textAlign:'left',borderSpacing:'12px'}}><thead><tr>{['Factura','Fecha','Canal','Cliente','Total','Saldo','Estado'].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map(x=><tr key={x.id}><td><button onClick={()=>open(x.id)}>{x.invoice}</button></td><td>{x.date}</td><td>{x.channel}</td><td>{x.customer_name}</td><td>{money(x.total)}</td><td>{x.due==null?'—':money(x.due)}</td><td>{label(x)}</td></tr>)}</tbody></table></div>
 {!rows.length&&<p>Sin facturas TF para esta selección.</p>}</Card></>
}
function route() {
  const [, t, id] = location.hash.slice(1).split("/");
  return {
    tab: t === "clientes-sharepoint" ? "clientes" : t || "facturas",
    id: id ? decodeURIComponent(id) : "",
  };
}
import dynamic from "next/dynamic";
const PriceImport = dynamic(() => import("./sales-price-import").then(m=>m.SalesPriceImport));
export function CommercialWorkspace({local}:{local?:()=>void} = {}) {
  const { d, err, rev, reload } = useDesk();
  const [page, P] = useState({ tab: "facturas", id: "" }),
    [q, Q] = useState(""),
    [dialog, D] = useState<Dialog>(),
    [error, E] = useState(""),
    [busy, B] = useState(false),
    [message, M] = useState("");
  const [agent,Agent]=useState("SH");
  const request = useRef({ payload: "", id: "" }),
    lock = useRef(false);
  useEffect(() => {
    const sync = () => {
      const r = route();
      P(r.tab === "nuevo" ? { tab: "pedidos", id: "" } : r);
      Q("");
      E("");
      D(r.tab === "nuevo" ? { kind: "create", stage: "order" } : undefined);
    };
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const go = (t: string, id = "") => {
    location.hash = "ventas/" + t + (id ? "/" + encodeURIComponent(id) : "");
    window.scrollTo(0, 0);
  };
  const show = (v: Dialog) => {
    E("");
    M("");
    D(v);
  };
  const send: Send = async (op, arg) => {
    if (lock.current) return;
    lock.current = true;
    B(true);
    E("");
    const payload = JSON.stringify([op, arg]);
    if (request.current.payload !== payload)
      request.current = { payload, id: crypto.randomUUID() };
    try {
      const result = await rpc<{
        id?: string;
        seq?: number; serial?:string;seller?:string;
        customer?: string;
      }>(op, { ...arg, request: request.current.id });
      request.current = { payload: "", id: "" };
      D(undefined);
      reload();
      M(
        result.seq
          ? "Documento " + (result.serial||"V-"+result.seq) + " guardado en la empresa."
          : "Registro guardado en la empresa.",
      );
      if(result.seller){Agent(result.seller);go("externos")}else if (result.id) go("pedidos", result.id);
      else if (result.customer) go("clientes", result.customer);
      else go("productos");
    } catch (e) {
      E(errorText(e));
    } finally {
      B(false);
      lock.current = false;
    }
  };
  if (!d)
    return (
      <div className="cw">
        <p role="status">{err || "Abriendo los registros de la empresa…"}</p>
        {err && <button onClick={reload}>Reintentar</button>}
      </div>
    );
  const r = d.rights,
    p = d.customers.find((c) => c.key === page.id),
    o = d.orders.find((x) => x.id === page.id);
  const section=page.tab, isTF=routes.includes(section)||section==='porfacturar';
  const current=section==='externos'?d.sellers[agent]:section==='rec'?'Recmetales':section==='maq'?'Fabricación':section==='exist'?'Existentes':tf[routes.indexOf(section)-1]||tf[0];
  const byChannel=['externos','rec','maq','exist','tienda','wired','web','porfacturar'].includes(section);
  const related = p ? relatedCards(d.customers, p) : [];
  const person = (id: string) =>
    d.customers.find((c) => c.key === id)?.name || "Ficha vinculada";
  const orderRow = (x: Order) => (
    <Row
      key={x.id}
      title={serial(x) + " · " + x.customer_name}
      sub={
        (x.channel?x.channel+" · ":"")+labels[x.stage] +
        " · " +
        money(x.total) +
        " · " +
        new Date(x.created).toLocaleDateString("es-CO", {
          timeZone: "America/Bogota",
        })
      }
    >
      <button onClick={() => go("pedidos", x.id)}>Abrir</button>
    </Row>
  );
  const billRow = (x: Bill) => (
    <Row
      key={x.id}
      title={x.number + " · " + person(x.customer)}
      sub={
        <>
          Emitida {x.issued} · Base verificada {money(x.opening)} al {x.as_of} ·
          Saldo {money(x.remaining)}
          {x.proof && <small>Soporte de apertura · {x.proof}</small>}
          {x.applications?.map((a) => (
            <small key={a.ref}>
              Ingreso {a.ref} · {a.date} · {money(a.amount)} ·{" "}
              {a.active ? "Aplicado" : "Sin efecto en el saldo"}
            </small>
          ))}
        </>
      }
    >
      <button onClick={() => go("clientes", x.customer)}>Ficha</button>
      {r.cash && x.remaining>0 && <a href={"#caja/factura/"+encodeURIComponent(x.id)}>Registrar recaudo en caja</a>}
      {r.cash && x.remaining > 0 && (
        <button onClick={() => show({ kind: "apply", bill: x })}>
          Aplicar ingreso
        </button>
      )}
    </Row>
  );
  const create = (customer?: string, product?: Product) => (
    <>
      {r.write && (
        <>
          <button
            className="primary"
            onClick={() =>
              show({ kind: "create", stage: "order", customer, product })
            }
          >
            ＋ Nueva OP
          </button>
{section==="maq"&&          <button
            onClick={() =>
              show({ kind: "create", stage: "quote", customer, product })
            }
          >
            Cotizar fabricación
          </button>}
        </>
      )}
    </>
  );
  return (
    <div className="cw">
      <nav className="cw-actions" aria-label="Ventas de la empresa">
        {tabs.map(([k,t])=><button key={k} aria-current={(k===section||(isTF&&k==='facturas')||(section==='exist'&&k==='maq'))?'page':undefined} onClick={()=>go(k)}>{t}</button>)}
      </nav>
      {isTF&&<nav className="cw-actions" aria-label="Ventas Trefil">{['Listado de facturas',...tf].map((name,i)=><button key={name} aria-current={section===routes[i]?'page':undefined} onClick={()=>go(routes[i])}>{name}</button>)}</nav>}
      {section==='facturas'&&<Ledger d={d} open={id=>go('pedidos',id)} create={create()}/>}
      {['maq','exist'].includes(section)&&<nav className="cw-actions">{['Fabricación','Existentes'].map((c,i)=><button key={c} aria-current={current===c?'page':undefined} onClick={()=>go(i?'exist':'maq')}>{c}</button>)}</nav>}
      {section==='externos'&&<><div className="cw-actions">{Object.entries(d.sellers).map(([k,n])=><button key={k} aria-current={k===agent?'page':undefined} onClick={()=>Agent(k)}>{n} · {k}</button>)}</div>
      {r.write&&<details><summary>＋ Nuevo vendedor</summary><form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);send('seller',{seller:f.get('seller'),prefix:String(f.get('prefix')).toUpperCase()})}}><label>Nombre<input required name="seller" minLength={3}/></label><label>Serie<input name="prefix" pattern="[A-Za-z]{2,5}" required/></label><button disabled={busy}>Guardar vendedor</button></form>{error&&<p>{error}</p>}</details>}</>}
      {byChannel&&<Card title={section==='porfacturar'?'OP despachadas por facturar':current} sub={(section==='externos'?agent:section==='rec'?'RM':isTF?'TF':'AV')+' · '+stockTitle(current)}>
      <div className="cw-actions">{section!=='porfacturar'&&create()}{r.inventory&&current!=='Fabricación'&&<a href="#inventarios">Consultar Inventarios</a>}</div>
      {section==='wired'&&<div className="cw-actions"><button onClick={()=>Q('')}>Todas las OP</button>{Object.entries(labels).filter(([k])=>k!=='quote').map(([k,v])=><button key={k} onClick={()=>Q(v)}>{v} · {d.orders.filter(x=>x.channel==='Wired'&&x.stage===k).length}</button>)}<button onClick={()=>go('cartera')}>Cartera</button></div>}
      <Search q={q} set={Q} hint="OP, cliente o factura"/>
      <List items={d.orders.filter(x=>(section==='porfacturar'?tf.includes(x.channel)&&x.stage==='dispatched':x.channel===current)&&match(q,x.customer_name,serial(x),x.invoice,labels[x.stage]))} render={orderRow}/>
      {section==='porfacturar'&&<p>Abre la OP para vincular el soporte de la factura emitida.</p>}
      </Card>}
      <div className="cw-actions">{aux.map(([k,t])=><button key={k} aria-current={section===k?'page':undefined} onClick={()=>go(k)}>{t}</button>)}{local&&<button onClick={local}>Archivo local</button>}</div>
      {['clientes','pedidos'].includes(section)&&!o&&<div className="cw-actions">{create()}</div>}
      {message && (
        <p role="status" className="cw-success">
          {message}
        </p>
      )}
      {page.tab === "inicio" && (
        <>
          <div className="cw-actions"><button onClick={reload}>Actualizar resumen</button></div>
          <Stats d={d} open={go} />
          <Card
            title="Trabajo por continuar"
            sub="Cotizaciones, reservas y despachos compartidos con el equipo."
          >
            {d.orders.some(
              (x) => !["invoiced", "cancelled"].includes(x.stage),
            ) ? (
              d.orders
                .filter((x) => !["invoiced", "cancelled"].includes(x.stage))
                .slice(0, 12)
                .map(orderRow)
            ) : (
              <p>
                Sin documentos compartidos por completar. Puedes iniciar un
                pedido desde cualquier ficha activa.
              </p>
            )}
          </Card>
        </>
      )}
      {page.tab === "clientes" && !p && (
        <Card
          title="Buscar cliente"
          sub={
            !r.drive
              ? "Para incluir también el directorio de OneDrive, abre y confirma Mi jornada."
              : "Comprueba el documento cuando haya homónimos o varias fichas."
          }
        >
          <Search q={q} set={Q} hint="Nombre, documento, teléfono o ciudad" />
          {r.write && (
            <button onClick={() => show({ kind: "new" })}>
              Crear cliente nuevo
            </button>
          )}
          <List
            items={d.customers.filter((c) =>
              match(q, c.name, c.doc, c.phone, c.city, c.email),
            )}
            render={(c) => (
              <Row
                key={c.key}
                title={c.name}
                sub={[c.doc, c.city, c.phone, c.origin, c.status]
                  .filter(Boolean)
                  .join(" · ")}
              >
                <button onClick={() => go("clientes", c.key)}>
                  {canOrder(c.status)
                    ? "Ver ficha y vender"
                    : "Consultar ficha inactiva"}
                </button>
              </Row>
            )}
          />
        </Card>
      )}
      {p && page.tab === "clientes" && (
        <>
          <Card
            title={p.name}
            sub={[
              p.doc,
              p.phone,
              p.email,
              p.address,
              p.city,
              p.terms,
              p.tariff,
              p.origin,
              p.source_detail,
              p.status,
            ]
              .filter(Boolean)
              .join(" · ")}
          >
            <div className="cw-actions">
              {canOrder(p.status) ? (
                create(p.key)
              ) : (
                <p>Ficha inactiva. Puedes consultar su actividad.</p>
              )}
              <button onClick={() => go("clientes")}>Volver a clientes</button>
            </div>
          </Card>
          {related.length > 0 && (
            <Card
              title="Otras fichas con el mismo documento"
              sub="Compara los datos y abre la ficha que necesitas. Cada una conserva sus pedidos y saldos."
            >
              {related.map((c) => (
                <Row key={c.key} title={c.name} sub={customerDetail(c)}>
                  <button onClick={() => go("clientes", c.key)}>
                    Consultar ficha de {c.origin}
                  </button>
                </Row>
              ))}
            </Card>
          )}
          <Activity
            key={p.key}
            p={p}
            d={d}
            revision={rev}
            orderRow={orderRow}
            billRow={billRow}
            show={show}
          />
        </>
      )}
      {page.tab === "productos" && (
        <Card
          title="Lista de precios"
          sub="Elige la presentación exacta. Una misma referencia puede estar descrita en dos fuentes. Los conteos corresponden a la fecha indicada."
        >
          <div className="cw-actions"><button onClick={reload}>Actualizar lista</button></div>
          {r.approve && <PriceImport refresh={reload}/>}
          <Search q={q} set={Q} hint="Nombre o código, por ejemplo ENC002" />
          <List
            items={d.products.filter((x) =>
              match(q, x.name, x.code, x.physical),
            )}
            render={(x) => (
              <Row
                key={x.key}
                title={x.name}
                sub={
                  <>
                    {x.code} · {x.unit} · {x.origin}
                    {(!x.factor || x.factor===1) && d.prices.filter(t=>t.codigo.toUpperCase()===(x.physical||x.code).toUpperCase()).map(t=><div key={t.lista}>{t.lista} · <strong>{money(+t.precio)}</strong> · {t.vigente}</div>)}
                    <StockInfo p={x} />
                  </>
                }
              >
                <button
                  disabled={!r.write}
                  onClick={() =>
                    show({ kind: "create", stage: "order", product: x })
                  }
                >
                  Añadir a pedido
                </button>
                {r.map && x.origin === "Alegra" && !x.physical && (
                  <button onClick={() => show({ kind: "map", product: x })}>
                    Vincular a bodega
                  </button>
                )}
              </Row>
            )}
          />
        </Card>
      )}
      {page.tab === "pedidos" && !o && (
        <Card
          title="Todas las OP"
          sub="Consulta todas las series y sus estados."
        >
          <Search q={q} set={Q} hint="Cliente, referencia, estado o factura" />
          <List
            items={d.orders.filter((x) =>
              match(
                q,
                x.customer_name,
                serial(x),
                labels[x.stage],
                x.invoice,
              ),
            )}
            render={orderRow}
          />
        </Card>
      )}
      {page.tab === "pedidos" && o && (
        <Card
          title={serial(o) + " · " + labels[o.stage]}
          sub={[
            o.customer_name,
            new Date(o.created).toLocaleDateString("es-CO"),
            o.warehouse,
            o.invoice,
            o.note,
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          {o.lines.map((l) => (
            <Row
              key={l.key}
              title={l.name}
              sub={
                l.code + " · " + l.qty + " " + l.unit + " × " + money(l.price)
              }
            >
              {money(l.total)}
            </Row>
          ))}
          <h2>Total {money(o.total)}</h2>
          <div className="cw-actions">
            <button onClick={() => go("clientes", o.customer)}>
              Ver cliente
            </button>
            <button onClick={() => go("pedidos")}>Todos los pedidos</button>
            <button onClick={() => window.print()}>Imprimir</button>
            {actions(o, d).map((a) => (
              <button
                key={a}
                onClick={() => show({ kind: "action", action: a, o })}
              >
                {verbs[a]}
              </button>
            ))}
          </div>
          {o.stage === "order" && o.channel!=="Fabricación" && (
            <p>
              Bodega debe comprobar la presentación y el conteo para reservar.
              Si falta una equivalencia, revisa Productos. El despacho completo
              admite una bodega por pedido.
            </p>
          )}
        </Card>
      )}
      {page.tab === "archivo" && (
        <>
          {r.alegra&&<div className="cw-actions"><a href="#alegra">Histórico de Alegra</a></div>}
          <Card title="Facturas con saldo validado"><List items={d.bills.filter(x=>x.remaining>0)} render={billRow}/></Card>
          <Card title="Facturas de pedidos compartidos">
            <List items={d.orders.filter((x) => x.invoice)} render={orderRow} />
          </Card>
          {r.alegra ? (
            <History d={d} revision={rev} show={show} go={go} />
          ) : (
            <p>Tu perfil no tiene acceso a las facturas de Alegra.</p>
          )}
        </>
      )}
      {page.tab === "cartera" && (
        <>
          <Card
            title="Saldos verificados"
            sub="Incluye las facturas vinculadas y las registradas desde pedidos. Cada abono debe corresponder a un ingreso contabilizado de Caja."
          >
            <Search q={q} set={Q} hint="Factura o cliente" />
            <List
              items={d.bills.filter((x) =>
                match(q, x.number, person(x.customer)),
              )}
              render={billRow}
            />
          </Card>
          {r.alegra && (
            <History d={d} revision={rev} pending show={show} go={go} />
          )}
        </>
      )}
      {dialog && (
        <Modal
          wide
          title={
            dialog.kind === "create"
              ? dialog.stage === "quote"
                ? "Cotizar fabricación"
                : "＋ Nueva OP"
              : dialog.kind === "action"
                ? verbs[dialog.action]
                : (
                    {
                      new: "Crear cliente",
                      link: "Verificar factura y saldo",
                      apply: "Aplicar ingreso de Caja",
                      map: "Validar equivalencia",
                    } as const
                  )[dialog.kind]
          }
          onClose={() => {
            if (!busy) D(undefined);
          }}
        >
          <div className="cw">
            <fieldset disabled={busy}>
              {dialog.kind === "create" ? (
                <Composer initialChannel={current} d={d} initial={dialog} send={send} />
              ) : (
                <Operation d={d} dialog={dialog} send={send} />
              )}
            </fieldset>
            {error && <p role="alert">{error}</p>}
            {busy && <p role="status">Guardando en la empresa…</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}
function Activity({
  p,
  d,
  revision,
  orderRow,
  billRow,
  show,
}: {
  p: Person;
  d: Desk;
  revision: number;
  orderRow: (x: Order) => ReactNode;
  billRow: (x: Bill) => ReactNode;
  show: (g: Dialog) => void;
}) {
  const [q, Q] = useState(""),
    [docs, F] = useState<Invoice[]>(),
    [err, E] = useState(""),
    [cash, C] = useState<HistoricalCashSnapshot>(),
    [loading, L] = useState(false),
    [cashErr, CE] = useState("");
  useEffect(() => {
    if (!d.rights.alegra) return;
    let live = true;
    E("");
    F(undefined);
    rpc<{ rows: Invoice[] }>("history", { customer: p.key })
      .then((x) => {
        if (live) F(x.rows);
      })
      .catch((e) => {
        if (live) E(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [d.rights.alegra, p.key, revision]);
  const entries: { date: string; term: string; row: ReactNode }[] = [];
  for (const x of d.orders.filter((x) => x.customer === p.key))
    entries.push({
      date: new Date(x.created).toLocaleDateString("sv-SE", {
        timeZone: "America/Bogota",
      }),
      term:
        "pedido cotización V-" +
        x.seq +
        " " +
        (x.channel?x.channel+" · ":"")+labels[x.stage] +
        " " +
        x.lines.map((l) => l.name + " " + l.code).join(" "),
      row: orderRow(x),
    });
  for (const x of d.bills.filter((x) => x.customer === p.key))
    entries.push({
      date: x.issued,
      term: "factura " + x.number,
      row: billRow(x),
    });
  if (d.rights.alegra)
    for (const x of docs || [])
      if (!x.linked)
        entries.push({
          date: x.issued_on,
          term: "factura " + x.number,
          row: (
            <Row
              key={"candidate" + x.id}
              title={
                "Factura " +
                (x.number || "sin número") +
                " · Coincide el nombre"
              }
              sub={
                x.issued_on +
                " · " +
                x.status +
                " · Total " +
                money(x.total) +
                " · Saldo de origen " +
                money(x.balance)
              }
            >
              {d.rights.cash &&
                d.rights.approve &&
                !["Anulada", "Borrador"].includes(x.status) && (
                  <button
                    onClick={() =>
                      show({ kind: "link", bill: x, customer: p.key })
                    }
                  >
                    Verificar y vincular
                  </button>
                )}
            </Row>
          ),
        });
  const matches =
    d.rights.cash && cash
      ? cash.rows.filter((r) => norm(p.name) && norm(r[5]) === norm(p.name))
      : [];
  for (const r of matches)
    entries.push({
      date: r[1],
      term: "caja " + r[2] + " " + r[6] + " " + r[7],
      row: (
        <Row
          key={"cash" + r[8] + r[9]}
          title={
            "Caja · " +
            r[3] +
            " · " +
            (r[4] == null ? "Sin importe" : money(r[4])) +
            " · Coincide el nombre"
          }
          sub={
            r[1] +
            " · " +
            r[2] +
            " · " +
            r[6] +
            " · " +
            r[7] +
            " · " +
            cash?.names[r[8]] +
            " · " +
            r[9]
          }
        />
      ),
    });
  return (
    <Card
      title="Actividad del cliente"
      sub={
        "Pedidos, facturas y saldos revisados por fecha. Las coincidencias por nombre requieren verificación y no cambian la cartera." +
        (d.rights.alegra ? " Facturas de Alegra hasta " + d.cut + "." : "")
      }
    >
      {d.rights.cash &&
        (!cash ? (
          <>
            <button
              disabled={loading}
              onClick={async () => {
                L(true);
                CE("");
                try {
                  C(await loadCompanyCash());
                } catch (e) {
                  CE(errorText(e));
                } finally {
                  L(false);
                }
              }}
            >
              {loading
                ? "Consultando Caja…"
                : "Buscar también en los libros de Caja de 2026"}
            </button>
            {cashErr && <p role="alert">{cashErr}</p>}
          </>
        ) : (
          <p>
            {matches.length} coincidencias por nombre en Caja de enero a
            noviembre. Ventas / Nequi de noviembre está pendiente.
          </p>
        ))}
      <Search
        q={q}
        set={Q}
        hint="Buscar por fecha, producto, pedido o factura"
      />
      {d.rights.alegra && !docs && (
        <p role="status">{err || "Consultando facturas…"}</p>
      )}
      <List
        items={entries
          .filter((x) => match(q, x.date, x.term))
          .sort((a, b) => (b.date || "").localeCompare(a.date || ""))}
        render={(x) => x.row}
      />
    </Card>
  );
}
function History({
  d,
  revision,
  customer,
  pending,
  show,
  go,
}: {
  d: Desk;
  revision: number;
  customer?: string;
  pending?: boolean;
  show: (v: Dialog) => void;
  go: (t: string, id: string) => void;
}) {
  const [q, Q] = useState(""),
    [offset, O] = useState(0),
    [data, S] = useState<{ total: number; rows: Invoice[] }>(),
    [err, E] = useState("");
  useEffect(() => {
    let live = true;
    S(undefined);
    E("");
    const timer = setTimeout(() => {
      rpc<{ total: number; rows: Invoice[] }>("history", {
        q,
        offset,
        customer,
        open: pending,
      })
        .then((v) => {
          if (live) S(v);
        })
        .catch((e) => {
          if (live) E(errorText(e));
        });
    }, 210);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, offset, customer, pending, revision]);
  return (
    <Card
      title={
        pending
          ? "Saldos por revisar"
          : customer
            ? "Facturas anteriores"
            : "Facturas de Alegra"
      }
      sub={
        "Corte " +
        d.cut +
        ". " +
        (customer
          ? "Se incluyen vínculos confirmados y posibles coincidencias por nombre. "
          : "") +
        "El saldo de origen puede haber cambiado."
      }
    >
      <Search
        q={q}
        set={(s) => {
          Q(s);
          O(0);
        }}
        hint="Número de factura o cliente"
      />
      {!data ? (
        <p>{err || "Buscando facturas…"}</p>
      ) : (
        <>
          <small>
            {count(data.total)} resultados · {data.total ? offset + 1 : 0} a{" "}
            {Math.min(offset + 30, data.total)}
          </small>
          {data.rows.map((x) => (
            <Row
              key={x.id}
              title={(x.number || "Sin número") + " · " + x.customer}
              sub={
                <>
                  {x.issued_on} · {x.status} · Total {money(x.total)} · Saldo de
                  origen {money(x.balance)} ·{" "}
                  {x.linked
                    ? "Vínculo revisado"
                    : customer
                      ? "Coincidencia por confirmar"
                      : "Sin vincular"}
                </>
              }
            >
              {x.owner && (
                <button onClick={() => go("clientes", x.owner!)}>
                  Ver cliente
                </button>
              )}
              {!x.linked &&
                d.rights.cash &&
                d.rights.approve &&
                !["Anulada", "Borrador"].includes(x.status) && (
                  <button
                    onClick={() => show({ kind: "link", bill: x, customer })}
                  >
                    Verificar y vincular
                  </button>
                )}
            </Row>
          ))}
          <div className="cw-actions">
            <button disabled={!offset} onClick={() => O(offset - 30)}>
              Anterior
            </button>
            <button
              disabled={offset + 30 >= data.total}
              onClick={() => O(offset + 30)}
            >
              Siguiente
            </button>
          </div>
        </>
      )}
    </Card>
  );
}
function Picker<T extends { key: string; name: string }>({
  items,
  label,
  detail,
  select,
}: {
  items: T[];
  label: string;
  detail: (x: T) => string;
  select: (x: T) => void;
}) {
  const [q, Q] = useState("");
  const filtered = items.filter((x) => match(q, x.name, detail(x)));
  return (
    <div className="cw-picker">
      <strong>{label}</strong>
      <Search q={q} set={Q} hint={"Buscar " + label.toLowerCase()} />
      <div>
        {filtered.slice(0, 60).map((x) => (
          <button
            key={x.key}
            type="button"
            onClick={() => {
              select(x);
              Q("");
            }}
          >
            {x.name}
            <small>{detail(x)}</small>
          </button>
        ))}
        {!filtered.length && (
          <p>Sin coincidencias. Revisa la búsqueda o tus permisos.</p>
        )}
        {filtered.length > 60 && (
          <small>
            Mostrando 60 de {filtered.length}. Escribe para filtrar.
          </small>
        )}
      </div>
    </div>
  );
}
const customerDetail = (x: Person) =>
  [x.doc, x.city, x.phone, x.origin, x.status].filter(Boolean).join(" · ");
const productDetail = (x: Product) =>
  [
    x.code,
    x.unit,
    x.origin,
    x.physical,
    x.price != null ? money(x.price) + " de referencia" : "",
  ]
    .filter(Boolean)
    .join(" · ");
function Check({ children }: { children: ReactNode }) {
  return (
    <label className="cw-check">
      <input type="checkbox" name="verified" required />
      {children}
    </label>
  );
}
function Composer({
  initialChannel,
  d,
  initial,
  send,
}: {
  d: Desk;
  initialChannel:string;
  initial: Extract<Dialog, { kind: "create" }>;
  send: Send;
}) {
  const [channel,Channel]=useState(initial.product?.kind==='maquinaria_activos'?'Existentes':initial.product?.kind==='materia_prima'?'Recmetales':initialChannel);
  const make=channel==='Fabricación';
  const [customer, C] = useState(initial.customer),
    [lines, L] = useState<{ p: Product; qty: string; price: string }[]>(
      initial.product
        ? [
            {
              p: initial.product,
              qty: "1",
              price: initial.product.price?.toString() || "",
            },
          ]
        : [],
    );
  const person = d.customers.find((c) => c.key === customer);
  const otherCards = person ? relatedCards(d.customers, person) : [];
  const official = (p: Product) =>
    d.prices.find(
      (t) =>
        norm(t.lista) === norm(person?.tariff || "general") &&
        t.codigo.toUpperCase() === (p.physical || p.code).toUpperCase() &&
        (!p.factor || p.factor === 1),
    );
  const update = (key: string, patch: { price?: string; qty?: string }) =>
    L(lines.map((l) => (l.p.key === key ? { ...l, ...patch } : l)));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        send("create", {
          customer,
          stage: initial.stage,channel,
          verified: true,
          note: new FormData(e.currentTarget).get("note"),
          lines: make?[{spec:new FormData(e.currentTarget).get("spec"),qty:1,price:new FormData(e.currentTarget).get("makePrice")}]:lines.map((l) => ({
            key: l.p.key,
            qty: l.qty,
            price: l.price,
          })),
        });
      }}
    >
      <label>Canal de venta<select value={channel} disabled={initial.stage==='quote'} onChange={e=>{Channel(e.target.value);L([])}}>{[...tf,...Object.values(d.sellers),'Recmetales','Fabricación','Existentes'].map(c=><option key={c}>{c}</option>)}</select></label><p>{stockTitle(channel)}</p>
      {person ? (
        <Row
          title={person.name}
          sub={
            customerDetail(person) +
            " · " +
            (person.tariff || "Sin lista asignada")
          }
        >
          <button type="button" onClick={() => C(undefined)}>
            Cambiar cliente
          </button>
        </Row>
      ) : (
        <Picker
          items={d.customers.filter((c) => canOrder(c.status))}
          label="Cliente por nombre o documento"
          detail={customerDetail}
          select={(p) => C(p.key)}
        />
      )}
      {otherCards.length > 0 && (
        <details>
          <summary>
            Hay otras fichas con este documento. Comprueba dónde registrar la
            venta.
          </summary>
          {otherCards.map((c) => (
            <Row key={c.key} title={c.name} sub={customerDetail(c)}>
              {canOrder(c.status) && (
                <button type="button" onClick={() => C(c.key)}>
                  Usar ficha de {c.origin}
                </button>
              )}
            </Row>
          ))}
          <p>
            Si cambias de ficha, verifica de nuevo la tarifa de las líneas que
            ya agregaste.
          </p>
        </details>
      )}
      {lines.map(({ p, qty, price }) => (
        <section key={p.key} className="cw-line">
          <b>
            {p.name} · {p.code}
          </b>
          {p.key.startsWith("i:asset:")?<p>Activo del catálogo · Falta verificar el conteo físico antes de reservar.</p>:<StockInfo p={p} />}
          {official(p) && (
            <p>
              Lista {official(p)!.lista} vigente desde {official(p)!.vigente} ·{" "}
              {money(+official(p)!.precio)}
            </p>
          )}
          <div className="cw-grid">
            <label>
              Cantidad · {p.unit}
              <input
                type="number"
                min="0.0001"
                step="0.0001"
                required
                value={qty}
                onChange={(e) => update(p.key, { qty: e.target.value })}
              />
            </label>
            <label>
              Precio acordado por {p.unit} en COP
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                value={price}
                onChange={(e) => update(p.key, { price: e.target.value })}
              />
            </label>
          </div>
          <div className="cw-actions">
            <strong>{money(+qty * +price)}</strong>
            <button
              type="button"
              onClick={() => L(lines.filter((l) => l.p.key !== p.key))}
            >
              Quitar
            </button>
          </div>
        </section>
      ))}
      {make?<><label>Máquina y especificaciones<input name="spec" minLength={2} maxLength={300} required/></label><label>Valor acordado COP<input name="makePrice" type="number" required min="1"/></label></>:<Picker
        label="Producto por nombre o código"
        items={d.products.filter((p) => p.kind===source(channel)&&!lines.some((l) => l.p.key === p.key))}
        detail={productDetail}
        select={(p) =>
          L([
            ...lines,
            {
              p,
              qty: "1",
              price: official(p)?.precio || p.price?.toString() || "",
            },
          ])
        }
      />}
      <label>
        Observaciones o referencia del pedido del cliente
        <input name="note" maxLength={500} />
      </label>
      {!make&&<h2>
        Total{" "}
        {money(
          lines.reduce((s, l) => s + Math.round(+l.price * +l.qty * 100), 0) /
            100,
        )}
      </h2>}
      <Check
        key={JSON.stringify([
          customer,
          lines.map((l) => [l.p.key, l.qty, l.price]),
        ])}
      >
        Verifiqué el cliente, la presentación y el precio acordado de cada
        línea. Los valores documentados son referencias.
      </Check>
      <p>
        Se guardará para el equipo. La reserva y el despacho se confirman por
        separado.
      </p>
      <button
        className="primary"
        disabled={!person || !canOrder(person.status) || (!make&&(!lines.length||lines.some(l=>l.p.kind!==source(channel))))}
      >
        Guardar {initial.stage === "quote" ? "cotización" : "OP"}
      </button>
    </form>
  );
}
const verbs: Record<string, string> = {
  confirm: "Convertir en pedido",
  cancel: "Anular",
  reserve: "Reservar en bodega",
  release: "Liberar reserva",
  ship: "Confirmar despacho",
  invoice: "Vincular factura emitida",
};
function actions(o: Order, d: Desk) {
  const r = d.rights;
  switch (o.stage) {
    case "quote":
      return r.write ? ["confirm", "cancel"] : [];
    case "order":
      if(o.channel==="Fabricación")return [...(r.approve?["ship"]:[]),...(r.write?["cancel"]:[])];
      return [...(r.stock ? ["reserve"] : []), ...(r.write ? ["cancel"] : [])];
    case "reserved":
      return r.stock ? ["ship", "release"] : [];
    case "dispatched":
      return r.approve ? ["invoice"] : [];
    default:
      return [];
  }
}
function Operation({
  d,
  dialog: g,
  send,
}: {
  d: Desk;
  dialog: Exclude<Dialog, { kind: "create" }>;
  send: Send;
}) {
  const [customer, C] = useState(g.kind === "link" ? g.customer : undefined),
    [sku, S] = useState<Product>(),
    [warehouse, W] = useState("");
  const person = d.customers.find((x) => x.key === customer);
  const o = g.kind === "action" ? g.o : undefined;
  const products =
    o?.lines.map((l) => d.products.find((p) => p.key === l.key)) || [];
  const warehouses =
    products[0]?.stock
      ?.map((b) => b.warehouse)
      .filter((w) =>
        products.every((p) => p?.stock?.some((b) => b.warehouse === w)),
      ) || [];
  const revisions = Object.fromEntries(
    products.map((p) => [
      p?.physical || "",
      p?.stock?.find((b) => b.warehouse === warehouse)?.revision,
    ]),
  );
  const proof = (
    <label>
      Soporte o referencia verificable
      <input
        name="proof"
        required
        minLength={8}
        maxLength={400}
        placeholder="Documento, ubicación y motivo de la validación"
      />
    </label>
  );
  const date = (
    <label>
      Fecha en Colombia
      <input
        name="date"
        type="date"
        max={todayBogota()}
        defaultValue={todayBogota()}
        required
      />
    </label>
  );
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const values = { ...Object.fromEntries(f), verified: f.has("verified") };
    if (g.kind === "new") send("customer", values);
    if (g.kind === "link")
      send("link", { ...values, customer, bill: g.bill.id });
    if (g.kind === "apply") send("apply", { ...values, bill: g.bill.id });
    if (g.kind === "map")
      send("map", { ...values, key: g.product.key, code: sku?.code });
    if (g.kind === "action")
      send(g.action, { ...values, id: g.o.id, warehouse, revisions });
  };
  return (
    <form onSubmit={submit}>
      {g.kind === "new" && (
        <>
          <label>
            Nombre o razón social
            <input name="name" required maxLength={200} />
          </label>
          <label>
            Documento
            <input name="doc" required maxLength={50} />
          </label>
          <label>
            Teléfono
            <input name="phone" maxLength={80} />
          </label>
        </>
      )}
      {g.kind === "map" && (
        <>
          <p>
            {g.product.name} · {g.product.unit} · Código {g.product.code}
          </p>
          <Picker
            label="Referencia física"
            items={d.products.filter((x) => x.origin === "Inventario central")}
            detail={productDetail}
            select={S}
          />
          {sku && (
            <>
              <b>
                {sku.code} · {sku.name}
              </b>
              <label>
                Cuántas unidades de bodega ({sku.unit}) equivale a una unidad
                comercial ({g.product.unit})
                <input
                  name="factor"
                  type="number"
                  min="0.000001"
                  step="any"
                  required
                />
              </label>
            </>
          )}
          {proof}
          <Check>
            Comprobé la unidad y la conversión. La equivalencia quedará aprobada
            en Inventario central.
          </Check>
        </>
      )}
      {g.kind === "link" && (
        <>
          <p>
            {g.bill.customer} · {g.bill.number} · Total {money(g.bill.total)} ·
            Saldo de origen {money(g.bill.balance)} al {d.cut}
          </p>
          {person ? (
            <Row title={person.name} sub={customerDetail(person)}>
              <button type="button" onClick={() => C(undefined)}>
                Cambiar
              </button>
            </Row>
          ) : (
            <Picker
              label="Titular de la factura"
              items={d.customers}
              detail={customerDetail}
              select={(p) => C(p.key)}
            />
          )}
          <label>
            Saldo pendiente verificado al cierre del día, en COP
            <input
              type="number"
              min="0"
              max={g.bill.total}
              step="0.01"
              required
              name="balance"
            />
          </label>
          {date}
          {proof}
          <Check>
            Verifiqué identidad, abonos y saldo a esa fecha. Quedará como
            apertura de cartera sin crear un ingreso en Caja.
          </Check>
        </>
      )}
      {g.kind === "apply" && (
        <>
          <p>
            {g.bill.number} · Pendiente {money(g.bill.remaining)} · Corte{" "}
            {g.bill.as_of}
          </p>
          <label>
            Ingreso contabilizado con soporte
            <select name="receipt" required defaultValue="">
              <option value="">Selecciona el ingreso</option>
              {d.receipts
                ?.filter((x) => x.amount > 0)
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.ref} · {x.date} · {x.party} · {money(x.amount)}
                  </option>
                ))}
            </select>
          </label>
          {!d.receipts?.some((x) => x.amount > 0) && (
            <p>
              Sin ingresos aplicables visibles. Comprueba el registro con
              soporte en el libro institucional de Caja, los permisos de sede y
              el segundo factor. Un comprobante aislado no cambia el saldo.
            </p>
          )}
          <label>
            Importe por aplicar en COP
            <input
              name="amount"
              type="number"
              required
              min="0.01"
              max={g.bill.remaining}
              step="0.01"
            />
          </label>
          <Check>
            Comprobé el titular, la cuenta y el soporte. El ingreso no está
            incluido en el saldo de apertura.
          </Check>
        </>
      )}
      {g.kind === "action" && (
        <>
          <p>
            {serial(g.o)} · {g.o.customer_name} · {money(g.o.total)}
          </p>
          {g.o.lines.map((l, i) => (
            <div className="cw-line" key={l.key}>
              <b>
                {l.name} · {l.qty} {l.unit}
              </b>
              {products[i] && <StockInfo p={products[i]!} />}
            </div>
          ))}
          {g.action === "reserve" && (
            <>
              <label>
                Bodega de la entrega completa
                <select
                  required
                  value={warehouse}
                  onChange={(e) => W(e.target.value)}
                >
                  <option value="">Elige la ubicación</option>
                  {warehouses.map((w) => (
                    <option key={w}>{w}</option>
                  ))}
                </select>
              </label>
              {!warehouses.length && (
                <p role="alert">
                  Las líneas necesitan equivalencias verificadas y un conteo en
                  la misma bodega. Revisa Productos e Inventario central.
                </p>
              )}
            </>
          )}
          {["reserve", "ship", "release"].includes(g.action) && (
            <>
              {proof}
              <Check>
                {g.o.channel==="Fabricación"?"Verifiqué la entrega de la máquina fabricada sobre pedido.":<>Verifiqué ubicación, presentación, cantidades y soporte.
                Identifiqué los rollos o cortes cuando corresponde y descarté
                duplicar el mismo material en otra presentación. Esta acción
                actualizará Inventario central.</>}
              </Check>
            </>
          )}
          {g.action === "invoice" && (
            <>
              <p>
                Vincula una factura ya emitida por el total exacto del pedido.
                Se abrirá su saldo en cartera. No se emite factura electrónica
                ni se registra un cobro.
              </p>
              <label>
                Número de factura
                <input required name="number" defaultValue={g.o.serial||""} readOnly={!!g.o.serial} maxLength={80} />
              </label>
              {date}
              {proof}
              <Check>Verifiqué el número, la fecha y el total pendiente.</Check>
            </>
          )}
          {["confirm", "cancel"].includes(g.action) && (
            <Check>Confirmo esta decisión para el equipo.</Check>
          )}
        </>
      )}
      <button
        className="primary"
        disabled={(g.kind === "map" && !sku) || (g.kind === "link" && !person)}
      >
        {g.kind === "action" ? verbs[g.action] : "Guardar en la empresa"}
      </button>
    </form>
  );
}

