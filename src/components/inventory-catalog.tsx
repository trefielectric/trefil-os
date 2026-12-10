"use client";

import { useContext, useMemo, useState } from "react";
import { PublicWorkspace } from "@/lib/jornada-permissions";
import { Failure, Frame, Pages, useData } from "./chat-intake";
import type { Batch, Row, Snapshot } from "./chat-intake";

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
  const batches = useData<Batch[]>("inventory_documents_batches", {}, !guest);
  const batch = useMemo(
    () => batches.data ? newestBatch(batches.data, type) : undefined,
    [batches.data, type],
  );
  const rows = useData<CatalogSnapshot>(
    "inventory_catalog_snapshot",
    { p_inventory_type: type, p_warehouse_id: warehouseId || null, p_search: search, p_page: page },
    !guest && view === "items",
  );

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
              <nav className="inventory-catalog-tabs" aria-label="Contenido del inventario">
                <button type="button" aria-pressed={view === "items"} onClick={() => setView("items")}>Ítems</button>
                <button type="button" aria-pressed={view === "warehouses"} onClick={() => setView("warehouses")}>Bodegas</button>
              </nav>
            </header>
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
                            {rows.data.items.map((row: Row) => (
                              <tr key={row.id}>
                                <td><strong>{row.documented_code || "Pendiente"}</strong></td>
                                <td>{row.reference || row.category || "Sin descripción"}{row.variant && <small>{row.variant}</small>}</td>
                                <td>{row.family || row.category || "—"}</td>
                                <td>{row.presentation_unit || "—"}</td>
                                <td>{String((row as Row & { sku_status?: string }).sku_status || (row.documented_code ? "Documentado" : "Requiere código"))}</td>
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
        @media(max-width:640px){.inventory-catalog-heading{align-items:start;flex-direction:column}}
      `}</style>
    </Frame>
  );
}
