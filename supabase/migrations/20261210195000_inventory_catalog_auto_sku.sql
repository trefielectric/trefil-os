alter table inventory_hub.catalog_items alter column source_row_id drop not null;
alter table inventory_hub.catalog_items add column if not exists created_by uuid references workforce.people(id);

create or replace function inventory_hub.catalog_create_item(p_inventory_type text,p_family text,p_reference text,p_variant text,presentation_unit text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); fam text:=left(btrim(coalesce(p_family,'')),120); ref text:=left(btrim(coalesce(p_reference,'')),220); variant_value text:=nullif(left(btrim(coalesce(p_variant,'')),160),''); unit_value text:=left(btrim(coalesce(presentation_unit,'')),80); prefix text; prefix_base text; next_number integer; generated_code text; created inventory_hub.catalog_items;
begin
 if not workforce.has_permission(actor,'inventory_register') then
   raise exception 'Tu rol no permite registrar ítems de inventario.' using errcode='42501';
 end if;
 if p_inventory_type not in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion') or length(fam)<1 or length(ref)<1 or length(unit_value)<1 then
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

create or replace function public.inventory_catalog_create_item(p_inventory_type text,p_family text,p_reference text,p_variant text,presentation_unit text)
returns jsonb language sql security definer set search_path='' as $function$
 select inventory_hub.catalog_create_item(p_inventory_type,p_family,p_reference,p_variant,presentation_unit)
$function$;
revoke all on function inventory_hub.catalog_create_item(text,text,text,text,text) from public,anon,authenticated;
revoke all on function public.inventory_catalog_create_item(text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.inventory_catalog_create_item(text,text,text,text,text) to authenticated;
