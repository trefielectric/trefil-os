"use client";

import { useContext, useMemo, useState, type FormEvent } from "react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { PublicWorkspace } from "@/lib/jornada-permissions";
import { Failure, Frame, Pages, useData } from "./chat-intake";
import type { Batch } from "./chat-intake";

const TYPES = [
  { id: "producto_terminado", name: "Producto terminado" },
  { id: "materia_prima", name: "Materia prima" },
  { id: "maquinaria_activos", name: "Propiedad, planta y equipo" },
  { id: "chatarra", name: "Chatarra" },
  { id: "insumos_fabricacion", name: "Insumos de fabricación" },
] as const;

type InventoryType = (typeof TYPES)[number]["id"];
type CatalogItem = {
  id: string; documented_code: string | null; sku_status: string | null;
  family: string | null; reference: string | null; variant: string | null;
  presentation_unit: string | null;
};
type CatalogSnapshot = {
  items: CatalogItem[]; total: number; page: number; page_size: number;
  warehouses: { id: string; name: string }[];
};

function newestBatch(batches: Batch[], type: InventoryType) {
  const matches = batches.filter((batch) => batch.inventory_type === type);
  return matches.find((batch) => /^2026-12/.test(batch.period_label)) ??
    matches.find((batch) => /2026/.test(batch.period_label)) ??
    matches[0];
}

