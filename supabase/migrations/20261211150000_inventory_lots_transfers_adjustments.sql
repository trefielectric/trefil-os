-- Inventory lots, transfers and serials. Serials are global, consecutive and never reset.
create table if not exists inventory_hub.catalog_serial_counters(kind text primary key check(kind in ('LP','AI')), last_value bigint not null default 0);

alter table inventory_hub.catalog_warehouses drop constraint if exists catalog_warehouses_name_check;

alter table inventory_hub.catalog_inventory_events
  add column if not exists lot_id uuid,
  add column if not exists source_kind text,
  add column if not exists source_reference text,
  add column if not exists document_serial text,
  add column if not exists support_reference text;

create table if not exists inventory_hub.catalog_lots (
  id uuid primary key default gen_random_uuid(),
  serial text not null unique,
  item_id uuid not null references inventory_hub.catalog_items(id),
  source_kind text not null check (source_kind in ('purchase','manufacture')),
  source_reference text not null check (length(btrim(source_reference)) between 1 and 120),
  unit_cost numeric,
  received_on date not null,
  original_quantity numeric not null check (original_quantity > 0 and original_quantity < 'Infinity'::numeric),
  note text not null default '' check (length(note) <= 500),
  actor uuid not null references workforce.people(id),
  created_at timestamptz not null default now(),
  check ((source_kind='purchase' and unit_cost is not null and unit_cost >= 0) or (source_kind='manufacture' and unit_cost is null))
);
alter table inventory_hub.catalog_inventory_events
  add constraint catalog_inventory_events_lot_fkey foreign key (lot_id) references inventory_hub.catalog_lots(id);

create or replace function inventory_hub.catalog_create_lot(
  p_item_id uuid,p_warehouse_id uuid,p_source_kind text,p_source_reference text,
  p_unit_cost numeric,p_quantity numeric,p_received_on date,p_note text
) returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); v_serial text; v_lot inventory_hub.catalog_lots; v_wh text;
begin
 if not workforce.has_permission(actor,'inventory_register') then raise exception 'Tu rol no permite registrar ingresos.' using errcode='42501'; end if;
 if p_source_kind not in ('purchase','manufacture') or p_quantity is null or p_quantity<=0 or p_quantity>='Infinity'::numeric
   or p_received_on is null or length(btrim(coalesce(p_source_reference,''))) not between 1 and 120 or length(btrim(coalesce(p_note,'')))>500
   or (p_source_kind='purchase' and (p_unit_cost is null or p_unit_cost<0 or p_unit_cost>='Infinity'::numeric))
   or (p_source_kind='manufacture' and p_unit_cost is not null) then raise exception 'Completa el origen, soporte, cantidad, fecha y precio de compra.'; end if;
 select w.name into v_wh from inventory_hub.catalog_warehouses w join inventory_hub.catalog_item_warehouses iw on iw.warehouse_id=w.id and iw.item_id=p_item_id
 where w.id=p_warehouse_id and w.active;
 if v_wh is distinct from 'Bodega principal' then raise exception 'Todo lote nuevo debe ingresar primero a Bodega principal.'; end if;
 perform pg_advisory_xact_lock(74421001);
 insert into inventory_hub.catalog_serial_counters(kind,last_value) values('LP',1) on conflict(kind) do update set last_value=inventory_hub.catalog_serial_counters.last_value+1 returning 'LP-'||lpad(inventory_hub.catalog_serial_counters.last_value::text,3,'0') into v_serial;
 insert into inventory_hub.catalog_lots(serial,item_id,source_kind,source_reference,unit_cost,received_on,original_quantity,note,actor)
 values(v_serial,p_item_id,p_source_kind,btrim(p_source_reference),p_unit_cost,p_received_on,p_quantity,btrim(coalesce(p_note,'')),actor.id) returning * into v_lot;
 insert into inventory_hub.catalog_inventory_events(item_id,warehouse_id,kind,quantity,occurred_on,reference,note,actor,lot_id,source_kind,source_reference)
 values(p_item_id,p_warehouse_id,'inbound',p_quantity,p_received_on,v_serial,coalesce(nullif(btrim(p_note),''),'Ingreso por lote '||v_serial),actor.id,v_lot.id,p_source_kind,btrim(p_source_reference));
 return jsonb_build_object('id',v_lot.id,'serial',v_lot.serial,'quantity',v_lot.original_quantity);
