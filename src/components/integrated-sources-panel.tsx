'use client';

import { useEffect, useState } from 'react';
import { Archive, Boxes, ExternalLink, RefreshCw } from 'lucide-react';
import { getSupabaseClient } from '@/lib/supabase/client';

type AlegraSummary = { ready: boolean; batch?: { contacts: number; products: number; invoices: number; completed_at: string } };
type InventorySummary = { total: number; sources: { source: string; total: number; linked: number }[] };
type DataState = { loading: boolean; signedIn: boolean; alegra?: AlegraSummary; inventory?: InventorySummary; alegraError?: string; inventoryError?: string };
const count = new Intl.NumberFormat('es-CO');

export function IntegratedSourcesPanel({ allowAlegra, allowInventory }: { allowAlegra: boolean; allowInventory: boolean }) {
  const [data, setData] = useState<DataState>({ loading: true, signedIn: false });

  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) { setData({ loading: false, signedIn: false }); return; }
    let active = true;
    const load = async () => {
      const { data: { session } } = await client.auth.getSession();
      if (!active) return;
      if (!session) { setData({ loading: false, signedIn: false }); return; }
      setData({ loading: true, signedIn: true });
      const [alegra, inventory] = await Promise.all([
        allowAlegra ? client.rpc('alegra_snapshot', { p_kind: 'summary', p_search: '', p_page: 1, p_page_size: 1 }) : Promise.resolve({ data: null, error: { message: 'Este perfil no tiene permiso para consultar Alegra.' } }),
        allowInventory ? client.rpc('central_inventory', { p_source: 'todos', p_search: '', p_page: 1 }) : Promise.resolve({ data: null, error: { message: 'Este perfil no tiene permiso para consultar Inventario.' } }),
      ]);
      if (!active) return;
      setData({ loading: false, signedIn: true,
        alegra: alegra.data as AlegraSummary | undefined, alegraError: alegra.error?.message,
        inventory: inventory.data as InventorySummary | undefined, inventoryError: inventory.error?.message,
      });
    };
    void load();
    const { data: { subscription } } = client.auth.onAuthStateChange(() => { void load(); });
    return () => { active = false; subscription.unsubscribe(); };
  }, [allowAlegra, allowInventory]);

  return <section className="panel" style={{ padding: 18, marginBottom: 16 }} aria-label="Fuentes empresariales integradas">
    <div className="panel-header"><div><h2>Fuentes empresariales</h2><p>Datos importados que puedes consultar sin mezclarlos con los libros operativos.</p></div><Archive size={19}/></div>
    {!data.signedIn && <p role="status">Inicia sesión con tu cuenta institucional para cargar los datos compartidos.</p>}
    {data.loading && data.signedIn && <p role="status"><RefreshCw size={15} className="spin"/> Consultando las fuentes compartidas…</p>}
    {!data.loading && data.signedIn && <div className="stat-grid" style={{ marginTop: 12 }}>
      <article className="stat-card"><div className="stat-top"><span>Histórico de Alegra</span><Archive size={16}/></div>
        {data.alegra?.ready && data.alegra.batch ? <><div className="metric-value">{count.format(data.alegra.batch.invoices)} facturas</div><div className="stat-bottom"><span>{count.format(data.alegra.batch.contacts)} clientes · {count.format(data.alegra.batch.products)} productos</span><button className="text-button" onClick={() => { window.location.hash = '#alegra'; }}>Abrir histórico <ExternalLink size={14}/></button></div></> : <p>{data.alegraError || 'No hay un lote reconciliado disponible.'}</p>}
      </article>
      <article className="stat-card"><div className="stat-top"><span>Inventario central</span><Boxes size={16}/></div>
        {data.inventory ? <><div className="metric-value">{count.format(data.inventory.total)} productos</div><div className="stat-bottom"><span>{data.inventory.sources.reduce((n, row) => n + row.linked, 0)} vinculados a bodega</span><a className="text-button" href="/inventario-central/">Abrir inventario <ExternalLink size={14}/></a></div></> : <p>{data.inventoryError || 'No se pudo consultar esta fuente.'}</p>}
      </article>
    </div>}
    <p className="muted" style={{ margin: '12px 0 0' }}>El histórico de Alegra no crea pagos ni saldos de Caja. Las existencias importadas no se consideran recibidas en producción hasta documentar y aceptar su origen.</p>
  </section>;
}
