create or replace function inventory_hub.catalog_families(p_inventory_type text)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); result jsonb;
begin
 if not workforce.has_permission(actor,'inventory_view') then raise exception 'Se requiere permiso para consultar inventarios.' using errcode='42501'; end if;
 if p_inventory_type not in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion') then raise exception 'Filtro inválido.'; end if;
 select coalesce(jsonb_agg(f.family order by f.family),'[]'::jsonb) into result
 from (select distinct btrim(family) family from inventory_hub.catalog_items where inventory_type=p_inventory_type and active and nullif(btrim(family),'') is not null) f;
 return result;
end $function$;
create or replace function public.inventory_catalog_families(p_inventory_type text)
returns jsonb language sql security invoker set search_path='' as $function$ select inventory_hub.catalog_families(p_inventory_type) $function$;
revoke all on function inventory_hub.catalog_families(text) from public,anon,authenticated;
revoke all on function public.inventory_catalog_families(text) from public,anon,authenticated;
grant usage on schema inventory_hub to authenticated;
grant execute on function inventory_hub.catalog_families(text) to authenticated;
grant execute on function public.inventory_catalog_families(text) to authenticated;