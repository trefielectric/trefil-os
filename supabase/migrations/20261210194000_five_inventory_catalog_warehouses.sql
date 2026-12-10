create table if not exists inventory_hub.catalog_warehouses (
  id uuid primary key default gen_random_uuid(),
  inventory_type text not null check (inventory_type in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion')),
  name text not null check (name in ('Bodega principal','Bodega despachos')),
  active boolean not null default true,
  unique(inventory_type,name)
);

create table if not exists inventory_hub.catalog_items (
  id uuid primary key default gen_random_uuid(),
  source_row_id uuid not null unique references inventory_hub.document_rows(id),
  inventory_type text not null check (inventory_type in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion')),
  documented_code text,
  sku_status text,
  family text,
  reference text,
  variant text,
  presentation_unit text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists inventory_hub.catalog_item_warehouses (
  item_id uuid not null references inventory_hub.catalog_items(id) on delete cascade,
  warehouse_id uuid not null references inventory_hub.catalog_warehouses(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key(item_id,warehouse_id)
);

alter table inventory_hub.catalog_warehouses enable row level security;
alter table inventory_hub.catalog_items enable row level security;
alter table inventory_hub.catalog_item_warehouses enable row level security;
revoke all on inventory_hub.catalog_warehouses,inventory_hub.catalog_items,inventory_hub.catalog_item_warehouses from public,anon,authenticated;

insert into inventory_hub.catalog_warehouses(inventory_type,name)
select t.inventory_type,w.name
from (values
 ('producto_terminado'),('materia_prima'),('maquinaria_activos'),('chatarra'),('insumos_fabricacion')
) t(inventory_type)
cross join (values ('Bodega principal'),('Bodega despachos')) w(name)
on conflict(inventory_type,name) do nothing;

with source_batches as (
 select distinct on (b.inventory_type) b.id,b.inventory_type
 from inventory_hub.document_batches b
 where b.period_label='2026-12'
 and b.inventory_type in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion')
 order by b.inventory_type,b.created_at desc
)
insert into inventory_hub.catalog_items(source_row_id,inventory_type,documented_code,sku_status,family,reference,variant,presentation_unit)
select r.id,b.inventory_type,r.documented_code,r.sku_status,r.family,r.reference,r.variant,r.presentation_unit
from source_batches b join inventory_hub.document_rows r on r.batch_id=b.id
on conflict(source_row_id) do nothing;

insert into inventory_hub.catalog_item_warehouses(item_id,warehouse_id)
select i.id,w.id
from inventory_hub.catalog_items i
join inventory_hub.catalog_warehouses w on w.inventory_type=i.inventory_type and w.active
on conflict(item_id,warehouse_id) do nothing;

create or replace function inventory_hub.catalog_snapshot(p_inventory_type text,p_warehouse_id uuid default null,p_search text default '',p_page integer default 1)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); term text:=left(btrim(coalesce(p_search,'')),120); total_count integer; rows jsonb;
begin
 if not workforce.has_permission(actor,'inventory_view') then
   raise exception 'Se requiere permiso para consultar inventarios.' using errcode='42501';
 end if;
 if p_inventory_type not in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion') or p_page is null or p_page not between 1 and 100000 then
   raise exception 'Filtro inválido.';
 end if;
 if p_warehouse_id is not null and not exists(select 1 from inventory_hub.catalog_warehouses w where w.id=p_warehouse_id and w.inventory_type=p_inventory_type and w.active) then
   raise exception 'La bodega no pertenece a este inventario.';
 end if;
 select count(*) into total_count
 from inventory_hub.catalog_items i
 where i.active and i.inventory_type=p_inventory_type
 and (p_warehouse_id is null or exists(select 1 from inventory_hub.catalog_item_warehouses iw where iw.item_id=i.id and iw.warehouse_id=p_warehouse_id))
 and concat_ws(' ',i.documented_code,i.family,i.reference,i.variant,i.presentation_unit,i.sku_status) ilike '%'||term||'%';
 select coalesce(jsonb_agg(to_jsonb(x) order by x.documented_code nulls last,x.family,x.reference,x.variant),'[]'::jsonb) into rows
 from (
   select i.id,i.inventory_type,i.documented_code,i.sku_status,i.family,i.reference,i.variant,i.presentation_unit
   from inventory_hub.catalog_items i
   where i.active and i.inventory_type=p_inventory_type
   and (p_warehouse_id is null or exists(select 1 from inventory_hub.catalog_item_warehouses iw where iw.item_id=i.id and iw.warehouse_id=p_warehouse_id))
   and concat_ws(' ',i.documented_code,i.family,i.reference,i.variant,i.presentation_unit,i.sku_status) ilike '%'||term||'%'
   order by i.documented_code nulls last,i.family,i.reference,i.variant
   limit 50 offset (p_page-1)*50
 ) x;
 return jsonb_build_object(
   'inventory_type',p_inventory_type,
   'warehouses',(select coalesce(jsonb_agg(jsonb_build_object('id',w.id,'name',w.name) order by w.name),'[]'::jsonb) from inventory_hub.catalog_warehouses w where w.inventory_type=p_inventory_type and w.active),
   'items',rows,'total',total_count,'page',p_page,'page_size',50
 );
end $function$;

create or replace function public.inventory_catalog_snapshot(p_inventory_type text,p_warehouse_id uuid default null,p_search text default '',p_page integer default 1)
returns jsonb language sql security invoker set search_path='' as $function$
 select inventory_hub.catalog_snapshot(p_inventory_type,p_warehouse_id,p_search,p_page)
$function$;

revoke all on function inventory_hub.catalog_snapshot(text,uuid,text,integer) from public,anon,authenticated;
revoke all on function public.inventory_catalog_snapshot(text,uuid,text,integer) from public,anon,authenticated;
grant usage on schema inventory_hub to authenticated;
grant execute on function inventory_hub.catalog_snapshot(text,uuid,text,integer) to authenticated;
grant execute on function public.inventory_catalog_snapshot(text,uuid,text,integer) to authenticated;
