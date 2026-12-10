
create or replace function inventory_hub.catalog_create_item(
  p_inventory_type text,p_family text,p_reference text,p_variant text,presentation_unit text
)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); fam text:=left(btrim(coalesce(p_family,'')),120); ref text:=left(btrim(coalesce(p_reference,'')),220); variant_value text:=nullif(left(btrim(coalesce(p_variant,'')),160),''); unit_value text:=left(btrim(coalesce(presentation_unit,'')),80); prefix text; next_number integer; code_width integer; generated_code text; created inventory_hub.catalog_items;
begin
 if not workforce.has_permission(actor,'inventory_register') then
   raise exception 'Tu rol no permite registrar ítems de inventario.' using errcode='42501';
 end if;
 if p_inventory_type not in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion','materiales_terceros') or length(fam)<1 or length(ref)<1 or length(unit_value)<1 then
   raise exception 'Indica el tipo, la familia, la descripción y la unidad del ítem.';
 end if;

 if p_inventory_type='maquinaria_activos' then
   select regexp_replace(i.documented_code,'[0-9]+$','')
   into prefix
   from inventory_hub.catalog_items i
   where i.inventory_type=p_inventory_type
     and lower(i.family)=lower(fam)
     and i.documented_code ~ '^[A-Za-z][A-Za-z0-9-]*[0-9]+$'
   group by regexp_replace(i.documented_code,'[0-9]+$','')
   order by count(*) desc,regexp_replace(i.documented_code,'[0-9]+$','')
   limit 1;
 end if;

 if prefix is null then
   prefix:=case p_inventory_type
     when 'producto_terminado' then 'PT-'
     when 'materia_prima' then 'MP-'
     when 'maquinaria_activos' then 'AF-'
     when 'chatarra' then 'CHA-'
     when 'insumos_fabricacion' then 'INS-'
     else 'TER-'
   end;
 end if;

 perform pg_advisory_xact_lock(hashtextextended(p_inventory_type||':'||prefix,0));
 select coalesce(max(substring(i.documented_code from length(prefix)+1)::integer),0)+1,
        coalesce(max(length(substring(i.documented_code from length(prefix)+1))),4)
 into next_number,code_width
 from inventory_hub.catalog_items i
 where i.inventory_type=p_inventory_type
   and i.documented_code ~ ('^'||prefix||'[0-9]+$');

 generated_code:=prefix||lpad(next_number::text,code_width,'0');
 while exists(select 1 from inventory_hub.catalog_items i where i.documented_code=generated_code) loop
   next_number:=next_number+1;
   generated_code:=prefix||lpad(next_number::text,code_width,'0');
 end loop;

 insert into inventory_hub.catalog_items(source_row_id,inventory_type,documented_code,sku_status,family,reference,variant,presentation_unit,created_by)
 values(null,p_inventory_type,generated_code,'SKU automático · serie del inventario',fam,ref,variant_value,unit_value,actor.id)
 returning * into created;
 insert into inventory_hub.catalog_item_warehouses(item_id,warehouse_id)
 select created.id,w.id from inventory_hub.catalog_warehouses w where w.inventory_type=p_inventory_type and w.active
 on conflict do nothing;
 return to_jsonb(created);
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
    or exists(select 1 from inventory_hub.catalog_daily_counts c where c.item_id=p_item_id) then
   raise exception 'No se puede eliminar: el ítem ya tiene cantidades o conteos registrados en una bodega.' using errcode='23514';
 end if;
 update inventory_hub.catalog_items i set active=false
 where i.id=p_item_id and i.active
 returning * into removed;
 if not found then raise exception 'El ítem no existe o ya fue eliminado.'; end if;
 return jsonb_build_object('id',removed.id,'documented_code',removed.documented_code,'active',removed.active);
end $function$;

create or replace function public.inventory_catalog_delete_item(p_item_id uuid)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_delete_item(p_item_id)
$function$;

revoke all on function inventory_hub.catalog_create_item(text,text,text,text,text) from public,anon,authenticated;
revoke all on function inventory_hub.catalog_delete_item(uuid) from public,anon,authenticated;
revoke all on function public.inventory_catalog_create_item(text,text,text,text,text) from public,anon,authenticated;
revoke all on function public.inventory_catalog_delete_item(uuid) from public,anon,authenticated;
grant execute on function public.inventory_catalog_create_item(text,text,text,text,text) to authenticated;
grant execute on function public.inventory_catalog_delete_item(uuid) to authenticated;
