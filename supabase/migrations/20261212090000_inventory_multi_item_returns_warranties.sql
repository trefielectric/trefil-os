
create sequence if not exists inventory_hub.catalog_return_og_serial_seq start 1;
create sequence if not exists inventory_hub.catalog_return_sh_serial_seq start 1;
create sequence if not exists inventory_hub.catalog_warranty_serial_seq start 1;

create table if not exists inventory_hub.catalog_return_documents (
 id uuid primary key default gen_random_uuid(),
 inventory_type text not null,
 warehouse_id uuid not null references inventory_hub.catalog_warehouses(id),
 origin_kind text not null check (origin_kind in ('external','sales_invoice')),
 external_customer_code text check (external_customer_code in ('OG','SH')),
 sales_order_id uuid references commerce.orders(id),
 invoice_number text,
 serial text unique,
 occurred_on date not null,
 note text not null,
 status text not null default 'pending' check (status in ('pending','closed')),
 actor uuid,
 created_at timestamptz not null default now(),
 closed_at timestamptz,
 check ((origin_kind='external' and external_customer_code is not null and sales_order_id is null and invoice_number is null and serial is not null)
     or (origin_kind='sales_invoice' and external_customer_code is null and sales_order_id is not null and invoice_number is not null and serial is null))
);
create table if not exists inventory_hub.catalog_return_document_items (
 id uuid primary key default gen_random_uuid(),
 document_id uuid not null references inventory_hub.catalog_return_documents(id) on delete restrict,
 item_id uuid not null references inventory_hub.catalog_items(id) on delete restrict,
 quantity numeric not null check (quantity>0 and quantity<'Infinity'::numeric),
 event_id uuid unique references inventory_hub.catalog_inventory_events(id) on delete restrict,
 unique(document_id,item_id)
);
create table if not exists inventory_hub.catalog_external_return_submissions (
 serial text primary key references inventory_hub.catalog_return_documents(serial) on delete restrict,
 inventory_type text not null,
 external_customer_code text not null check (external_customer_code in ('OG','SH')),
 occurred_on date not null,
 actor uuid,
 created_at timestamptz not null default now()
);
create table if not exists inventory_hub.catalog_external_return_submission_items (
 serial text not null references inventory_hub.catalog_external_return_submissions(serial) on delete restrict,
 item_id uuid not null references inventory_hub.catalog_items(id) on delete restrict,
 quantity numeric not null check (quantity>0 and quantity<'Infinity'::numeric),
 primary key(serial,item_id)
);
create table if not exists inventory_hub.catalog_warranty_documents (
 id uuid primary key default gen_random_uuid(),
 serial text not null unique,
 inventory_type text not null,
 warehouse_id uuid not null references inventory_hub.catalog_warehouses(id),
 received_on date not null,
 customer_name text not null,
 sale_reference text,
 reported_issue text not null,
 note text not null default '',
 actor uuid,
 created_at timestamptz not null default now()
);
alter table inventory_hub.catalog_warranty_cases
 add column if not exists document_id uuid references inventory_hub.catalog_warranty_documents(id) on delete restrict;
alter table inventory_hub.catalog_return_documents enable row level security;
alter table inventory_hub.catalog_return_document_items enable row level security;
alter table inventory_hub.catalog_external_return_submissions enable row level security;
alter table inventory_hub.catalog_external_return_submission_items enable row level security;
alter table inventory_hub.catalog_warranty_documents enable row level security;

create or replace function inventory_hub.catalog_sales_invoice_snapshot(p_search text default '',p_page integer default 1)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); term text:=left(btrim(coalesce(p_search,'')),120); total_count integer; rows jsonb;
begin
 if not workforce.has_permission(actor,'inventory_view') then raise exception 'Se requiere permiso para consultar inventarios.' using errcode='42501'; end if;
 if p_page is null or p_page not between 1 and 100000 then raise exception 'Filtro inválido.'; end if;
 select count(*) into total_count from commerce.orders o where nullif(btrim(o.invoice),'') is not null
  and concat_ws(' ',o.invoice,o.customer_name,o.seq::text) ilike '%'||term||'%';
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created desc),'[]'::jsonb) into rows from (
  select o.id,o.invoice,o.customer_name,o.created,o.seq from commerce.orders o
   where nullif(btrim(o.invoice),'') is not null
   and concat_ws(' ',o.invoice,o.customer_name,o.seq::text) ilike '%'||term||'%'
   order by o.created desc limit 50 offset (p_page-1)*50
 ) x;
 return jsonb_build_object('items',rows,'total',total_count,'page',p_page,'page_size',50);
