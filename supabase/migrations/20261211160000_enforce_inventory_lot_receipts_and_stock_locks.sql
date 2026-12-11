-- Require lot creation for every receipt and serialize all stock-changing operations per item and warehouse.
create or replace function inventory_hub.catalog_record_movement(p_item_id uuid,p_warehouse_id uuid,p_kind text,p_quantity numeric,p_reference text,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); inserted inventory_hub.catalog_inventory_events; current_balance numeric;
begin
 if not workforce.has_permission(actor,'inventory_register') then raise exception 'Tu rol no permite registrar movimientos.' using errcode='42501'; end if;
 if p_kind not in ('inbound','outbound','return') or p_quantity is null or p_quantity<=0 or p_quantity>='Infinity'::numeric or length(btrim(coalesce(p_reference,''))) not between 1 and 120 or length(btrim(coalesce(p_note,''))) not between 1 and 500 or not exists(select 1 from inventory_hub.catalog_item_warehouses iw where iw.item_id=p_item_id and iw.warehouse_id=p_warehouse_id) then raise exception 'Revisa el movimiento, cantidad, soporte y bodega.'; end if;
 if p_kind='inbound' then raise exception 'Los ingresos nuevos deben registrarse como lotes en Bodega principal.'; end if;
 if p_kind='outbound' and not exists(select 1 from inventory_hub.catalog_warehouses where id=p_warehouse_id and name='Bodega despachos') then raise exception 'Las salidas para facturación deben registrarse desde Bodega despachos.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_item_id::text||':'||p_warehouse_id::text,0));
 select coalesce(sum(case when kind='outbound' then -quantity else quantity end),0) into current_balance
 from inventory_hub.catalog_inventory_events where item_id=p_item_id and warehouse_id=p_warehouse_id;
 if p_kind='outbound' and p_quantity>current_balance then raise exception 'No se puede registrar una salida que deje inventario negativo.'; end if;
 insert into inventory_hub.catalog_inventory_events(item_id,warehouse_id,kind,quantity,reference,note,actor)
 values(p_item_id,p_warehouse_id,p_kind,p_quantity,btrim(p_reference),btrim(p_note),actor.id) returning * into inserted;
 return to_jsonb(inserted);
end $function$;

create or replace function inventory_hub.catalog_transfer_lot(p_lot_id uuid,p_from_warehouse_id uuid,p_to_warehouse_id uuid,p_quantity numeric,p_occurred_on date,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); v_lot inventory_hub.catalog_lots; v_available numeric; first_lock text; second_lock text;
begin
 if not workforce.has_permission(actor,'inventory_register') then raise exception 'Tu rol no permite registrar traslados.' using errcode='42501'; end if;
 if p_from_warehouse_id=p_to_warehouse_id or p_quantity is null or p_quantity<=0 or p_quantity>='Infinity'::numeric or p_occurred_on is null or length(btrim(coalesce(p_note,'')))>500 then raise exception 'Revisa bodegas, cantidad, fecha y observación.'; end if;
 select * into v_lot from inventory_hub.catalog_lots where id=p_lot_id for update;
 if not found then raise exception 'No existe el lote indicado.'; end if;
 if not exists(select 1 from inventory_hub.catalog_item_warehouses where item_id=v_lot.item_id and warehouse_id=p_from_warehouse_id)
 or not exists(select 1 from inventory_hub.catalog_item_warehouses where item_id=v_lot.item_id and warehouse_id=p_to_warehouse_id) then raise exception 'El ítem no está habilitado en ambas bodegas.'; end if;
 first_lock:=least(v_lot.item_id::text||':'||p_from_warehouse_id::text,v_lot.item_id::text||':'||p_to_warehouse_id::text);
 second_lock:=greatest(v_lot.item_id::text||':'||p_from_warehouse_id::text,v_lot.item_id::text||':'||p_to_warehouse_id::text);
 perform pg_advisory_xact_lock(hashtextextended(first_lock,0));
 perform pg_advisory_xact_lock(hashtextextended(second_lock,0));
 select coalesce(sum(case when kind='outbound' then -quantity else quantity end),0) into v_available
 from inventory_hub.catalog_inventory_events where lot_id=p_lot_id and warehouse_id=p_from_warehouse_id;
 if p_quantity>v_available then raise exception 'El traslado supera la cantidad disponible del lote en la bodega de origen.'; end if;
 insert into inventory_hub.catalog_inventory_events(item_id,warehouse_id,kind,quantity,occurred_on,reference,note,actor,lot_id,source_kind,source_reference)
 values(v_lot.item_id,p_from_warehouse_id,'outbound',p_quantity,p_occurred_on,v_lot.serial,coalesce(nullif(btrim(p_note),''),'Traslado del lote '||v_lot.serial),actor.id,v_lot.id,v_lot.source_kind,v_lot.source_reference),
       (v_lot.item_id,p_to_warehouse_id,'inbound',p_quantity,p_occurred_on,v_lot.serial,coalesce(nullif(btrim(p_note),''),'Traslado del lote '||v_lot.serial),actor.id,v_lot.id,v_lot.source_kind,v_lot.source_reference);
 return jsonb_build_object('lot_serial',v_lot.serial,'quantity',p_quantity);
end $function$;

create or replace function inventory_hub.catalog_adjust_v2(p_item_id uuid,p_warehouse_id uuid,p_delta numeric,p_source_kind text,p_support_reference text,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); inserted inventory_hub.catalog_inventory_events; v_serial text; current_balance numeric;
begin
 if not exists(select 1 from inventory_hub.catalog_privileged_users p where p.person_id=actor.id) then raise exception 'Solo el perfil con todos los permisos puede aprobar ajustes.' using errcode='42501'; end if;
 if p_delta is null or p_delta=0 or p_delta='Infinity'::numeric or p_delta='-Infinity'::numeric or p_source_kind not in ('purchase','manufacture')
 or length(btrim(coalesce(p_support_reference,''))) not between 1 and 120 or length(btrim(coalesce(p_note,''))) not between 1 and 500
 or not exists(select 1 from inventory_hub.catalog_item_warehouses iw where iw.item_id=p_item_id and iw.warehouse_id=p_warehouse_id) then raise exception 'Revisa diferencia, origen, soporte y bodega.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_item_id::text||':'||p_warehouse_id::text,0));
 select coalesce(sum(case when kind='outbound' then -quantity else quantity end),0) into current_balance from inventory_hub.catalog_inventory_events where item_id=p_item_id and warehouse_id=p_warehouse_id;
 if current_balance+p_delta<0 then raise exception 'El ajuste no puede dejar la existencia en negativo.'; end if;
 perform pg_advisory_xact_lock(74421002);
 insert into inventory_hub.catalog_serial_counters(kind,last_value) values('AI',1) on conflict(kind) do update set last_value=inventory_hub.catalog_serial_counters.last_value+1 returning 'AI-'||lpad(inventory_hub.catalog_serial_counters.last_value::text,3,'0') into v_serial;
 insert into inventory_hub.catalog_inventory_events(item_id,warehouse_id,kind,quantity,reference,document_serial,source_kind,support_reference,note,actor)
 values(p_item_id,p_warehouse_id,'adjustment',p_delta,v_serial,v_serial,p_source_kind,btrim(p_support_reference),btrim(p_note),actor.id) returning * into inserted;
 return to_jsonb(inserted)||jsonb_build_object('serial',v_serial,'approved_by',actor.id,'support_reference',p_support_reference);
end $function$;
