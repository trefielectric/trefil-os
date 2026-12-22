"use client";
import { useState, useEffect } from "react";
import { orderLines, ref, type Row } from "@/lib/plant-forms";
import { getSupabaseClient } from "@/lib/supabase/client";
type R = Record<string, any>;
const fmt = (n: number) =>
  n.toLocaleString("es-CO", { maximumFractionDigits: 4 });
const today = () =>
  new Date().toLocaleDateString("sv-SE", { timeZone: "America/Bogota" });
export const groups = [
  [
    "Producción en curso",
    "curso",
    "entrega",
    "traslado",
    "carreta",
    "pedido_corte",
    "corte",
    "conteo",
    "caso",
  ],
  ["Histórico de producción", "historico", "informes", "cierre"],
  ["Rótulos", "rotulo", "lote"],
  ["Órdenes de Trabajo (OT)", "ot"],
  ["Devoluciones y garantías", "garantia"],
  ["Productos", "ficha"],
  ["Análisis de productos", "costo", "precio"],
  ["Compra de material", "compras", "recuperacion", "servicio"],
];
async function rpc(p: R) {
  const client = getSupabaseClient();
  if (!client) throw Error("Sesión no disponible");
  const { data, error } = await client.rpc("trefil_mill", { p });
  if (error)
    throw Error(
      error.code === "23505"
        ? "Registro duplicado. Verifica factura, viaje o soporte de pesaje."
        : error.message,
    );
  return data as any;
}
export function Photo({ id, write }: { id: string; write: boolean }) {
  const [src, S] = useState(""),
    [msg, M] = useState("");
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && !src)
          rpc({ kind: "imagen", parent: id })
            .then((x) => S(x || ""))
            .catch((e) => M(e.message));
      }}
    >
      <summary>Fotografía del producto</summary>
      {src && <img width="210" alt="Referencia" src={src} />}
      {write && (
        <input
          type="file"
          accept="image/*"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            try {
              const b = await createImageBitmap(f),
                c = document.createElement("canvas"),
                s = Math.min(1, 640 / Math.max(b.width, b.height));
              c.width = b.width * s;
              c.height = b.height * s;
              c.getContext("2d")!.drawImage(b, 0, 0, c.width, c.height);
              const foto = c.toDataURL("image/jpeg", 0.7);
              await rpc({
                id: crypto.randomUUID(),
                kind: "foto",
                parent: id,
                foto,
              });
              S(foto);
              M("Foto guardada");
            } catch {
              M(
                "No se pudo guardar la imagen. Revisa formato, tamaño y permisos.",
              );
            }
          }}
        />
      )}{" "}
      {msg}
    </details>
  );
}
export function Goals({ i, fichas }: { i: number; fichas: Row[] }) {
  const [id, set] = useState("");
  const d = fichas.find((f) => f.id === id)?.data || {},
    u = String(d.unidad || d.presentacion || "unidades");
  return (
    <>
      <label>
        Ficha
        <select
          required
          name={"_ficha" + i}
          value={id}
          onChange={(e) => set(e.target.value)}
        >
          <option value="">Selecciona</option>
          {fichas.map((f) => (
            <option key={f.id} value={f.id}>
              {f.title} · {String(f.data.codigo)}
            </option>
          ))}
        </select>
      </label>
      {id && d.origen !== "Comprado terminado" && (
        <>
          <label>
            Conductor
            <select name={"_metal" + i} required defaultValue="">
              <option value="">Selecciona</option>
              <option>Cobre</option>
              <option>Aluminio</option>
            </select>
          </label>
          <label>
            Metal previsto (kg)
            <input
              name={"_kg" + i}
              type="number"
              min=".000001"
              step="any"
              required
            />
          </label>
        </>
      )}
      <label>
        Meta en {u}
        <input
          type="number"
          min=".000001"
          step="any"
          name={"_cantidad" + i}
          required
        />
      </label>
      {/encauchetado|7 hilos/i.test(String(d.familia)) &&
        /^(m$|metro|mt)/i.test(u) &&
        [100, 50].map((m) => (
          <label key={m}>
            Rollos de {m} m incluidos
            <input name={"_r" + m + i} type="number" min="0" />
          </label>
        ))}
    </>
  );
}
export function Progress({
  rows,
  closed,
  go,
}: {
  rows: Row[];
  closed: boolean;
  go: (k: string) => void;
}) {
  const [q, Q] = useState(""),
    [month, D] = useState("");
  const orders = rows.filter(
    (o) => o.kind === "ot" && (o.state === "cerrado") === closed,
  );
  return (
    <div className="mill">
      <div className="plant-fields">
        <label>
          Buscar OT o producto
          <input value={q} onChange={(e) => Q(e.target.value)} />
        </label>
        <label>
          Mes objetivo
          <input
            type="month"
            value={month}
            onChange={(e) => D(e.target.value)}
          />
        </label>
      </div>
      {!orders.length && (
        <p>
          {closed ? "Aún no hay órdenes cerradas." : "No hay órdenes abiertas."}
        </p>
      )}
      {orders.map((o) => (
        <section key={o.id}>
          <h3>
            {ref(o)} · {o.title} · {o.state}
          </h3>
          {orderLines(o).map((l: R) => {
            const d = l.fichaTecnica || {},
              title = rows.find((f) => f.id === l.ficha)?.title || d.codigo;
            if (
              ![title, d.codigo, ref(o), o.title]
                .join(" ")
                .toLowerCase()
                .includes(q.toLowerCase()) ||
              !l.fecha.startsWith(month)
            )
              return null;
            const children = rows.filter(
                (r) => r.parent === o.id && r.data.ficha === l.ficha,
              ),
              ent = children.filter((r) => r.kind === "entrega"),
              sum = (ok: boolean) =>
                ent.reduce(
                  (a, b) =>
                    a +
                    (!ok || b.state === "aceptado"
                      ? Number(b.data.cantidad)
                      : 0),
                  0,
                ),
              pct = (sum(true) * 100) / +l.cantidad;
            return (
              <section key={l.ficha}>
                <b>
                  {title} · {d.codigo}
                </b>
                <p>
                  {l.fecha} · {l.responsable} · {l.prioridad} ·{" "}
                  {l.verificado ? "Verificado" : "Por verificar"}
                </p>
                {l.kg && (
                  <p>
                    {l.metal} · {l.kg} kg{" "}
                    {l.r100 && " · " + l.r100 + " × 100 m"}{" "}
                    {l.r50 && " · " + l.r50 + " × 50 m"}
                  </p>
                )}
                <progress value={pct} max="100" /> <strong>{fmt(pct)} %</strong>
                <p>
                  Meta {l.cantidad} {d.unidad} · Entregado {fmt(sum(false))} ·
                  Recibido {fmt(sum(true))} · Pendiente de recepción{" "}
                  {fmt(+l.cantidad - sum(true))}
                </p>
                <details>
                  <summary>Ruta y rótulos</summary>
                  <pre>{d.ruta}</pre>
                  {children
                    .filter((c) => c.kind === "rotulo")
                    .map((c) => (
                      <p key={c.id}>
                        {ref(c)} · {c.title} · {c.state}
                      </p>
                    ))}
                </details>
                {closed && (
                  <p>
                    {String((o.data.cierre as R)?.faltantes?.[l.ficha] || "")}
                  </p>
                )}
              </section>
            );
          })}
        </section>
      ))}
      {["ot", "rotulo", "entrega"].map((k, i) => (
        <button key={k} onClick={() => go(k)}>
          {["Ver órdenes", "Rótulos", "Entregas a Bodega"][i]}
        </button>
      ))}
    </div>
  );
}