end $function$;

create or replace function inventory_hub.catalog_record_return_batch_type(
 p_inventory_type text,p_warehouse_id uuid,p_origin_kind text,p_external_customer_code text,
 p_sales_order_id uuid,p_occurred_on date,p_note text,p_items jsonb
) returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); doc inventory_hub.catalog_return_documents; ord commerce.orders;
 line jsonb; item_id uuid; qty numeric; code text; new_serial text; item_count int:=0; evt inventory_hub.catalog_inventory_events;
begin
 if not workforce.has_permission(actor,'inventory_register') then raise exception 'Tu rol no permite registrar devoluciones.' using errcode='42501'; end if;
 if p_inventory_type not in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion','materiales_terceros')
  or p_warehouse_id is null or p_occurred_on is null or length(btrim(coalesce(p_note,''))) not between 1 and 500
  or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 50
  or (select count(distinct value->>'item_id') from jsonb_array_elements(p_items))<>jsonb_array_length(p_items) then
  raise exception 'Revisa inventario, fecha, motivo y artículos de la devolución.' using errcode='23514';
 end if;
 if p_origin_kind='external' then
  if p_external_customer_code not in ('OG','SH') or p_sales_order_id is not null then raise exception 'Selecciona Oscar García o Sirley Hernández para la devolución externa.'; end if;
  new_serial:=case p_external_customer_code
   when 'OG' then 'DEV-OG '||lpad(nextval('inventory_hub.catalog_return_og_serial_seq'::regclass)::text,greatest(3,length(currval('inventory_hub.catalog_return_og_serial_seq'::regclass)::text)),'0')
   else 'DEV-SH '||lpad(nextval('inventory_hub.catalog_return_sh_serial_seq'::regclass)::text,greatest(3,length(currval('inventory_hub.catalog_return_sh_serial_seq'::regclass)::text)),'0') end;
  insert into inventory_hub.catalog_return_documents(inventory_type,warehouse_id,origin_kind,external_customer_code,serial,occurred_on,note,status,actor)
   values(p_inventory_type,p_warehouse_id,'external',p_external_customer_code,new_serial,p_occurred_on,btrim(p_note),'pending',actor.id) returning * into doc;
 elsif p_origin_kind='sales_invoice' then
  if p_sales_order_id is null or p_external_customer_code is not null then raise exception 'Selecciona la factura registrada en Ventas.'; end if;
  select * into ord from commerce.orders where id=p_sales_order_id and nullif(btrim(invoice),'') is not null for share;
  if not found then raise exception 'La factura seleccionada ya no está disponible en Ventas.'; end if;
  insert into inventory_hub.catalog_return_documents(inventory_type,warehouse_id,origin_kind,sales_order_id,invoice_number,occurred_on,note,status,actor)
   values(p_inventory_type,p_warehouse_id,'sales_invoice',ord.id,ord.invoice,p_occurred_on,btrim(p_note),'closed',actor.id) returning * into doc;
 else raise exception 'Origen de devolución inválido.'; end if;

 for line in select value from jsonb_array_elements(p_items) loop
  item_id:=(line->>'item_id')::uuid; qty:=(line->>'quantity')::numeric; item_count:=item_count+1;
  if qty is null or qty<=0 or qty>='Infinity'::numeric or not exists(
   select 1 from inventory_hub.catalog_items i join inventory_hub.catalog_item_warehouses iw on iw.item_id=i.id
   join inventory_hub.catalog_warehouses w on w.id=iw.warehouse_id
   where i.id=item_id and i.inventory_type=p_inventory_type and i.active and iw.warehouse_id=p_warehouse_id and w.active
  ) then raise exception 'Cada artículo debe ser del inventario seleccionado y estar habilitado en la bodega.' using errcode='23514'; end if;
  insert into inventory_hub.catalog_return_document_items(document_id,item_id,quantity)
   values(doc.id,item_id,qty);
  if p_origin_kind='sales_invoice' then
   insert into inventory_hub.catalog_inventory_events(item_id,warehouse_id,kind,quantity,occurred_on,reference,note,actor)
    values(item_id,p_warehouse_id,'return',qty,p_occurred_on,ord.invoice,'Devolución asociada a factura de Ventas: '||ord.invoice||'. '||btrim(p_note),actor.id) returning * into evt;
   update inventory_hub.catalog_return_document_items set event_id=evt.id where document_id=doc.id and catalog_return_document_items.item_id=evt.item_id;
  end if;
 end loop;
 return jsonb_build_object('id',doc.id,'serial',doc.serial,'invoice_number',doc.invoice_number,'status',doc.status,'item_count',item_count);
