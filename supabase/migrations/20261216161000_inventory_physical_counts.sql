alter table inventory_hub.catalog_warehouses drop constraint catalog_warehouses_name_check;
update inventory_hub.catalog_warehouses set name='Bodega Producción'
where inventory_type='producto_terminado' and name='Bodega principal';
alter table inventory_hub.catalog_warehouses add constraint catalog_warehouses_name_check check (
 name='Bodega despachos' or name=case when inventory_type='producto_terminado' then 'Bodega Producción' else 'Bodega principal' end);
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
 if v_wh is null or v_wh not in ('Bodega principal','Bodega Producción') then raise exception 'Todo lote nuevo debe ingresar primero a la bodega de origen.'; end if;
 perform pg_advisory_xact_lock(74421001);
 insert into inventory_hub.catalog_serial_counters(kind,last_value) values('LP',1) on conflict(kind) do update set last_value=inventory_hub.catalog_serial_counters.last_value+1 returning 'LP-'||lpad(inventory_hub.catalog_serial_counters.last_value::text,3,'0') into v_serial;
 insert into inventory_hub.catalog_lots(serial,item_id,source_kind,source_reference,unit_cost,received_on,original_quantity,note,actor)
 values(v_serial,p_item_id,p_source_kind,btrim(p_source_reference),p_unit_cost,p_received_on,p_quantity,btrim(coalesce(p_note,'')),actor.id) returning * into v_lot;
 insert into inventory_hub.catalog_inventory_events(item_id,warehouse_id,kind,quantity,occurred_on,reference,note,actor,lot_id,source_kind,source_reference)
 values(p_item_id,p_warehouse_id,'inbound',p_quantity,p_received_on,v_serial,coalesce(nullif(btrim(p_note),''),'Ingreso por lote '||v_serial),actor.id,v_lot.id,p_source_kind,btrim(p_source_reference));
 return jsonb_build_object('id',v_lot.id,'serial',v_lot.serial,'quantity',v_lot.original_quantity);