end $function$;

create or replace function inventory_hub.catalog_transfer_lot(
 p_lot_id uuid,p_from_warehouse_id uuid,p_to_warehouse_id uuid,p_quantity numeric,p_occurred_on date,p_note text
) returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); v_lot inventory_hub.catalog_lots; v_available numeric;
begin
 if not workforce.has_permission(actor,'inventory_register') then raise exception 'Tu rol no permite registrar traslados.' using errcode='42501'; end if;
 if p_from_warehouse_id=p_to_warehouse_id or p_quantity is null or p_quantity<=0 or p_quantity>='Infinity'::numeric or p_occurred_on is null or length(btrim(coalesce(p_note,'')))>500 then raise exception 'Revisa bodegas, cantidad, fecha y observación.'; end if;
 select * into v_lot from inventory_hub.catalog_lots where id=p_lot_id for update;
 if not found then raise exception 'No existe el lote indicado.'; end if;
 if not exists(select 1 from inventory_hub.catalog_item_warehouses where item_id=v_lot.item_id and warehouse_id=p_from_warehouse_id)
 or not exists(select 1 from inventory_hub.catalog_item_warehouses where item_id=v_lot.item_id and warehouse_id=p_to_warehouse_id) then raise exception 'El ítem no está habilitado en ambas bodegas.'; end if;
 select coalesce(sum(case when warehouse_id=p_from_warehouse_id then (case when kind in ('inbound','return','initial') then quantity else -quantity end) else 0 end),0)
 into v_available from inventory_hub.catalog_inventory_events where lot_id=p_lot_id;
 if p_quantity>v_available then raise exception 'El traslado supera la cantidad disponible del lote en la bodega de origen.'; end if;
 insert into inventory_hub.catalog_inventory_events(item_id,warehouse_id,kind,quantity,occurred_on,reference,note,actor,lot_id,source_kind,source_reference)
 values(v_lot.item_id,p_from_warehouse_id,'outbound',p_quantity,p_occurred_on,v_lot.serial,coalesce(nullif(btrim(p_note),''),'Traslado del lote '||v_lot.serial),actor.id,v_lot.id,v_lot.source_kind,v_lot.source_reference),
       (v_lot.item_id,p_to_warehouse_id,'inbound',p_quantity,p_occurred_on,v_lot.serial,coalesce(nullif(btrim(p_note),''),'Traslado del lote '||v_lot.serial),actor.id,v_lot.id,v_lot.source_kind,v_lot.source_reference);
 return jsonb_build_object('lot_serial',v_lot.serial,'quantity',p_quantity);
end $function$;

create or replace function inventory_hub.catalog_lots_snapshot(p_inventory_type text,p_warehouse_id uuid,p_search text default '',p_page integer default 1)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); term text:=left(btrim(coalesce(p_search,'')),120); v_items jsonb; v_total integer;
begin
 if not workforce.has_permission(actor,'inventory_view') then raise exception 'Se requiere permiso para consultar inventarios.' using errcode='42501'; end if;
 if p_page is null or p_page<1 or p_warehouse_id is null then raise exception 'Filtro inválido.'; end if;
 if not exists(select 1 from inventory_hub.catalog_warehouses where id=p_warehouse_id and inventory_type=p_inventory_type and active) then raise exception 'Bodega inválida.'; end if;
 select count(*) into v_total from inventory_hub.catalog_lots l join inventory_hub.catalog_items i on i.id=l.item_id
 where i.inventory_type=p_inventory_type and concat_ws(' ',l.serial,i.documented_code,i.reference,i.variant,l.source_reference) ilike '%'||term||'%'
 and exists(select 1 from inventory_hub.catalog_inventory_events e where e.lot_id=l.id and e.warehouse_id=p_warehouse_id);
 select coalesce(jsonb_agg(to_jsonb(q) order by q.serial desc),'[]'::jsonb) into v_items from (
  select l.id,l.serial,l.item_id,i.documented_code,i.reference as item_reference,i.variant,i.presentation_unit,l.source_kind,l.source_reference,l.unit_cost,l.received_on,l.original_quantity,
   coalesce(sum(case when e.kind in ('inbound','return','initial') then e.quantity when e.kind in ('outbound','adjustment') then -e.quantity else 0 end),0) as current_quantity,
   w.name as warehouse_name
  from inventory_hub.catalog_lots l join inventory_hub.catalog_items i on i.id=l.item_id
  join inventory_hub.catalog_inventory_events e on e.lot_id=l.id and e.warehouse_id=p_warehouse_id
  join inventory_hub.catalog_warehouses w on w.id=p_warehouse_id
  where i.inventory_type=p_inventory_type and concat_ws(' ',l.serial,i.documented_code,i.reference,i.variant,l.source_reference) ilike '%'||term||'%'
  group by l.id,i.documented_code,i.reference,i.variant,i.presentation_unit,w.name
  order by l.serial desc limit 50 offset (p_page-1)*50
 ) q;
 return jsonb_build_object('items',v_items,'total',v_total,'page',p_page,'page_size',50);