end $function$;

create or replace function inventory_hub.catalog_register_external_return_type(
 p_inventory_type text,p_serial text,p_external_customer_code text,p_occurred_on date,p_items jsonb
) returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); internal_doc inventory_hub.catalog_return_documents; line jsonb; item_id uuid; qty numeric; item_count int:=0;
begin
 if not workforce.has_permission(actor,'inventory_register') then raise exception 'Tu rol no permite registrar la contraparte de devoluciones.' using errcode='42501'; end if;
 select * into internal_doc from inventory_hub.catalog_return_documents where serial=btrim(coalesce(p_serial,'')) and origin_kind='external' for update;
 if not found then raise exception 'No existe una devolución interna pendiente con esa serie. Usa la serie entregada por Trefielectric.'; end if;
 if internal_doc.inventory_type<>p_inventory_type or internal_doc.external_customer_code<>p_external_customer_code or internal_doc.occurred_on<>p_occurred_on then
  raise exception 'La fecha, el cliente o el tipo de inventario no coinciden con el registro interno. No se puede cerrar.' using errcode='23514';
 end if;
 if internal_doc.status<>'pending' then raise exception 'Esta devolución ya fue cerrada.'; end if;
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 50
  or (select count(distinct value->>'item_id') from jsonb_array_elements(p_items))<>jsonb_array_length(p_items) then raise exception 'La lista de artículos externos no es válida.'; end if;
 if exists(select 1 from inventory_hub.catalog_external_return_submissions where serial=internal_doc.serial) then raise exception 'El vendedor ya registró esta devolución.'; end if;
 insert into inventory_hub.catalog_external_return_submissions(serial,inventory_type,external_customer_code,occurred_on,actor)
  values(internal_doc.serial,p_inventory_type,p_external_customer_code,p_occurred_on,actor.id);
 for line in select value from jsonb_array_elements(p_items) loop
  item_id:=(line->>'item_id')::uuid; qty:=(line->>'quantity')::numeric; item_count:=item_count+1;
  if qty is null or qty<=0 or qty>='Infinity'::numeric or not exists(select from inventory_hub.catalog_items i
   where i.id=item_id and i.inventory_type=p_inventory_type and i.active) then
   raise exception 'Los artículos externos deben pertenecer al mismo inventario y tener cantidades positivas.' using errcode='23514';
  end if;
  insert into inventory_hub.catalog_external_return_submission_items(serial,item_id,quantity) values(internal_doc.serial,item_id,qty);
 end loop;
 return jsonb_build_object('serial',internal_doc.serial,'item_count',item_count,'ready_to_close',
  not exists(
   select from
    (select item_id,quantity from inventory_hub.catalog_return_document_items where document_id=internal_doc.id) i
    full join
    (select item_id,quantity from inventory_hub.catalog_external_return_submission_items where serial=internal_doc.serial) e using(item_id)
   where i.item_id is null or e.item_id is null or i.quantity<>e.quantity
  ));
end $function$;

