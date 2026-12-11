create or replace function inventory_hub.catalog_register_external_return_type(
 p_inventory_type text,p_serial text,p_external_customer_code text,p_occurred_on date,p_items jsonb
) returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); internal_doc inventory_hub.catalog_return_documents; line jsonb; item_id uuid; qty numeric; item_count int:=0;
begin
 if not workforce.has_permission(actor,'inventory_register') then raise exception 'Tu rol no permite registrar la contraparte de devoluciones.' using errcode='42501'; end if;
 select * into internal_doc from inventory_hub.catalog_return_documents where serial=btrim(coalesce(p_serial,'')) and origin_kind='external' for update;
 if not found then raise exception 'No existe una devolución interna pendiente con esa serie. Usa la serie entregada por Trefielectric.'; end if;
 if internal_doc.inventory_type<>p_inventory_type or internal_doc.external_customer_code<>p_external_customer_code then
  raise exception 'El cliente o el tipo de inventario no coinciden con el registro interno.' using errcode='23514';
 end if;
 if internal_doc.status<>'pending' then raise exception 'Esta devolución ya fue cerrada.'; end if;
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 50
  or (select count(distinct value->>'item_id') from jsonb_array_elements(p_items))<>jsonb_array_length(p_items) then raise exception 'La lista de artículos externos no es válida.'; end if;
 insert into inventory_hub.catalog_external_return_submissions(serial,inventory_type,external_customer_code,occurred_on,actor)
  values(internal_doc.serial,p_inventory_type,p_external_customer_code,p_occurred_on,actor.id)
  on conflict(serial) do update set inventory_type=excluded.inventory_type,external_customer_code=excluded.external_customer_code,occurred_on=excluded.occurred_on,actor=excluded.actor,created_at=now();
 delete from inventory_hub.catalog_external_return_submission_items where serial=internal_doc.serial;
 for line in select value from jsonb_array_elements(p_items) loop
  item_id:=(line->>'item_id')::uuid; qty:=(line->>'quantity')::numeric; item_count:=item_count+1;
  if qty is null or qty<=0 or qty>='Infinity'::numeric or not exists(select from inventory_hub.catalog_items i
   where i.id=item_id and i.inventory_type=p_inventory_type and i.active) then
   raise exception 'Los artículos externos deben pertenecer al mismo inventario y tener cantidades positivas.' using errcode='23514';
  end if;
  insert into inventory_hub.catalog_external_return_submission_items(serial,item_id,quantity) values(internal_doc.serial,item_id,qty);
 end loop;
 return jsonb_build_object('serial',internal_doc.serial,'item_count',item_count,'ready_to_close',
  internal_doc.occurred_on=p_occurred_on and not exists(
   select from
    (select item_id,quantity from inventory_hub.catalog_return_document_items where document_id=internal_doc.id) i
    full join
    (select item_id,quantity from inventory_hub.catalog_external_return_submission_items where serial=internal_doc.serial) e using(item_id)
   where i.item_id is null or e.item_id is null or i.quantity<>e.quantity
  ));
end $function$;