end $function$;

-- Any inventory event now establishes a visible balance; prevent every negative stock movement server-side.
create or replace function inventory_hub.catalog_record_movement(p_item_id uuid,p_warehouse_id uuid,p_kind text,p_quantity numeric,p_reference text,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); inserted inventory_hub.catalog_inventory_events; current_balance numeric;
begin
 if not workforce.has_permission(actor,'inventory_register') then raise exception 'Tu rol no permite registrar movimientos.' using errcode='42501'; end if;
 if p_kind not in ('inbound','outbound','return') or p_quantity is null or p_quantity<=0 or p_quantity>='Infinity'::numeric or length(btrim(coalesce(p_reference,''))) not between 1 and 120 or length(btrim(coalesce(p_note,''))) not between 1 and 500 or not exists(select 1 from inventory_hub.catalog_item_warehouses iw where iw.item_id=p_item_id and iw.warehouse_id=p_warehouse_id) then raise exception 'Revisa el movimiento, cantidad, soporte y bodega.'; end if;
 if p_kind='outbound' and not exists(select 1 from inventory_hub.catalog_warehouses where id=p_warehouse_id and name='Bodega despachos') then raise exception 'Las salidas para facturación deben registrarse desde Bodega despachos.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_item_id::text||':'||p_warehouse_id::text,0));
 select coalesce(sum(case when kind='outbound' then -quantity else quantity end),0) into current_balance
 from inventory_hub.catalog_inventory_events where item_id=p_item_id and warehouse_id=p_warehouse_id;
 if p_kind='outbound' and p_quantity>current_balance then raise exception 'No se puede registrar una salida que deje inventario negativo.'; end if;
 insert into inventory_hub.catalog_inventory_events(item_id,warehouse_id,kind,quantity,reference,note,actor)
 values(p_item_id,p_warehouse_id,p_kind,p_quantity,btrim(p_reference),btrim(p_note),actor.id) returning * into inserted;
 return to_jsonb(inserted);
end $function$;

create or replace function inventory_hub.catalog_adjust(p_item_id uuid,p_warehouse_id uuid,p_delta numeric,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); inserted inventory_hub.catalog_inventory_events; v_serial text; current_balance numeric;
begin
 if not exists(select 1 from inventory_hub.catalog_privileged_users p where p.person_id=actor.id) then raise exception 'Esta función está reservada al perfil con todos los permisos.' using errcode='42501'; end if;
 if p_delta is null or p_delta=0 or p_delta='Infinity'::numeric or p_delta='-Infinity'::numeric or length(btrim(coalesce(p_note,''))) not between 1 and 500
 or not exists(select 1 from inventory_hub.catalog_item_warehouses iw join inventory_hub.catalog_items i on i.id=iw.item_id where iw.item_id=p_item_id and iw.warehouse_id=p_warehouse_id) then raise exception 'Revisa la diferencia, observación y bodega.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_item_id::text||':'||p_warehouse_id::text||':adjust',0));
 select coalesce(sum(case when kind in ('initial','inbound','return') then quantity when kind in ('outbound','adjustment') then -quantity else 0 end),0) into current_balance from inventory_hub.catalog_inventory_events where item_id=p_item_id and warehouse_id=p_warehouse_id;
 if current_balance+p_delta<0 then raise exception 'El ajuste no puede dejar la existencia en negativo.'; end if;
 perform pg_advisory_xact_lock(74421002);
 insert into inventory_hub.catalog_serial_counters(kind,last_value) values('AI',1) on conflict(kind) do update set last_value=inventory_hub.catalog_serial_counters.last_value+1 returning 'AI-'||lpad(inventory_hub.catalog_serial_counters.last_value::text,3,'0') into v_serial;
 insert into inventory_hub.catalog_inventory_events(item_id,warehouse_id,kind,quantity,reference,document_serial,note,actor)
 values(p_item_id,p_warehouse_id,'adjustment',p_delta,v_serial,v_serial,btrim(p_note),actor.id) returning * into inserted;
 return to_jsonb(inserted)||jsonb_build_object('serial',v_serial);