create or replace function inventory_hub.catalog_close_return_batch(p_document_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); doc inventory_hub.catalog_return_documents; diffs text; evt inventory_hub.catalog_inventory_events;
begin
 if not workforce.has_permission(actor,'inventory_register') then raise exception 'Tu rol no permite cerrar devoluciones.' using errcode='42501'; end if;
 select * into doc from inventory_hub.catalog_return_documents where id=p_document_id for update;
 if not found then raise exception 'No se encontró la devolución.'; end if;
 if doc.origin_kind<>'external' then raise exception 'Las devoluciones de Trefielectric ya se registran junto a su factura.'; end if;
 if doc.status='closed' then raise exception 'La devolución ya está cerrada.'; end if;
 if not exists(select from inventory_hub.catalog_external_return_submissions e where e.serial=doc.serial) then
  raise exception 'No se puede cerrar: falta el registro del vendedor externo para la serie %.',doc.serial using errcode='23514';
 end if;
 if exists(select from inventory_hub.catalog_external_return_submissions e where e.serial=doc.serial
  and (e.inventory_type<>doc.inventory_type or e.external_customer_code<>doc.external_customer_code or e.occurred_on<>doc.occurred_on)) then
  raise exception 'No se puede cerrar: fecha, cliente o inventario no coinciden.' using errcode='23514';
 end if;
 select string_agg(coalesce(i.documented_code,i.id::text)||': interno '||coalesce(ri.quantity,0)::text||', externo '||coalesce(xi.quantity,0)::text, '; ')
 into diffs
 from (select item_id,quantity from inventory_hub.catalog_return_document_items where document_id=doc.id) ri
 full join (select item_id,quantity from inventory_hub.catalog_external_return_submission_items where serial=doc.serial) xi using(item_id)
 left join inventory_hub.catalog_items i on i.id=coalesce(ri.item_id,xi.item_id)
 where ri.item_id is null or xi.item_id is null or ri.quantity<>xi.quantity;
 if diffs is not null then raise exception 'No se puede cerrar la devolución. Diferencias entre registros: %.',diffs using errcode='23514'; end if;
 for evt in
  insert into inventory_hub.catalog_inventory_events(item_id,warehouse_id,kind,quantity,occurred_on,reference,note,actor)
   select d.item_id,doc.warehouse_id,'return',d.quantity,doc.occurred_on,doc.serial,doc.note,actor.id
   from inventory_hub.catalog_return_document_items d where d.document_id=doc.id
   returning *
 loop
  update inventory_hub.catalog_return_document_items set event_id=evt.id where document_id=doc.id and item_id=evt.item_id;
 end loop;
 update inventory_hub.catalog_return_documents set status='closed',closed_at=now() where id=doc.id returning * into doc;
 return jsonb_build_object('id',doc.id,'serial',doc.serial,'status',doc.status,'closed_at',doc.closed_at);
end $function$;

create or replace function inventory_hub.catalog_register_warranty_batch_type(
 p_inventory_type text,p_warehouse_id uuid,p_received_on date,p_customer_name text,p_sale_reference text,
 p_reported_issue text,p_note text,p_items jsonb
) returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); doc inventory_hub.catalog_warranty_documents; line jsonb; item_id uuid; qty numeric; item_count int:=0; serial text;
begin
 if not workforce.has_permission(actor,'inventory_register') then raise exception 'Tu rol no permite registrar garantías.' using errcode='42501'; end if;
 if p_inventory_type not in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion','materiales_terceros')
  or p_warehouse_id is null or p_received_on is null or length(btrim(coalesce(p_customer_name,''))) not between 1 and 180
  or length(btrim(coalesce(p_sale_reference,'')))>120 or length(btrim(coalesce(p_reported_issue,''))) not between 1 and 500
  or length(btrim(coalesce(p_note,'')))>500 or jsonb_typeof(p_items) is distinct from 'array'
  or jsonb_array_length(p_items) not between 1 and 50
  or (select count(distinct value->>'item_id') from jsonb_array_elements(p_items))<>jsonb_array_length(p_items) then
  raise exception 'Revisa los datos de la garantía y los artículos.' using errcode='23514';
 end if;
 serial:='GR-'||lpad(nextval('inventory_hub.catalog_warranty_serial_seq'::regclass)::text,greatest(3,length(currval('inventory_hub.catalog_warranty_serial_seq'::regclass)::text)),'0');
 insert into inventory_hub.catalog_warranty_documents(serial,inventory_type,warehouse_id,received_on,customer_name,sale_reference,reported_issue,note,actor)
  values(serial,p_inventory_type,p_warehouse_id,p_received_on,btrim(p_customer_name),nullif(btrim(coalesce(p_sale_reference,'')),''),btrim(p_reported_issue),btrim(coalesce(p_note,'')),actor.id)
 returning * into doc;
 for line in select value from jsonb_array_elements(p_items) loop
  item_id:=(line->>'item_id')::uuid; qty:=(line->>'quantity')::numeric; item_count:=item_count+1;
  if qty is null or qty<=0 or qty>='Infinity'::numeric or not exists(
   select 1 from inventory_hub.catalog_items i join inventory_hub.catalog_item_warehouses iw on iw.item_id=i.id
   join inventory_hub.catalog_warehouses w on w.id=iw.warehouse_id
   where i.id=item_id and i.inventory_type=p_inventory_type and i.active and iw.warehouse_id=p_warehouse_id and w.active
  ) then raise exception 'Cada artículo debe ser del inventario seleccionado y estar habilitado en la bodega.' using errcode='23514'; end if;
  insert into inventory_hub.catalog_warranty_cases(item_id,warehouse_id,quantity,received_on,customer_name,sale_reference,reported_issue,note,actor,document_id)
   values(item_id,p_warehouse_id,qty,p_received_on,btrim(p_customer_name),nullif(btrim(coalesce(p_sale_reference,'')),''),btrim(p_reported_issue),btrim(coalesce(p_note,'')),actor.id,doc.id);
 end loop;
 return jsonb_build_object('id',doc.id,'serial',doc.serial,'status','pending','item_count',item_count);
