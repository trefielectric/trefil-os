"use client";

import { useContext, useState, type FormEvent } from "react";
import { getSupabaseClient } from "@/lib/supabase/client";
import { PublicWorkspace } from "@/lib/jornada-permissions";
import { Failure, Frame, Pages, useData } from "./chat-intake";

const TYPES = [
  { id: "producto_terminado", name: "Producto terminado" },
  { id: "materia_prima", name: "Materia prima" },
  { id: "maquinaria_activos", name: "Propiedad, planta y equipo" },
  { id: "chatarra", name: "Chatarra" },
  { id: "insumos_fabricacion", name: "Insumos de fabricación" },
  { id: "materiales_terceros", name: "Material de terceros" },
] as const;

type InventoryType = (typeof TYPES)[number]["id"];
type CatalogItem = {
  id: string;
  documented_code: string | null;
  sku_status: string | null;
  family: string | null;
  reference: string | null;
  variant: string | null;
  presentation_unit: string | null;
  current_quantity?: number | null;
  inventory_type?: InventoryType;
  warehouses?: Warehouse[];
  opening_quantity?: number | null;
  opening_occurred_on?: string | null;
  closing_quantity?: number | null;
  closing_occurred_on?: string | null;
};
type Warehouse = { id: string; name: string };
type Snapshot = {
  items: CatalogItem[];
  total: number;
  page: number;
  page_size: number;
  warehouses?: Warehouse[];
};
type GlobalItem = CatalogItem & { inventory_type: InventoryType; warehouses: Warehouse[] };
type GlobalSnapshot = { items: GlobalItem[]; total: number; page: number; page_size: number };
type HistoryRow = {
  id: string; quantity: number; occurred_on?: string; received_on?: string;
  reference?: string | null; sale_reference?: string | null; note?: string | null;
  customer_name?: string | null; reported_issue?: string | null; status?: string | null;
  inventory_type: InventoryType; documented_code: string | null; item_reference: string | null;
  variant: string | null; presentation_unit: string | null; warehouse_name: string;
};
type HistorySnapshot = { items: HistoryRow[]; total: number; page: number; page_size: number };
type Permissions = { can_operate?: boolean; can_manage?: boolean };

function localDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function InventoryCatalog({ embedded = false }: { embedded?: boolean }) {
  const guest = useContext(PublicWorkspace);
  const [type, setType] = useState<InventoryType>("producto_terminado");
  const [view, setView] = useState<"items" | "warehouses" | "warehouse">("items");
  const [action, setAction] = useState<"real" | "opening" | "closing" | "initial" | "adjustment" | "returns" | "warranty">("real");
  const [selectedItemId, setSelectedItemId] = useState("");
  const [movementWarehouseId, setMovementWarehouseId] = useState("");
  const [movementError, setMovementError] = useState("");
  const [movementBusy, setMovementBusy] = useState(false);
  const [warehouseId, setWarehouseId] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createdSku, setCreatedSku] = useState("");
  const [saving, setSaving] = useState("");
  const [message, setMessage] = useState("");
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const permissions = useData<Permissions>("inventory_catalog_permissions", {}, !guest);
  const families = useData<string[]>("inventory_catalog_families", { p_inventory_type: type }, !guest);
  const warehouseList = useData<Snapshot>(
    "inventory_catalog_snapshot",
    { p_inventory_type: type, p_warehouse_id: null, p_search: "", p_page: 1 },
    !guest && type !== "materiales_terceros",
  );
  const snapshotName = view === "warehouse" ? "inventory_catalog_warehouse_snapshot" : "inventory_catalog_snapshot";
  const rows = useData<Snapshot>(
    snapshotName,
    view === "warehouse"
      ? { p_inventory_type: type, p_warehouse_id: warehouseId, p_search: search, p_page: page }
      : { p_inventory_type: type, p_warehouse_id: null, p_search: search, p_page: page },
    !guest,
  );
  const warehouses = warehouseList.data?.warehouses ?? [];
  const selectedWarehouse = warehouses.find((item) => item.id === warehouseId);
  const creator = Boolean(permissions.data?.can_manage);
  const canOperate = Boolean(permissions.data?.can_operate);
  const materialThird = type === "materiales_terceros";
  const title = TYPES.find((item) => item.id === type)?.name ?? "Inventarios";
  const globalItems = useData<GlobalSnapshot>(
    "inventory_catalog_type_items_snapshot",
    { p_inventory_type: type, p_search: search, p_page: page },
    !guest && view === "warehouse" && (action === "returns" || action === "warranty"),
  );
  const returnHistory = useData<HistorySnapshot>(
    "inventory_catalog_returns_type_snapshot",
    { p_inventory_type: type, p_warehouse_name: selectedWarehouse?.name ?? "", p_search: search, p_page: page },
    !guest && view === "warehouse" && action === "returns" && Boolean(selectedWarehouse?.name),
  );
  const warrantyHistory = useData<HistorySnapshot>(
    "inventory_catalog_warranty_type_snapshot",
    { p_inventory_type: type, p_warehouse_name: selectedWarehouse?.name ?? "", p_search: search, p_page: page },
    !guest && view === "warehouse" && action === "warranty" && Boolean(selectedWarehouse?.name),
  );

  function chooseAction(next: typeof action) {
    setAction(next);
    setSearch("");
    setPage(1);
    setSelectedItemId("");
    setMovementWarehouseId("");
    setMovementError("");
    setMessage("");
  }

  function chooseMovementItem(id: string) {
    setSelectedItemId(id);
    const item = globalItems.data?.items.find((row) => row.id === id);
    const match = item?.warehouses.find((warehouse) => warehouse.name === selectedWarehouse?.name) ?? item?.warehouses[0];
    setMovementWarehouseId(match?.id ?? "");
  }

  function resetType(next: InventoryType) {
    setType(next);
    setView("items");
    setWarehouseId("");
    setSearch("");
    setPage(1);
    setCreatedSku("");
    setMessage("");
    setRowErrors({});
  }

  async function createItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateError("");
    setCreateBusy(true);
    const values = new FormData(event.currentTarget);
    const client = getSupabaseClient();
    if (!client) { setCreateError("No está disponible la conexión al sistema."); setCreateBusy(false); return; }
    const { data, error } = await client.rpc("inventory_catalog_create_item", {
      p_inventory_type: type,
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
    warehouseList.reload();
  }

  async function deleteItem(item: CatalogItem) {
    if (!window.confirm(`¿Eliminar ${item.documented_code ?? item.reference ?? "este ítem"} del catálogo? Solo se permite si no tiene cantidades ni conteos en ninguna bodega.`)) return;
    const client = getSupabaseClient();
    if (!client) { setMessage("No está disponible la conexión al sistema."); return; }
    setSaving(item.id);
    setMessage("");
    const { error } = await client.rpc("inventory_catalog_delete_item", { p_item_id: item.id });
    setSaving("");
    if (error) { setMessage(error.message); return; }
    setMessage("Ítem eliminado del catálogo. Su SKU queda reservado y no se reutiliza.");
    rows.reload();
    warehouseList.reload();
  }

  async function saveEntry(item: CatalogItem, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const quantity = Number(values.get("quantity"));
    const note = String(values.get("note") ?? "").trim();
    const date = String(values.get("date") ?? localDate());
    const client = getSupabaseClient();
    if (!client) { setRowErrors((prev) => ({ ...prev, [item.id]: "No está disponible la conexión al sistema." })); return; }
    setSaving(item.id);
    setRowErrors((prev) => ({ ...prev, [item.id]: "" }));
    const common = { p_item_id: item.id, p_warehouse_id: warehouseId, p_quantity: quantity, p_note: note };
    const rpc = action === "initial"
      ? client.rpc("inventory_catalog_record_initial", common)
      : action === "adjustment"
        ? client.rpc("inventory_catalog_adjust", { p_item_id: item.id, p_warehouse_id: warehouseId, p_delta: quantity, p_note: note })
        : client.rpc("inventory_catalog_record_daily_count", {
            ...common,
            p_kind: action,
            p_occurred_on: date,
          });
    const { error } = await rpc;
    setSaving("");
    if (error) { setRowErrors((prev) => ({ ...prev, [item.id]: error.message })); return; }
    setRowErrors((prev) => ({ ...prev, [item.id]: "" }));
    if ((action === "opening" || action === "closing") && item.current_quantity != null && quantity !== Number(item.current_quantity)) {
      const delta = quantity - Number(item.current_quantity);
      setMessage(`ALERTA: conteo físico ${delta > 0 ? "por encima" : "por debajo"} del sistema por ${Math.abs(delta).toLocaleString("es-CO")} ${item.presentation_unit ?? "unidades"}.`);
    } else {
      setMessage("Registro guardado.");
    }
    rows.reload();
  }

  async function saveReturn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const client = getSupabaseClient();
    if (!client) { setMovementError("No está disponible la conexión al sistema."); return; }
    setMovementBusy(true); setMovementError(""); setMessage("");
    const { error } = await client.rpc("inventory_catalog_record_return_type", {
      p_inventory_type: type,
      p_item_id: String(values.get("item_id") ?? ""),
      p_warehouse_id: String(values.get("warehouse_id") ?? ""),
      p_quantity: Number(values.get("quantity")),
      p_occurred_on: String(values.get("date") ?? localDate()),
      p_reference: String(values.get("reference") ?? "").trim(),
      p_note: String(values.get("note") ?? "").trim(),
    });
    setMovementBusy(false);
    if (error) { setMovementError(error.message); return; }
    setMessage("Devolución registrada. La cantidad se sumó a la bodega elegida.");
    setSelectedItemId(""); setMovementWarehouseId("");
    globalItems.reload(); returnHistory.reload(); rows.reload();
  }

  async function saveWarranty(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const client = getSupabaseClient();
    if (!client) { setMovementError("No está disponible la conexión al sistema."); return; }
    setMovementBusy(true); setMovementError(""); setMessage("");
    const { error } = await client.rpc("inventory_catalog_register_warranty_type", {
      p_inventory_type: type,
      p_item_id: String(values.get("item_id") ?? ""),
      p_warehouse_id: String(values.get("warehouse_id") ?? ""),
      p_quantity: Number(values.get("quantity")),
      p_received_on: String(values.get("date") ?? localDate()),
      p_customer_name: String(values.get("customer") ?? "").trim(),
      p_sale_reference: String(values.get("reference") ?? "").trim(),
      p_reported_issue: String(values.get("issue") ?? "").trim(),
      p_note: String(values.get("note") ?? "").trim(),
    });
    setMovementBusy(false);
    if (error) { setMovementError(error.message); return; }
    setMessage("Garantía registrada como pendiente de revisión. No aumenta las existencias disponibles.");
    setSelectedItemId(""); setMovementWarehouseId("");
    globalItems.reload(); warrantyHistory.reload();
  }

  const actionTitle = {
    real: "Inventario en tiempo real",
    opening: "Inventario de inicio",
    closing: "Inventario de cierre",
    initial: "Ingresar inventario inicial",
    adjustment: "Ajuste de inventario",
    returns: "Devoluciones",
    warranty: "Garantías",
  }[action];

  return (
    <Frame title="Inventarios" section="inventory" embedded={embedded}>
      {guest ? <p>Inicia sesión para consultar los inventarios.</p> : (
        <>
          <p className="inventory-catalog-lead">
            Catálogos de artículos por tipo. Las cantidades se registran por separado en cada bodega.
          </p>
          {permissions.error && <Failure message={permissions.error} retry={permissions.reload} />}
          <nav className="inventory-catalog-types" aria-label="Tipos de inventario">
            {TYPES.map((item) => (
              <button key={item.id} type="button" aria-pressed={type === item.id} onClick={() => resetType(item.id)}>
                <strong>{item.name}</strong>
              </button>
            ))}
          </nav>
          <section className="inventory-catalog-panel">
            <header className="inventory-catalog-heading">
              <div>
                <p className="inventory-catalog-eyebrow">{materialThird ? "CATÁLOGO PARA CREAR ÍTEMS" : view === "warehouse" ? selectedWarehouse?.name : view === "warehouses" ? "BODEGAS" : "CATÁLOGO DE ÍTEMS"}</p>
                <h2>{view === "warehouse" ? actionTitle : title}</h2>
                <p>{materialThird ? "Crea aquí los ítems de materiales recibidos de terceros." : view === "warehouse" ? "Registra o consulta las existencias de esta bodega." : "Las existencias se gestionan dentro de cada bodega."}</p>
              </div>
              <div className="inventory-catalog-heading-actions">
                <button type="button" className="inventory-catalog-create" onClick={() => { setCreateError(""); setCreateOpen(true); }}>Crear nuevo</button>
                {!materialThird && view !== "warehouse" && (
                  <nav className="inventory-catalog-tabs" aria-label="Contenido del inventario">
                    <button type="button" aria-pressed={view === "items"} onClick={() => { setView("items"); setWarehouseId(""); }}>Ítems</button>
                    <button type="button" aria-pressed={view === "warehouses"} onClick={() => setView("warehouses")}>Bodegas</button>
                  </nav>
                )}
                {view === "warehouse" && <button type="button" onClick={() => setView("warehouses")}>Volver a bodegas</button>}
              </div>
            </header>
            {createdSku && <p role="status" className="inventory-catalog-success">Ítem creado con SKU {createdSku}.</p>}
            {message && <p role="status" className="inventory-catalog-success">{message}</p>}
            {createOpen && (
              <div className="inventory-catalog-dialog-backdrop">
                <form className="inventory-catalog-dialog" onSubmit={createItem}>
                  <h3>Crear ítem · {title}</h3>
                  <p>El SKU continuará automáticamente la serie correspondiente a este inventario.</p>
                  <label>Familia o grupo<input name="family" list="inventory-families" required maxLength={120} placeholder="Elige una sugerencia o escribe una nueva" autoComplete="off" /><datalist id="inventory-families">{(families.data ?? []).map((family) => <option value={family} key={family} />)}</datalist></label>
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
            {view === "warehouses" && !materialThird ? (
              warehouseList.error ? <Failure message={warehouseList.error} retry={warehouseList.reload} /> :
              !warehouseList.data ? <p role="status">Cargando bodegas…</p> : (
                <div className="inventory-catalog-warehouses">
                  {warehouses.map((warehouse) => (
                    <article key={warehouse.id}>
                      <h3>{warehouse.name}</h3>
                      <p>Inventario separado de esta bodega.</p>
                      <button type="button" onClick={() => { setWarehouseId(warehouse.id); setView("warehouse"); setAction("real"); setPage(1); }}>
                        Abrir bodega
                      </button>
                    </article>
                  ))}
                </div>
              )
            ) : view === "warehouse" && !materialThird ? (
              <>
                <nav className="inventory-catalog-actions" aria-label="Funciones de bodega">
                  <button type="button" aria-pressed={action === "real"} onClick={() => chooseAction("real")}>Inventario en tiempo real</button>
                  {canOperate && <button type="button" aria-pressed={action === "opening"} onClick={() => chooseAction("opening")}>Inventario de inicio</button>}
                  {canOperate && <button type="button" aria-pressed={action === "closing"} onClick={() => chooseAction("closing")}>Inventario de cierre</button>}
                  {creator && <button type="button" aria-pressed={action === "initial"} onClick={() => chooseAction("initial")}>Ingresar inventario inicial</button>}
                  {creator && <button type="button" aria-pressed={action === "adjustment"} onClick={() => chooseAction("adjustment")}>Ajuste de inventario</button>}
                  <button type="button" aria-pressed={action === "returns"} onClick={() => chooseAction("returns")}>Devoluciones</button>
                  <button type="button" aria-pressed={action === "warranty"} onClick={() => chooseAction("warranty")}>Garantías</button>
                </nav>
                {action !== "real" && !canOperate && !creator && <p role="status">Tu perfil no tiene acceso a esta función.</p>}
                {action === "returns" || action === "warranty" ? (
                  <section className="inventory-catalog-movement">
                    <p>{action === "returns"
                      ? "Busca artículos de este inventario. La devolución aumenta su existencia en la bodega que selecciones."
                      : "Busca artículos de este inventario. La garantía queda pendiente y separada de las existencias disponibles hasta su revisión."}</p>
                    <label className="inventory-catalog-search">
                      Buscar producto por SKU, nombre o referencia
                      <input type="search" value={search} maxLength={120} placeholder="Escribe un SKU o nombre de este inventario" onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
                    </label>
                    {globalItems.error ? <Failure message={globalItems.error} retry={globalItems.reload} /> : !globalItems.data ? <p role="status">Cargando artículos de todos los inventarios…</p> : (
                      <>
                        {!canOperate ? <p role="status">Tu perfil puede consultar, pero no registrar movimientos.</p> : action === "returns" ? (
                          <form className="inventory-catalog-movement-form" onSubmit={saveReturn}>
                            <label>Artículo
                              <select name="item_id" required value={selectedItemId} onChange={(event) => chooseMovementItem(event.target.value)}>
                                <option value="">Selecciona un artículo</option>
                                {globalItems.data.items.map((item) => <option key={item.id} value={item.id}>{item.documented_code || "Sin SKU"} · {item.reference || "Sin descripción"} · {TYPES.find((entry) => entry.id === item.inventory_type)?.name}</option>)}
                              </select>
                            </label>
                            <p className="inventory-catalog-origin">Inventario: {TYPES.find((entry) => entry.id === globalItems.data?.items.find((item) => item.id === selectedItemId)?.inventory_type)?.name ?? "Selecciona un artículo"}</p>
                            <label>Bodega que recibe
                              <select name="warehouse_id" required value={movementWarehouseId} onChange={(event) => setMovementWarehouseId(event.target.value)} disabled={!selectedItemId}>
                                <option value="">Selecciona bodega</option>
                                {(globalItems.data.items.find((item) => item.id === selectedItemId)?.warehouses ?? []).map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}
                              </select>
                            </label>
                            <label>Cantidad<input name="quantity" type="number" min="0.000001" step="any" required /></label>
                            <label>Fecha<input name="date" type="date" defaultValue={localDate()} required /></label>
                            <label>Factura o soporte<input name="reference" maxLength={120} required placeholder="Número de factura, remisión o soporte" /></label>
                            <label>Motivo de devolución<input name="note" maxLength={500} required placeholder="Describe el motivo" /></label>
                            {movementError && <p role="alert">{movementError}</p>}
                            <button type="submit" disabled={movementBusy || !selectedItemId || !movementWarehouseId}>{movementBusy ? "Guardando…" : "Registrar devolución"}</button>
                          </form>
                        ) : (
                          <form className="inventory-catalog-movement-form" onSubmit={saveWarranty}>
                            <label>Artículo
                              <select name="item_id" required value={selectedItemId} onChange={(event) => chooseMovementItem(event.target.value)}>
                                <option value="">Selecciona un artículo</option>
                                {globalItems.data.items.map((item) => <option key={item.id} value={item.id}>{item.documented_code || "Sin SKU"} · {item.reference || "Sin descripción"} · {TYPES.find((entry) => entry.id === item.inventory_type)?.name}</option>)}
                              </select>
                            </label>
                            <p className="inventory-catalog-origin">Inventario: {TYPES.find((entry) => entry.id === globalItems.data?.items.find((item) => item.id === selectedItemId)?.inventory_type)?.name ?? "Selecciona un artículo"}</p>
                            <label>Bodega que recibe
                              <select name="warehouse_id" required value={movementWarehouseId} onChange={(event) => setMovementWarehouseId(event.target.value)} disabled={!selectedItemId}>
                                <option value="">Selecciona bodega</option>
                                {(globalItems.data.items.find((item) => item.id === selectedItemId)?.warehouses ?? []).map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}
                              </select>
                            </label>
                            <label>Cantidad recibida<input name="quantity" type="number" min="0.000001" step="any" required /></label>
                            <label>Fecha de recepción<input name="date" type="date" defaultValue={localDate()} required /></label>
                            <label>Cliente<input name="customer" maxLength={180} required /></label>
                            <label>Factura o soporte de venta<input name="reference" maxLength={120} placeholder="Número de factura o soporte" /></label>
                            <label>Falla reportada<input name="issue" maxLength={500} required placeholder="Describe la falla reportada" /></label>
                            <label>Observación<input name="note" maxLength={500} placeholder="Dato adicional, si aplica" /></label>
                            {movementError && <p role="alert">{movementError}</p>}
                            <button type="submit" disabled={movementBusy || !selectedItemId || !movementWarehouseId}>{movementBusy ? "Guardando…" : "Registrar garantía pendiente"}</button>
                          </form>
                        )}
                        <Pages page={page} size={globalItems.data.page_size} total={globalItems.data.total} change={setPage} />
                      </>
                    )}
                    <h3>{action === "returns" ? "Devoluciones registradas en esta bodega" : "Garantías registradas en esta bodega"}</h3>
                    {(action === "returns" ? returnHistory.error : warrantyHistory.error)
                      ? <Failure message={(action === "returns" ? returnHistory.error : warrantyHistory.error) ?? "No se pudo cargar el historial."} retry={action === "returns" ? returnHistory.reload : warrantyHistory.reload} />
                      : !(action === "returns" ? returnHistory.data : warrantyHistory.data)
                        ? <p role="status">Cargando historial…</p>
                        : (
                          <>
                            <div className="hub-table inventory-catalog-table">
                              <table>
                                <thead><tr><th>Fecha</th><th>SKU</th><th>Ítem</th><th>Inventario</th><th>Cantidad</th><th>{action === "returns" ? "Soporte / motivo" : "Cliente / falla"}</th><th>Estado</th></tr></thead>
                                <tbody>{((action === "returns" ? returnHistory.data?.items : warrantyHistory.data?.items) ?? []).map((entry) => (
                                  <tr key={entry.id}>
                                    <td>{entry.occurred_on ?? entry.received_on}</td>
                                    <td><strong>{entry.documented_code ?? "—"}</strong></td>
                                    <td>{entry.item_reference ?? "—"}{entry.variant && <small>{entry.variant}</small>}</td>
                                    <td>{TYPES.find((item) => item.id === entry.inventory_type)?.name}</td>
                                    <td>{Number(entry.quantity).toLocaleString("es-CO")} {entry.presentation_unit ?? ""}</td>
                                    <td>{action === "returns" ? [entry.reference, entry.note].filter(Boolean).join(" · ") : [entry.customer_name, entry.reported_issue].filter(Boolean).join(" · ")}</td>
                                    <td>{action === "returns" ? "Registrada" : "Pendiente de revisión"}</td>
                                  </tr>
                                ))}</tbody>
                              </table>
                            </div>
                            <Pages
                              page={page}
                              size={(action === "returns" ? returnHistory.data : warrantyHistory.data)?.page_size ?? 50}
                              total={(action === "returns" ? returnHistory.data : warrantyHistory.data)?.total ?? 0}
                              change={setPage}
                            />
                          </>
                        )}
                  </section>
                ) : (
                  <>
                <label className="inventory-catalog-search">
                  Buscar por SKU, nombre o variante
                  <input type="search" value={search} maxLength={120} placeholder="Escribe un código o nombre" onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
                </label>
                {rows.error ? <Failure message={rows.error} retry={rows.reload} /> :
                !rows.data ? <p role="status">Cargando referencias…</p> : (
                  <>
                    <div className="hub-table inventory-catalog-table">
                      <table>
                        <thead><tr>
                          <th>SKU</th><th>Ítem</th><th>Familia</th><th>Unidad</th>
                          {action === "real" ? <><th>Existencia disponible</th><th>Último inicio</th><th>Último cierre</th></> :
                          action === "opening" || action === "closing" ? <><th>Existencia del sistema</th><th>Conteo físico anterior</th><th>Conteo físico</th><th>Alerta</th><th></th></> :
                          <><th>Existencia actual</th><th>{action === "initial" ? "Cantidad inicial" : "Diferencia (+/-)"}</th><th>Observación</th><th></th></>}
                        </tr></thead>
                        <tbody>
                          {rows.data.items.map((item) => {
                            const expected = Number(item.current_quantity ?? 0);
                            const physical = Number(item.opening_quantity ?? item.closing_quantity ?? 0);
                            const latestDate = action === "opening" ? item.opening_occurred_on : item.closing_occurred_on;
                            const mayRecord = action === "initial" ? creator && item.current_quantity == null : action === "adjustment" ? creator : canOperate;
                            return (
                              <tr key={item.id}>
                                <td><strong>{item.documented_code || "Pendiente"}</strong></td>
                                <td>{item.reference || "Sin descripción"}{item.variant && <small>{item.variant}</small>}</td>
                                <td>{item.family || "—"}</td><td>{item.presentation_unit || "—"}</td>
                                {action === "real" ? <>
                                  <td>{item.current_quantity == null ? "Sin inventario inicial" : expected.toLocaleString("es-CO")}</td>
                                  <td>{item.opening_quantity == null ? "—" : `${Number(item.opening_quantity).toLocaleString("es-CO")} · ${item.opening_occurred_on ?? ""}`}</td>
                                  <td>{item.closing_quantity == null ? "—" : `${Number(item.closing_quantity).toLocaleString("es-CO")} · ${item.closing_occurred_on ?? ""}`}</td>
                                </> : action === "opening" || action === "closing" ? <>
                                  <td>{item.current_quantity == null ? "Sin inventario inicial" : expected.toLocaleString("es-CO")}</td>
                                  <td>{latestDate ? `${physical.toLocaleString("es-CO")} · ${latestDate}` : "Sin conteo registrado"}</td>
                                  <td colSpan={3}>{mayRecord ? <form className="inventory-catalog-entry" onSubmit={(event) => saveEntry(item, event)}>
                                    <input name="quantity" type="number" min="0" step="any" required aria-label="Cantidad física" placeholder="Cantidad" />
                                    <input name="date" type="date" defaultValue={localDate()} required aria-label="Fecha del conteo" />
                                    <input name="note" required maxLength={500} placeholder="Observación" aria-label="Observación" />
                                    <button type="submit" disabled={saving === item.id}>{saving === item.id ? "Guardando…" : "Guardar conteo"}</button>
                                    {rowErrors[item.id] && <span role="alert">{rowErrors[item.id]}</span>}
                                  </form> : <span>Sin permiso</span>}</td>
                                </> : <>
                                  <td>{item.current_quantity == null ? "Sin inventario inicial" : expected.toLocaleString("es-CO")}</td>
                                  <td colSpan={3}>{mayRecord ? <form className="inventory-catalog-entry" onSubmit={(event) => saveEntry(item, event)}>
                                    <input name="quantity" type="number" step={action === "initial" ? "any" : "any"} min={action === "initial" ? 0 : undefined} required placeholder={action === "initial" ? "Cantidad inicial" : "Diferencia (+/-)"} aria-label={action === "initial" ? "Cantidad inicial" : "Diferencia"} />
                                    <input name="note" required maxLength={500} placeholder="Motivo u observación" aria-label="Motivo u observación" />
                                    <button type="submit" disabled={saving === item.id}>{saving === item.id ? "Guardando…" : "Guardar"}</button>
                                    {rowErrors[item.id] && <span role="alert">{rowErrors[item.id]}</span>}
                                  </form> : action === "initial" && item.current_quantity != null ? <span>Inventario inicial ya registrado; no se puede repetir.</span> : <span>Sin permiso</span>}</td>
                                </>}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <Pages page={page} size={rows.data.page_size} total={rows.data.total} change={setPage} />
                  </>
                )}                  </>
                )}
              </>            ) : (
              <>
                <label className="inventory-catalog-search">
                  Buscar por SKU, nombre o variante
                  <input type="search" value={search} maxLength={120} placeholder="Escribe un código o nombre" onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
                </label>
                {rows.error ? <Failure message={rows.error} retry={rows.reload} /> :
                !rows.data ? <p role="status">Cargando referencias…</p> : (
                  <>
                    <div className="hub-table inventory-catalog-table">
                      <table>
                        <thead><tr><th>SKU</th><th>Ítem</th><th>Familia</th><th>Presentación</th><th>Estado del código</th><th>Acción</th></tr></thead>
                        <tbody>{rows.data.items.map((item) => (
                          <tr key={item.id}>
                            <td><strong>{item.documented_code || "Pendiente"}</strong></td>
                            <td>{item.reference || "Sin descripción"}{item.variant && <small>{item.variant}</small>}</td>
                            <td>{item.family || "—"}</td><td>{item.presentation_unit || "—"}</td>
                            <td>{item.sku_status || (item.documented_code ? "Documentado" : "Requiere código")}</td>
                            <td>{canOperate ? <button type="button" className="inventory-catalog-delete" disabled={saving === item.id} onClick={() => deleteItem(item)}>{saving === item.id ? "Eliminando…" : "Eliminar"}</button> : "—"}</td>
                          </tr>
                        ))}</tbody>
                      </table>
                    </div>
                    <Pages page={page} size={rows.data.page_size} total={rows.data.total} change={setPage} />
                  </>
                )}
              </>
            )}
          </section>
        </>
      )}
      <style jsx>{`
        .inventory-catalog-lead{margin:0 0 1.2rem;color:#536173;font-size:1rem}
        .inventory-catalog-types{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:.7rem;margin:1rem 0}
        .inventory-catalog-types button{min-height:70px;text-align:left;border:1px solid #d8dee7;background:white;border-radius:12px;padding:.85rem 1rem;color:#26354b;cursor:pointer}
        .inventory-catalog-types button[aria-pressed=true]{border-color:#c9a928;box-shadow:0 0 0 1px #c9a928}
        .inventory-catalog-panel{border:1px solid #d8dee7;border-radius:14px;padding:1.1rem;background:white}
        .inventory-catalog-heading{display:flex;align-items:center;justify-content:space-between;gap:1rem;border-bottom:1px solid #e1e5eb;padding-bottom:.9rem;margin-bottom:.8rem}
        .inventory-catalog-heading h2{margin:.1rem 0;font-size:1.4rem;color:#26354b}
        .inventory-catalog-heading p{margin:.25rem 0;color:#687487}
        .inventory-catalog-eyebrow{font-size:.75rem!important;font-weight:700;letter-spacing:.08em;color:#8a7427!important}
        .inventory-catalog-heading-actions,.inventory-catalog-tabs,.inventory-catalog-actions{display:flex;gap:.5rem;flex-wrap:wrap}
        .inventory-catalog-heading-actions button,.inventory-catalog-tabs button,.inventory-catalog-actions button,.inventory-catalog-entry button{border:1px solid #d8dee7;background:white;border-radius:8px;padding:.6rem .75rem;color:#26354b;cursor:pointer}
        .inventory-catalog-heading-actions .inventory-catalog-create{background:#d8bb42;border-color:#d8bb42;font-weight:700}
        .inventory-catalog-tabs button[aria-pressed=true],.inventory-catalog-actions button[aria-pressed=true]{background:#26384f;color:white}
        .inventory-catalog-actions{margin:.8rem 0}
        .inventory-catalog-search{display:grid;gap:.35rem;margin:1rem 0;font-size:.86rem;font-weight:600}
        .inventory-catalog-search input{max-width:500px;border:1px solid #cbd3df;border-radius:8px;padding:.7rem}
        .inventory-catalog-table{overflow-x:auto}
        .inventory-catalog-table small{display:block;color:#687487;margin-top:.2rem}
        .inventory-catalog-success{padding:.65rem .8rem;background:#f0f8ef;border-radius:8px;color:#315a31}
        .inventory-catalog-warehouses{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:1rem;padding:1rem 0}
        .inventory-catalog-warehouses article{border:1px solid #e0e5ec;border-radius:12px;padding:1rem}
        .inventory-catalog-warehouses h3{margin:.1rem 0 .5rem}
        .inventory-catalog-warehouses p{color:#687487}
        .inventory-catalog-warehouses button{border:0;border-radius:8px;background:#26384f;color:white;padding:.65rem .85rem;cursor:pointer}
        .inventory-catalog-dialog-backdrop{position:fixed;inset:0;background:#10203788;z-index:1000;display:grid;place-items:center;padding:1rem}
        .inventory-catalog-dialog{width:min(540px,100%);max-height:90vh;overflow:auto;background:white;border-radius:14px;padding:1.3rem;display:grid;gap:.8rem}
        .inventory-catalog-dialog label{display:grid;gap:.35rem;font-weight:600}
        .inventory-catalog-dialog input{border:1px solid #cbd3df;border-radius:8px;padding:.7rem}
        .inventory-catalog-dialog-actions{display:flex;justify-content:flex-end;gap:.5rem}
        .inventory-catalog-entry{display:flex;align-items:center;gap:.4rem;flex-wrap:wrap}
        .inventory-catalog-entry input{max-width:170px;border:1px solid #cbd3df;border-radius:7px;padding:.55rem}
        .inventory-catalog-entry span{color:#a45128;font-size:.8rem}
        .inventory-catalog-movement{margin:1rem 0}
        .inventory-catalog-movement-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:.8rem;align-items:end;border:1px solid #e0e5ec;border-radius:12px;padding:1rem;margin:1rem 0}
        .inventory-catalog-movement-form label{display:grid;gap:.35rem;font-weight:600}
        .inventory-catalog-movement-form input,.inventory-catalog-movement-form select{width:100%;border:1px solid #cbd3df;border-radius:8px;padding:.65rem;background:white}
        .inventory-catalog-movement-form button{border:0;border-radius:8px;background:#26384f;color:white;padding:.7rem .9rem;cursor:pointer}
        .inventory-catalog-origin{color:#687487;margin:0}
        .inventory-catalog-delete{border:1px solid #c55050;background:white;color:#a22;border-radius:7px;padding:.45rem .65rem;cursor:pointer}
        .inventory-catalog-delete:disabled{opacity:.5;cursor:wait}
        @media(max-width:640px){.inventory-catalog-heading{align-items:start;flex-direction:column}}
      `}</style>
    </Frame>
  );
}
