'use client';
import { lazy, Suspense, useContext, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { PublicWorkspace } from '@/lib/jornada-permissions';
import { getSupabaseClient } from '@/lib/supabase/client';
import { Badge, Empty, Field, Modal } from './ui';
import { SharePointCustomers } from './sharepoint-customers';

import { SalesReceipts } from './sales-receipts';
import { usePlantPrices } from './sales-plant-prices';
import { SalesPriceImport } from './sales-price-import';
import type { ViewProps } from './view-helpers';
import * as sales from '@/lib/sales';
import type { SalesCategory, SalesLine } from '@/lib/sales';
import type { Support } from '@/lib/finance';
import { formatCOP, todayBogota } from '@/lib/finance';
import { BadgeDollarSign, Boxes, BriefcaseBusiness, CheckCircle2, ClipboardCheck, FileText, HandCoins, Package, PackageCheck, Plus, ReceiptText, RefreshCcw, Search, ShieldCheck, ShoppingCart, Trash2, Truck, UsersRound, X } from 'lucide-react';

const InvoiceHistory = lazy(() => import('./invoice-history').then(({InvoiceHistory}) => ({default: InvoiceHistory})));
type Tab='summary'|'products'|'orders'|'invoices'|'receipts'|'quotes'|'external'|'warranties'|'lots'|'prices'|'closure'|'commissions'|'customers'|'inventory';
type Mode='product'|'customer'|'seller'|'price'|'quote'|'order'|'dispatch'|'return'|'week'|'payment'|'apply'|'warranty'|'decision'|null;
type DraftSalesLine=Omit<SalesLine,'id'>&{key:string};
const tabs:{id:Tab;label:string;icon:typeof ShoppingCart}[]=[
  {id:'summary',label:'Resumen',icon:ShoppingCart},{id:'products',label:'Productos',icon:Package},{id:'orders',label:'Órdenes de pedido',icon:ClipboardCheck},{id:'invoices',label:'Facturación',icon:ReceiptText},{id:'receipts',label:'Recaudos',icon:HandCoins},{id:'quotes',label:'Cotizaciones',icon:FileText},{id:'external',label:'Vendedores externos',icon:Truck},{id:'warranties',label:'Garantías',icon:ShieldCheck},{id:'lots',label:'Lotes',icon:PackageCheck},{id:'prices',label:'Listas de precios',icon:BadgeDollarSign},{id:'closure',label:'Inventario de cierre',icon:ClipboardCheck},{id:'commissions',label:'Comisiones',icon:BriefcaseBusiness},{id:'customers',label:'Clientes',icon:UsersRound},{id:'inventory',label:'Inventario disponible',icon:Boxes},
];
const categoryLabels:Record<SalesCategory,string>={TFI:'TFI · Venta por internet',TFF:'TFF · Producto Trefielectric/Mercury',TFM:'TFM · Servicio de maquila',TFR:'TFR · Cobre o aluminio',TFC:'TFC · Chatarra',TFMP:'TFMP · Maquinaria a pedido',TFMI:'TFMI · Maquinaria de inventario',GAR:'GAR · Reemplazo por garantía',EXTERNAL:'Vendedor externo'};
const statusLabels:Record<string,string>={draft:'Borrador',requested:'Solicitada',ready:'Lista para entregar',dispatched:'Despachada',delivered:'Entregada',cancelled:'Anulada',pending:'Pendiente',partially_paid:'Abonada parcialmente',paid:'Pagada',annulled:'Anulada',reported:'Reportado',confirmed:'Confirmada',received:'Recibida',rejected:'No procede',accepted:'Procede',replacement_created:'Reemplazo creado',refunded:'Reembolsada'};
const tone=(status:string)=>['paid','delivered','confirmed','accepted'].includes(status)?'green':['cancelled','annulled','rejected'].includes(status)?'red':['reported','pending','requested','received'].includes(status)?'orange':'blue';
const service=(category:SalesCategory)=>category==='TFM'||category==='TFMP';
const categoryTypes:Partial<Record<SalesCategory,string[]>>={TFI:['finished'],TFF:['finished'],TFR:['raw_material'],TFC:['scrap'],TFMI:['asset'],EXTERNAL:['finished'],GAR:['finished','raw_material','supply','scrap','asset']};

function supportFrom(form:FormData,name='support',photo=false):Support{const value=String(form.get(name)??'').trim();if(!value)throw new Error('Registra la referencia del soporte.');return {name:value,type:photo?'image/jpeg':'application/pdf',size:0};}
function value(form:FormData,name:string){return String(form.get(name)??'').trim();}
function amount(value:string){const cleaned=value.replace(/[$.\s]/g,'').replace(',','.');const number=Number(cleaned);if(!Number.isFinite(number)||number<0)throw new Error('El valor debe ser numérico y no negativo.');return number.toFixed(2);}
function qty(value:string){const number=Number(value.replace(',','.'));if(!Number.isFinite(number)||number<=0)throw new Error('La cantidad debe ser mayor que cero.');return number.toFixed(6);}

export function SalesModule(props:ViewProps){
  const guest=useContext(PublicWorkspace);
  const module=sales.getSalesState(props.state);const dashboard=sales.getSalesDashboard(props.state);const [tab,setTab]=useState<Tab>('summary');const [mode,setMode]=useState<Mode>(null);const [entityId,setEntityId]=useState('');
  useEffect(() => {
    const openLinkedSection = () => {
      if (window.location.hash === '#ventas/clientes-sharepoint') setTab('customers');
      else if (window.location.hash === '#ventas/facturas') setTab('invoices');
    };
    openLinkedSection();
    window.addEventListener('hashchange', openLinkedSection);
    return () => window.removeEventListener('hashchange', openLinkedSection);
  }, []);
  const selectTab = (next: Tab) => {
    setTab(next);
    if (window.location.hash.startsWith('#ventas/') || next === 'customers' || next === 'invoices') {
      window.history.replaceState(null, '', next === 'customers' ? '#ventas/clientes-sharepoint' : next === 'invoices' ? '#ventas/facturas' : '#ventas');
    }
  };
  const open=(next:Mode,id='')=>{setEntityId(id);setMode(next);};const close=()=>{setMode(null);setEntityId('');};
  const run=(operation:(state:ViewProps['state'])=>ViewProps['state'],message:string)=>{if(props.mutate(operation,message))close();};
  return <div className="sales-module">
    <div className="sales-tabs" role="tablist" aria-label="Apartados de Ventas">{tabs.map(({id,label,icon:Icon})=><button key={id} role="tab" aria-selected={tab===id} className={tab===id?'selected':''} onClick={()=>selectTab(id)}><Icon size={15}/>{label}</button>)}</div>
    <div className="sales-actions"><button className="button button-secondary" onClick={()=>selectTab('prices')}><BadgeDollarSign size={15}/>Lista de precios</button><button className="button button-primary" onClick={()=>open('order')}><Plus size={16}/>Nueva OP</button><button className="button button-secondary" onClick={()=>open('quote')}><FileText size={15}/>Nueva cotización</button><button className="button button-secondary" onClick={()=>open('product')}><Package size={15}/>Crear producto</button><button className="button button-secondary" onClick={()=>open('customer')}><UsersRound size={15}/>Crear cliente</button></div>
    {tab==='summary'&&<section className="panel" style={{padding:18}}><strong>{guest?'Facturas de ejemplo':'Facturas importadas de Alegra'}</strong><p>{guest?'Prueba la búsqueda por número, cliente o estado.':'Consulta las facturas compartidas por el equipo. Los indicadores de abajo corresponden a la operación de este navegador.'}</p><a className="button button-primary" href="/facturas/">{guest?'Ver facturas de ejemplo':'Ver facturas de la empresa'}</a></section>}
    {tab==='summary'&&<Summary dashboard={dashboard} module={module} onOpen={setTab}/>} 
    {tab==='products'&&<Products props={props} module={module} onOpen={open}/>}
    {tab==='orders'&&<Orders props={props} module={module} onOpen={open}/>} 
    {tab==='invoices'&&<><Suspense fallback={<p>Abriendo facturas…</p>}><InvoiceHistory/></Suspense><Invoices props={props} module={module}/></>}
    {tab==='receipts'&&<SalesReceipts props={props}/>}
    {tab==='quotes'&&<Quotes props={props} module={module} onOpen={open}/>} 
    {tab==='external'&&<External props={props} module={module} onOpen={open}/>} 
    {tab==='warranties'&&<Warranties module={module} onOpen={open}/>} 
    {tab==='lots'&&<Lots props={props}/>} 
    {tab==='customers'&&<><AlegraCustomerCatalog/><SharePointCustomers/><Customers module={module} onOpen={open}/></>}
    {tab==='prices'&&<Prices props={props} module={module} onOpen={open}/>} 
    {tab==='closure'&&<Closure props={props}/>} 
    {tab==='commissions'&&<Commissions/>} 
    {tab==='inventory'&&<InventoryReadOnly props={props}/>} 
    {mode&&<SalesForm mode={mode} entityId={entityId} props={props} onClose={close} run={run}/>} 
  </div>;
}

function Summary({dashboard,module,onOpen}:{dashboard:ReturnType<typeof sales.getSalesDashboard>;module:ReturnType<typeof sales.getSalesState>;onOpen:(tab:Tab)=>void}){return <><div className="sales-stats"><Metric label="Cartera documentada" value={formatCOP(dashboard.portfolio)} note={`${dashboard.pendingInvoices} facturas con saldo`} icon={<HandCoins/>}/><Metric label="OP abiertas" value={String(dashboard.openOrders)} note="Directas, servicios y externos" icon={<ClipboardCheck/>}/><Metric label="Clientes activos" value={String(dashboard.customers)} note="Con lista asignable" icon={<UsersRound/>}/><Metric label="Garantías abiertas" value={String(dashboard.openWarranties)} note="Dictamen y solución separados" icon={<ShieldCheck/>}/></div><div className="sales-grid"><Panel title="Actividad comercial" description="Los documentos empiezan vacíos y conservan sus consecutivos.">{module.orders.length?<div className="sales-activity">{module.orders.slice(-5).reverse().map(row=><button key={row.id} onClick={()=>onOpen('orders')}><span><strong>{row.reference}</strong><small>{categoryLabels[row.category]} · {row.date}</small></span><Badge tone={tone(row.status)}>{statusLabels[row.status]}</Badge></button>)}</div>:<Empty title="Aún no hay operaciones de venta" description="Crea un cliente y registra la primera cotización u orden de pedido."/>}</Panel><Panel title="Controles que no se mezclan" description="El módulo conserva las fronteras aprobadas por el documento."><ul className="sales-rules"><li><CheckCircle2/>Facturar nunca registra un cobro.</li><li><CheckCircle2/>Una cotización no reserva inventario.</li><li><CheckCircle2/>TFM y TFMP esperan confirmación de Producción.</li><li><CheckCircle2/>Los pagos externos no bajan cartera sin Caja.</li><li><CheckCircle2/>GAR no genera una segunda venta.</li></ul></Panel></div></>}
function Metric({label,value,note,icon}:{label:string;value:string;note:string;icon:ReactNode}){return <div className="sales-metric"><span>{label}{icon}</span><strong>{value}</strong><small>{note}</small></div>}
function Panel({title,description,children}:{title:string;description:string;children:ReactNode}){return <section className="sales-panel"><header><div><h2>{title}</h2><p>{description}</p></div></header>{children}</section>}

function Orders({props,module,onOpen}:{props:ViewProps;module:ReturnType<typeof sales.getSalesState>;onOpen:(mode:Mode,id?:string)=>void}){return <Panel title="Órdenes de pedido" description="Cada categoría conserva su serie, condición de despacho y vínculo con factura.">{module.orders.length?<Table heads={['OP / cliente','Categoría y contenido','Estado','Acciones']}>{module.orders.slice().reverse().map(row=><tr key={row.id}><td><strong>{row.reference}</strong><small>{module.customers.find(item=>item.id===row.customerId)?.name} · {row.date}</small></td><td><span>{categoryLabels[row.category]}</span><small>{row.lines.map(line=>`${line.description} · ${Number(line.quantity)} ${line.unit}`).join(' · ')}</small></td><td><Badge tone={tone(row.status)}>{statusLabels[row.status]}</Badge>{row.invoiceId&&<small>Factura vinculada</small>}</td><td><div className="sales-row-actions">{service(row.category)&&row.status==='requested'&&<button onClick={()=>props.mutate(state=>sales.markSalesOrderReady(state,row.id,props.actor),'Producción confirmó la OP lista para entregar.')}>Marcar lista</button>}{!service(row.category)&&row.status==='requested'&&<button onClick={()=>onOpen('dispatch',row.id)}>Despachar</button>}{row.category==='EXTERNAL'&&row.status==='dispatched'&&!row.externalAcceptedAt&&<button onClick={()=>props.mutate(state=>sales.acceptExternalOrder(state,row.id,props.actor),'Recepción externa confirmada.')}>Aceptar recepción</button>}{row.category!=='EXTERNAL'&&row.category!=='GAR'&&!row.invoiceId&&(service(row.category)?row.status==='ready':row.status==='dispatched')&&<button onClick={()=>props.mutate(state=>sales.finalizeOrderInvoice(state,{orderId:row.id,date:todayBogota()},props.actor),'Factura guardada sin crear cobro.')}>Guardar factura</button>}</div></td></tr>)}</Table>:<Empty title="Sin órdenes de pedido" description="Crea OP directas, servicios o solicitudes para vendedores externos."/>}</Panel>}
function Invoices({props:_,module}:{props:ViewProps;module:ReturnType<typeof sales.getSalesState>}){return <Panel title="Facturas locales de Trefil OS" description="Esta pantalla consulta cartera. Los pagos se registran y verifican en Recaudos.">{module.invoices.length?<Table heads={['Serie / fecha','Cliente y categoría','Total','Cobro y saldo']}>{module.invoices.slice().reverse().map(row=><tr key={row.id}><td><strong>{row.reference}</strong><small>{row.date}</small></td><td>{module.customers.find(item=>item.id===row.customerId)?.name}<small>{categoryLabels[row.category]}</small></td><td className="numeric">{formatCOP(row.total)}</td><td><Badge tone={tone(row.status)}>{statusLabels[row.status]}</Badge><small>Aplicado verificado: {formatCOP(row.paid)} · Saldo: {formatCOP(sales.getInvoiceOutstanding(row))}</small></td></tr>)}</Table>:<Empty title="Sin facturas locales en este navegador" description="Las facturas aparecen cuando una OP cumple su condición y el usuario pulsa Guardar."/>}</Panel>}
function Products({props,module,onOpen}:{props:ViewProps;module:ReturnType<typeof sales.getSalesState>;onOpen:(mode:Mode)=>void}){const [search,setSearch]=useState('');const [status,setStatus]=useState<'all'|'active'|'inactive'>('all');const query=search.trim().toLocaleLowerCase('es-CO');const rows=module.products.filter(row=>(status==='all'||row.active===(status==='active'))&&(!query||`${row.name} ${row.sku} ${row.id} ${row.description}`.toLocaleLowerCase('es-CO').includes(query)));return <><div className="sales-catalog-toolbar"><div className="sales-catalog-filters"><button className={status==='all'?'selected':''} onClick={()=>setStatus('all')}>Todos</button><button className={status==='active'?'selected':''} onClick={()=>setStatus('active')}>Activos</button><button className={status==='inactive'?'selected':''} onClick={()=>setStatus('inactive')}>Inactivos</button></div><label className="sales-catalog-search"><Search size={17}/><input type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Buscar por nombre, SKU o ID del producto"/></label><button className="button button-primary" onClick={()=>onOpen('product')}><Plus size={16}/>Nuevo producto</button></div><Panel title="Catálogo maestro de productos" description="Productos comerciales configurados para pedidos y facturación. Crear un producto no agrega existencias.">{rows.length?<Table heads={['Producto','ID / SKU','Estado','Valor','Inventario','Tipo','Acción']}>{rows.map(row=>{const item=props.state.inventory?.items.find(item=>item.id===row.inventoryItemId);const available=item?props.state.inventory?.warehouses.filter(warehouse=>warehouse.active).reduce((sum,warehouse)=>sum+Number(salesStock(props,item.id,warehouse.id)),0):null;return <tr key={row.id}><td><strong>{row.name}</strong><small>{row.description}</small></td><td>{row.sku}<small>{row.id.slice(0,8).toUpperCase()}</small></td><td><Badge tone={row.active?'green':'neutral'}>{row.active?'Activo':'Inactivo'}</Badge></td><td className="numeric">{formatCOP(row.unitPrice)}</td><td>{available==null?'No controla stock':`${available.toLocaleString('es-CO')} ${row.unit}`}</td><td>{categoryLabels[row.category]}</td><td><button className="sales-link" onClick={()=>props.mutate(state=>sales.setSalesCatalogProductActive(state,row.id,!row.active,props.actor),row.active?'Producto desactivado sin borrar su historia.':'Producto activado nuevamente.')}>{row.active?'Desactivar':'Activar'}</button></td></tr>})}</Table>:<Empty title={module.products.length?'Sin resultados':'Catálogo comercial aún sin configurar'} description={module.products.length?'Prueba otra búsqueda o cambia el filtro.':'La lista importada de Alegra aparece abajo. Para facturar, confirma categoría, tarifa vigente y vínculo de inventario.'} action={<button className="button button-primary" onClick={()=>onOpen('product')}><Plus size={15}/>Crear producto</button>}/>}</Panel><AlegraProductCatalog/></>}

type AlegraProduct={id:string;source_code:string;name:string;reference:string|null;category:string|null;description:string|null;unit:string|null;unit_cost:number|string|null;prices:unknown;warehouse_quantities:unknown};
function AlegraProductCatalog(){
  const guest=useContext(PublicWorkspace);
  const [rows,setRows]=useState<AlegraProduct[]>([]);
  const [total,setTotal]=useState(0);
  const [search,setSearch]=useState('');
  const [page,setPage]=useState(1);
  const [loading,setLoading]=useState(false);
  const [message,setMessage]=useState('');
  useEffect(()=>{
    if(guest){setRows([]);setTotal(0);setMessage('El catálogo comercial institucional requiere iniciar sesión.');return;}
    const client=getSupabaseClient();
    if(!client){setMessage('La conexión institucional no está disponible.');return;}
    let active=true;
    const load=async()=>{
      setLoading(true);setMessage('');
      try{
        const {data:{session}}=await client.auth.getSession();
        if(!session)throw new Error('Inicia sesión para consultar el catálogo base de Alegra.');
        const {data,error}=await client.rpc('alegra_snapshot',{p_kind:'products',p_search:search,p_page:page,p_page_size:50});
        if(error)throw new Error(error.message);
        const result=data as {ready:boolean;items:AlegraProduct[];total:number};
        if(!result?.ready)throw new Error('No hay una importación reconciliada de productos.');
        if(active){setRows(result.items??[]);setTotal(result.total??0);}
      }catch(error){
        if(active){setRows([]);setTotal(0);setMessage(error instanceof Error?error.message:'No se pudo consultar el catálogo de Alegra.');}
      }finally{if(active)setLoading(false);}
    };
    const timer=setTimeout(()=>{void load();},220);
    const {data:{subscription}}=client.auth.onAuthStateChange((_event,session)=>{
      if(session)void load();
      else if(active){setRows([]);setTotal(0);setMessage('Inicia sesión para consultar el catálogo base de Alegra.');}
    });
    return()=>{active=false;clearTimeout(timer);subscription.unsubscribe();};
  },[guest,search,page]);
  const pages=Math.max(1,Math.ceil(total/50));
  return <Panel title={`Productos precargados desde Alegra${total?` · ${total}`:''}`} description="Catálogo maestro ya importado. Estos productos y sus costos históricos quedan como referencia; confirmar la tarifa de venta y la referencia de inventario antes de incorporarlos a una factura.">
    <div className="sales-catalog-toolbar"><label className="sales-catalog-search"><Search size={17}/><input type="search" value={search} onChange={event=>{setSearch(event.target.value);setPage(1);}} placeholder="Buscar por nombre, código o categoría"/></label><a className="button button-secondary" href="#alegra">Ver histórico completo</a></div>
    {message&&<p className="sales-source-note" role="status">{message}</p>}
    {loading?<p className="sales-source-note">Cargando productos importados…</p>:rows.length?<>
      <Table heads={['Producto','Código','Categoría','Unidad','Costo histórico']}>
        {rows.map(row=><tr key={row.id}><td><strong>{row.name}</strong><small>{row.reference||row.description||'Importado de Alegra'}</small></td><td>{row.source_code}</td><td>{row.category||'Sin categoría'}</td><td>{row.unit||'Sin unidad'}</td><td className="numeric">{row.unit_cost==null?'Sin costo':formatCOP(String(row.unit_cost))}</td></tr>)}
      </Table>
      <div className="sales-catalog-toolbar"><span className="sales-source-note">Página {page} de {pages} · fuente de solo lectura</span><div><button className="button button-secondary" disabled={page<=1} onClick={()=>setPage(value=>value-1)}>Anterior</button> <button className="button button-secondary" disabled={page>=pages} onClick={()=>setPage(value=>value+1)}>Siguiente</button></div></div>
    </>:!message?<Empty title="Sin productos" description="No hay coincidencias en el catálogo importado."/>:null}
  </Panel>;
}
function Quotes({props,module,onOpen}:{props:ViewProps;module:ReturnType<typeof sales.getSalesState>;onOpen:(mode:Mode,id?:string)=>void}){return <Panel title="Cotizaciones" description="Pueden combinar categorías; no reservan stock, caja ni cartera.">{module.quotes.length?<Table heads={['Cotización','Cliente','Contenido','Acción']}>{module.quotes.slice().reverse().map(row=><tr key={row.id}><td><strong>{row.reference}</strong><small>{row.date}</small></td><td>{module.customers.find(item=>item.id===row.customerId)?.name}</td><td>{row.lines.length} renglones<small>{row.lines.map(line=>categoryLabels[line.category].split(' · ')[0]).join(', ')}</small></td><td>{row.status==='draft'?<button className="sales-link" onClick={()=>props.mutate(state=>sales.convertQuoteToOrders(state,row.id,props.actor),'Cotización convertida en OP por categoría.')}>Convertir a OP</button>:<Badge tone="green">Convertida</Badge>}</td></tr>)}</Table>:<Empty title="Sin cotizaciones" description="Crea un documento informativo y conviértelo después en OP separadas." action={<button className="button button-primary" onClick={()=>onOpen('quote')}><Plus size={15}/>Nueva cotización</button>}/>}</Panel>}
function External({props,module,onOpen}:{props:ViewProps;module:ReturnType<typeof sales.getSalesState>;onOpen:(mode:Mode,id?:string)=>void}){const extOrders=module.orders.filter(row=>row.category==='EXTERNAL');return <><div className="sales-actions sales-actions-inner"><button className="button button-secondary" onClick={()=>onOpen('seller')}><Plus size={15}/>Vendedor externo</button><button className="button button-secondary" onClick={()=>onOpen('return')}><RefreshCcw size={15}/>Registrar DV</button><button className="button button-secondary" onClick={()=>onOpen('week')}><PackageCheck size={15}/>Cerrar semana</button><button className="button button-secondary" onClick={()=>onOpen('payment')}><HandCoins size={15}/>Reportar pago</button></div><div className="sales-grid"><Panel title="OP y devoluciones externas" description="Solicitado, disponible, despachado y devuelto se conservan como datos distintos.">{extOrders.length?<div className="sales-activity">{extOrders.slice().reverse().map(row=><button key={row.id}><span><strong>{row.reference}</strong><small>{module.externalSellers.find(item=>item.id===row.externalSellerId)?.name} · {row.lines.length} renglones</small></span><Badge tone={tone(row.status)}>{row.externalAcceptedAt?'Recibida':statusLabels[row.status]}</Badge></button>)}{module.externalReturns.slice().reverse().map(row=><button key={row.id} onClick={()=>row.status==='reported'&&props.mutate(state=>sales.confirmExternalReturn(state,row.id,props.actor),'DV verificada; existencias reingresadas en Inventarios.')}><span><strong>{row.reference}</strong><small>{Number(row.lines.reduce((sum,line)=>sum+Number(line.quantity),0))} unidades · {row.date}</small></span><Badge tone={tone(row.status)}>{row.status==='reported'?'Verificar DV':statusLabels[row.status]}</Badge></button>)}</div>:<Empty title="Sin actividad externa" description="Crea vendedores con iniciales y registra sus solicitudes de OP."/>}</Panel><Panel title="Pagos reportados" description="El comprobante es informativo hasta vincularse con un ingreso real de Caja.">{module.paymentReports.length?<div className="sales-activity">{module.paymentReports.slice().reverse().map(row=><button key={row.id} onClick={()=>row.status==='reported'&&onOpen('apply',row.id)}><span><strong>{formatCOP(row.amount)}</strong><small>{module.externalSellers.find(item=>item.id===row.externalSellerId)?.name} · {row.date}</small></span><Badge tone={tone(row.status)}>{row.status==='reported'?'Cruzar con Caja':statusLabels[row.status]??row.status}</Badge></button>)}</div>:<Empty title="Sin pagos reportados" description="Los reportes no reducen cartera por sí solos."/>}</Panel></div></>}
function Warranties({module,onOpen}:{module:ReturnType<typeof sales.getSalesState>;onOpen:(mode:Mode,id?:string)=>void}){return <><div className="sales-actions sales-actions-inner"><button className="button button-secondary" onClick={()=>onOpen('warranty')}><Plus size={15}/>Recibir garantía</button></div><Panel title="Garantías" description="Producción decide la procedencia; Ventas documenta la solución y conserva el destino físico.">{module.warranties.length?<Table heads={['Caso','Producto y factura','Estado','Acción']}>{module.warranties.slice().reverse().map(row=><tr key={row.id}><td><strong>{row.reference}</strong><small>{row.date} · Recibió {row.receivedBy}</small></td><td>{row.description}<small>{module.invoices.find(item=>item.id===row.invoiceId)?.reference} · {Number(row.quantity)} unidades</small></td><td><Badge tone={tone(row.status)}>{statusLabels[row.status]}</Badge></td><td>{row.status==='received'&&<button className="sales-link" onClick={()=>onOpen('decision',row.id)}>Registrar dictamen</button>}</td></tr>)}</Table>:<Empty title="Sin garantías" description="Una garantía es distinta de una DV externa o de un retorno de internet."/>}</Panel></>}
function Customers({module,onOpen}:{module:ReturnType<typeof sales.getSalesState>;onOpen:(mode:Mode)=>void}){return <><div className="sales-actions sales-actions-inner"><button className="button button-secondary" onClick={()=>onOpen('customer')}><Plus size={15}/>Crear cliente</button></div><Panel title="Clientes de operación" description="Fichas creadas para cotizaciones y órdenes de pedido; separadas del directorio histórico de Alegra.">{module.customers.length?<Table heads={['Cliente','Documento','Lista asignada','Actividad']}>{module.customers.map(row=><tr key={row.id}><td><strong>{row.name}</strong></td><td>{row.document}</td><td>{module.priceLists.find(item=>item.id===row.priceListId)?.name??'Sin lista asignada'}</td><td>{module.orders.filter(item=>item.customerId===row.id).length} OP · {module.invoices.filter(item=>item.customerId===row.id).length} facturas</td></tr>)}</Table>:<Empty title="Aún no hay fichas operativas" description="Los clientes ya importados aparecen en el directorio de Alegra, arriba. Esta lista es para los registros que ya están listos para usarse en pedidos."/>}</Panel></>}

type AlegraContact={id:string;full_name:string;identification:string|null;identification_type:string|null;person_type:string|null;department:string|null;municipality:string|null;address:string|null;country:string|null;phone:string|null;mobile:string|null;email:string|null;status:string|null;receivable_account:string|null;payable_account:string|null;payment_term:string|null;price_list:string|null;salesperson:string|null};
function AlegraCustomerCatalog(){
  const guest=useContext(PublicWorkspace);
  const [rows,setRows]=useState<AlegraContact[]>([]);
  const [total,setTotal]=useState(0);
  const [search,setSearch]=useState('');
  const [page,setPage]=useState(1);
  const [loading,setLoading]=useState(false);
  const [message,setMessage]=useState('');
  useEffect(()=>{
    if(guest){setRows([]);setTotal(0);setMessage('El directorio de clientes requiere iniciar sesión.');return;}
    const client=getSupabaseClient();
    if(!client){setMessage('La conexión institucional no está disponible.');return;}
    let active=true;
    const load=async()=>{
      setLoading(true);setMessage('');
      try{
        const {data:{session}}=await client.auth.getSession();
        if(!session)throw new Error('Inicia sesión para consultar los clientes de Alegra.');
        const {data,error}=await client.rpc('alegra_snapshot',{p_kind:'contacts',p_search:search,p_page:page,p_page_size:50});
        if(error)throw new Error(error.message);
        const result=data as {ready:boolean;items:AlegraContact[];total:number};
        if(!result?.ready)throw new Error('No hay una importación reconciliada de clientes.');
        if(active){setRows(result.items??[]);setTotal(result.total??0);}
      }catch(error){
        if(active){setRows([]);setTotal(0);setMessage(error instanceof Error?error.message:'No se pudo consultar el directorio de Alegra.');}
      }finally{if(active)setLoading(false);}
    };
    const timer=setTimeout(()=>{void load();},220);
    const {data:{subscription}}=client.auth.onAuthStateChange((_event,session)=>{
      if(session)void load();
      else if(active){setRows([]);setTotal(0);setMessage('Inicia sesión para consultar los clientes de Alegra.');}
    });
    return()=>{active=false;clearTimeout(timer);subscription.unsubscribe();};
  },[guest,search,page]);
  const pages=Math.max(1,Math.ceil(total/50));
  return <Panel title={`Clientes precargados desde Alegra${total?` · ${total}`:''}`} description="Directorio maestro importado. Búscalos aquí sin volver a cargarlos; estos datos históricos no se convierten solos en clientes operativos ni cambian facturas o cuentas por cobrar.">
    <div className="sales-catalog-toolbar"><label className="sales-catalog-search"><Search size={17}/><input type="search" value={search} onChange={event=>{setSearch(event.target.value);setPage(1);}} placeholder="Buscar por nombre, identificación o correo"/></label><a className="button button-secondary" href="#alegra">Ver histórico completo</a></div>
    {message&&<p className="sales-source-note" role="status">{message}</p>}
    {loading?<p className="sales-source-note">Cargando clientes importados…</p>:rows.length?<>
      <Table heads={['Cliente','Identificación','Contacto','Ubicación','Estado']}>
        {rows.map(row=><tr key={row.id}><td><strong>{row.full_name}</strong><small>{row.person_type||'Cliente'}</small></td><td>{row.identification||'Sin documento'}<small>{row.identification_type||''}</small></td><td>{row.mobile||row.phone||'Sin teléfono'}<small>{row.email||'Sin correo'}</small></td><td>{[row.municipality,row.department].filter(Boolean).join(', ')||'Sin ubicación'}</td><td>{row.status||'Sin estado'}</td></tr>)}
      </Table>
      <div className="sales-catalog-toolbar"><span className="sales-source-note">Página {page} de {pages} · directorio de solo lectura</span><div><button className="button button-secondary" disabled={page<=1} onClick={()=>setPage(value=>value-1)}>Anterior</button> <button className="button button-secondary" disabled={page>=pages} onClick={()=>setPage(value=>value+1)}>Siguiente</button></div></div>
    </>:!message?<Empty title="Sin clientes importados" description="No hay coincidencias en el directorio de Alegra."/>:null}
  </Panel>;
}
function Prices({props,module,onOpen}:{props:ViewProps;module:ReturnType<typeof sales.getSalesState>;onOpen:(mode:Mode)=>void}){
  const {prices,loading,message}=usePlantPrices();
  const [search,setSearch]=useState('');
  const query=search.trim().toLocaleUpperCase('es-CO');
  const inventory=props.state.inventory?.items??[];
  const allCodes=Array.from(new Set([...inventory.filter(item=>item.active&&item.inventoryType==='finished'&&/^PT-\\d{4}$/i.test(item.code)).map(item=>item.code.trim().toUpperCase()),...prices.map(row=>row.codigo.trim().toUpperCase())])).sort();
  const codes=allCodes.filter(code=>!query||code.includes(query)||module.products.some(product=>product.sku.trim().toUpperCase()===code&&product.name.toLocaleUpperCase('es-CO').includes(query))||inventory.some(item=>item.code.trim().toUpperCase()===code&&item.description.toLocaleUpperCase('es-CO').includes(query)));
  const productName=(code:string)=>module.products.find(row=>row.sku.trim().toUpperCase()===code)?.name??inventory.find(row=>row.code.trim().toUpperCase()===code)?.description??'Referencia del catálogo autorizado';
  const priceFor=(code:string,list:string)=>prices.find(row=>row.codigo===code&&row.lista===list);
  const latest=(code:string)=>prices.filter(row=>row.codigo===code).map(row=>row.vigente).sort().at(-1)??'—';
  const listName:Record<string,string>={general:'General',vendedores:'Vendedores',mas_20:'+20 unidades'};
  return <>
    <div className="sales-actions sales-actions-inner"><button className="button button-secondary" onClick={()=>onOpen('price')}><Plus size={15}/>Registrar precio manual</button></div>
    <Panel title="Lista de precios" description="Tarifas vinculadas por SKU. Selecciona la lista al crear una cotización u orden; la factura conserva exactamente los precios aprobados en esa orden.">
      <div className="sales-catalog-toolbar"><label className="sales-catalog-search"><Search size={17}/><input type="search" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Buscar por SKU o producto"/></label><span className="sales-source-note">{allCodes.length} SKU autorizados · {new Set(prices.map(row=>row.codigo)).size} con tarifas</span></div>
      {message&&<p className="sales-source-note" role="status">{message}</p>}
      {loading?<p className="sales-source-note">Consultando tarifas oficiales…</p>:codes.length?<Table heads={['SKU','Producto','General','Vendedores','+20 unidades','Vigencia']}>{codes.map(code=><tr key={code}><td><strong>{code}</strong></td><td>{productName(code)}</td>{['general','vendedores','mas_20'].map(list=>{const row=priceFor(code,list);return <td className="numeric" key={list}>{row?formatCOP(row.precio):'Pendiente'}{row&&<small>{listName[list]}</small>}</td>})}<td>{latest(code)}</td></tr>)}</Table>:<Empty title={prices.length?'Sin coincidencias':'Aún no hay precios cargados'} description={prices.length?'Prueba con otro SKU o nombre.':'Carga el Excel autorizado abajo. Solo se integrarán las filas marcadas APLICAR; no se crearán ni cambiarán productos.'}/>}
    </Panel>
    <Panel title="Cargar lista desde Excel" description="El archivo se valida contra el catálogo de 285 referencias PT. Las filas marcadas REVISAR y SIN PRECIO se excluyen.">
      <SalesPriceImport/>
    </Panel>
    <Panel title="Listas manuales de Ventas" description="Las versiones existentes se conservan; sus precios siguen disponibles para consulta.">
      {module.priceLists.length?<Table heads={['Lista','Vigencia','Versión','Estado']}>{module.priceLists.slice().reverse().map(row=><tr key={row.id}><td><strong>{row.name}</strong><small>{row.lines.length} precios</small></td><td>{row.effectiveFrom}</td><td>v{row.version}</td><td><Badge tone={row.active?'green':'neutral'}>{row.active?'Vigente':'Histórica'}</Badge></td></tr>)}</Table>:<Empty title="Sin listas manuales" description="Las tarifas autorizadas por SKU se administran en el catálogo anterior."/ >}
    </Panel>
  </>;
}
function Lots({props}:{props:ViewProps}){const lots=props.state.inventory?.lots??[];return <Panel title="Lotes recibidos desde Producción" description="Ventas confirma cantidades y distribución; Inventarios incorpora una sola entrada cuando ambas conformidades coinciden.">{lots.length?<Table heads={['Lote','Fecha','Distribución','Conformidades y estado']}>{lots.slice().reverse().map(row=><tr key={row.id}><td><strong>{row.reference}</strong></td><td>{row.date}</td><td>{row.lines.map(line=>`${props.state.inventory?.warehouses.find(item=>item.id===line.warehouseId)?.name}: ${Number(line.quantity)}`).join(' · ')}</td><td>{row.conformities.length} documentos<small><Badge tone={row.status==='accepted'?'green':row.status==='disputed'?'red':'orange'}>{row.status}</Badge></small></td></tr>)}</Table>:<Empty title="Sin lotes pendientes" description="Los lotes se crean en Producción/Inventarios y aparecen aquí para conformidad de Ventas."/>}</Panel>}
function Closure({props}:{props:ViewProps}){const counts=props.state.inventory?.counts.filter(row=>row.inventoryType==='finished')??[];const closures=props.state.inventory?.monthClosures.filter(row=>row.inventoryType==='finished')??[];return <div className="sales-grid"><Panel title="Conteo ciego diario de Producto Terminado" description="El conteo no ajusta existencias; cualquier diferencia bloquea el cierre hasta resolverse o autorizarse.">{counts.filter(row=>row.purpose==='daily').length?<div className="sales-activity">{counts.filter(row=>row.purpose==='daily').slice(-8).reverse().map(row=><button key={row.id}><span><strong>{row.sourceReference}</strong><small>{row.date} · {row.responsible}</small></span><Badge tone={row.lines.every(line=>line.difference==='0.000000')?'green':'red'}>{row.lines.every(line=>line.difference==='0.000000')?'Cuadrado':'Con diferencia'}</Badge></button>)}</div>:<Empty title="Sin conteos diarios" description="Ejecuta el conteo ciego en Inventarios; Ventas consulta su resultado."/>}</Panel><Panel title="Cortes mensuales" description="Cada cierre conserva su versión e incidencias, sin compensar bodegas.">{closures.length?<div className="sales-activity">{closures.slice().reverse().map(row=><button key={row.id}><span><strong>{row.month}</strong><small>Versión {row.version} · {row.closedAt.slice(0,10)}</small></span><Badge tone={row.report.reconciled?'green':'orange'}>{row.report.reconciled?'Conciliado':'Con novedades'}</Badge></button>)}</div>:<Empty title="Sin cierres mensuales" description="El cierre se realiza desde Inventarios con actas completas."/>}</Panel></div>}
function Commissions(){return <Panel title="Comisiones de ventas" description="El documento exige conservar el procedimiento existente de Trefielectric."><div className="sales-pending"><BriefcaseBusiness size={24}/><div><h3>Parámetros operativos pendientes de migración</h3><p>No se inventaron porcentajes, fórmulas ni reglas. Cuando se entregue la fuente vigente, este apartado calculará comisiones sobre ventas y vendedores conservando versiones y trazabilidad.</p></div></div></Panel>}
function InventoryReadOnly({props}:{props:ViewProps}){const inv=props.state.inventory;return <Panel title="Inventario disponible" description="Consulta de solo lectura. Las altas, traslados, conteos y cierres se ejecutan en Inventarios.">{inv?.items.length?<Table heads={['Referencia','Inventario','Unidad','Disponibilidad por bodega']}>{inv.items.filter(row=>row.active).map(item=><tr key={item.id}><td><strong>{item.code}</strong><small>{item.description}</small></td><td>{item.inventoryType}</td><td>{item.unit}</td><td>{inv.warehouses.filter(row=>row.active).map(warehouse=>{let available='0.000000';try{available=salesStock(props,item.id,warehouse.id);}catch{}return <small key={warehouse.id}>{warehouse.name}: {Number(available)}</small>})}</td></tr>)}</Table>:<Empty title="Inventario vacío" description="Crea referencias y ORIGEN en Inventarios antes de despachar mercancía."/>}</Panel>}
function salesStock(props:ViewProps,itemId:string,warehouseId:string){return requireStock(props.state,itemId,warehouseId)}
function requireStock(state:ViewProps['state'],itemId:string,warehouseId:string){const movements=state.inventory?.movements.filter(row=>row.itemId===itemId&&row.warehouseId===warehouseId)??[];return (movements.reduce((total,row)=>total+(row.direction==='in'?1:-1)*Number(row.quantity),0)).toFixed(6)}
function Table({heads,children}:{heads:string[];children:ReactNode}){return <div className="sales-table-wrap"><table className="sales-table"><thead><tr>{heads.map(head=><th key={head}>{head}</th>)}</tr></thead><tbody>{children}</tbody></table></div>}

function SalesForm({mode,entityId,props,onClose,run}:{mode:Exclude<Mode,null>;entityId:string;props:ViewProps;onClose:()=>void;run:(operation:(state:ViewProps['state'])=>ViewProps['state'],message:string)=>void}){const module=sales.getSalesState(props.state);const [category,setCategory]=useState<SalesCategory>('TFF');const [documentLines,setDocumentLines]=useState<DraftSalesLine[]>([]);const order=module.orders.find(row=>row.id===entityId);const warranty=module.warranties.find(row=>row.id===entityId);const report=module.paymentReports.find(row=>row.id===entityId);const title={product:'Crear producto',customer:'Crear cliente',seller:'Crear vendedor externo',price:'Lista de precios de Producción',quote:'Nueva cotización',order:'Nueva orden de pedido',dispatch:'Confirmar despacho',return:'Registrar devolución externa',week:'Cerrar semana externa',payment:'Reportar pago externo',apply:'Cruzar pago con Caja',warranty:'Recibir garantía',decision:'Dictamen de Producción'}[mode];
  const submit=(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();const form=new FormData(event.currentTarget);try{
    if(mode==='product')run(state=>sales.createSalesCatalogProduct(state,{sku:value(form,'sku'),name:value(form,'name'),description:value(form,'description'),category:value(form,'category') as Exclude<SalesCategory,'GAR'|'EXTERNAL'>,unit:value(form,'unit') as SalesLine['unit'],unitPrice:amount(value(form,'price')),inventoryCategory:value(form,'inventoryCategory')},props.actor),'Producto creado y disponible para seleccionar.');
    if(mode==='customer')run(state=>sales.createSalesCustomer(state,{name:value(form,'name'),document:value(form,'document'),priceListId:value(form,'priceListId')||undefined},props.actor),'Cliente creado.');
    if(mode==='seller')run(state=>sales.createExternalSeller(state,{name:value(form,'name'),initials:value(form,'initials')},props.actor),'Vendedor externo creado.');
    if(mode==='price')run(state=>sales.createSalesPriceList(state,{name:value(form,'name'),effectiveFrom:value(form,'date'),lines:[{category:category as Exclude<SalesCategory,'GAR'|'EXTERNAL'>,itemId:value(form,'itemId')||undefined,description:value(form,'description'),unit:value(form,'unit') as 'unit'|'kg'|'m'|'l',unitPrice:amount(value(form,'price'))}]},props.actor),'Lista de precios registrada con versión.');
    if(mode==='quote')run(state=>sales.createSalesQuote(state,{date:value(form,'date'),customerId:value(form,'customerId'),lines:documentLines.map(({key:_,...line})=>line)},props.actor),'Cotización creada sin reservar inventario.');
    if(mode==='order')run(state=>sales.createSalesOrder(state,{date:value(form,'date'),customerId:value(form,'customerId'),category,externalSellerId:value(form,'sellerId')||undefined,lines:documentLines.map(({key:_,...line})=>line)},props.actor),'Orden de pedido creada.');
    if(mode==='dispatch')run(state=>sales.dispatchSalesOrder(state,{orderId:entityId,date:value(form,'date'),support:supportFrom(form),carrier:value(form,'carrier')||undefined,guideNumber:value(form,'guide')||undefined},props.actor),'Despacho confirmado; la OP conserva su soporte.');
    if(mode==='return')run(state=>sales.reportExternalReturn(state,{orderId:value(form,'orderId'),date:value(form,'date'),lines:[{orderLineId:value(form,'lineId'),quantity:qty(value(form,'quantity'))}],support:supportFrom(form)},props.actor),'DV registrada; falta verificación física interna.');
    if(mode==='week')run(state=>sales.closeExternalWeek(state,{externalSellerId:value(form,'sellerId'),weekStart:value(form,'start'),weekEnd:value(form,'end'),date:value(form,'date')},props.actor),'Semana conciliada y factura externa generada.');
    if(mode==='payment')run(state=>sales.reportExternalPayment(state,{externalSellerId:value(form,'sellerId'),date:value(form,'date'),amount:amount(value(form,'amount')),method:value(form,'method') as 'cash'|'account',support:supportFrom(form)},props.actor),'Pago reportado; cartera sin modificar hasta cruce con Caja.');
    if(mode==='apply')run(state=>sales.verifyAndApplyExternalPayment(state,{reportId:entityId,cashTransactionId:value(form,'cashTransactionId'),applications:[{invoiceId:value(form,'invoiceId'),amount:amount(value(form,'amount'))}]},props.actor),'Pago verificado en Caja y aplicado a la factura.');
    if(mode==='warranty')run(state=>sales.registerSalesWarranty(state,{invoiceId:value(form,'invoiceId'),date:value(form,'date'),itemId:value(form,'itemId')||undefined,description:value(form,'description'),quantity:qty(value(form,'quantity')),reason:value(form,'reason'),photo:supportFrom(form,'photo',true),receivedBy:value(form,'receivedBy')},props.actor),'Garantía recibida para dictamen de Producción.');
    if(mode==='decision')run(state=>sales.decideSalesWarranty(state,{warrantyId:entityId,decision:value(form,'decision') as 'accepted'|'rejected',response:value(form,'response'),solution:value(form,'solution') as 'refund'|'replacement'||undefined,warehouseId:value(form,'warehouseId')||undefined},props.actor),'Dictamen de garantía conservado.');
  }catch(error){props.notify(error instanceof Error?error.message:'No se pudo guardar.');}};
  return <Modal title={title} subtitle="Los consecutivos y la historia se conservan; no se crean movimientos de Caja implícitos." onClose={onClose} wide><form className="sales-form" onSubmit={submit}>{mode==='product'&&<ProductFields/>}{mode==='customer'&&<><Field label="Nombre o razón social"><input name="name" required/></Field><Field label="Documento"><input name="document" required/></Field><Field label="Lista de precios"><select name="priceListId"><option value="">Sin lista por ahora</option>{module.priceLists.filter(row=>row.active).map(row=><option key={row.id} value={row.id}>{row.name} · v{row.version}</option>)}</select></Field></>}{mode==='seller'&&<><Field label="Nombre"><input name="name" required/></Field><Field label="Iniciales de serie"><input name="initials" maxLength={6} required placeholder="SH"/></Field></>}{['price','quote','order'].includes(mode)&&<DocumentLineFields mode={mode} props={props} category={category} setCategory={next=>{setCategory(next);setDocumentLines([]);}} lines={documentLines} setLines={setDocumentLines}/>} {mode==='dispatch'&&<><p className="sales-form-note">{order?.reference} · {order&&categoryLabels[order.category]}</p><DateInput/><Field label="Referencia del soporte de despacho"><input name="support" required placeholder="Acta, remisión o comprobante"/></Field>{order?.category==='TFI'&&<><Field label="Transportadora"><input name="carrier" required/></Field><Field label="Número de guía"><input name="guide" required/></Field></>}</>}{mode==='return'&&<ReturnFields module={module}/>} {mode==='week'&&<><SellerSelect module={module}/><Field label="Inicio de semana"><input name="start" type="date" required/></Field><Field label="Fin de semana"><input name="end" type="date" required/></Field><DateInput/></>} {mode==='payment'&&<><SellerSelect module={module}/><DateInput/><Field label="Valor reportado"><input name="amount" inputMode="decimal" required/></Field><Field label="Medio"><select name="method"><option value="cash">Efectivo</option><option value="account">Cuenta</option></select></Field><Field label="Referencia del comprobante"><input name="support" required/></Field></>} {mode==='apply'&&report&&<><p className="sales-form-note">Pago reportado: {formatCOP(report.amount)}. Solo aparecen ingresos reales de Caja por el mismo valor.</p><Field label="Ingreso de Caja"><select name="cashTransactionId" required defaultValue=""><option value="">Selecciona</option>{props.state.transactions.filter(row=>row.status==='posted'&&!row.reversedBy&&row.kind==='income'&&row.amount===report.amount).map(row=><option key={row.id} value={row.id}>{row.reference} · {row.date} · {formatCOP(row.amount)}</option>)}</select></Field><Field label="Factura del vendedor"><select name="invoiceId" required defaultValue=""><option value="">Selecciona</option>{module.invoices.filter(row=>row.externalSellerId===report.externalSellerId&&['pending','partially_paid'].includes(row.status)).map(row=><option key={row.id} value={row.id}>{row.reference} · saldo {formatCOP(sales.getInvoiceOutstanding(row))}</option>)}</select></Field><Field label="Valor a aplicar"><input name="amount" inputMode="decimal" defaultValue={report.amount} required/></Field></>} {mode==='warranty'&&<WarrantyFields module={module} props={props}/>} {mode==='decision'&&<><p className="sales-form-note">{warranty?.reference} · {warranty?.description}</p><Field label="Dictamen de Producción"><select name="decision"><option value="accepted">Procede</option><option value="rejected">No procede</option></select></Field><Field label="Respuesta técnica" full><textarea name="response" required/></Field><Field label="Solución si procede"><select name="solution"><option value="replacement">Reemplazo GAR</option><option value="refund">Reembolso desde Caja</option></select></Field><Field label="Bodega para GAR"><select name="warehouseId"><option value="">No aplica / reembolso</option>{props.state.inventory?.warehouses.filter(row=>row.active).map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></Field></>}
    <div className="sales-form-actions"><button type="button" className="button button-secondary" onClick={onClose}><X size={15}/>Cancelar</button><button className="button button-primary"><CheckCircle2 size={15}/>Guardar</button></div></form></Modal>}
function DateInput(){return <Field label="Fecha"><input name="date" type="date" defaultValue={todayBogota()} required/></Field>}
function CustomerSelect({module}:{module:ReturnType<typeof sales.getSalesState>}){return <Field label="Cliente"><select name="customerId" required defaultValue=""><option value="">Selecciona</option>{module.customers.filter(row=>row.active).map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></Field>}
function SellerSelect({module}:{module:ReturnType<typeof sales.getSalesState>}){return <Field label="Vendedor externo"><select name="sellerId" required defaultValue=""><option value="">Selecciona</option>{module.externalSellers.filter(row=>row.active).map(row=><option key={row.id} value={row.id}>{row.name} · {row.initials}</option>)}</select></Field>}
function ProductFields(){return <><p className="sales-form-note">Este catálogo alimenta la barra de productos de pedidos, cotizaciones y facturas. Crear la ficha no suma existencias.</p><Field label="SKU o referencia"><input name="sku" required placeholder="Ej. TFF-001"/></Field><Field label="Nombre del producto"><input name="name" required placeholder="Nombre visible al facturar"/></Field><Field label="Descripción comercial" full><textarea name="description" placeholder="Características que deben aparecer en el documento"/></Field><Field label="Categoría comercial"><select name="category" defaultValue="TFF"><option value="TFI">Venta por internet</option><option value="TFF">Producto Trefielectric/Mercury</option><option value="TFM">Servicio de maquila</option><option value="TFR">Cobre o aluminio</option><option value="TFC">Chatarra</option><option value="TFMP">Maquinaria a pedido</option></select></Field><Field label="Categoría de inventario"><input name="inventoryCategory" defaultValue="Productos de venta" required/></Field><Field label="Unidad"><select name="unit"><option value="unit">Unidad</option><option value="kg">kg</option><option value="m">m</option><option value="l">l</option></select></Field><Field label="Precio base COP"><input name="price" inputMode="decimal" defaultValue="0" required/></Field></>}
function DocumentLineFields({mode,props,category,setCategory,lines,setLines}:{mode:Mode;props:ViewProps;category:SalesCategory;setCategory:(value:SalesCategory)=>void;lines:DraftSalesLine[];setLines:(value:DraftSalesLine[])=>void}){const module=sales.getSalesState(props.state);const categories=(mode==='price'?['TFI','TFF','TFM','TFR','TFC','TFMP','TFMI']:mode==='order'?['TFI','TFF','TFM','TFR','TFC','TFMP','TFMI','EXTERNAL']:['TFI','TFF','TFM','TFR','TFC','TFMP','TFMI']) as SalesCategory[];const items=props.state.inventory?.items.filter(item=>item.active&&(categoryTypes[category]??[]).includes(item.inventoryType))??[];if(mode==='price')return <><Field label="Nombre de la lista"><input name="name" required/></Field><Field label="Categoría"><select value={category} onChange={event=>setCategory(event.target.value as SalesCategory)}>{categories.map(row=><option key={row} value={row}>{categoryLabels[row]}</option>)}</select></Field><Field label="Vigente desde"><input name="date" type="date" defaultValue={todayBogota()} required/></Field>{!service(category)&&<Field label="Referencia de inventario"><select name="itemId" required defaultValue=""><option value="">Selecciona</option>{items.map(row=><option key={row.id} value={row.id}>{row.code} · {row.description}</option>)}</select></Field>}<Field label={service(category)?'Servicio o concepto':'Descripción comercial'}><input name="description" required/></Field><Field label="Unidad"><select name="unit"><option value="unit">Unidad</option><option value="kg">kg</option><option value="m">m</option><option value="l">l</option></select></Field><Field label="Precio unitario COP"><input name="price" inputMode="decimal" defaultValue="0" required/></Field></>;return <><Field label="Categoría"><select value={category} onChange={event=>setCategory(event.target.value as SalesCategory)}>{categories.map(row=><option key={row} value={row}>{categoryLabels[row]}</option>)}</select></Field><DateInput/><CustomerSelect module={module}/>{mode==='order'&&category==='EXTERNAL'&&<SellerSelect module={module}/>}<ProductPicker props={props} category={category} lines={lines} setLines={setLines}/></>}

type PricePickerProduct={key:string;sku:string;name:string;description:string;unit:SalesLine['unit'];unitPrice:string;productId?:string;itemId?:string};
function ProductPicker({props,category,lines,setLines}:{props:ViewProps;category:SalesCategory;lines:DraftSalesLine[];setLines:(value:DraftSalesLine[])=>void}){
  const module=sales.getSalesState(props.state);
  const [query,setQuery]=useState('');
  const [open,setOpen]=useState(false);
  const {prices,loading,message}=usePlantPrices();
  const [selectedList,setSelectedList]=useState('');
  const activeList=selectedList||(category==='EXTERNAL'?'vendedores':'general');
  const official=(sku:string,list=activeList)=>prices.find(price=>price.lista===list&&price.codigo===sku.trim().toUpperCase());
  const effectivePrice=(sku:string,list=activeList)=>official(sku,list)??(list==='general'?undefined:official(sku,'general'));
  const listLabels:Record<string,string>={general:'General',vendedores:'Vendedores',mas_20:'+20 unidades'};
  const normalized=query.trim().toLocaleLowerCase('es-CO');
  const allowed=category==='EXTERNAL'?new Set<SalesCategory>(['TFI','TFF']):new Set<SalesCategory>([category]);
  const inventory=props.state.inventory?.items.filter(item=>item.active&&(categoryTypes[category]??[]).includes(item.inventoryType))??[];
  const commercial=module.products.filter(row=>row.active&&allowed.has(row.category));
  const knownSkus=new Set(commercial.map(row=>row.sku.trim().toUpperCase()));
  const products:PricePickerProduct[]=[
    ...commercial.map(row=>({key:'product:'+row.id,sku:row.sku,name:row.name,description:row.description||row.name,unit:row.unit,unitPrice:row.unitPrice,productId:row.id,itemId:row.inventoryItemId})),
    ...inventory.filter(item=>!knownSkus.has(item.code.trim().toUpperCase())).map(item=>({key:'inventory:'+item.id,sku:item.code,name:item.description,description:item.description,unit:item.unit,unitPrice:'0.00',itemId:item.id}))
  ].filter(row=>!normalized||`${row.name} ${row.sku} ${row.key}`.toLocaleLowerCase('es-CO').includes(normalized));
  const warehouses=props.state.inventory?.warehouses.filter(row=>row.active)??[];
  const changeList=(list:string)=>{
    setSelectedList(list);
    setLines(lines.map(line=>{
      const product=module.products.find(row=>row.id===line.productId);
      const item=props.state.inventory?.items.find(row=>row.id===line.itemId);
      const price=(product||item)&&effectivePrice(product?.sku??item!.code,list);
      return price?{...line,unitPrice:price.precio}:line;
    }));
  };
  const addProduct=(product:PricePickerProduct)=>{
    if(lines.some(row=>(product.productId&&row.productId===product.productId)||(product.itemId&&row.itemId===product.itemId))){
      setOpen(false);setQuery('');return;
    }
    const item=product.itemId?props.state.inventory?.items.find(row=>row.id===product.itemId):undefined;
    const selectedPrice=effectivePrice(product.sku)?.precio??product.unitPrice;
    setLines([...lines,{key:crypto.randomUUID(),category,productId:product.productId,itemId:product.itemId,description:product.description,unit:product.unit,quantity:'1.000000',unitPrice:selectedPrice,warehouseId:item?warehouses[0]?.id:undefined}]);
    setOpen(false);setQuery('');
  };
  return <div className="sales-product-picker">
    {prices.length>0&&<Field label="Lista de precios para esta cotización"><select value={activeList} onChange={event=>changeList(event.target.value)}>{Array.from(new Set([activeList,...prices.map(price=>price.lista)])).sort().map(name=><option key={name} value={name}>{listLabels[name]??name}</option>)}</select></Field>}
    {message&&<small role="status">{message}</small>}
    <label>Productos e inventario</label>
    <div className="sales-product-search"><Plus size={16}/><input type="search" value={query} onFocus={()=>setOpen(true)} onChange={event=>{setQuery(event.target.value);setOpen(true);}} placeholder="Busca por producto o SKU"/><Search size={17}/></div>
    {open&&<div className="sales-product-results">{products.length?products.map(product=>{
      const item=product.itemId?props.state.inventory?.items.find(row=>row.id===product.itemId):undefined;
      const available=item?warehouses.reduce((total,warehouse)=>total+Number(salesStock(props,item.id,warehouse.id)),0):null;
      const price=official(product.sku);const shownPrice=effectivePrice(product.sku);
      return <button type="button" key={product.key} disabled={loading} onClick={()=>addProduct(product)}>
        <span className="sales-product-avatar"><Package size={17}/></span>
        <span><strong>{product.name}</strong><small>{product.sku}</small></span>
        <span><strong>{formatCOP(price?.precio??product.unitPrice)}</strong><small>{price?(listLabels[activeList]??activeList)+' · tarifa oficial':'Sin tarifa · digita el valor'}{available==null?' · Servicio':` · ${available.toLocaleString('es-CO')} disponibles`}</small></span>
      </button>;
    }):<div className="sales-product-none"><strong>No hay productos para esta categoría.</strong><small>Revisa que la referencia exista en Inventarios y su categoría corresponda a la venta.</small></div>}</div>}
    <div className="sales-selected-lines">{lines.map(line=>{
      const product=module.products.find(row=>row.id===line.productId);
      const item=props.state.inventory?.items.find(row=>row.id===line.itemId);
      const sku=product?.sku??item?.code??'';
      return <div className="sales-selected-line" key={line.key}>
        <div><strong>{product?.name??item?.description??line.description}</strong><small>{sku} · {line.unit}</small></div>
        {line.itemId&&<select aria-label={`Bodega de ${line.description}`} value={line.warehouseId} onChange={event=>setLines(lines.map(row=>row.key===line.key?{...row,warehouseId:event.target.value}:row))}>{warehouses.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select>}
        <input aria-label={`Cantidad de ${line.description}`} inputMode="decimal" value={line.quantity} onChange={event=>setLines(lines.map(row=>row.key===line.key?{...row,quantity:event.target.value}:row))}/>
        <input aria-label={`Precio de ${line.description}`} inputMode="decimal" value={line.unitPrice} onChange={event=>setLines(lines.map(row=>row.key===line.key?{...row,unitPrice:event.target.value}:row))}/>
        <button type="button" aria-label={`Quitar ${line.description}`} onClick={()=>setLines(lines.filter(row=>row.key!==line.key))}><Trash2 size={16}/></button>
      </div>;
    })}{!lines.length&&<p>Busca y selecciona al menos un producto cargado previamente.</p>}</div>
  </div>;
}
function ReturnFields({module}:{module:ReturnType<typeof sales.getSalesState>}){const [orderId,setOrderId]=useState('');const order=module.orders.find(row=>row.id===orderId);return <><Field label="OP externa recibida"><select name="orderId" value={orderId} onChange={event=>setOrderId(event.target.value)} required><option value="">Selecciona</option>{module.orders.filter(row=>row.category==='EXTERNAL'&&row.externalAcceptedAt).map(row=><option key={row.id} value={row.id}>{row.reference}</option>)}</select></Field><Field label="Referencia"><select name="lineId" required defaultValue=""><option value="">Selecciona</option>{order?.lines.map(row=><option key={row.id} value={row.id}>{row.description} · {Number(row.quantity)}</option>)}</select></Field><Field label="Cantidad devuelta"><input name="quantity" inputMode="decimal" required/></Field><DateInput/><Field label="Referencia del soporte"><input name="support" required/></Field></>}
function WarrantyFields({module,props}:{module:ReturnType<typeof sales.getSalesState>;props:ViewProps}){return <><Field label="Factura original"><select name="invoiceId" required defaultValue=""><option value="">Selecciona</option>{module.invoices.filter(row=>row.status!=='annulled').map(row=><option key={row.id} value={row.id}>{row.reference} · {module.customers.find(item=>item.id===row.customerId)?.name}</option>)}</select></Field><DateInput/><Field label="Referencia de inventario"><select name="itemId"><option value="">Sin referencia configurada</option>{props.state.inventory?.items.filter(row=>row.active).map(row=><option key={row.id} value={row.id}>{row.code} · {row.description}</option>)}</select></Field><Field label="Producto"><input name="description" required/></Field><Field label="Cantidad"><input name="quantity" defaultValue="1" required/></Field><Field label="Quien recibe"><input name="receivedBy" required/></Field><Field label="Motivo detallado" full><textarea name="reason" required/></Field><Field label="Referencia de la fotografía"><input name="photo" required/></Field></>}
