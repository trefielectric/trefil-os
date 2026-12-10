
create table if not exists inventory_hub.catalog_warranty_cases (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references inventory_hub.catalog_items(id),
  warehouse_id uuid not null references inventory_hub.catalog_warehouses(id),
  quantity numeric not null check (quantity > 0 and quantity < 'Infinity'::numeric),
  received_on date not null default current_date,
  customer_name text not null check (length(btrim(customer_name)) between 1 and 180),
  sale_reference text check (sale_reference is null or length(btrim(sale_reference)) <= 120),
  reported_issue text not null check (length(btrim(reported_issue)) between 1 and 500),
  note text not null default '' check (length(btrim(note)) <= 500),
  status text not null default 'pendiente' check (status in ('pendiente','en_revision','resuelta')),
  actor uuid not null references workforce.people(id),
  created_at timestamptz not null default now()
);
alter table inventory_hub.catalog_warranty_cases enable row level security;
revoke all on table inventory_hub.catalog_warranty_cases from public, anon, authenticated;

create or replace function inventory_hub.catalog_all_items_snapshot(
  p_search text default '', p_page integer default 1
)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); term text:=left(btrim(coalesce(p_search,'')),120); total_count integer; rows jsonb;
begin
 if not workforce.has_permission(actor,'inventory_view') then
   raise exception 'Se requiere permiso para consultar inventarios.' using errcode='42501';
 end if;
 if p_page is null or p_page not between 1 and 100000 then raise exception 'Página inválida.'; end if;
 select count(*) into total_count
 from inventory_hub.catalog_items i
 where i.active and concat_ws(' ',i.documented_code,i.inventory_type,i.family,i.reference,i.variant,i.presentation_unit) ilike '%'||term||'%';
 select coalesce(jsonb_agg(to_jsonb(x) order by x.documented_code nulls last,x.reference),'[]'::jsonb) into rows
 from (
   select i.id,i.inventory_type,i.documented_code,i.family,i.reference,i.variant,i.presentation_unit,
     coalesce((select jsonb_agg(jsonb_build_object('id',w.id,'name',w.name) order by w.name)
       from inventory_hub.catalog_item_warehouses iw
       join inventory_hub.catalog_warehouses w on w.id=iw.warehouse_id
       where iw.item_id=i.id and w.active),'[]'::jsonb) as warehouses
   from inventory_hub.catalog_items i
   where i.active and concat_ws(' ',i.documented_code,i.inventory_type,i.family,i.reference,i.variant,i.presentation_unit) ilike '%'||term||'%'
   order by i.documented_code nulls last,i.reference
   limit 50 offset (p_page-1)*50
 ) x;
 return jsonb_build_object('items',rows,'total',total_count,'page',p_page,'page_size',50);
end $function$;

create or replace function inventory_hub.catalog_record_return(
 p_item_id uuid,p_warehouse_id uuid,p_quantity numeric,p_occurred_on date,p_reference text,p_note text
)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); inserted inventory_hub.catalog_inventory_events;
begin
 if not workforce.has_permission(actor,'inventory_register') then
   raise exception 'Tu rol no permite registrar devoluciones.' using errcode='42501';
 end if;
 if p_item_id is null or p_warehouse_id is null or p_quantity is null or p_quantity<=0 or p_quantity>='Infinity'::numeric
   or p_occurred_on is null or length(btrim(coalesce(p_reference,''))) not between 1 and 120
   or length(btrim(coalesce(p_note,''))) not between 1 and 500
   or not exists(select 1 from inventory_hub.catalog_item_warehouses iw
     join inventory_hub.catalog_items i on i.id=iw.item_id
     join inventory_hub.catalog_warehouses w on w.id=iw.warehouse_id
     where iw.item_id=p_item_id and iw.warehouse_id=p_warehouse_id and i.active and w.active) then
   raise exception 'Revisa el artículo, la bodega, la cantidad, la fecha y el soporte de devolución.';
 end if;
 insert into inventory_hub.catalog_inventory_events(item_id,warehouse_id,kind,quantity,occurred_on,reference,note,actor)
 values(p_item_id,p_warehouse_id,'return',p_quantity,p_occurred_on,btrim(p_reference),btrim(p_note),actor.id)
 returning * into inserted;
 return to_jsonb(inserted);
end $function$;

