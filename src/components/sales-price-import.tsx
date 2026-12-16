"use client";

import ExcelJS from "exceljs";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { AlertCircle, CheckCircle2, FileSpreadsheet, LoaderCircle, Upload } from "lucide-react";
import { formatCOP, todayBogota } from "@/lib/finance";
import { getSupabaseClient } from "@/lib/supabase/client";

type PriceList = "general" | "vendedores" | "mas_20";
type ImportEntry = {
  sku: string;
  list: PriceList;
  price: string;
  effectiveDate: string;
  source: string;
};
type ImportPlan = {
  entries: ImportEntry[];
  products: number;
  appliedProducts: number;
  reviewProducts: number;
  noPriceProducts: number;
  undatedProducts: number;
};

function cellText(row: ExcelJS.Row, column: number): string {
  const cell = row.getCell(column);
  const value = cell.value;
  if (value == null) return "";
  if (typeof value === "object") {
    if ("text" in value && typeof value.text === "string") return value.text.trim();
    if ("richText" in value && Array.isArray(value.richText))
      return value.richText.map((part) => part.text).join("").trim();
  }
  return cell.text.trim() || String(value).trim();
}

function cellNumber(row: ExcelJS.Row, column: number): string {
  const value = row.getCell(column).value;
  if (typeof value === "number" && Number.isFinite(value)) return value.toFixed(2);
  const raw = cellText(row, column).replace(/[^\d,.-]/g, "");
  if (!raw) return "";
  const normalized = raw.includes(",")
    ? raw.replace(/\./g, "").replace(",", ".")
    : raw.replace(/\./g, "");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? parsed.toFixed(2) : "";
}

function effectiveDate(raw: string): { date: string; undated: boolean } {
  const value = raw.trim().toLocaleLowerCase("es-CO").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const match = value.match(/([a-z]+)\s+(\d{4})/);
  if (!match) return { date: todayBogota(), undated: true };
  const months: Record<string, string> = {
    enero: "01", febrero: "02", marzo: "03", abril: "04", mayo: "05", junio: "06",
    julio: "07", agosto: "08", septiembre: "09", setiembre: "09", octubre: "10",
    noviembre: "11", diciembre: "12",
  };
  const month = months[match[1]];
  return month ? { date: match[2] + "-" + month + "-01", undated: false } : { date: todayBogota(), undated: true };
}

function parseWorkbook(buffer: ArrayBuffer): Promise<ImportPlan> {
  const workbook = new ExcelJS.Workbook();
  const mainSheet = "Precios_PT";
  const crossCheckSheet = "Cruce_Mercury";
  const instructionsSheet = "Instrucciones";
  return workbook.xlsx.load(buffer).then((loaded) => {
    const sheet = loaded.getWorksheet(mainSheet);
    if (!sheet || !loaded.getWorksheet(crossCheckSheet) || !loaded.getWorksheet(instructionsSheet))
      throw new Error("El archivo no corresponde a la lista autorizada de Producto terminado.");
    const seen = new Set<string>();
    const entries: ImportEntry[] = [];
    let appliedProducts = 0;
    let reviewProducts = 0;
    let noPriceProducts = 0;
    let undatedProducts = 0;
    for (let index = 2; index <= sheet.rowCount; index++) {
      const row = sheet.getRow(index);
      const sku = cellText(row, 1).toUpperCase();
      if (!sku) continue;
      if (!/^PT-\d{4}$/.test(sku) || seen.has(sku))
        throw new Error("El archivo tiene un SKU fuera del maestro autorizado o repetido: " + sku + ".");
      seen.add(sku);
      const status = cellText(row, 11).toLocaleUpperCase("es-CO");
      if (status.startsWith("REVISAR")) {
        reviewProducts++;
        continue;
      }
      if (!status.startsWith("APLICAR")) {
        noPriceProducts++;
        continue;
      }
      appliedProducts++;
      const validity = effectiveDate(cellText(row, 10));
      if (validity.undated) undatedProducts++;
      const source = cellText(row, 9) || "Fuente indicada en el archivo autorizado";
      const general = cellNumber(row, 5);
      const seller = cellNumber(row, 7);
      const volume = cellNumber(row, 8);
      if (general) entries.push({ sku, list: "general", price: general, effectiveDate: validity.date, source });
      if (seller) entries.push({ sku, list: "vendedores", price: seller, effectiveDate: validity.date, source });
      if (volume) entries.push({ sku, list: "mas_20", price: volume, effectiveDate: validity.date, source });
      if (!general && !seller && !volume)
        throw new Error("La referencia " + sku + " está marcada APLICAR, pero no tiene precio para cargar.");
    }
    if (seen.size !== 285)
      throw new Error("El archivo debe contener exactamente 285 SKU autorizados de Producto terminado; se encontraron " + seen.size + ".");
    return {
      entries,
      products: seen.size,
      appliedProducts,
      reviewProducts,
      noPriceProducts,
      undatedProducts,
    };
  });
}