end $function$;

create or replace function public.inventory_catalog_create_lot(p_item_id uuid,p_warehouse_id uuid,p_source_kind text,p_source_reference text,p_unit_cost numeric,p_quantity numeric,p_received_on date,p_note text)
returns jsonb language sql security definer set search_path='' as $function$ select inventory_hub.catalog_create_lot(p_item_id,p_warehouse_id,p_source_kind,p_source_reference,p_unit_cost,p_quantity,p_received_on,p_note) $function$;
create or replace function public.inventory_catalog_transfer_lot(p_lot_id uuid,p_from_warehouse_id uuid,p_to_warehouse_id uuid,p_quantity numeric,p_occurred_on date,p_note text)
returns jsonb language sql security definer set search_path='' as $function$ select inventory_hub.catalog_transfer_lot(p_lot_id,p_from_warehouse_id,p_to_warehouse_id,p_quantity,p_occurred_on,p_note) $function$;
create or replace function public.inventory_catalog_lots_snapshot(p_inventory_type text,p_warehouse_id uuid,p_search text default '',p_page integer default 1)
returns jsonb language sql security definer set search_path='' as $function$ select inventory_hub.catalog_lots_snapshot(p_inventory_type,p_warehouse_id,p_search,p_page) $function$;

revoke all on function inventory_hub.catalog_create_lot(uuid,uuid,text,text,numeric,numeric,date,text) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_transfer_lot(uuid,uuid,uuid,numeric,date,text) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_lots_snapshot(text,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.inventory_catalog_create_lot(uuid,uuid,text,text,numeric,numeric,date,text) to authenticated;
grant execute on function public.inventory_catalog_transfer_lot(uuid,uuid,uuid,numeric,date,text) to authenticated;
grant execute on function public.inventory_catalog_lots_snapshot(text,uuid,text,integer) to authenticated;

create or replace function inventory_hub.catalog_warehouse_snapshot(p_inventory_type text,p_warehouse_id uuid,p_search text default '',p_page integer default 1)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); term text:=left(btrim(coalesce(p_search,'')),120); total_count integer; rows jsonb;
begin
 if not workforce.has_permission(actor,'inventory_view') then raise exception 'Se requiere permiso para consultar inventarios.' using errcode='42501'; end if;
 if p_inventory_type not in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion','materiales_terceros') or p_page is null or p_page not between 1 and 100000 or not exists(select 1 from inventory_hub.catalog_warehouses w where w.id=p_warehouse_id and w.inventory_type=p_inventory_type and w.active) then raise exception 'Filtro inválido.'; end if;
 select count(*) into total_count from inventory_hub.catalog_items i join inventory_hub.catalog_item_warehouses iw on iw.item_id=i.id
 where i.active and i.inventory_type=p_inventory_type and iw.warehouse_id=p_warehouse_id and concat_ws(' ',i.documented_code,i.family,i.reference,i.variant,i.presentation_unit) ilike '%'||term||'%';
 select coalesce(jsonb_agg(to_jsonb(x) order by x.documented_code nulls last,x.family,x.reference,x.variant),'[]'::jsonb) into rows from (
  select i.id,i.documented_code,i.sku_status,i.family,i.reference,i.variant,i.presentation_unit,
   (select case when exists(select 1 from inventory_hub.catalog_inventory_events e where e.item_id=i.id and e.warehouse_id=p_warehouse_id and e.kind='initial')
      then coalesce(sum(case e.kind when 'initial' then e.quantity when 'inbound' then e.quantity when 'return' then e.quantity when 'outbound' then -e.quantity when 'adjustment' then e.quantity end),0) end
    from inventory_hub.catalog_inventory_events e where e.item_id=i.id and e.warehouse_id=p_warehouse_id) as current_quantity,
   (select c.quantity from inventory_hub.catalog_daily_counts c where c.item_id=i.id and c.warehouse_id=p_warehouse_id and c.kind='opening' order by c.occurred_on desc,c.created_at desc limit 1) as opening_quantity,
   (select c.occurred_on from inventory_hub.catalog_daily_counts c where c.item_id=i.id and c.warehouse_id=p_warehouse_id and c.kind='opening' order by c.occurred_on desc,c.created_at desc limit 1) as opening_occurred_on,
   (select c.quantity from inventory_hub.catalog_daily_counts c where c.item_id=i.id and c.warehouse_id=p_warehouse_id and c.kind='closing' order by c.occurred_on desc,c.created_at desc limit 1) as closing_quantity,
   (select c.occurred_on from inventory_hub.catalog_daily_counts c where c.item_id=i.id and c.warehouse_id=p_warehouse_id and c.kind='closing' order by c.occurred_on desc,c.created_at desc limit 1) as closing_occurred_on
  from inventory_hub.catalog_items i join inventory_hub.catalog_item_warehouses iw on iw.item_id=i.id
  where i.active and i.inventory_type=p_inventory_type and iw.warehouse_id=p_warehouse_id and concat_ws(' ',i.documented_code,i.family,i.reference,i.variant,i.presentation_unit) ilike '%'||term||'%'
  order by i.documented_code nulls last,i.family,i.reference,i.variant limit 50 offset (p_page-1)*50
 ) x;
 return jsonb_build_object('warehouse_id',p_warehouse_id,'items',rows,'total',total_count,'page',p_page,'page_size',50);