end $function$;

create or replace function inventory_hub.catalog_return_batches_snapshot_by_type(p_inventory_type text,p_warehouse_id uuid,p_search text default '',p_page integer default 1)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); term text:=left(btrim(coalesce(p_search,'')),120); total_count integer:=0; rows jsonb;
begin
 if not workforce.has_permission(actor,'inventory_view') then raise exception 'Se requiere permiso para consultar inventarios.' using errcode='42501'; end if;
 if p_inventory_type not in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion','materiales_terceros')
  or p_warehouse_id is null or p_page is null or p_page not between 1 and 100000 then raise exception 'Filtro inválido.'; end if;
 with all_rows as (
  select d.id,d.serial,d.inventory_type,d.occurred_on as document_date,d.origin_kind,d.external_customer_code,d.invoice_number,
   d.note,d.status,d.created_at,w.name as warehouse_name,
   coalesce((select jsonb_agg(jsonb_build_object('item_id',i.id,'documented_code',i.documented_code,'item_reference',i.reference,'variant',i.variant,'presentation_unit',i.presentation_unit,'quantity',di.quantity) order by i.documented_code)
    from inventory_hub.catalog_return_document_items di join inventory_hub.catalog_items i on i.id=di.item_id where di.document_id=d.id),'[]'::jsonb) as items,
   exists(select from inventory_hub.catalog_external_return_submissions e where e.serial=d.serial) as external_registered,
   coalesce((select jsonb_agg(jsonb_build_object('item_id',coalesce(i.item_id,e.item_id),'documented_code',ci.documented_code,'internal_quantity',i.quantity,'external_quantity',e.quantity))
    from (select item_id,quantity from inventory_hub.catalog_return_document_items where document_id=d.id) i
    full join (select item_id,quantity from inventory_hub.catalog_external_return_submission_items where serial=d.serial) e using(item_id)
    left join inventory_hub.catalog_items ci on ci.id=coalesce(i.item_id,e.item_id)
    where i.item_id is null or e.item_id is null or i.quantity<>e.quantity),'[]'::jsonb) as differences
  from inventory_hub.catalog_return_documents d join inventory_hub.catalog_warehouses w on w.id=d.warehouse_id
  where d.inventory_type=p_inventory_type and d.warehouse_id=p_warehouse_id
   and concat_ws(' ',d.serial,d.invoice_number,d.external_customer_code,d.note) ilike '%'||term||'%'
   and (term='' or exists(select from inventory_hub.catalog_return_document_items di join inventory_hub.catalog_items i on i.id=di.item_id
     where di.document_id=d.id and concat_ws(' ',i.documented_code,i.reference,i.variant) ilike '%'||term||'%'))
  union all
  select e.id,null::text,i.inventory_type,e.occurred_on,'legacy',null::text,e.reference,e.note,'closed',e.created_at,w.name,
   jsonb_build_array(jsonb_build_object('item_id',i.id,'documented_code',i.documented_code,'item_reference',i.reference,'variant',i.variant,'presentation_unit',i.presentation_unit,'quantity',e.quantity)),
   false,'[]'::jsonb
  from inventory_hub.catalog_inventory_events e join inventory_hub.catalog_items i on i.id=e.item_id
   join inventory_hub.catalog_warehouses w on w.id=e.warehouse_id
  where e.kind='return' and i.inventory_type=p_inventory_type and e.warehouse_id=p_warehouse_id
   and not exists(select from inventory_hub.catalog_return_document_items di where di.event_id=e.id)
   and concat_ws(' ',e.reference,e.note,i.documented_code,i.reference) ilike '%'||term||'%'
 ), page_rows as (
  select all_rows.*,count(*) over() as total_count from all_rows order by document_date desc,created_at desc limit 50 offset (p_page-1)*50
 )
 select coalesce(max(p.total_count),0),coalesce(jsonb_agg(to_jsonb(p)-'total_count' order by p.document_date desc,p.created_at desc),'[]'::jsonb)
 into total_count,rows from page_rows p;
 return jsonb_build_object('items',rows,'total',total_count,'page',p_page,'page_size',50,'inventory_type',p_inventory_type);
