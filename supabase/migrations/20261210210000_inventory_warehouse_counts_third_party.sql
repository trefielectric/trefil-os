
alter table inventory_hub.catalog_items
  drop constraint catalog_items_inventory_type_check;
alter table inventory_hub.catalog_items
  add constraint catalog_items_inventory_type_check
  check (inventory_type in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion','materiales_terceros'));

alter table inventory_hub.catalog_warehouses
  drop constraint catalog_warehouses_inventory_type_check;
alter table inventory_hub.catalog_warehouses
  add constraint catalog_warehouses_inventory_type_check
  check (inventory_type in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion','materiales_terceros'));

alter table inventory_hub.catalog_warehouses
  drop constraint catalog_warehouses_name_check;
alter table inventory_hub.catalog_warehouses
  add constraint catalog_warehouses_name_check
  check (
    (inventory_type = 'materiales_terceros' and name = 'Material de terceros')
    or
    (inventory_type <> 'materiales_terceros' and name in ('Bodega principal','Bodega despachos'))
  );

insert into inventory_hub.catalog_warehouses(inventory_type,name)
values ('materiales_terceros','Material de terceros')
on conflict (inventory_type,name) do nothing;

create or replace function inventory_hub.catalog_snapshot(
  p_inventory_type text,p_warehouse_id uuid default null,p_search text default '',p_page integer default 1
)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); term text:=left(btrim(coalesce(p_search,'')),120); total_count integer; rows jsonb;
begin
 if not workforce.has_permission(actor,'inventory_view') then
   raise exception 'Se requiere permiso para consultar inventarios.' using errcode='42501';
 end if;
 if p_inventory_type not in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion','materiales_terceros') or p_page is null or p_page not between 1 and 100000 then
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

create or replace function inventory_hub.catalog_families(p_inventory_type text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); result jsonb;
begin
 if not workforce.has_permission(actor,'inventory_view') then raise exception 'Se requiere permiso para consultar inventarios.' using errcode='42501'; end if;
 if p_inventory_type not in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion','materiales_terceros') then raise exception 'Filtro inválido.'; end if;
 select coalesce(jsonb_agg(f.family order by f.family),'[]'::jsonb) into result
 from (select distinct btrim(family) family from inventory_hub.catalog_items where inventory_type=p_inventory_type and active and nullif(btrim(family),'') is not null) f;
 return result;
end $function$;

create or replace function inventory_hub.catalog_create_item(
  p_inventory_type text,p_family text,p_reference text,p_variant text,presentation_unit text
)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); fam text:=left(btrim(coalesce(p_family,'')),120); ref text:=left(btrim(coalesce(p_reference,'')),220); variant_value text:=nullif(left(btrim(coalesce(p_variant,'')),160),''); unit_value text:=left(btrim(coalesce(presentation_unit,'')),80); prefix text; prefix_base text; next_number integer; generated_code text; created inventory_hub.catalog_items;
begin
 if not workforce.has_permission(actor,'inventory_register') then
   raise exception 'Tu rol no permite registrar ítems de inventario.' using errcode='42501';
 end if;
 if p_inventory_type not in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion','materiales_terceros') or length(fam)<1 or length(ref)<1 or length(unit_value)<1 then
   raise exception 'Indica el tipo, la familia, la descripción y la unidad del ítem.';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_inventory_type||':'||lower(fam),0));
 select regexp_replace(i.documented_code,'[0-9]+$','')
 into prefix
 from inventory_hub.catalog_items i
 where i.inventory_type=p_inventory_type and lower(i.family)=lower(fam) and i.documented_code ~ '^[A-Za-z]+[0-9]+$'
 group by regexp_replace(i.documented_code,'[0-9]+$','')
 order by count(*) desc,regexp_replace(i.documented_code,'[0-9]+$','')
 limit 1;
 if prefix is null then
   prefix_base:=case p_inventory_type
     when 'producto_terminado' then 'PT'
     when 'materia_prima' then 'MP'
     when 'maquinaria_activos' then 'AF'
     when 'chatarra' then 'CHA'
     when 'materiales_terceros' then 'TER'
     else 'INS'
   end;
   prefix:=prefix_base||left(coalesce(nullif(regexp_replace(upper(fam),'[^A-Z0-9]','','g'),''),'XX'),2);
 end if;
 select coalesce(max(substring(i.documented_code from length(prefix)+1)::integer),0)+1
 into next_number from inventory_hub.catalog_items i
 where i.documented_code ~ ('^'||prefix||'[0-9]+$');
 generated_code:=prefix||lpad(next_number::text,3,'0');
 while exists(select 1 from inventory_hub.catalog_items i where i.documented_code=generated_code) loop
   next_number:=next_number+1;
   generated_code:=prefix||lpad(next_number::text,3,'0');
 end loop;
 insert into inventory_hub.catalog_items(source_row_id,inventory_type,documented_code,sku_status,family,reference,variant,presentation_unit,created_by)
 values(null,p_inventory_type,generated_code,'SKU generado automáticamente',fam,ref,variant_value,unit_value,actor.id)
 returning * into created;
 insert into inventory_hub.catalog_item_warehouses(item_id,warehouse_id)
 select created.id,w.id from inventory_hub.catalog_warehouses w where w.inventory_type=p_inventory_type and w.active
 on conflict do nothing;
 return to_jsonb(created);