end $function$;


create or replace function inventory_hub.catalog_adjust_v2(p_item_id uuid,p_warehouse_id uuid,p_delta numeric,p_source_kind text,p_support_reference text,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); inserted inventory_hub.catalog_inventory_events; v_serial text; current_balance numeric;
begin
 if not exists(select 1 from inventory_hub.catalog_privileged_users p where p.person_id=actor.id) then raise exception 'Solo el perfil con todos los permisos puede aprobar ajustes.' using errcode='42501'; end if;
 if p_delta is null or p_delta=0 or p_delta='Infinity'::numeric or p_delta='-Infinity'::numeric or p_source_kind not in ('purchase','manufacture')
 or length(btrim(coalesce(p_support_reference,''))) not between 1 and 120 or length(btrim(coalesce(p_note,''))) not between 1 and 500
 or not exists(select 1 from inventory_hub.catalog_item_warehouses iw where iw.item_id=p_item_id and iw.warehouse_id=p_warehouse_id) then raise exception 'Revisa diferencia, origen, soporte y bodega.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_item_id::text||':'||p_warehouse_id::text||':adjust',0));
 select coalesce(sum(case when kind='outbound' then -quantity else quantity end),0) into current_balance from inventory_hub.catalog_inventory_events where item_id=p_item_id and warehouse_id=p_warehouse_id;
 if current_balance+p_delta<0 then raise exception 'El ajuste no puede dejar la existencia en negativo.'; end if;
 perform pg_advisory_xact_lock(74421002);
 insert into inventory_hub.catalog_serial_counters(kind,last_value) values('AI',1) on conflict(kind) do update set last_value=inventory_hub.catalog_serial_counters.last_value+1 returning 'AI-'||lpad(inventory_hub.catalog_serial_counters.last_value::text,3,'0') into v_serial;
 insert into inventory_hub.catalog_inventory_events(item_id,warehouse_id,kind,quantity,reference,document_serial,source_kind,support_reference,note,actor)
 values(p_item_id,p_warehouse_id,'adjustment',p_delta,v_serial,v_serial,p_source_kind,btrim(p_support_reference),btrim(p_note),actor.id) returning * into inserted;
 return to_jsonb(inserted)||jsonb_build_object('serial',v_serial,'approved_by',actor.id,'support_reference',p_support_reference);