end $function$;

create or replace function inventory_hub.catalog_warranty_batches_snapshot_by_type(p_inventory_type text,p_warehouse_id uuid,p_search text default '',p_page integer default 1)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); term text:=left(btrim(coalesce(p_search,'')),120); total_count integer:=0; rows jsonb;
begin
 if not workforce.has_permission(actor,'inventory_view') then raise exception 'Se requiere permiso para consultar inventarios.' using errcode='42501'; end if;
 if p_inventory_type not in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion','materiales_terceros')
  or p_warehouse_id is null or p_page is null or p_page not between 1 and 100000 then raise exception 'Filtro inválido.'; end if;
 with all_rows as (
  select d.id,d.serial,d.inventory_type,d.received_on as document_date,d.customer_name,d.sale_reference,d.reported_issue,d.note,
   'pending'::text as status,d.created_at,w.name as warehouse_name,
   coalesce((select jsonb_agg(jsonb_build_object('item_id',i.id,'documented_code',i.documented_code,'item_reference',i.reference,'variant',i.variant,'presentation_unit',i.presentation_unit,'quantity',c.quantity) order by i.documented_code)
    from inventory_hub.catalog_warranty_cases c join inventory_hub.catalog_items i on i.id=c.item_id where c.document_id=d.id),'[]'::jsonb) as items
  from inventory_hub.catalog_warranty_documents d join inventory_hub.catalog_warehouses w on w.id=d.warehouse_id
  where d.inventory_type=p_inventory_type and d.warehouse_id=p_warehouse_id
   and concat_ws(' ',d.serial,d.customer_name,d.sale_reference,d.reported_issue,d.note) ilike '%'||term||'%'
   and (term='' or exists(select from inventory_hub.catalog_warranty_cases c join inventory_hub.catalog_items i on i.id=c.item_id
    where c.document_id=d.id and concat_ws(' ',i.documented_code,i.reference,i.variant) ilike '%'||term||'%'))
  union all
  select c.id,null::text,i.inventory_type,c.received_on,c.customer_name,c.sale_reference,c.reported_issue,c.note,c.status,c.created_at,w.name,
   jsonb_build_array(jsonb_build_object('item_id',i.id,'documented_code',i.documented_code,'item_reference',i.reference,'variant',i.variant,'presentation_unit',i.presentation_unit,'quantity',c.quantity))
  from inventory_hub.catalog_warranty_cases c join inventory_hub.catalog_items i on i.id=c.item_id join inventory_hub.catalog_warehouses w on w.id=c.warehouse_id
  where c.document_id is null and i.inventory_type=p_inventory_type and c.warehouse_id=p_warehouse_id
   and concat_ws(' ',c.customer_name,c.sale_reference,c.reported_issue,c.note,c.status,i.documented_code,i.reference) ilike '%'||term||'%'
 ), page_rows as (
  select all_rows.*,count(*) over() as total_count from all_rows order by document_date desc,created_at desc limit 50 offset (p_page-1)*50
 )
 select coalesce(max(p.total_count),0),coalesce(jsonb_agg(to_jsonb(p)-'total_count' order by p.document_date desc,p.created_at desc),'[]'::jsonb)
 into total_count,rows from page_rows p;
 return jsonb_build_object('items',rows,'total',total_count,'page',p_page,'page_size',50,'inventory_type',p_inventory_type);