end $function$;

create or replace function inventory_hub.catalog_record_initial(p_item_id uuid,p_warehouse_id uuid,p_quantity numeric,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); inserted inventory_hub.catalog_inventory_events;
begin
 if not exists(select 1 from inventory_hub.catalog_privileged_users p where p.person_id=actor.id) then raise exception 'Esta función está reservada al perfil Creador.' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_item_id::text||':'||p_warehouse_id::text||':initial',0));
 if exists(select 1 from inventory_hub.catalog_inventory_events e where e.item_id=p_item_id and e.warehouse_id=p_warehouse_id and e.kind='initial') then
   raise exception 'El inventario inicial de este ítem ya fue registrado en esta bodega.' using errcode='23505';
 end if;
 if p_quantity is null or p_quantity<0 or p_quantity>='Infinity'::numeric or length(btrim(coalesce(p_note,''))) not between 1 and 500
   or not exists(select 1 from inventory_hub.catalog_item_warehouses iw join inventory_hub.catalog_items i on i.id=iw.item_id where iw.item_id=p_item_id and iw.warehouse_id=p_warehouse_id and i.inventory_type<>'materiales_terceros') then
   raise exception 'Revisa la cantidad, observación y bodega.';
 end if;
 insert into inventory_hub.catalog_inventory_events(item_id,warehouse_id,kind,quantity,note,actor)
 values(p_item_id,p_warehouse_id,'initial',p_quantity,btrim(p_note),actor.id) returning * into inserted;
 return to_jsonb(inserted);
end $function$;

create or replace function inventory_hub.catalog_record_daily_count(p_item_id uuid,p_warehouse_id uuid,p_kind text,p_quantity numeric,p_occurred_on date,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); inserted inventory_hub.catalog_daily_counts;
begin
 if not workforce.has_permission(actor,'inventory_register') then raise exception 'Tu rol no permite registrar conteos diarios.' using errcode='42501'; end if;
 if p_kind not in ('opening','closing') or p_quantity is null or p_quantity<0 or p_quantity>='Infinity'::numeric or p_occurred_on is null or length(btrim(coalesce(p_note,''))) not between 1 and 500
   or not exists(select 1 from inventory_hub.catalog_item_warehouses iw join inventory_hub.catalog_items i on i.id=iw.item_id where iw.item_id=p_item_id and iw.warehouse_id=p_warehouse_id and i.inventory_type<>'materiales_terceros') then
   raise exception 'Revisa el tipo de conteo, la cantidad, fecha, observación y bodega.';
 end if;
 insert into inventory_hub.catalog_daily_counts(item_id,warehouse_id,kind,quantity,occurred_on,note,actor)
 values(p_item_id,p_warehouse_id,p_kind,p_quantity,p_occurred_on,btrim(p_note)) returning * into inserted;
 return to_jsonb(inserted);
end $function$;

create or replace function inventory_hub.catalog_adjust(p_item_id uuid,p_warehouse_id uuid,p_delta numeric,p_note text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); inserted inventory_hub.catalog_inventory_events;
begin
 if not exists(select 1 from inventory_hub.catalog_privileged_users p where p.person_id=actor.id) then raise exception 'Esta función está reservada al perfil Creador.' using errcode='42501'; end if;
 if p_delta is null or p_delta=0 or p_delta='Infinity'::numeric or p_delta='-Infinity'::numeric or length(btrim(coalesce(p_note,''))) not between 1 and 500
   or not exists(select 1 from inventory_hub.catalog_item_warehouses iw join inventory_hub.catalog_items i on i.id=iw.item_id where iw.item_id=p_item_id and iw.warehouse_id=p_warehouse_id and i.inventory_type<>'materiales_terceros') then
   raise exception 'Revisa la diferencia, la observación y la bodega.';
 end if;
 insert into inventory_hub.catalog_inventory_events(item_id,warehouse_id,kind,quantity,note,actor)
 values(p_item_id,p_warehouse_id,'adjustment',p_delta,btrim(p_note),actor.id) returning * into inserted;
 return to_jsonb(inserted);