end $function$;

create or replace function public.inventory_catalog_adjust_v2(p_item_id uuid,p_warehouse_id uuid,p_delta numeric,p_source_kind text,p_support_reference text,p_note text)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_adjust_v2(p_item_id,p_warehouse_id,p_delta,p_source_kind,p_support_reference,p_note)
$function$;
revoke all on function inventory_hub.catalog_adjust_v2(uuid,uuid,numeric,text,text,text) from public,anon,authenticated;
grant execute on function public.inventory_catalog_adjust_v2(uuid,uuid,numeric,text,text,text) to authenticated;

-- Normalize the third-party inventory to the same two-warehouse structure.
do $block$
declare old_id uuid; principal_id uuid;
begin
 select id into old_id from inventory_hub.catalog_warehouses where inventory_type='materiales_terceros' and name='Material de terceros' and active limit 1;
 if old_id is not null then update inventory_hub.catalog_warehouses set name='Bodega principal' where id=old_id; end if;
 select id into principal_id from inventory_hub.catalog_warehouses where inventory_type='materiales_terceros' and name='Bodega principal' and active limit 1;
 if principal_id is not null then
   insert into inventory_hub.catalog_warehouses(inventory_type,name,active) values('materiales_terceros','Bodega despachos',true)
   on conflict (inventory_type,name) do nothing;
 end if;
end
$block$;

insert into inventory_hub.catalog_item_warehouses(item_id,warehouse_id)
select i.id,w.id from inventory_hub.catalog_items i join inventory_hub.catalog_warehouses w on w.inventory_type=i.inventory_type and w.active
on conflict do nothing;

create or replace function inventory_hub.catalog_adjust(p_item_id uuid,p_warehouse_id uuid,p_delta numeric,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $function$
begin
 raise exception 'Use el formulario actualizado de Ajuste de inventario, que exige AI, motivo y documento de soporte.';
end $function$;

create or replace function inventory_hub.catalog_record_initial(p_item_id uuid,p_warehouse_id uuid,p_quantity numeric,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); inserted inventory_hub.catalog_inventory_events;
begin
 if not exists(select 1 from inventory_hub.catalog_privileged_users p where p.person_id=actor.id) then raise exception 'Esta función está reservada al perfil con todos los permisos.' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_item_id::text||':'||p_warehouse_id::text||':initial',0));
 if exists(select 1 from inventory_hub.catalog_inventory_events e where e.item_id=p_item_id and e.warehouse_id=p_warehouse_id) then raise exception 'Ya existen movimientos para este ítem en esta bodega; no se puede duplicar el inventario inicial.' using errcode='23505'; end if;
 if p_quantity is null or p_quantity<0 or p_quantity>='Infinity'::numeric or length(btrim(coalesce(p_note,''))) not between 1 and 500
 or not exists(select 1 from inventory_hub.catalog_item_warehouses iw where iw.item_id=p_item_id and iw.warehouse_id=p_warehouse_id) then raise exception 'Revisa la cantidad, observación y bodega.'; end if;
 insert into inventory_hub.catalog_inventory_events(item_id,warehouse_id,kind,quantity,note,actor) values(p_item_id,p_warehouse_id,'initial',p_quantity,btrim(p_note),actor.id) returning * into inserted;
 return to_jsonb(inserted);
end $function$;

alter table inventory_hub.catalog_warehouses add constraint catalog_warehouses_name_check check (name in ('Bodega principal','Bodega despachos'));
revoke all on function public.inventory_catalog_create_lot(uuid,uuid,text,text,numeric,numeric,date,text) from public,anon;
revoke all on function public.inventory_catalog_transfer_lot(uuid,uuid,uuid,numeric,date,text) from public,anon;
revoke all on function public.inventory_catalog_lots_snapshot(text,uuid,text,integer) from public,anon;
revoke all on function public.inventory_catalog_adjust_v2(uuid,uuid,numeric,text,text,text) from public,anon;
