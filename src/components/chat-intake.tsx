"use client";

import { type ReactNode, useContext, useEffect, useState } from "react";
import { CashHistory } from "./cash-history";
import { PublicWorkspace } from "@/lib/jornada-permissions";
import { getSupabaseClient, publicRpc } from "@/lib/supabase/client";

const uploadsPath = "/cargas/";
const inventoryPath = "/inventario-central/documentos/";
const privateEntry = "?ingresar=1";
const labels: Record<string, string> = {
  producto_terminado: "Producto terminado",
  materia_prima: "Materia prima",
  insumos_fabricacion: "Insumos de fabricación",
  chatarra: "Chatarra",
  maquinaria_activos: "Maquinaria y activos",
  materiales_terceros: "Materiales de terceros",
};
export type Batch = {
  id: string;
  title: string;
  source_file: string;
  inventory_type: string;
  period_label: string;
  cutoff_date: string | null;
  total: number;
};
export type Row = {
  id: string;
  source_row: number;
  documented_code: string | null;
  reference: string | null;
  variant: string | null;
  family: string | null;
  category: string | null;
  location: string | null;
  documented_quantity: number | null;
  presentation_unit: string | null;
  source_data: Record<string, unknown>;
};
export type Snapshot = { items: Row[]; total: number; page_size: number };
type Upload = {
  id: string;
  filename: string;
  created_at: string;
  person: string | null;
  note: string;
  batch: string | null;
  bytes: number | null;
  source: string;
  downloadable: boolean;
};
type CashFile = Pick<Upload, "id" | "filename" | "bytes">;
type DownloadedFile = { filename: string; content: string };

async function rpc<T>(
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const client = getSupabaseClient();
  if (!client) throw Error("La conexión institucional no está disponible.");
  const { data, error } = await client.rpc(name, args);
  if (error) {
    throw Error(
      error.code === "42501"
        ? "Tu usuario no tiene permiso para esta consulta."
        : "No se pudo consultar la plataforma. Intenta actualizar la vista.",
    );
  }
  return data as T;
}

export function useData<T>(
  name: string,
  params: Record<string, unknown>,
  enabled = true,
  load = rpc<T>,
) {
  const key = JSON.stringify(params);
  const [version, setVersion] = useState(0);
  const request = JSON.stringify([name, key, version, enabled]);
  const [result, setResult] = useState<
    { request: string; data?: T; error?: string }
  >();
  useEffect(() => {
    let current = true;
    if (enabled) {
      load(name, JSON.parse(key)).then((data) => {
        if (current) setResult({ request, data });
      }, (reason: Error) => {
        if (current) setResult({ request, error: reason.message });
      });
    }
    return () => {
      current = false;
    };
  }, [name, key, enabled, request, load]);
  return {
    data: result?.request === request ? result.data : undefined,
    error: result?.request === request ? result.error : undefined,
    reload: () => setVersion((v) => v + 1),
  };
}

export function Frame(
  { title, section, children, embedded = false }: {
    title: string;
    section: "files" | "inventory";
    children: ReactNode;
    embedded?: boolean;
  },
) {
  const guest = useContext(PublicWorkspace);
  const entry = guest ? "" : privateEntry;
  const Container = embedded ? "section" : "main";
  return (
    <Container className={embedded ? "hub inventory-catalog-embedded" : "hub"}>
      {!embedded && <header className="hub-head">
        <div>
          <a href="/">Trefil OS</a>
          <h1>{title}</h1>
        </div>
        <nav className="hub-actions" aria-label="Documentos e integraciones">
          {section === "files"
            ? (
              <>
                <a href={inventoryPath + entry}>Inventarios documentales</a>
                <a href="/desarrolladores/">
                  {guest ? "Ver integraciones" : "Conectar ChatGPT"}
                </a>
              </>
            )
            : (
              <>
                <a href="/inventario-central/">Inventario central</a>
                <a href={uploadsPath + entry}>Bandeja de cargas</a>
              </>
            )}
        </nav>
      </header>}
      {children}
    </Container>
  );
}
export function Pages(
  { page, size, total, change }: {
    page: number;
    size: number;
    total: number;
    change: (page: number) => void;
  },
) {
  const last = Math.max(1, Math.ceil(total / size));
  return (
    <nav className="hub-pages" aria-label="Paginación">
      <button disabled={page <= 1} onClick={() => change(page - 1)}>
        Anterior
      </button>
      <span>Página {page} de {last}</span>
      <button disabled={page >= last} onClick={() => change(page + 1)}>
        Siguiente
      </button>
    </nav>
  );
}
export function Failure({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div role="alert" className="hub-error">
      {message} <button onClick={retry}>Reintentar</button>
    </div>
  );
}

