"use client";
import { useEffect, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase/client";
import {
  HISTORICAL_CASH_MONTHS as months,
  loadHistoricalCash,
  validateHistoricalCashSnapshot,
  type HistoricalCashSnapshot,
} from "@/lib/historical-cash";

const money = (n: number | null) =>
  n == null
    ? "Sin dato"
    : new Intl.NumberFormat("es-CO", {
        style: "currency",
        currency: "COP",
        maximumFractionDigits: 3,
      }).format(n);
const filename = "CorteCaja202611.json";
export async function loadCompanyCash() {
  const client = getSupabaseClient();
  if (!client) throw Error("Sin conexión institucional.");
  async function read(id: string | null, offset: number) {
    const { data, error } = await client!.rpc("chat_uploads", {
      p_id: id,
      p_offset: offset,
    });
    if (error)
      throw Error(
        "No se pudo consultar la bandeja privada. Vuelve a iniciar sesión.",
      );
    return data;
  }
  let offset = 0;
  for (;;) {
    const page = await read(null, offset);
    const entry = page.files.find(
      (f: { filename: string; source: string }) =>
        f.filename === filename && f.source === "Archivo del proyecto",
    );
    if (entry) {
      const file = await read(entry.id, 0);
      const data: unknown = JSON.parse(
        new TextDecoder().decode(
          Uint8Array.from(atob(file.content), (c) => c.charCodeAt(0)),
        ),
      );
      if (file.filename !== filename) throw Error("El corte no tiene el formato esperado.");
      return validateHistoricalCashSnapshot(data);
    }
    offset += page.files.length;
    if (!page.files.length || offset >= page.total)
      throw Error(
        "El corte no está disponible para este perfil. El archivo histórico requiere acceso de Creador.",
      );
  }
}
export function CashHistory({
  expanded = false,
  publicData = false,
  snapshot,
  month,
}: {
  expanded?: boolean;
  publicData?: boolean;
  snapshot?: HistoricalCashSnapshot;
  month?: number;
}) {
  const [open, setOpen] = useState(expanded),
    [data, setData] = useState<HistoricalCashSnapshot>(),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (location.hash === "#caja-historica") setOpen(true);
  }, []);
  useEffect(() => {
    if (!open || snapshot) return;
    let live = true;
    setError("");
    const request = publicData ? loadHistoricalCash() : loadCompanyCash();
    request
      .then((d) => {
        if (live) setData(d);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [open, publicData, attempt, snapshot]);
  const history = snapshot ?? data;
  return (
    <section
      id="caja-historica"
      style={{ padding: "22px 0", borderBottom: "1px solid #cad5e3" }}
    >
      <div className="hub-filters">
        <h2>Histórico de Caja · Enero a noviembre de 2026</h2>
        <button
          aria-expanded={open}
          onClick={() => {
            setData(undefined);
            setOpen(!open);
          }}
        >
          {open ? "Cerrar histórico" : "Consultar corte"}
        </button>
      </div>
      {open &&
        (history ? (
          <Review key={month ?? "independent"} data={history} publicData={publicData} selectedMonth={month} />
        ) : error ? (
          <p role="alert">{error}{publicData && (
            <> <button onClick={() => setAttempt((value) => value + 1)}>Reintentar</button></>
          )}</p>
        ) : (
          <p role="status">{publicData ? "Consultando el histórico de Caja…" : "Consultando el archivo privado…"}</p>
        ))}
    </section>
  );
}
function Review({
  data: d,
  publicData,
  selectedMonth,
}: {
  data: HistoricalCashSnapshot;
  publicData: boolean;
  selectedMonth?: number;
}) {
  const [filterMonth, M] = useState(publicData ? 0 : months.length),
    [account, A] = useState(""),
    [status, S] = useState(""),
    [search, Q] = useState(""),
    [page, P] = useState(0);
  const month = selectedMonth ?? filterMonth;
  const rows = d.rows.filter(
    (r) =>
      (!month || r[0] === month) &&
      (!account || r[2] === account) &&
      (!status || r[14] === status) &&
      [...r, d.names[r[8]]]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const balanceMonth = month || (publicData ? months.length : 0);
  const novemberBalances = balanceMonth === months.length;
  const movementsWithAmount = rows.filter((row) => row[4] !== null).length;
  const referencesWithoutAmount = rows.length - movementsWithAmount;
  const size = 40;
  return (
    <>
      <p>
        <strong>En revisión · Sin contabilizar.</strong> Este histórico permite
        comparar los libros con los informes. No modifica saldos, facturas ni
        movimientos manuales.
      </p>
      {(month === 0 || month === 11) && (
        <p>
          Noviembre se consulta con los libros de Caja. No se elaboró informe
          final para ese mes.
        </p>
      )}
      <p>
        Los archivos de Bancolombia y Mastershop están separados en
        CorteSoportes.csv para evitar duplicar ingresos.
      </p>
      <div className="hub-filters">
        {selectedMonth === undefined && <label>
          Mes del libro
          <select
            value={month}
            onChange={(e) => {
              M(+e.target.value);
              P(0);
            }}
          >
            <option value={0}>Todos</option>
            {months.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
        </label>}
        <label>
          Cuenta
          <select
            value={account}
            onChange={(e) => {
              A(e.target.value);
              P(0);
            }}
          >
            <option value="">Todas</option>
            {d.accounts.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
        <label>
          Resultado del cruce
          <select
            value={status}
            onChange={(e) => {
              S(e.target.value);
              P(0);
            }}
          >
            <option value="">Todos</option>
            {Array.from(new Set(d.rows.map((r) => r[14])))
              .sort()
              .map((s) => (
                <option key={s}>{s}</option>
              ))}
          </select>
        </label>
        <label>
          Buscar
          <input
            value={search}
            placeholder="Nombre, valor o referencia"
            onChange={(e) => {
              Q(e.target.value);
              P(0);
            }}
          />
        </label>
      </div>
      {selectedMonth === undefined && month === 0 && (
        <p>{publicData ? "Selecciona otro mes para consultar sus saldos por cuenta." : "Selecciona un mes para consultar sus saldos por cuenta."}</p>
      )}
      {selectedMonth === undefined && balanceMonth > 0 && (
        <>
          <h2>Saldos de {months[balanceMonth - 1].toLowerCase()} · COP</h2>
          <div className="hub-table">
            <table>
              <thead>
                <tr>
                  <th>Cuenta</th>
                  <th>Saldo del libro</th>
                  {!novemberBalances && <th>Disponible en informe</th>}
                  {!novemberBalances && <th>Libro menos disponible</th>}
                </tr>
              </thead>
              <tbody>
                {d.accounts.map((a, i) => {
                  const b = d.tot[balanceMonth - 1][i + 1],
                    t = d.reports[balanceMonth - 1][i];
                  return account && account !== a ? null : (
                    <tr key={a}>
                      <td>{a}</td>
                      <td>{d.pending?.[balanceMonth]?.[a] ?? money(b)}</td>
                      {!novemberBalances && (
                        <>
                          <td>{money(t)}</td>
                          <td>{t == null || b == null ? "—" : money(b - t)}</td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {novemberBalances ? (
            <p>
              <strong>
                Saldo parcial de Caja administrativa ·{" "}
                {money(
                  d.tot[balanceMonth - 1]
                    .slice(1)
                    .reduce<number>(
                      (sum, b, i) =>
                        d.accounts[i] === "Ventas / Nequi"
                          ? sum
                          : sum + (b ?? 0),
                      0,
                    ),
                )}
              </strong>
              . Excluye Ventas / Nequi. Su saldo se incorporará cuando se
              adjunte y revise la información.
            </p>
          ) : (
            <p>
              El informe puede excluir saldos negativos o cuentas. La diferencia
              requiere revisión antes de cualquier ajuste.
            </p>
          )}
        </>
      )}
      <h2>{rows.length.toLocaleString("es-CO")} referencias</h2>
      {publicData && (
        <p>
          {movementsWithAmount.toLocaleString("es-CO")} movimientos con importe
          {referencesWithoutAmount > 0 && <>
            {" · "}{referencesWithoutAmount.toLocaleString("es-CO")} {referencesWithoutAmount === 1 ? "referencia sin importe" : "referencias sin importe"}
          </>}
        </p>
      )}
      {month !== 11 && (
        <p>
          El cruce compara fecha e importe en la misma cuenta y celda. Una
          coincidencia no acredita el pago. Las filas sin fecha válida o fuera
          del período se conservan para revisión.
        </p>
      )}
      <div className="hub-table">
        <table>
          <thead>
            <tr>
              <th>Fecha y cuenta</th>
              <th>Movimiento</th>
              <th>Libro</th>
              {month !== 11 && <th>Informe</th>}
              <th>Revisión y origen</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(page * size, (page + 1) * size).map((r) => (
              <tr key={r[8] + r[9]}>
                <td>
                  {r[1] || "Sin fecha"}
                  <br />
                  {r[2]}
                </td>
                <td>
                  {r[3]} · {r[5]}
                  <br />
                  {r[6]}
                  <br />
                  {r[7]}
                </td>
                <td>{money(r[4])}</td>
                {month !== 11 && (
                  <td>
                    {r[0] === 11 ? "No aplica" : money(r[12])}
                    <br />
                    {r[13]}
                    <br />
                    {r[10]} {r[11]}
                  </td>
                )}
                <td>
                  <strong>{r[14]}</strong>
                  <br />
                  {d.names[r[8]]}
                  <br />
                  {r[9]}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="hub-pages">
        <button disabled={!page} onClick={() => P(page - 1)}>
          Anterior
        </button>
        <span>
          Página {page + 1} de {Math.max(1, Math.ceil(rows.length / size))}
        </span>
        <button
          disabled={(page + 1) * size >= rows.length}
          onClick={() => P(page + 1)}
        >
          Siguiente
        </button>
      </div>
    </>
  );
}