end $function$;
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
   (select case when exists(select 1 from inventory_hub.catalog_inventory_events e where e.item_id=i.id and e.warehouse_id=p_warehouse_id)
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

create table inventory_hub.physical_counts(
 id uuid primary key default gen_random_uuid(),
 warehouse uuid not null references inventory_hub.catalog_warehouses,
 actor uuid not null references workforce.people,
 cutoff date not null, issued timestamptz default now(),
 fingerprint text not null, applied timestamptz, changes jsonb
);
alter table inventory_hub.physical_counts enable row level security;
revoke all on inventory_hub.physical_counts from public,anon,authenticated;

-- A single ordered snapshot covers every active SKU, including zero balances.
create function inventory_hub.count_rows(w uuid, t text) returns jsonb language sql stable set search_path='' as $$
 with balances as (
 select item_id,lot_id,count(*) n,sum(case when kind='outbound' then -quantity else quantity end) qty
 from inventory_hub.catalog_inventory_events where warehouse_id=w group by item_id,lot_id
 )
 select coalesce(jsonb_agg(jsonb_build_object('item',i.id,'code',coalesce(i.documented_code,'—'),
 'product',concat_ws(' · ',i.family,i.reference,i.variant),'unit',coalesce(i.presentation_unit,'—'),
 'lot',b.lot_id,'serial',coalesce(l.serial,'Sin lote'),'qty',coalesce(b.qty,0),'events',coalesce(b.n,0))
 order by i.documented_code,i.id,b.lot_id),'[]')
 from inventory_hub.catalog_items i join inventory_hub.catalog_item_warehouses a on a.item_id=i.id
 left join balances b on b.item_id=i.id left join inventory_hub.catalog_lots l on l.id=b.lot_id
 where a.warehouse_id=w and i.active and i.inventory_type=t
$$;
revoke all on function inventory_hub.count_rows(uuid,text) from public,anon,authenticated;

create function public.inventory_count_excel(p_wh uuid,p_type text,p_date date,p_id uuid default null,p_counts jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare person workforce.people:=workforce.require_person(); doc inventory_hub.physical_counts;
 rows_data jsonb; line jsonb; value numeric; difference numeric; idx int; key_id uuid;
begin
 if not workforce.has_permission(person,'inventory_view') or not exists(select 1 from inventory_hub.catalog_privileged_users where person_id=person.id)
 then raise exception 'Se requiere permiso de ajuste de inventario.'; end if;
 if p_date is null or p_date>(now() at time zone 'America/Bogota')::date or not exists(
 select 1 from inventory_hub.catalog_warehouses where id=p_wh and inventory_type=p_type and active)
 then raise exception 'Revisa inventario, bodega y fecha de corte.'; end if;
 if p_id is not null then
 select * into doc from inventory_hub.physical_counts where id=p_id and warehouse=p_wh and actor=person.id and cutoff=p_date for update;
 if not found or doc.applied is not null then raise exception 'Plantilla ya aplicada o de otro responsable, corte o bodega.'; end if;
 elsif p_counts is not null then raise exception 'Falta el código de plantilla.'; end if;
 if p_counts is not null then
 lock table inventory_hub.catalog_inventory_events in share row exclusive mode;
 end if;
 if exists(select 1 from inventory_hub.catalog_inventory_events where warehouse_id=p_wh and occurred_on>p_date) then raise exception 'Hay movimientos posteriores al corte. Selecciona un corte actualizado.'; end if;
 rows_data:=inventory_hub.count_rows(p_wh,p_type);
 if jsonb_array_length(rows_data)=0 then raise exception 'No hay productos activos asociados a esta bodega.'; end if;
 if p_id is null then
 insert into inventory_hub.physical_counts(warehouse,actor,cutoff,fingerprint)
 values(p_wh,person.id,p_date,md5(rows_data::text)) returning * into doc;
 elsif doc.fingerprint<>md5(rows_data::text) then raise exception 'Cambió el catálogo o el saldo. Descarga una nueva plantilla.'; end if;
 if p_counts is null then return jsonb_build_object('id',doc.id,'responsible',person.full_name,'rows',rows_data); end if;
 if jsonb_typeof(p_counts)<>'array' or jsonb_array_length(p_counts)<>jsonb_array_length(rows_data) then raise exception 'Filas incompletas.'; end if;
 for idx in 0..jsonb_array_length(rows_data)-1 loop
 if p_counts->idx='null'::jsonb then continue; end if;
 if jsonb_typeof(p_counts->idx)<>'number' then raise exception 'Se requieren cantidades numéricas.'; end if;
 value:=(p_counts->>idx)::numeric;
 if value<0 or value>999999999999 or value<>round(value,6) then raise exception 'Cantidad fuera del rango permitido.'; end if;
 line:=rows_data->idx; key_id:=(line->>'item')::uuid; difference:=value-(line->>'qty')::numeric;
 if difference=0 and (line->>'events')::int>0 then continue; end if;
 insert into inventory_hub.catalog_inventory_events(item_id,warehouse_id,kind,quantity,occurred_on,reference,support_reference,note,actor,lot_id)
 values(key_id,p_wh,case when (line->>'events')::int=0 then 'initial' else 'adjustment' end,difference,p_date,
 'Excel '||doc.id,doc.id::text,'Conteo físico · '||(line->>'serial'),person.id,(line->>'lot')::uuid);
 end loop;
 update inventory_hub.physical_counts set applied=now(),changes=jsonb_build_object('before',rows_data,'counts',p_counts) where id=doc.id;
 return jsonb_build_object('applied',doc.id);
end $$;
revoke all on function public.inventory_count_excel(uuid,text,date,uuid,jsonb) from public,anon;
grant execute on function public.inventory_count_excel(uuid,text,date,uuid,jsonb) to authenticated;