function field(
  name: string,
  title: string,
  type = "text",
  value = "",
  required = true,
) {
  return (
    <label>
      {title}
      <input
        name={name}
        type={type}
        required={required}
        defaultValue={value}
        min={type === "number" ? 0 : undefined}
        step={type === "number" ? "any" : undefined}
      />
    </label>
  );
}
const num = (k: string, t: string, v = "") => field(k, t, "number", v);
const invName = (s: string) => s.replaceAll("_", " ");
function Destination({ cat, i }: { cat: R[]; i: number }) {
  const [inv, I] = useState(""),
    [wh, W] = useState("");
  return (
    <fieldset>
      <legend>Material {i + 1}</legend>
      <div className="plant-fields">
        <label>
          Inventario de destino
          <select
            value={inv}
            required
            name="inv"
            onChange={(e) => {
              I(e.target.value);
              W("");
            }}
          >
            <option value="">Selecciona inventario</option>
            {Array.from(new Set(cat.map((r) => r.inv))).map((v) => (
              <option key={v} value={v}>
                {invName(v)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Bodega
          <select
            name="wh"
            required
            value={wh}
            onChange={(e) => W(e.target.value)}
          >
            <option value="">Bodega de ingreso</option>
            {cat
              .filter(
                (r, j) =>
                  r.inv === inv &&
                  cat.findIndex((t) => t.wh === r.wh && t.inv === inv) === j,
              )
              .map((r) => (
                <option key={r.wh} value={r.wh}>
                  {r.bodega}
                </option>
              ))}
          </select>
        </label>
        <label>
          Referencia en kg
          <select required name="item" key={inv + wh}>
            <option value="">Selecciona referencia</option>
            {cat
              .filter((c) => c.inv === inv && c.wh === wh)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.ref}
                </option>
              ))}
          </select>
        </label>
        <label>
          Metal
          <select name="metal">
            <option>Cobre</option>
            <option>Aluminio</option>
          </select>
        </label>
        {field("calibre", "Calibre de entrada")}
        {field(
          "nota",
          "Construcción, aislamiento, OT u observación",
          "text",
          "",
          false,
        )}
        {num("bruto", "Bruto (kg)")}
        {num("tara", "Tara (kg)", "0")}
        {num("precio", "Precio base COP/kg")}
        {num("gastos", "Gastos de esta línea (COP)", "0")}
      </div>
    </fieldset>
  );
}
function totals(l: R, events: R[], kind: string) {
  const rows = events.filter((e) => e.kind === kind).map((e) => e.payload);
  const sum = (k: string) => rows.reduce((a, b) => a + Number(b[k]), 0);
  const peso = sum("peso"),
    factor = kind === "muestra" && peso ? l.kg / peso : 1,
    guaya = sum("guaya") * factor,
    kg = peso * factor;
  const parts: R[] = rows.flatMap((r) => r.partes),
    other = parts.reduce((a, b) => a + b.kg * b.valor, 0) * factor;
  const net = kg * (+l.precio + l.gastos / l.kg) - other;
  return { peso, kg, guaya, other, net, parts, factor, rows };
}
function Detail({
  l,
  ev,
  cat,
  save,
  busy,
  write,
}: {
  l: R;
  ev: R[];
  cat: R[];
  save: (p: R) => Promise<boolean>;
  busy: boolean;
  write: boolean;
}) {
  const [lot, L] = useState<R>(),
    [count, C] = useState(0),
    [msg, M] = useState(""),
    [target, T] = useState("");
  const real = totals(l, ev, "pelada"),
    proj = totals(l, ev, "muestra");
  return (
    <section>
      <h3>
        {l.lp.serial} · {l.metal} · {l.calibre} · {fmt(l.kg)} kg
      </h3>
      <p>
        {invName(l.inv)} / {cat.find((c) => c.id === l.item)?.ref} · {l.nota}
      </p>
      <p>
        Bruto {l.bruto} − tara {l.tara} kg · $ {fmt(+l.precio)}/kg + ${" "}
        {fmt(+l.gastos)} en gastos · Por procesar {fmt(l.kg - real.peso)} kg
      </p>
      <button
        onClick={async () => {
          try {
            const a = await rpc({
              kind: "lote",
              wh: l.wh,
              inv: l.inv,
              serial: l.lp.serial,
            });
            L(a.find((r: R) => r.id === l.lp.id));
            M("");
          } catch (e) {
            M(String(e));
          }
        }}
      >
        Consultar lote en Inventarios
      </button>
      {msg}
      {lot && (
        <section>
          <b>
            {lot.serial} · {lot.documented_code} · {lot.item_reference}{" "}
            {lot.variant}
          </b>
          <p>
            {lot.warehouse_name} · {lot.received_on} · Compra{" "}
            {lot.source_reference}
          </p>
          Inicial {lot.original_quantity} {lot.presentation_unit} · Actual{" "}
          {lot.current_quantity} {lot.presentation_unit} · ${" "}
          {fmt(+lot.unit_cost)}/kg
        </section>
      )}
      {[proj, real].map((r, i) => (
        <details key={i} open={!!r.peso}>
          <summary>
            {i ? "Pelada real" : "Proyección por muestras"} ·{" "}
            {r.peso
              ? fmt(r.guaya) +
                " kg de guaya · " +
                (r.guaya
                  ? "$ " + fmt(r.net / r.guaya) + "/kg"
                  : "Sin rendimiento")
              : "Sin pesajes"}
          </summary>
          {r.peso > 0 && (
            <>
              <p>
                Base {fmt(r.kg)} kg · Rendimiento {fmt((100 * r.guaya) / r.kg)}{" "}
                % · Adicionales $ {fmt(r.other)} · Costo neto $ {fmt(r.net)}
              </p>
              {r.parts.map((b, j) => (
                <p key={j}>
                  {b.nombre} · {fmt(b.kg * r.factor)} kg × $ {fmt(+b.valor)} = ${" "}
                  {fmt(b.kg * b.valor * r.factor)}
                </p>
              ))}
              {r.rows.map((b: R, j: number) => (
                <p key={j}>
                  {b.fecha} · {b.soporte} · {b.peso} kg → {b.guaya} kg de guaya
                  · {b.motivo}
                </p>
              ))}
            </>
          )}
        </details>
      ))}
      {!!proj.peso && !!real.peso && (
        <p>
          Diferencia de guaya sobre lo procesado{" "}
          {fmt(real.guaya - (real.peso * proj.guaya) / l.kg)} kg
        </p>
      )}
      {!!proj.peso && (
        <label>
          Objetivo COP/kg de guaya
          <input
            type="number"
            min="0"
            value={target}
            onChange={(e) => T(e.target.value)}
          />
          {target &&
            "Precio máximo de compra por kg $ " +
              fmt((proj.guaya * Number(target) + proj.other - l.gastos) / l.kg)}
        </label>
      )}
      {write && (
        <details>
          <summary>Agregar muestra o pelada</summary>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const f = e.currentTarget,
                d = new FormData(f),
                v = Object.fromEntries(d),
                scale = v.unidad === "g" ? 1000 : 1,
                kg = (a: unknown) => +(Number(a) / scale).toFixed(6);
              if (
                await save({
                  ...v,
                  parent: l.parent,
                  indice: l.indice,
                  peso: kg(v.peso),
                  guaya: kg(v.guaya),
                  partes: Array.from({ length: count }, (_, j) => ({
                    nombre: d.getAll("nombre")[j],
                    kg: kg(d.getAll("kg")[j]),
                    valor: d.getAll("valor")[j],
                  })),
                })
              ) {
                f.reset();
                C(0);
              }
            }}
          >
            <div className="plant-fields">
              <label>
                Registro
                <select name="kind">
                  <option value="muestra">Muestra</option>
                  <option value="pelada">Pelada real</option>
                </select>
              </label>
              {field("fecha", "Fecha", "date", today())}
              {field("soporte", "Rótulo o soporte de pesaje")}
              <label>
                Unidad de los pesos
                <select name="unidad">
                  <option>kg</option>
                  <option>g</option>
                </select>
              </label>
              {num("peso", "Peso inicial")}
              {num("guaya", "Guaya recuperada")}
              {field("motivo", "Motivo de merma, si aplica", "text", "", false)}
            </div>
            {Array.from({ length: count }, (_, j) => (
              <div className="plant-fields" key={j}>
                {field("nombre", "Componente adicional")}
                {num("kg", "Peso recuperado")}
                {num("valor", "Valor COP/kg")}
              </div>
            ))}
            <button type="button" onClick={() => C(count + 1)}>
              + Componente
            </button>
            {count > 0 && (
              <button type="button" onClick={() => C(count - 1)}>
                Quitar último
              </button>
            )}
            <p>
              Los pesajes sirven para el análisis. La salida y la
              reclasificación de existencias se gestionan en Inventarios.
            </p>
            <button disabled={busy}>Confirmar pesaje</button>
          </form>
        </details>
      )}
    </section>
  );
}
export function Buying({ write }: { write: boolean }) {
  const [data, D] = useState<R>({}),
    [msg, M] = useState(""),
    [busy, B] = useState(false),
    [count, C] = useState(1),
    [open, O] = useState(false),
    [total, A] = useState(0);
  const cat: R[] = data.catalogo || [],
    rows: R[] = data.registros || [];
  useEffect(() => {
    rpc({ kind: "ver" })
      .then(D)
      .catch((e) => M(e.message));
  }, []);
  async function save(p: R) {
    B(true);
    M("");
    try {
      await rpc({ ...p, id: crypto.randomUUID() });
      M("Registro confirmado");
      try {
        D(await rpc({ kind: "ver" }));
      } catch {
        M("Guardado. Actualiza para ver el cambio.");
      }
      return true;
    } catch (e) {
      M((e as Error).message);
      return false;
    } finally {
      B(false);
    }
  }
  return (
    <div className="mill">
      {msg && (
        <p role="alert" className="mill-msg">
          {msg}
        </p>
      )}
      {!data.catalogo && !msg && <p>Consultando Inventarios…</p>}
      {write && cat.length > 0 && (
        <button
          onClick={() => {
            O(!open);
            C(1);
            A(0);
          }}
        >
          {open ? "Cancelar" : "＋ Nueva compra"}
        </button>
      )}
      {open && (
        <form
          onInput={(e) => {
            const d = new FormData(e.currentTarget);
            A(
              d
                .getAll("bruto")
                .reduce<number>(
                  (s, b, j) =>
                    s +
                    (Number(b) - Number(d.getAll("tara")[j])) *
                      Number(d.getAll("precio")[j]) +
                    Number(d.getAll("gastos")[j]),
                  0,
                ),
            );
          }}
          onSubmit={async (e) => {
            e.preventDefault();
            const d = new FormData(e.currentTarget),
              lineas = Array.from({ length: count }, (_, j) =>
                Object.fromEntries(
                  "inv wh item metal calibre nota bruto tara precio gastos"
                    .split(" ")
                    .map((k) => [k, d.getAll(k)[j]]),
                ),
              );
            if (
              window.confirm(
                "¿Confirmas el ingreso real de " +
                  count +
                  " lote(s) a Inventarios? No ingreses compras ya registradas.",
              ) &&
              (await save({
                kind: "compra",
                proveedor: d.get("proveedor"),
                factura: d.get("factura"),
                viaje: d.get("viaje"),
                fecha: d.get("fecha"),
                lineas,
              }))
            ) {
              C(1);
              O(false);
              A(0);
            }
          }}
        >
          <div className="plant-fields">
            {field("proveedor", "Proveedor")}
            {field("factura", "Factura o documento")}
            {field("viaje", "Viaje o remisión")}
            {field("fecha", "Recepción", "date", today())}
          </div>
          {Array.from({ length: count }, (_, i) => (
            <Destination i={i} key={i} cat={cat} />
          ))}
          <button type="button" onClick={() => C(count + 1)}>
            ＋ Material
          </button>
          {count > 1 && (
            <button
              type="button"
              onClick={(e) => {
                C(count - 1);
                const f = e.currentTarget.form;
                setTimeout(
                  () => f?.dispatchEvent(new Event("input", { bubbles: true })),
                  0,
                );
              }}
            >
              Quitar último
            </button>
          )}
          <p>Total con gastos $ {fmt(total)}</p>
          <button disabled={busy}>Confirmar compra e ingreso</button>
        </form>
      )}
      {data.catalogo && !rows.length && (
        <p>Aún no hay compras registradas aquí.</p>
      )}
      {rows
        .filter((r) => r.kind === "compra")
        .map((r) => {
          const p = r.payload,
            lines: R[] = p.lineas.map((l: R, indice: number) => ({
              ...l,
              parent: r.id,
              indice,
              events: rows.filter(
                (e) => e.parent === r.id && e.payload.indice === indice,
              ),
            }));
          return (
            <details key={r.id}>
              <summary>
                {p.fecha} · {p.proveedor} · {p.factura} / {p.viaje} · ${" "}
                {fmt(
                  lines.reduce(
                    (a, l) => a + l.kg * l.precio + Number(l.gastos),
                    0,
                  ),
                )}
              </summary>
              {Array.from(new Set(lines.map((l) => l.metal))).map((m) => (
                <section key={m}>
                  <b>{m} · Consolidado</b>
                  {["muestra", "pelada"].map((k) => {
                    const s = lines
                        .filter((l) => l.metal === m)
                        .map((l) => totals(l, l.events, k)),
                      g = s.reduce((a, b) => a + b.guaya, 0);
                    return (
                      <p key={k}>
                        {k === "muestra" ? "Estimado" : "Real"} ·{" "}
                        {s.filter((x) => x.peso).length}/{s.length} líneas con
                        medición · {fmt(g)} kg{" "}
                        {g > 0 &&
                          "· $ " +
                            fmt(s.reduce((a, b) => a + b.net, 0) / g) +
                            "/kg"}
                      </p>
                    );
                  })}
                </section>
              ))}
              {lines.map((l) => (
                <Detail
                  key={l.indice}
                  l={l}
                  ev={l.events}
                  cat={cat}
                  save={save}
                  busy={busy}
                  write={write}
                />
              ))}
            </details>
          );
        })}
    </div>
  );
}