async function deterministicUuid(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const bytes = Array.from(new Uint8Array(digest).slice(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

const listNames: Record<PriceList, string> = {
  general: "General",
  vendedores: "Vendedores",
  mas_20: "+20 unidades",
};

export function SalesPriceImport({refresh}:{refresh:()=>void}) {
  const input = useRef<HTMLInputElement>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [productionHost, setProductionHost] = useState(false);

  useEffect(() => {
    setProductionHost(["www.trefielectric.com","trefielectric.com","trefil-os-administrativo914.vercel.app"].includes(window.location.hostname));
  }, []);

  async function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    setPlan(null);
    setError("");
    setNotice("");
    setDone(0);
    if (!file) return;
    try {
      const parsed = parseWorkbook(await file.arrayBuffer());
      setPlan(await parsed);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo leer el Excel.");
    }
  }

  async function importPrices() {
    if (!productionHost) {
      setError("La carga está bloqueada en esta vista previa; se habilitará al publicar en la página oficial.");
      return;
    }
    if (!plan || busy) return;
    const client = getSupabaseClient();
    if (!client) {
      setError("No hay conexión con el espacio de Trefil OS.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    setDone(0);
    const reason = "Carga autorizada desde el Excel de precios de Producto terminado; se importan únicamente filas marcadas APLICAR.";
    try {
      const { data: sessionData, error: sessionError } = await client.auth.getSession();
      if (sessionError || !sessionData.session) throw new Error("Inicia sesión en Equipo para cargar precios.");
      const current = await client.rpc("plant_current_prices");
      if (current.error) throw new Error("No se pudieron verificar los precios ya cargados.");
      const keyOf = (row: {lista:string;codigo:string;precio:string|number;vigente:string}) =>
        [row.lista,row.codigo.trim().toUpperCase(),Number(row.precio).toFixed(2),row.vigente].join("|");
      const existing = new Set((current.data ?? []).map((row: {lista:string;codigo:string;precio:string|number;vigente:string}) => keyOf(row)));
      const pending = plan.entries.filter(entry => !existing.has(keyOf({lista:entry.list,codigo:entry.sku,precio:entry.price,vigente:entry.effectiveDate})));
      const alreadyLoaded = plan.entries.length - pending.length;
      if (!pending.length) {
        setDone(plan.entries.length);
        setNotice("Estas tarifas ya estaban cargadas con la misma vigencia. No se crearon duplicados.");
        window.dispatchEvent(new Event("trefil:prices-updated"));
        return;
      }
      if (alreadyLoaded) setNotice(alreadyLoaded + " tarifas ya estaban cargadas; solo se agregarán las pendientes.");
      const batchSize = 8;
      for (let start = 0; start < pending.length; start += batchSize) {
        const batch = pending.slice(start, start + batchSize);
        await Promise.all(batch.map(async (entry) => {
          const key = [entry.list, entry.sku, entry.effectiveDate, entry.price].join("|");
          const target = await deterministicUuid("sales-price-target|" + key);
          const request = await deterministicUuid("sales-price-request|" + key);
          const { error: rpcError } = await client.rpc("plant_command", {
            area: "produccion",
            action: "crear",
            target,
            expected: 0,
            body: {
              tipo: "precio",
              titulo: "Precio Producto terminado · " + listNames[entry.list] + " · " + entry.sku,
              lista: entry.list,
              codigo: entry.sku,
              precio: entry.price,
              vigente: entry.effectiveDate,
            },
            reason,
            request,
          });
          if (rpcError) throw new Error(entry.sku + " · " + listNames[entry.list] + ": " + rpcError.message);
        }));
        setDone(alreadyLoaded + Math.min(start + batch.length, pending.length));
      }
      window.dispatchEvent(new Event("trefil:prices-updated"));
      setNotice((pending.length) + " tarifas cargadas por SKU; " + alreadyLoaded + " ya existían. Solo se incluyeron filas APLICAR.");
      refresh();
    } catch (cause) {
      setError((cause instanceof Error ? cause.message : "No se pudo completar la carga.") +
        " Se guardan con trazabilidad y puedes reintentar el mismo archivo sin duplicar las líneas ya cargadas.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sales-price-import">
      <input ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={selectFile} />
      <p className="sales-form-note">
        Carga el Excel autorizado. Se vincula por los 285 SKU del maestro y se conservan los precios como versiones; no se crean ni modifican productos.
      </p>
      <div className="sales-actions sales-actions-inner">
        <button type="button" className="button button-secondary" disabled={busy} onClick={() => input.current?.click()}>
          <FileSpreadsheet size={15} /> Seleccionar Excel
        </button>
      </div>
      {plan && (
        <div className="sales-price-import-summary">
          <strong>{plan.products} SKU revisados · {plan.entries.length} precios para cargar</strong>
          <small>{plan.appliedProducts} referencias APLICAR · {plan.reviewProducts} por revisar · {plan.noPriceProducts} sin precio.</small>
          {plan.undatedProducts > 0 && <small>{plan.undatedProducts} referencias no traen vigencia en la fuente; se usaría la fecha de carga ({todayBogota()}).</small>}
          {!productionHost && <small>Vista previa: la carga está bloqueada para proteger los precios oficiales.</small>}
          {busy && <small>Procesando {done} de {plan.entries.length} precios…</small>}
          {!busy && done > 0 && done < plan.entries.length && <small>Carga parcial: {done} de {plan.entries.length}. Reintenta el mismo archivo para completar.</small>}
          <div className="sales-actions sales-actions-inner">
            <button type="button" className="button button-primary" disabled={busy || !productionHost} onClick={importPrices}>
              {busy ? <LoaderCircle size={15} className="spin" /> : <Upload size={15} />}
              {busy ? "Cargando…" : !productionHost ? "Disponible al publicar" : done === plan.entries.length ? "Verificar / reintentar" : "Importar precios APLICAR"}
            </button>
          </div>
        </div>
      )}
      {notice && <p className="sales-form-note" role="status"><CheckCircle2 size={15} /> {notice}</p>}
      {error && <p className="sales-form-note sales-price-error" role="alert"><AlertCircle size={15} /> {error}</p>}
    </div>
  );
}