create or replace function inventory_hub.catalog_register_warranty(
 p_item_id uuid,p_warehouse_id uuid,p_quantity numeric,p_received_on date,
 p_customer_name text,p_sale_reference text,p_reported_issue text,p_note text
)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); created inventory_hub.catalog_warranty_cases;
begin
 if not workforce.has_permission(actor,'inventory_register') then
   raise exception 'Tu rol no permite registrar garantías.' using errcode='42501';
 end if;
 if p_item_id is null or p_warehouse_id is null or p_quantity is null or p_quantity<=0 or p_quantity>='Infinity'::numeric
   or p_received_on is null or length(btrim(coalesce(p_customer_name,''))) not between 1 and 180
   or length(btrim(coalesce(p_sale_reference,'')))>120
   or length(btrim(coalesce(p_reported_issue,''))) not between 1 and 500
   or length(btrim(coalesce(p_note,'')))>500
   or not exists(select 1 from inventory_hub.catalog_item_warehouses iw
     join inventory_hub.catalog_items i on i.id=iw.item_id
     join inventory_hub.catalog_warehouses w on w.id=iw.warehouse_id
     where iw.item_id=p_item_id and iw.warehouse_id=p_warehouse_id and i.active and w.active) then
   raise exception 'Revisa el artículo, bodega, cantidad, cliente, fecha y descripción de la garantía.';
 end if;
 insert into inventory_hub.catalog_warranty_cases(item_id,warehouse_id,quantity,received_on,customer_name,sale_reference,reported_issue,note,actor)
 values(p_item_id,p_warehouse_id,p_quantity,p_received_on,btrim(p_customer_name),nullif(btrim(coalesce(p_sale_reference,'')),''),btrim(p_reported_issue),btrim(coalesce(p_note,'')),actor.id)
 returning * into created;
 return to_jsonb(created);
end $function$;

create or replace function inventory_hub.catalog_returns_snapshot(
 p_warehouse_name text,p_search text default '',p_page integer default 1
)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); term text:=left(btrim(coalesce(p_search,'')),120); total_count integer; rows jsonb;
begin
 if not workforce.has_permission(actor,'inventory_view') then raise exception 'Se requiere permiso para consultar inventarios.' using errcode='42501'; end if;
 if nullif(btrim(coalesce(p_warehouse_name,'')),'') is null or p_page is null or p_page not between 1 and 100000 then raise exception 'Filtro inválido.'; end if;
 select count(*) into total_count
 from inventory_hub.catalog_inventory_events e
 join inventory_hub.catalog_items i on i.id=e.item_id
 join inventory_hub.catalog_warehouses w on w.id=e.warehouse_id
 where e.kind='return' and w.name=p_warehouse_name
 and concat_ws(' ',i.documented_code,i.inventory_type,i.family,i.reference,e.reference,e.note) ilike '%'||term||'%';
 select coalesce(jsonb_agg(to_jsonb(x) order by x.occurred_on desc,x.created_at desc),'[]'::jsonb) into rows
 from (
   select e.id,e.item_id,e.warehouse_id,e.quantity,e.occurred_on,e.reference,e.note,e.created_at,
     i.inventory_type,i.documented_code,i.family,i.reference as item_reference,i.variant,i.presentation_unit,w.name as warehouse_name
   from inventory_hub.catalog_inventory_events e
   join inventory_hub.catalog_items i on i.id=e.item_id
   join inventory_hub.catalog_warehouses w on w.id=e.warehouse_id
   where e.kind='return' and w.name=p_warehouse_name
   and concat_ws(' ',i.documented_code,i.inventory_type,i.family,i.reference,e.reference,e.note) ilike '%'||term||'%'
   order by e.occurred_on desc,e.created_at desc limit 50 offset (p_page-1)*50
 ) x;
 return jsonb_build_object('items',rows,'total',total_count,'page',p_page,'page_size',50);
end $function$;

create or replace function inventory_hub.catalog_warranty_snapshot(
 p_warehouse_name text,p_search text default '',p_page integer default 1
)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); term text:=left(btrim(coalesce(p_search,'')),120); total_count integer; rows jsonb;
begin
 if not workforce.has_permission(actor,'inventory_view') then raise exception 'Se requiere permiso para consultar inventarios.' using errcode='42501'; end if;
 if nullif(btrim(coalesce(p_warehouse_name,'')),'') is null or p_page is null or p_page not between 1 and 100000 then raise exception 'Filtro inválido.'; end if;
 select count(*) into total_count
 from inventory_hub.catalog_warranty_cases c
 join inventory_hub.catalog_items i on i.id=c.item_id
 join inventory_hub.catalog_warehouses w on w.id=c.warehouse_id
 where w.name=p_warehouse_name
 and concat_ws(' ',i.documented_code,i.inventory_type,i.family,i.reference,c.customer_name,c.sale_reference,c.reported_issue,c.note,c.status) ilike '%'||term||'%';
 select coalesce(jsonb_agg(to_jsonb(x) order by x.received_on desc,x.created_at desc),'[]'::jsonb) into rows
 from (
   select c.id,c.item_id,c.warehouse_id,c.quantity,c.received_on,c.customer_name,c.sale_reference,c.reported_issue,c.note,c.status,c.created_at,
     i.inventory_type,i.documented_code,i.family,i.reference as item_reference,i.variant,i.presentation_unit,w.name as warehouse_name
   from inventory_hub.catalog_warranty_cases c
   join inventory_hub.catalog_items i on i.id=c.item_id
   join inventory_hub.catalog_warehouses w on w.id=c.warehouse_id
   where w.name=p_warehouse_name
   and concat_ws(' ',i.documented_code,i.inventory_type,i.family,i.reference,c.customer_name,c.sale_reference,c.reported_issue,c.note,c.status) ilike '%'||term||'%'
   order by c.received_on desc,c.created_at desc limit 50 offset (p_page-1)*50
 ) x;
 return jsonb_build_object('items',rows,'total',total_count,'page',p_page,'page_size',50);