export function InventoryCatalog() {
  const guest = useContext(PublicWorkspace);
  const [type, setType] = useState<InventoryType>("producto_terminado");
  const [view, setView] = useState<"items" | "warehouses">("items");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [warehouseId, setWarehouseId] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createdCode, setCreatedSku] = useState("");
  const batches = useData<Batch[]>("inventory_documents_batches", {}, !guest);
  const batch = useMemo(
    () => batches.data ? newestBatch(batches.data, type) : undefined,
    [batches.data, type],
  );
  const families = useData<string[]>("inventory_catalog_families", { p_inventory_type: type }, !guest);
  const rows = useData<CatalogSnapshot>(
    "inventory_catalog_snapshot",
    { p_inventory_type: type, p_warehouse_id: warehouseId || null, p_search: search, p_page: page },
    !guest,
  );

  async function createItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateError("");
    setCreateBusy(true);
    const values = new FormData(event.currentTarget);
    const client = getSupabaseClient();
    if (!client) { setCreateError("La conexión institucional no está disponible."); setCreateBusy(false); return; }
    const { data, error } = await client.rpc("inventory_catalog_create_item", {
      p_inventory_type: type,
      p_code: String(values.get("code") ?? "").trim(),
      p_family: String(values.get("family") ?? "").trim(),
      p_reference: String(values.get("reference") ?? "").trim(),
      p_variant: String(values.get("variant") ?? "").trim(),
      presentation_unit: String(values.get("unit") ?? "").trim(),
    });
    setCreateBusy(false);
    if (error) { setCreateError(error.message); return; }
    setCreatedSku(String(data?.documented_code ?? ""));
    setCreateOpen(false);
    setSearch("");
    setPage(1);
    rows.reload();
  }

  function selectType(next: InventoryType) {
    setType(next);
    setSearch("");
    setPage(1);
    setWarehouseId("");
  }

  const itemCount = rows.data?.total ?? batch?.total ?? 0;
  return (
    <Frame title="Inventarios" section="inventory">
      <p className="inventory-catalog-lead">
        Cinco catálogos de artículos. Las cantidades se registran por separado en cada bodega.
      </p>
      {guest ? (
        <p>Inicia sesión para consultar los inventarios de Trefielectric.</p>
      ) : batches.error ? (
        <Failure message={batches.error} retry={batches.reload} />
      ) : !batches.data ? (
        <p role="status">Cargando los cinco inventarios…</p>
      ) : (
        <>
          <nav className="inventory-catalog-types" aria-label="Tipos de inventario">
            {TYPES.map((item) => {
              const source = newestBatch(batches.data ?? [], item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={type === item.id}
                  onClick={() => selectType(item.id)}
                >
                  <strong>{item.name}</strong>
                  <span>{(source?.total ?? 0).toLocaleString("es-CO")} ítems</span>
                </button>
              );
            })}
          </nav>
          <section className="inventory-catalog-panel">
            <header className="inventory-catalog-heading">
              <div>
                <p className="inventory-catalog-eyebrow">CATÁLOGO BASE</p>
                <h2>{TYPES.find((item) => item.id === type)?.name}</h2>
                <p>{itemCount.toLocaleString("es-CO")} referencias documentadas · sin cantidades cargadas en esta vista</p>
              </div>
              <div className="inventory-catalog-heading-actions">
                <button type="button" className="inventory-catalog-create" onClick={() => { setCreateError(""); setCreateOpen(true); }}>Crear nuevo</button>
                <nav className="inventory-catalog-tabs" aria-label="Contenido del inventario">
                <button type="button" aria-pressed={view === "items"} onClick={() => setView("items")}>Ítems</button>
                  <button type="button" aria-pressed={view === "warehouses"} onClick={() => setView("warehouses")}>Bodegas</button>
                </nav>
              </div>
            </header>
            {createdCode && <p role="status" className="inventory-catalog-success">Ítem creado con código {createdCode}, disponible en ambas bodegas y sin existencias cargadas.</p>}
            {createOpen && (
              <div className="inventory-catalog-dialog-backdrop">
                <form className="inventory-catalog-dialog" onSubmit={createItem}>
                  <h3>Crear ítem · {TYPES.find((item) => item.id === type)?.name}</h3>
                  <p>Ingresa el código SKU ya definido para este ítem. El sistema lo dejará disponible en las dos bodegas, sin registrar cantidades. Puedes elegir una familia sugerida o escribir una nueva.</p>
                  <label>Código SKU<input name="code" required maxLength={100} placeholder="Ingresa el código existente" autoComplete="off" /></label>
                  <label>Familia o grupo<input name="family" list="inventory-families" required maxLength={120} placeholder="Elige una sugerida o escribe una nueva" autoComplete="off" /><datalist id="inventory-families">{(families.data ?? []).map((family) => <option value={family} key={family} />)}</datalist></label>
                  <label>Descripción del ítem<input name="reference" required maxLength={220} placeholder="Nombre o referencia" /></label>
                  <label>Variante, si aplica<input name="variant" maxLength={160} placeholder="Calibre, color, presentación…" /></label>
                  <label>Presentación o unidad<input name="unit" required maxLength={80} placeholder="m, kg, unidad, bolsa…" /></label>
                  {createError && <p role="alert">{createError}</p>}
                  <div className="inventory-catalog-dialog-actions">
                    <button type="button" onClick={() => setCreateOpen(false)}>Cancelar</button>
                    <button type="submit" disabled={createBusy}>{createBusy ? "Guardando…" : "Crear ítem"}</button>
                  </div>
                </form>
              </div>
            )}
            {view === "items" ? (
              <>
                {rows.data?.warehouses?.length ? (
                  <label className="inventory-catalog-search">
                    Bodega
                    <select value={warehouseId} onChange={(event) => { setWarehouseId(event.target.value); setPage(1); }}>
                      <option value="">Todas las bodegas</option>
                      {rows.data.warehouses.map((warehouse) => <option value={warehouse.id} key={warehouse.id}>{warehouse.name}</option>)}
                    </select>
                  </label>
                ) : null}
                <label className="inventory-catalog-search">
                  Buscar por SKU, nombre o variante
                  <input
                    type="search"
                    value={search}
                    maxLength={120}
                    placeholder="Escribe un código o nombre"
                    onChange={(event) => { setSearch(event.target.value); setPage(1); }}
                  />
                </label>
                {rows.error ? <Failure message={rows.error} retry={rows.reload} /> :
                  !rows.data ? <p role="status">Cargando referencias…</p> : (
                    <>
                      <div className="hub-table inventory-catalog-table">
                        <table>
                          <thead>
                            <tr><th>SKU</th><th>Ítem</th><th>Familia</th><th>Presentación</th><th>Estado del código</th></tr>
                          </thead>
                          <tbody>
                            {rows.data.items.map((row: CatalogItem) => (
                              <tr key={row.id}>
                                <td><strong>{row.documented_code || "Pendiente"}</strong></td>
                                <td>{row.reference || "Sin descripción"}{row.variant && <small>{row.variant}</small>}</td>
                                <td>{row.family || "—"}</td>
                                <td>{row.presentation_unit || "—"}</td>
                                <td>{String(row.sku_status || (row.documented_code ? "Documentado" : "Requiere código"))}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <Pages page={page} size={rows.data.page_size} total={rows.data.total} change={setPage} />
                    </>
                  )}
              </>
            ) : (
              <div className="inventory-catalog-warehouses">
                {(rows.data?.warehouses ?? [
                  { id: "principal", name: "Bodega principal" },
                  { id: "despachos", name: "Bodega despachos" },
                ]).map((warehouse) => (
                  <article key={warehouse.id}>
                    <h3>{warehouse.name}</h3>
                    <p>{itemCount.toLocaleString("es-CO")} ítems asociados · las cantidades se registran por separado.</p>
                    <button type="button" onClick={() => { setWarehouseId(warehouse.id); setPage(1); setView("items"); }}>
                      Ver ítems de esta bodega
                    </button>
                  </article>
                ))}
              </div>
            )}
            {batch && <p className="inventory-catalog-source">Fuente: {batch.source_file} · {batch.period_label}</p>}
          </section>
        </>
      )}
      <style jsx>{`
        .inventory-catalog-lead{margin:0 0 1.2rem;color:#536173;font-size:1rem}
        .inventory-catalog-types{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:.7rem;margin:1rem 0}
        .inventory-catalog-types button{display:flex;flex-direction:column;gap:.45rem;text-align:left;background:white;border:1px solid #d8dee7;border-radius:14px;padding:1rem;color:#26354b;cursor:pointer}
        .inventory-catalog-types button[aria-pressed=true]{border-color:#bc9a28;box-shadow:0 0 0 2px #bc9a2825}
        .inventory-catalog-types span,.inventory-catalog-source{color:#687487;font-size:.85rem}
        .inventory-catalog-panel{background:white;border:1px solid #d8dee7;border-radius:16px;padding:1.1rem}
        .inventory-catalog-heading{display:flex;align-items:end;justify-content:space-between;gap:1rem;border-bottom:1px solid #e6e9ef;padding-bottom:1rem}
        .inventory-catalog-heading-actions{display:flex;align-items:center;gap:.5rem}
        .inventory-catalog-create{border:0;border-radius:9px;background:#d9b944;color:#26354b;padding:.65rem .85rem;font-weight:700;cursor:pointer}
        .inventory-catalog-success{background:#eaf6ed;color:#256037;border-radius:8px;padding:.7rem}
        .inventory-catalog-dialog-backdrop{position:fixed;inset:0;z-index:1000;background:#17223380;display:grid;place-items:center;padding:1rem}
        .inventory-catalog-dialog{width:min(520px,100%);background:white;border-radius:16px;padding:1.25rem;box-shadow:0 20px 60px #0003;display:grid;gap:.8rem}
        .inventory-catalog-dialog h3{margin:0}
        .inventory-catalog-dialog p{margin:0;color:#5e6b7c}
        .inventory-catalog-dialog label{display:grid;gap:.35rem;font-size:.88rem;font-weight:600}
        .inventory-catalog-dialog input{border:1px solid #cbd3df;border-radius:8px;padding:.7rem}
        .inventory-catalog-dialog-actions{display:flex;justify-content:flex-end;gap:.5rem;margin-top:.3rem}
        .inventory-catalog-dialog-actions button{border:1px solid #d8dee7;border-radius:8px;background:white;padding:.65rem .8rem;cursor:pointer}
        .inventory-catalog-dialog-actions button[type=submit]{background:#26384f;color:white}
        .inventory-catalog-heading h2{margin:.1rem 0;font-size:1.55rem}
        .inventory-catalog-heading p{margin:.3rem 0;color:#657184}
        .inventory-catalog-eyebrow{font-size:.72rem!important;font-weight:700;letter-spacing:.08em;color:#937718!important}
        .inventory-catalog-tabs{display:flex;gap:.4rem}
        .inventory-catalog-tabs button{border:1px solid #d8dee7;background:white;border-radius:9px;padding:.55rem .8rem;color:#26354b;cursor:pointer}
        .inventory-catalog-tabs button[aria-pressed=true]{background:#24364d;color:white}
        .inventory-catalog-search{display:grid;gap:.35rem;margin:1rem 0;font-size:.86rem;font-weight:600}
        .inventory-catalog-search input,.inventory-catalog-search select{max-width:500px;border:1px solid #cbd3df;border-radius:8px;padding:.7rem}
        .inventory-catalog-table small{display:block;color:#687487;margin-top:.2rem}
        .inventory-catalog-warehouses{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:1rem;padding:1rem 0}
        .inventory-catalog-warehouses article{border:1px solid #e0e5ec;border-radius:12px;padding:1rem}
        .inventory-catalog-warehouses h3{margin:.1rem 0 .5rem}
        .inventory-catalog-warehouses p{color:#687487}
        .inventory-catalog-warehouses button{border:0;border-radius:8px;background:#26384f;color:white;padding:.65rem .85rem;cursor:pointer}
        .inventory-catalog-warehouses ul{line-height:1.9}
        .inventory-catalog-source{margin:1rem 0 0}
        @media(max-width:640px){.inventory-catalog-heading{align-items:start;flex-direction:column}.inventory-catalog-heading-actions{width:100%;justify-content:space-between}}
      `}</style>
    </Frame>
  );
}
