drop function if exists public.inventory_catalog_create_item(text,text,text,text,text);
drop function if exists inventory_hub.catalog_create_item(text,text,text,text,text);

create or replace function inventory_hub.catalog_create_item(p_inventory_type text,p_code text,p_family text,p_reference text,p_variant text,p_presentation_unit text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); code_value text:=left(btrim(coalesce(p_code,'')),100); fam text:=left(btrim(coalesce(p_family,'')),120); ref text:=left(btrim(coalesce(p_reference,'')),220); variant_value text:=nullif(left(btrim(coalesce(p_variant,'')),160),''); unit_value text:=left(btrim(coalesce(p_presentation_unit,'')),80); created inventory_hub.catalog_items;
begin
 if not workforce.has_permission(actor,'inventory_register') then
   raise exception 'Tu rol no permite registrar ítems de inventario.' using errcode='42501';
 end if;
 if p_inventory_type not in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion') or length(code_value)<1 or code_value ~ '[[:cntrl:]]' or length(fam)<1 or length(ref)<1 or length(unit_value)<1 then
   raise exception 'Indica un SKU válido, el tipo, la familia, la descripción y la unidad del ítem.';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(p_inventory_type||':'||upper(code_value),0));
 if exists(select 1 from inventory_hub.catalog_items i where i.inventory_type=p_inventory_type and upper(i.documented_code)=upper(code_value)) then
   raise exception 'Ese SKU ya existe en este inventario. Verifica la referencia antes de guardarla.';
 end if;
 if not exists(select 1 from inventory_hub.catalog_warehouses w where w.inventory_type=p_inventory_type and w.active) then
   raise exception 'No hay bodegas activas para este inventario.';
 end if;
 insert into inventory_hub.catalog_items(source_row_id,inventory_type,documented_code,sku_status,family,reference,variant,presentation_unit,created_by)
 values(null,p_inventory_type,code_value,'Código ingresado manualmente',fam,ref,variant_value,unit_value,actor.id)
 returning * into created;
 insert into inventory_hub.catalog_item_warehouses(item_id,warehouse_id)
 select created.id,w.id from inventory_hub.catalog_warehouses w where w.inventory_type=p_inventory_type and w.active on conflict do nothing;
 return to_jsonb(created);
end
$function$;

create or replace function public.inventory_catalog_create_item(p_inventory_type text,p_code text,p_family text,p_reference text,p_variant text,presentation_unit text)
returns jsonb language sql security invoker set search_path='' as $function$
 select inventory_hub.catalog_create_item(p_inventory_type,p_code,p_family,p_reference,p_variant,presentation_unit)
$function$;

create or replace function inventory_hub.catalog_families(p_inventory_type text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); result jsonb;
begin
 if not workforce.has_permission(actor,'inventory_view') then
   raise exception 'Se requiere permiso para consultar inventarios.' using errcode='42501';
 end if;
 if p_inventory_type not in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion') then
   raise exception 'Filtro inválido.';
 end if;
 select coalesce(jsonb_agg(f.family order by f.family),'[]'::jsonb) into result
 from (select distinct btrim(family) family from inventory_hub.catalog_items where inventory_type=p_inventory_type and active and nullif(btrim(family),'') is not null) f;
 return result;
end
$function$;

create or replace function public.inventory_catalog_families(p_inventory_type text)
returns jsonb language sql security invoker set search_path='' as $function$
 select inventory_hub.catalog_families(p_inventory_type)
$function$;

revoke all on function inventory_hub.catalog_create_item(text,text,text,text,text,text) from public,anon,authenticated;
revoke all on function public.inventory_catalog_create_item(text,text,text,text,text,text) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_snapshot(text,uuid,text,integer) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_families(text) from public,anon,authenticated;
alter function public.inventory_catalog_snapshot(text,uuid,text,integer) security invoker;
alter function public.inventory_catalog_families(text) security invoker;
grant usage on schema inventory_hub to authenticated;
grant execute on function inventory_hub.catalog_create_item(text,text,text,text,text,text) to authenticated;
grant execute on function inventory_hub.catalog_snapshot(text,uuid,text,integer) to authenticated;
grant execute on function inventory_hub.catalog_families(text) to authenticated;
grant execute on function public.inventory_catalog_create_item(text,text,text,text,text,text) to authenticated;
grant execute on function public.inventory_catalog_snapshot(text,uuid,text,integer) to authenticated;
grant execute on function public.inventory_catalog_families(text) to authenticated;
notify pgrst, 'reload schema';
