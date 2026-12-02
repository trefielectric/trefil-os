const LIMIT = 4 * 1024 * 1024;
const scheme = [{ type: "oauth2", scopes: [] }];
const file = {
  type: "object",
  additionalProperties: false,
  properties: {
    download_url: { type: "string" },
    file_id: { type: "string" },
    mime_type: { type: "string" },
    file_name: { type: "string" },
  },
  required: ["download_url", "file_id"],
};
const types = [
  "producto_terminado",
  "materia_prima",
  "insumos_fabricacion",
  "chatarra",
  "maquinaria_activos",
  "materiales_terceros",
];
const aliases: Record<string, string[]> = {
  reference: [
    "referencia",
    "referencia documentada",
    "nombre",
    "producto",
    "descripcion",
    "activo",
    "material",
    "reference",
  ],
  code: [
    "codigo",
    "codigo documentado",
    "sku",
    "codigo sku",
    "codigo de producto",
    "documented_code",
  ],
  quantity: [
    "cantidad",
    "cantidad documentada",
    "existencia",
    "existencias",
    "saldo",
    "documented_quantity",
  ],
  family: ["familia", "family"],
  category: ["categoria", "category"],
  variant: ["variante", "variant"],
  unit: [
    "unidad",
    "unidad de presentacion",
    "presentacion",
    "presentation_unit",
  ],
  owner: ["propietario", "titular", "owner"],
  location: ["ubicacion", "bodega", "location"],
};
const annotations = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
  idempotentHint: true,
};
export const uploadTools = [
  {
    name: "trefil_importar_onedrive",
    title: "Importar el original de OneDrive",
    description:
      "Guarda en Trefil OS el archivo de OneDrive recuperado con Microsoft SharePoint fetch(download_raw_file=true). Usa el file_uri devuelto como archivo, el enlace institucional del elemento como origen y el tamaño en bytes de Microsoft. Para carpetas recorre sus elementos y conserva el comprobante de cada archivo. Máximo 4 MiB por archivo.",
    inputSchema: {
      type: "object",
      properties: {
        archivo: file,
        origen: {
          type: "string",
          description:
            "web_url del archivo de Trefielectric en OneDrive o SharePoint",
        },
        bytes: { type: "integer", minimum: 1, maximum: 4194304 },
      },
      required: ["archivo", "origen", "bytes"],
      additionalProperties: false,
    },
    securitySchemes: scheme,
    annotations,
    _meta: { "openai/fileParams": ["archivo"] },
  },
  {
    name: "trefil_subir_archivo",
    title: "Guardar un archivo en Trefil OS",
    description:
      "Guarda una copia privada del adjunto indicado por la persona en la bandeja Cargas de ChatGPT y devuelve un comprobante. Máximo 4 MiB por archivo. Sirve para documentos, soportes e imágenes.",
    inputSchema: {
      type: "object",
      properties: { archivo: file },
      required: ["archivo"],
      additionalProperties: false,
    },
    securitySchemes: scheme,
    annotations,
    _meta: { "openai/fileParams": ["archivo"] },
  },
  {
    name: "trefil_guardar_texto",
    title: "Guardar información escrita en Trefil OS",
    description:
      "Guarda el texto que la persona pide cargar en la plataforma y devuelve el enlace al comprobante. Conserva el texto original.",
    inputSchema: {
      type: "object",
      properties: {
        nombre: { type: "string", maxLength: 200 },
        texto: { type: "string", minLength: 1, maxLength: 200000 },
      },
      required: ["nombre", "texto"],
      additionalProperties: false,
    },
    securitySchemes: scheme,
    annotations,
  },
  {
    name: "trefil_importar_inventario",
    title: "Importar un inventario de Excel o CSV",
    description:
      "Lee directamente el adjunto, guarda el original y carga sus filas en Inventario central como lote documental. Usa el tipo y período indicados por la persona o el archivo. En libros con varias hojas indica la hoja. Usa columnas solo para encabezados no reconocidos. El conteo físico no cambia.",
    inputSchema: {
      type: "object",
      properties: {
        archivo: file,
        tipo: { type: "string", enum: types },
        periodo: { type: "string", minLength: 1, maxLength: 60 },
        corte: { type: "string", format: "date" },
        hoja: { type: "string" },
        fila_encabezados: { type: "integer", minimum: 1, maximum: 100 },
        columnas: {
          type: "object",
          properties: Object.fromEntries(
            Object.keys(aliases).map(
              (k) => [k, {
                type: "string",
                description: "Encabezado exacto de la columna de origen",
              }],
            ),
          ),
          additionalProperties: false,
        },
      },
      required: ["archivo", "tipo", "periodo"],
      additionalProperties: false,
    },
    securitySchemes: scheme,
    annotations,
    _meta: { "openai/fileParams": ["archivo"] },
  },
];
class InputError extends Error {}
const invalid = (msg: string): never => {
  throw new InputError(msg);
};
function sourceURL(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return invalid("El adjunto no contiene una dirección válida.");
  }
  const host = url.hostname.toLowerCase();
  const trusted = host === "files.oaiusercontent.com" ||
    host.endsWith(".oaiusercontent.com") ||
    ((host === "chatgpt.com" || host === "chat.openai.com") &&
      url.pathname.startsWith("/backend-api/")) ||
    (host.endsWith(".blob.core.windows.net") && url.searchParams.has("sig") &&
      url.searchParams.has("se"));
  if (
    !trusted || url.protocol !== "https:" || url.port || url.username ||
    url.password
  ) {
    invalid(
      "Usa un archivo adjunto del chat. Su dirección de descarga no está admitida.",
    );
  }
  return url;
}
export async function readAttachment(
  input: unknown,
  get: typeof fetch = fetch,
) {
  const f = input as {
    file_id?: string;
    download_url?: string;
    file_name?: string;
    mime_type?: string;
  };
  if (
    !f || typeof f.file_id !== "string" || !f.file_id ||
    typeof f.download_url !== "string"
  ) invalid("Adjunta un archivo al mensaje.");
  let url = sourceURL(f.download_url!);
  const signal = AbortSignal.timeout(20000);
  for (let i = 0; i <= 3; i++) {
    const response = await get(url, {
      redirect: "manual",
      credentials: "omit",
      signal,
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const loc = response.headers.get("location");
      await response.body?.cancel();
      if (!loc) invalid("No se pudo descargar el adjunto.");
      url = sourceURL(new URL(loc!, url).href);
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      invalid("El adjunto no está disponible. Vuelve a adjuntarlo al chat.");
    }
    if (Number(response.headers.get("content-length")) > LIMIT) {
      await response.body!.cancel();
      invalid("El archivo supera 4 MiB.");
    }
    const parts: Uint8Array[] = [];
    let size = 0;
    const reader = response.body!.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > LIMIT) {
          await reader.cancel();
          invalid("El archivo supera 4 MiB.");
        }
        parts.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    if (!size) invalid("El archivo está vacío.");
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.length;
    }
    const mime = (f.mime_type || response.headers.get("content-type") ||
      "application/octet-stream").split(";")[0];
    const suffix = mime.includes("spreadsheetml")
      ? ".xlsx"
      : mime.includes("csv")
      ? ".csv"
      : mime === "application/pdf"
      ? ".pdf"
      : "";
    const filename = (f.file_name || ("Adjunto-" + f.file_id + suffix)).replace(
      /[\\/\x00-\x1f]/g,
      "_",
    ).trim().slice(0, 220);
    return { bytes, filename, mime };
  }
  return invalid("La descarga del archivo tiene demasiadas redirecciones.");
}
const norm = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(
    /[^a-z0-9]+/g,
    " ",
  ).trim();