end $function$;

create or replace function public.inventory_catalog_sales_invoice_snapshot(p_search text default '',p_page integer default 1)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_sales_invoice_snapshot(p_search,p_page)
$function$;
create or replace function public.inventory_catalog_record_return_batch_type(p_inventory_type text,p_warehouse_id uuid,p_origin_kind text,p_external_customer_code text,p_sales_order_id uuid,p_occurred_on date,p_note text,p_items jsonb)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_record_return_batch_type(p_inventory_type,p_warehouse_id,p_origin_kind,p_external_customer_code,p_sales_order_id,p_occurred_on,p_note,p_items)
$function$;
create or replace function public.inventory_catalog_register_external_return_type(p_inventory_type text,p_serial text,p_external_customer_code text,p_occurred_on date,p_items jsonb)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_register_external_return_type(p_inventory_type,p_serial,p_external_customer_code,p_occurred_on,p_items)
$function$;
create or replace function public.inventory_catalog_close_return_batch(p_document_id uuid)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_close_return_batch(p_document_id)
$function$;
create or replace function public.inventory_catalog_return_batches_snapshot_by_type(p_inventory_type text,p_warehouse_id uuid,p_search text default '',p_page integer default 1)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_return_batches_snapshot_by_type(p_inventory_type,p_warehouse_id,p_search,p_page)
$function$;
create or replace function public.inventory_catalog_register_warranty_batch_type(p_inventory_type text,p_warehouse_id uuid,p_received_on date,p_customer_name text,p_sale_reference text,p_reported_issue text,p_note text,p_items jsonb)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_register_warranty_batch_type(p_inventory_type,p_warehouse_id,p_received_on,p_customer_name,p_sale_reference,p_reported_issue,p_note,p_items)
$function$;
create or replace function public.inventory_catalog_warranty_batches_snapshot_by_type(p_inventory_type text,p_warehouse_id uuid,p_search text default '',p_page integer default 1)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_warranty_batches_snapshot_by_type(p_inventory_type,p_warehouse_id,p_search,p_page)
$function$;

revoke all on function inventory_hub.catalog_sales_invoice_snapshot(text,integer) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_record_return_batch_type(text,uuid,text,text,uuid,date,text,jsonb) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_register_external_return_type(text,text,text,date,jsonb) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_close_return_batch(uuid) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_return_batches_snapshot_by_type(text,uuid,text,integer) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_register_warranty_batch_type(text,uuid,date,text,text,text,text,jsonb) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_warranty_batches_snapshot_by_type(text,uuid,text,integer) from public,anon,authenticated;
revoke all on function public.inventory_catalog_sales_invoice_snapshot(text,integer) from public,anon,authenticated;
revoke all on function public.inventory_catalog_record_return_batch_type(text,uuid,text,text,uuid,date,text,jsonb) from public,anon,authenticated;
revoke all on function public.inventory_catalog_register_external_return_type(text,text,text,date,jsonb) from public,anon,authenticated;
revoke all on function public.inventory_catalog_close_return_batch(uuid) from public,anon,authenticated;
revoke all on function public.inventory_catalog_return_batches_snapshot_by_type(text,uuid,text,integer) from public,anon,authenticated;
revoke all on function public.inventory_catalog_register_warranty_batch_type(text,uuid,date,text,text,text,text,jsonb) from public,anon,authenticated;
revoke all on function public.inventory_catalog_warranty_batches_snapshot_by_type(text,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.inventory_catalog_sales_invoice_snapshot(text,integer) to authenticated;
grant execute on function public.inventory_catalog_record_return_batch_type(text,uuid,text,text,uuid,date,text,jsonb) to authenticated;
grant execute on function public.inventory_catalog_register_external_return_type(text,text,text,date,jsonb) to authenticated;
grant execute on function public.inventory_catalog_close_return_batch(uuid) to authenticated;
grant execute on function public.inventory_catalog_return_batches_snapshot_by_type(text,uuid,text,integer) to authenticated;
grant execute on function public.inventory_catalog_register_warranty_batch_type(text,uuid,date,text,text,text,text,jsonb) to authenticated;
grant execute on function public.inventory_catalog_warranty_batches_snapshot_by_type(text,uuid,text,integer) to authenticated;