create or replace function inventory_hub.catalog_return_batches_snapshot_by_type(p_inventory_type text,p_warehouse_id uuid,p_search text default '',p_page integer default 1)
returns jsonb language plpgsql security definer set search_path='' as $function$
declare actor workforce.people:=workforce.require_person(); term text:=left(btrim(coalesce(p_search,'')),120); total_count integer:=0; rows jsonb;
begin
 if not workforce.has_permission(actor,'inventory_view') then raise exception 'Se requiere permiso para consultar inventarios.' using errcode='42501'; end if;
 if p_inventory_type not in ('producto_terminado','materia_prima','maquinaria_activos','chatarra','insumos_fabricacion','materiales_terceros')
  or p_warehouse_id is null or p_page is null or p_page not between 1 and 100000 then raise exception 'Filtro inválido.'; end if;
 with all_rows as (
  select d.id,d.serial,d.inventory_type,d.occurred_on as document_date,d.origin_kind,d.external_customer_code,d.invoice_number,
   d.note,d.status,d.created_at,w.name as warehouse_name,
   coalesce((select jsonb_agg(jsonb_build_object('item_id',i.id,'documented_code',i.documented_code,'item_reference',i.reference,'variant',i.variant,'presentation_unit',i.presentation_unit,'quantity',di.quantity) order by i.documented_code)
    from inventory_hub.catalog_return_document_items di join inventory_hub.catalog_items i on i.id=di.item_id where di.document_id=d.id),'[]'::jsonb) as items,
   exists(select from inventory_hub.catalog_external_return_submissions e where e.serial=d.serial) as external_registered,
   (coalesce((select jsonb_agg(jsonb_build_object('item_id',coalesce(i.item_id,e.item_id),'documented_code',ci.documented_code,'internal_quantity',i.quantity,'external_quantity',e.quantity))
    from (select item_id,quantity from inventory_hub.catalog_return_document_items where document_id=d.id) i
    full join (select item_id,quantity from inventory_hub.catalog_external_return_submission_items where serial=d.serial) e using(item_id)
    left join inventory_hub.catalog_items ci on ci.id=coalesce(i.item_id,e.item_id)
    where i.item_id is null or e.item_id is null or i.quantity<>e.quantity),'[]'::jsonb)
    || case when exists(select from inventory_hub.catalog_external_return_submissions es where es.serial=d.serial and es.occurred_on<>d.occurred_on)
      then jsonb_build_array(jsonb_build_object('difference_kind','date','internal_date',d.occurred_on,'external_date',(select es.occurred_on from inventory_hub.catalog_external_return_submissions es where es.serial=d.serial)))
      else '[]'::jsonb end) as differences
  from inventory_hub.catalog_return_documents d join inventory_hub.catalog_warehouses w on w.id=d.warehouse_id
  where d.inventory_type=p_inventory_type and d.warehouse_id=p_warehouse_id
   and concat_ws(' ',d.serial,d.invoice_number,d.external_customer_code,d.note) ilike '%'||term||'%'
   and (term='' or exists(select from inventory_hub.catalog_return_document_items di join inventory_hub.catalog_items i on i.id=di.item_id
     where di.document_id=d.id and concat_ws(' ',i.documented_code,i.reference,i.variant) ilike '%'||term||'%'))
  union all
  select e.id,null::text,i.inventory_type,e.occurred_on,'legacy',null::text,e.reference,e.note,'closed',e.created_at,w.name,
   jsonb_build_array(jsonb_build_object('item_id',i.id,'documented_code',i.documented_code,'item_reference',i.reference,'variant',i.variant,'presentation_unit',i.presentation_unit,'quantity',e.quantity)),
   false,'[]'::jsonb
  from inventory_hub.catalog_inventory_events e join inventory_hub.catalog_items i on i.id=e.item_id
   join inventory_hub.catalog_warehouses w on w.id=e.warehouse_id
  where e.kind='return' and i.inventory_type=p_inventory_type and e.warehouse_id=p_warehouse_id
   and not exists(select from inventory_hub.catalog_return_document_items di where di.event_id=e.id)
   and concat_ws(' ',e.reference,e.note,i.documented_code,i.reference) ilike '%'||term||'%'
 ), page_rows as (
  select all_rows.*,count(*) over() as total_count from all_rows order by document_date desc,created_at desc limit 50 offset (p_page-1)*50
 )
 select coalesce(max(p.total_count),0),coalesce(jsonb_agg(to_jsonb(p)-'total_count' order by p.document_date desc,p.created_at desc),'[]'::jsonb)
 into total_count,rows from page_rows p;
 return jsonb_build_object('items',rows,'total',total_count,'page',p_page,'page_size',50,'inventory_type',p_inventory_type);
end $function$;