end $function$;

create or replace function inventory_hub.catalog_delete_item(p_item_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); removed inventory_hub.catalog_items;
begin
 if not workforce.has_permission(actor,'inventory_register') then
   raise exception 'Tu rol no permite retirar ítems del catálogo.' using errcode='42501';
 end if;
 if p_item_id is null then raise exception 'Ítem no válido.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_item_id::text||':delete',0));
 if exists(select 1 from inventory_hub.catalog_inventory_events e where e.item_id=p_item_id)
    or exists(select 1 from inventory_hub.catalog_daily_counts c where c.item_id=p_item_id)
    or exists(select 1 from inventory_hub.catalog_warranty_cases c where c.item_id=p_item_id) then
   raise exception 'No se puede eliminar: el ítem ya tiene cantidades, conteos, devoluciones o garantías registradas.' using errcode='23514';
 end if;
 update inventory_hub.catalog_items i set active=false
 where i.id=p_item_id and i.active
 returning * into removed;
 if not found then raise exception 'El ítem no existe o ya fue eliminado.'; end if;
 return jsonb_build_object('id',removed.id,'documented_code',removed.documented_code,'active',removed.active);
end $function$;

create or replace function public.inventory_catalog_all_items_snapshot(p_search text default '',p_page integer default 1)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_all_items_snapshot(p_search,p_page)
$function$;
create or replace function public.inventory_catalog_record_return(p_item_id uuid,p_warehouse_id uuid,p_quantity numeric,p_occurred_on date,p_reference text,p_note text)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_record_return(p_item_id,p_warehouse_id,p_quantity,p_occurred_on,p_reference,p_note)
$function$;
create or replace function public.inventory_catalog_register_warranty(p_item_id uuid,p_warehouse_id uuid,p_quantity numeric,p_received_on date,p_customer_name text,p_sale_reference text,p_reported_issue text,p_note text)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_register_warranty(p_item_id,p_warehouse_id,p_quantity,p_received_on,p_customer_name,p_sale_reference,p_reported_issue,p_note)
$function$;
create or replace function public.inventory_catalog_returns_snapshot(p_warehouse_name text,p_search text default '',p_page integer default 1)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_returns_snapshot(p_warehouse_name,p_search,p_page)
$function$;
create or replace function public.inventory_catalog_warranty_snapshot(p_warehouse_name text,p_search text default '',p_page integer default 1)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_warranty_snapshot(p_warehouse_name,p_search,p_page)
$function$;

revoke all on function inventory_hub.catalog_all_items_snapshot(text,integer) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_record_return(uuid,uuid,numeric,date,text,text) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_register_warranty(uuid,uuid,numeric,date,text,text,text,text) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_returns_snapshot(text,text,integer) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_warranty_snapshot(text,text,integer) from public,anon,authenticated;
revoke all on function public.inventory_catalog_all_items_snapshot(text,integer) from public,anon,authenticated;
revoke all on function public.inventory_catalog_record_return(uuid,uuid,numeric,date,text,text) from public,anon,authenticated;
revoke all on function public.inventory_catalog_register_warranty(uuid,uuid,numeric,date,text,text,text,text) from public,anon,authenticated;
revoke all on function public.inventory_catalog_returns_snapshot(text,text,integer) from public,anon,authenticated;
revoke all on function public.inventory_catalog_warranty_snapshot(text,text,integer) from public,anon,authenticated;
grant execute on function public.inventory_catalog_all_items_snapshot(text,integer) to authenticated;
grant execute on function public.inventory_catalog_record_return(uuid,uuid,numeric,date,text,text) to authenticated;
grant execute on function public.inventory_catalog_register_warranty(uuid,uuid,numeric,date,text,text,text,text) to authenticated;
grant execute on function public.inventory_catalog_returns_snapshot(text,text,integer) to authenticated;
grant execute on function public.inventory_catalog_warranty_snapshot(text,text,integer) to authenticated;