type GridRow = { line: number; values: string[] };
function csvRows(bytes: Uint8Array, headerLine: number): GridRow[] {
  let s: string;
  try {
    s = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    s = new TextDecoder("windows-1252").decode(bytes);
  }
  s = s.replace(/^\uFEFF/, "");
  if (s.includes("\0")) invalid("El archivo no parece ser CSV o Excel.");
  const first =
    s.split(/\r?\n/).slice(headerLine - 1).find((line) => line.trim()) || "";
  const scrub = first.replace(/"(?:[^"]|"")*"/g, "");
  const sep =
    [",", ";", "\t"].sort((a, b) =>
      scrub.split(b).length - scrub.split(a).length
    )[0];
  const grid: GridRow[] = [];
  let fields: string[] = [],
    value = "",
    quoted = false,
    closed = false,
    line = 1,
    start = 1;
  function cell() {
    if (fields.length >= 120) invalid("La hoja supera 120 columnas.");
    fields.push(value);
    value = "";
    closed = false;
  }
  function row() {
    cell();
    if (fields.some((v) => v.trim())) {
      grid.push({ line: start, values: fields });
    }
    fields = [];
    if (grid.length > 5100) invalid("La hoja supera 5.000 registros.");
  }
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          value += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else {
        value += c;
        if (c === "\n") line++;
      }
      continue;
    }
    if (c === sep) {
      cell();
      continue;
    }
    if (c === "\r" || c === "\n") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row();
      start = ++line;
      continue;
    }
    if (c === '"' && !value && !closed) {
      quoted = true;
      continue;
    }
    if (closed && c.trim()) {
      invalid("Revisa las comillas en la fila " + start + ".");
    }
    value += c;
  }
  if (quoted) invalid("El CSV contiene comillas sin cerrar.");
  row();
  return grid;
}
async function workbookRows(
  bytes: Uint8Array,
  sheetName: string,
): Promise<{ name: string; grid: GridRow[] }> {
  const { unzipSync } = await import("npm:fflate@0.8.2");
  let expanded = 0, files = 0;
  unzipSync(bytes, {
    filter: (entry) => {
      expanded += entry.originalSize;
      if (++files > 3000 || expanded > 24 * 1024 * 1024) {
        invalid("El libro descomprimido es demasiado grande.");
      }
      return false;
    },
  });
  const { default: ExcelJS } = await import("npm:exceljs@4.4.0");
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes as any);
  const sheets = book.worksheets.filter((s) => s.state === "visible");
  const ws = sheetName
    ? sheets.find((s) => s.name === sheetName)
    : (sheets.length === 1 ? sheets[0] : undefined);
  if (!ws) {
    return invalid(
      "Indica una hoja visible. Hojas disponibles: " +
        sheets.map((s) => s.name).join(", ").slice(0, 400),
    );
  }
  const grid: GridRow[] = [];
  ws.eachRow((row) => {
    if (grid.length >= 5100 || row.cellCount > 120) {
      invalid("La hoja supera el límite de filas o columnas.");
    }
    const values: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell, n) => {
      const v = cell.value;
      if (
        cell.type === ExcelJS.ValueType.Formula && cell.result === undefined
      ) {
        invalid(
          "La celda " + cell.address +
            " contiene una fórmula sin resultado guardado.",
        );
      }
      const result = cell.type === ExcelJS.ValueType.Formula ? cell.result : v;
      values[n - 1] = result instanceof Date
        ? result.toISOString().slice(0, 10)
        : cell.type === ExcelJS.ValueType.Formula
        ? String(result ?? "")
        : cell.text || "";
    });
    if (values.some((v) => v.trim())) grid.push({ line: row.number, values });
  });
  return { name: ws.name, grid };
}
export async function parseInventory(
  bytes: Uint8Array,
  args: Record<string, any>,
) {
  const parsed = bytes[0] === 80 && bytes[1] === 75
    ? await workbookRows(bytes, String(args.hoja || ""))
    : { name: "", grid: csvRows(bytes, Number(args.fila_encabezados || 1)) };
  const [head, ...rows] = parsed.grid.filter((r) =>
    r.line >= Number(args.fila_encabezados || 1)
  );
  if (!head || !rows.length || rows.length > 5000) {
    invalid("Se requiere una tabla de 1 a 5.000 filas con encabezados.");
  }
  const headers = head.values.map((h) => h.trim()),
    normalized = headers.map(norm);
  if (headers.some((h) => !h) || new Set(normalized).size !== headers.length) {
    invalid("Se requieren encabezados únicos y con nombre.");
  }
  const map: Record<string, number> = {};
  for (const [key, names] of Object.entries(aliases)) {
    const override = args.columnas?.[key];
    const matches = normalized.map((h, i) =>
      (override
          ? norm(String(override)) === h
          : names.some((n) => norm(n) === h))
        ? i
        : -1
    ).filter((i) => i >= 0);
    if (matches.length > 1 || override && matches.length !== 1) {
      invalid("Indica un encabezado único para " + key + ".");
    }
    if (matches.length === 1) map[key] = matches[0];
  }
  if (map.code === undefined && map.reference === undefined) {
    invalid("Indica la columna de referencia o código del producto.");
  }
  const result = rows.map(({ line, values }) => {
    if (values.slice(headers.length).some((v) => v.trim())) {
      invalid("Hay valores sin encabezado en la fila " + line + ".");
    }
    const record: Record<string, unknown> = {
      line,
      original: Object.fromEntries(headers.map((k, i) => [k, values[i] ?? ""])),
    };
    for (const [key, pos] of Object.entries(map)) {
      const v = (values[pos] ?? "").trim();
      if (!v) continue;
      if (key === "quantity") {
        if (!/^\d+(?:[.,]\d+)?$/.test(v)) {
          invalid(
            "Cantidad inválida en la fila " + line +
              ". Usa números sin separadores de miles.",
          );
        }
        record[key] = v.replace(",", ".");
      } else record[key] = v;
    }
    if (!record.code && !record.reference) {
      invalid("Falta la referencia o el código en la fila " + line + ".");
    }
    return record;
  });
  return { sheet: parsed.name, rows: result };
}
function base64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x6000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x6000));
  }
  return btoa(s);
}
type Service = {
  rpc: (
    name: string,
    data: any,
  ) => PromiseLike<
    { data: any; error: { message: string; code?: string } | null }
  >;
};
export async function receiveUpload(
  client: Service,
  tool: string,
  args: Record<string, any>,
) {
  try {
    const isText = tool === "trefil_guardar_texto",
      inventory = tool === "trefil_importar_inventario";
    if (
      isText &&
      (typeof args.texto !== "string" || !args.texto.trim() ||
        args.texto.length > 200000)
    ) invalid("Falta el texto o supera 200.000 caracteres.");
    if (
      inventory &&
      (!types.includes(args.tipo) || typeof args.periodo !== "string" ||
        !args.periodo.trim() || args.periodo.length > 60)
    ) invalid("Indica el tipo y el período del inventario.");
    const f = isText
      ? {
        filename: String(args.nombre || "Información").replace(
          /[\\/\x00-\x1f]/g,
          "_",
        ).slice(0, 200).replace(/(?:\.txt)?$/i, ".txt"),
        mime: "text/plain",
        bytes: new TextEncoder().encode(args.texto),
      }
      : await readAttachment(args.archivo);
    if (
      inventory && !/\.xlsx$|\.csv$|\.tsv$/i.test(f.filename) &&
      !/(csv|spreadsheetml|tab-separated)/i.test(f.mime) &&
      !(!args.archivo?.file_name &&
        /^(application\/octet-stream|text\/plain)$/i.test(f.mime))
    ) {
      invalid(
        "Para importar filas adjunta un Excel .xlsx o CSV. Para conservar otro formato usa Guardar archivo.",
      );
    }
    const fromDrive = tool === "trefil_importar_onedrive";
    let source = "";
    if (fromDrive) {
      let url: URL;
      try {
        url = new URL(args.origen);
      } catch {
        return invalid("Falta el enlace al original en OneDrive.");
      }
      if (
        url.protocol !== "https:" ||
        !["trefielectric.sharepoint.com", "trefielectric-my.sharepoint.com"]
          .includes(url.host) ||
        url.username || url.password
      ) invalid("Se requiere un archivo del OneDrive institucional.");
      const guid = url.searchParams.get("sourcedoc");
      url.search = "";
      url.hash = "";
      if (guid && /^[{}0-9a-f-]+$/i.test(guid)) {
        url.searchParams.set("sourcedoc", guid);
      }
      source = url.href;
      if (!Number.isInteger(args.bytes) || args.bytes !== f.bytes.length) {
        invalid(
          "La descarga no coincide con el tamaño del original de OneDrive.",
        );
      }
    }
    const parsed = inventory
      ? await parseInventory(f.bytes, args)
      : { sheet: "", rows: [] };
    const common = {
      p_name: f.filename,
      p_mime: f.mime,
      p_content: base64(f.bytes),
    };
    const { data, error } = fromDrive
      ? await client.rpc("developer_receive_onedrive", {
        ...common,
        p_url: source,
        p_size: f.bytes.length,
      })
      : await client.rpc("developer_receive_chat_upload", {
        ...common,
        p_type: inventory ? args.tipo : "",
        p_period: inventory ? args.periodo : "",
        p_cutoff: inventory ? args.corte || null : null,
        p_sheet: parsed.sheet,
        p_rows: parsed.rows,
      });
    if (error) {
      if (error.code === "42501") {
        invalid("Tu cuenta ya no tiene permiso para esta carga.");
      }
      throw Error("storage");
    }
    return {
      content: [{
        type: "text",
        text: JSON.stringify({
          ...data,
          archivo: f.filename,
          enlace: "https://project-kmpca.vercel.app/cargas/?ingresar=1",
          ...(data.lote
            ? {
              inventario:
                "https://project-kmpca.vercel.app/inventario-central/documentos/?ingresar=1&lote=" +
                data.lote,
            }
            : {}),
        }),
      }],
    };
  } catch (e) {
    return {
      isError: true,
      content: [{
        type: "text",
        text: e instanceof InputError
          ? e.message
          : "No se pudo completar la carga. Revisa el archivo o reintenta; se conserva una sola copia por carga.",
      }],
    };
  }
}