function saveFile(file: DownloadedFile) {
  const bytes = Uint8Array.from(atob(file.content), (ch) => ch.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const cashStatementSourceNames = new Set([
  "MovimientosTusCuentasBancolombia11Mar2026.xlsx",
  "Reporte movimientos Mastershop desde el inicio.xlsx",
  "Faltantes cuentas - banco Juan.xlsx",
]);

export function PublicCashFiles({ supportOnly = false }: { supportOnly?: boolean }) {
  const files = useData<CashFile[] | null>("cash_history_public_files", {}, true, publicRpc<CashFile[] | null>);
  const visible = files.data?.filter((file) => !supportOnly || cashStatementSourceNames.has(file.filename));
  const [downloading, setDownloading] = useState("");
  const [error, setError] = useState("");

  async function download(id: string) {
    setError("");
    setDownloading(id);
    try {
      const file = await publicRpc<DownloadedFile | null>("cash_history_public_file", { p_id: id });
      if (!file) throw new Error("El archivo ya no está disponible.");
      saveFile(file);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo descargar el archivo.");
    } finally {
      setDownloading("");
    }
  }

  return (
    <section id={supportOnly ? "soportes-caja" : "archivos-caja"}>
      <h2>{supportOnly ? "Soportes de extractos y conciliación" : "Archivos originales de Caja"}</h2>
      {error && <p role="alert">{error}</p>}
      {files.error ? (
        <Failure message={files.error} retry={files.reload} />
      ) : files.data === undefined ? (
        <p role="status">Consultando los archivos Excel…</p>
      ) : visible?.length ? (
        <div className="hub-table">
          <table>
            <caption>{visible.length} {supportOnly ? "soportes Excel disponibles" : "archivos Excel disponibles"}</caption>
            <thead>
              <tr><th scope="col">Archivo</th><th scope="col">Tamaño</th><th scope="col">Descarga</th></tr>
            </thead>
            <tbody>
              {visible.map((file) => (
                <tr key={file.id}>
                  <td>{file.filename}</td>
                  <td>{file.bytes === null ? "—" : `${Math.ceil(file.bytes / 1024).toLocaleString("es-CO")} KB`}</td>
                  <td><button
                    type="button"
                    aria-label={`Descargar ${file.filename}`}
                    disabled={Boolean(downloading)}
                    onClick={() => void download(file.id)}
                  >{downloading === file.id ? "Descargando…" : "Descargar"}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>No hay archivos Excel publicados.</p>
      )}
    </section>
  );
}

export function PublicCashArchive() {
  return (
    <>
      <nav className="hub-actions" aria-label="Histórico de Caja">
        <a href="#caja-historica">Movimientos y saldos</a>
        <a href="#archivos-caja">Ver Excel originales</a>
      </nav>
      <CashHistory expanded publicData />
      <PublicCashFiles />
    </>
  );
}

export function ChatUploads() {
  const guest = useContext(PublicWorkspace);
  const [page, setPage] = useState(1);
  const [downloadError, setDownloadError] = useState("");
  const [downloading, setDownloading] = useState("");
  const [uploading, setUploading] = useState(false);
  const [receipt, setReceipt] = useState("");
  const [uploadError, setUploadError] = useState("");
  const files = useData<
    {
      files: Upload[];
      total: number;
      chat_total: number;
      can_upload: boolean;
      archive_shift_needed: boolean;
    }
  >("chat_uploads", {
    p_id: null,
    p_offset: (page - 1) * 30,
  }, !guest);
  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get("archivo");
    setReceipt("");
    setUploadError("");
    if (!(file instanceof File) || !file.size || file.size > 4194304) {
      setUploadError("Selecciona un archivo de hasta 4 MiB.");
      return;
    }
    setUploading(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parts: string[] = [];
      for (let start = 0; start < bytes.length; start += 16384) {
        parts.push(
          String.fromCharCode(...bytes.subarray(start, start + 16384)),
        );
      }
      const id = await rpc<string>("receive_platform_file", {
        p_name: file.name,
        p_mime: file.type || "application/octet-stream",
        p_content: btoa(parts.join("")),
      });
      setReceipt(file.name + " · " + id);
      form.reset();
      setPage(1);
      files.reload();
    } catch (error) {
      setUploadError(
        error instanceof Error
          ? error.message
          : "La carga no pudo completarse.",
      );
    } finally {
      setUploading(false);
    }
  }
  async function download(id: string) {
    setDownloadError("");
    setDownloading(id);
    try {
      const file = await rpc<DownloadedFile>(
        "chat_uploads",
        { p_id: id, p_offset: 0 },
      );
      saveFile(file);
    } catch (e) {
      setDownloadError(
        e instanceof Error ? e.message : "No se pudo descargar el archivo.",
      );
    } finally {
      setDownloading("");
    }
  }
  return (
    <Frame title="Bandeja de cargas" section="files">
      {guest ? (
        <PublicCashArchive />
      ) : (
        <>
          <CashHistory />
          <div className="hub-filters">
            <p>
              Consulta los archivos recibidos y los inventarios que ya se
              importaron.
            </p>
            <button onClick={files.reload}>Actualizar</button>
          </div>
          {files.data?.can_upload && (
            <form className="hub-form" onSubmit={upload}>
              <label>
                Subir un documento (hasta 4 MiB)<input
                  type="file"
                  name="archivo"
                  required
                  disabled={uploading}
                />
              </label>
              <button type="submit" disabled={uploading}>
                {uploading ? "Guardando…" : "Guardar archivo"}
              </button>
            </form>
          )}
          {receipt && (
            <p role="status" className="hub-notice">
              Archivo guardado. Comprobante {receipt}
            </p>
          )}
          {uploadError && (
            <p role="alert" className="hub-error">{uploadError}</p>
          )}
          {files.data?.chat_total === 0 && (
            <p>
              Todavía no se ha recibido un envío desde ChatGPT para esta cuenta.
              {" "}
              <a href="/desarrolladores/">Configurar la conexión</a>
            </p>
          )}
          {files.data?.archive_shift_needed && (
            <p>
              Para consultar también los originales privados de SharePoint,{" "}
              <a href="/usuario/?ingresar=1">abre tu jornada</a>.
            </p>
          )}
          {downloadError && <p role="alert">{downloadError}</p>}
          {files.error
            ? <Failure message={files.error} retry={files.reload} />
            : !files.data
            ? <p role="status">Consultando archivos…</p>
            : !files.data.total
            ? <p>Todavía no hay documentos visibles para tu usuario.</p>
            : (
              <>
                <div className="hub-table">
                  <table>
                    <caption>
                      {files.data.total} documentos y lotes disponibles
                    </caption>
                    <thead>
                      <tr>
                        <th>Archivo</th>
                        <th>Origen</th>
                        <th>Fecha en Colombia</th>
                        <th>Resultado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {files.data.files.map((f) => (
                        <tr key={f.id}>
                          <td>
                            {f.downloadable
                              ? (
                                <button
                                  disabled={!!downloading}
                                  onClick={() => void download(f.id)}
                                >
                                  {downloading === f.id
                                    ? "Descargando…"
                                    : f.filename}
                                </button>
                              )
                              : (
                                <a href={inventoryPath + privateEntry + "&lote=" + f.batch}>
                                  {f.filename}
                                </a>
                              )}
                            <small>
                              {f.bytes === null
                                ? ""
                                : Math.ceil(f.bytes / 1024) + " KB · "}
                              {f.id}
                            </small>
                          </td>
                          <td>
                            {f.source}
                            {f.person && <small>{f.person}</small>}
                          </td>
                          <td>
                            {new Date(f.created_at).toLocaleString("es-CO", {
                              timeZone: "America/Bogota",
                            })}
                          </td>
                          <td>
                            {f.note}
                            {f.batch && (
                              <p>
                                <a href={inventoryPath + privateEntry + "&lote=" + f.batch}>
                                  Abrir lote
                                </a>
                              </p>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pages
                  page={page}
                  size={30}
                  total={files.data.total}
                  change={setPage}
                />
              </>
            )}
        </>
      )}
    </Frame>
  );
}

export function DocumentInventory() {
  const guest = useContext(PublicWorkspace);
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  useEffect(() => {
    setSelected(new URLSearchParams(location.search).get("lote") || "");
  }, []);
  const batches = useData<Batch[]>("inventory_documents_batches", {}, !guest);
  const batch = batches.data?.find((b) => b.id === selected) ??
    (!selected ? batches.data?.[0] : undefined);
  const rows = useData<Snapshot>("inventory_documents_snapshot", {
    p_batch_id: batch?.id,
    p_search: search,
    p_page: page,
  }, !guest && !!batch);
  function choose(id: string) {
    setSelected(id);
    setSearch("");
    setPage(1);
    const url = new URL(location.href);
    url.searchParams.set("lote", id);
    history.replaceState(null, "", url);
  }
  return (
    <Frame title="Inventarios documentales" section="inventory">
      {guest ? (
        <section>
          <h2>Lotes de prueba</h2>
          <p>No hay inventarios documentales de prueba.</p>
        </section>
      ) : (
        <>
          {batches.error
            ? <Failure message={batches.error} retry={batches.reload} />
            : !batches.data
            ? <p role="status">Consultando lotes…</p>
            : !batches.data.length
            ? <p>Todavía no hay inventarios documentales.</p>
            : (
              <>
                <div className="hub-stats">
                  <section>
                    <strong>{batches.data.length}</strong>
                    <small>Lotes cargados</small>
                  </section>
                  <section>
                    <strong>
                      {batches.data.reduce((sum, b) => sum + b.total, 0)
                        .toLocaleString("es-CO")}
                    </strong>
                    <small>Filas documentadas</small>
                  </section>
                </div>
                <div className="hub-filters">
                  <label>
                    Lote de origen<select
                      value={batch?.id || ""}
                      onChange={(e) => choose(e.target.value)}
                    >
                      {!batch && (
                        <option value="">Elige un lote disponible</option>
                      )}
                      {batches.data.map((b) => (
                        <option value={b.id} key={b.id}>
                          {labels[b.inventory_type]} · {b.period_label} ·{" "}
                          {b.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Buscar en el lote<input
                      type="search"
                      value={search}
                      maxLength={120}
                      placeholder="Código, referencia o ubicación"
                      onChange={(e) => {
                        setSearch(e.target.value);
                        setPage(1);
                      }}
                    />
                  </label>
                </div>
                {batch && (
                  <>
                    <h2>{batch.title}</h2>
                    <p>
                      {batch.source_file} · {batch.period_label}
                      {batch.cutoff_date ? " · Corte " + batch.cutoff_date : ""}
                    </p>
                    {rows.error
                      ? <Failure message={rows.error} retry={rows.reload} />
                      : !rows.data
                      ? <p role="status">Consultando filas…</p>
                      : (
                        <>
                          <div className="hub-table">
                            <table>
                              <caption>
                                {rows.data.total} filas{" "}
                                {search ? "encontradas" : "documentadas"}
                              </caption>
                              <thead>
                                <tr>
                                  <th>Fila</th>
                                  <th>Código</th>
                                  <th>Referencia</th>
                                  <th>Ubicación</th>
                                  <th>Cantidad documental</th>
                                  <th>Origen</th>
                                </tr>
                              </thead>
                              <tbody>
                                {rows.data.items.map((r) => (
                                  <tr key={r.id}>
                                    <td>{r.source_row}</td>
                                    <td>{r.documented_code || "—"}</td>
                                    <td>
                                      {r.reference || r.family || r.category ||
                                        "Sin referencia"}
                                      <small>{r.variant}</small>
                                    </td>
                                    <td>{r.location || "—"}</td>
                                    <td>
                                      {r.documented_quantity ?? "Sin dato"}{" "}
                                      {r.presentation_unit}
                                    </td>
                                    <td>
                                      <details>
                                        <summary>Ver campos</summary>
                                        <dl>
                                          {Object.entries(r.source_data ?? {})
                                            .map(([k, v]) => (
                                              <div key={k}>
                                                <dt>{k}</dt>
                                                <dd>
                                                  {v == null
                                                    ? "Sin dato"
                                                    : typeof v === "object"
                                                    ? JSON.stringify(v)
                                                    : String(v)}
                                                </dd>
                                              </div>
                                            ))}
                                        </dl>
                                      </details>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          <Pages
                            page={page}
                            size={rows.data.page_size}
                            total={rows.data.total}
                            change={setPage}
                          />
                        </>
                      )}
                  </>
                )}
              </>
            )}
        </>
      )}
    </Frame>
  );
}