end $function$;

create or replace function inventory_hub.catalog_warehouse_snapshot(p_inventory_type text,p_warehouse_id uuid,p_search text default '',p_page integer default 1)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); term text:=left(btrim(coalesce(p_search,'')),120); total_count integer; rows jsonb;
begin
 if not workforce.has_permission(actor,'inventory_view') then raise exception 'Se requiere permiso para consultar inventarios.' using errcode='42501'; end if;
 if p_inventory_type not in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion') or p_page is null or p_page not between 1 and 100000 or not exists(select 1 from inventory_hub.catalog_warehouses w where w.id=p_warehouse_id and w.inventory_type=p_inventory_type and w.active) then raise exception 'Filtro inválido.'; end if;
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

create or replace function public.inventory_catalog_snapshot(p_inventory_type text,p_warehouse_id uuid default null,p_search text default '',p_page integer default 1)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_snapshot(p_inventory_type,p_warehouse_id,p_search,p_page)
$function$;

create or replace function public.inventory_catalog_families(p_inventory_type text)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_families(p_inventory_type)
$function$;

create or replace function public.inventory_catalog_create_item(p_inventory_type text,p_family text,p_reference text,p_variant text,presentation_unit text)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_create_item(p_inventory_type,p_family,p_reference,p_variant,presentation_unit)
$function$;

create or replace function public.inventory_catalog_warehouse_snapshot(p_inventory_type text,p_warehouse_id uuid,p_search text default '',p_page integer default 1)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_warehouse_snapshot(p_inventory_type,p_warehouse_id,p_search,p_page)
$function$;

create or replace function public.inventory_catalog_permissions()
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_permissions()
$function$;

create or replace function public.inventory_catalog_record_initial(p_item_id uuid,p_warehouse_id uuid,p_quantity numeric,p_note text)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_record_initial(p_item_id,p_warehouse_id,p_quantity,p_note)
$function$;

create or replace function public.inventory_catalog_record_daily_count(p_item_id uuid,p_warehouse_id uuid,p_kind text,p_quantity numeric,p_occurred_on date,p_note text)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_record_daily_count(p_item_id,p_warehouse_id,p_kind,p_quantity,p_occurred_on,p_note)
$function$;

create or replace function public.inventory_catalog_adjust(p_item_id uuid,p_warehouse_id uuid,p_delta numeric,p_note text)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_adjust(p_item_id,p_warehouse_id,p_delta,p_note)
$function$;

revoke all on function inventory_hub.catalog_snapshot(text,uuid,text,integer) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_families(text) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_create_item(text,text,text,text,text) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_record_initial(uuid,uuid,numeric,text) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_record_daily_count(uuid,uuid,text,numeric,date,text) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_adjust(uuid,uuid,numeric,text) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_warehouse_snapshot(text,uuid,text,integer) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_permissions() from public,anon,authenticated;

revoke all on function public.inventory_catalog_snapshot(text,uuid,text,integer) from public,anon,authenticated;
revoke all on function public.inventory_catalog_families(text) from public,anon,authenticated;
revoke all on function public.inventory_catalog_create_item(text,text,text,text,text) from public,anon,authenticated;
revoke all on function public.inventory_catalog_warehouse_snapshot(text,uuid,text,integer) from public,anon,authenticated;
revoke all on function public.inventory_catalog_permissions() from public,anon,authenticated;
revoke all on function public.inventory_catalog_record_initial(uuid,uuid,numeric,text) from public,anon,authenticated;
revoke all on function public.inventory_catalog_record_daily_count(uuid,uuid,text,numeric,date,text) from public,anon,authenticated;
revoke all on function public.inventory_catalog_adjust(uuid,uuid,numeric,text) from public,anon,authenticated;

grant execute on function public.inventory_catalog_snapshot(text,uuid,text,integer) to authenticated;
grant execute on function public.inventory_catalog_families(text) to authenticated;
grant execute on function public.inventory_catalog_create_item(text,text,text,text,text) to authenticated;
grant execute on function public.inventory_catalog_warehouse_snapshot(text,uuid,text,integer) to authenticated;
grant execute on function public.inventory_catalog_permissions() to authenticated;
grant execute on function public.inventory_catalog_record_initial(uuid,uuid,numeric,text) to authenticated;
grant execute on function public.inventory_catalog_record_daily_count(uuid,uuid,text,numeric,date,text) to authenticated;
grant execute on function public.inventory_catalog_adjust(uuid,uuid,numeric,text) to authenticated;
