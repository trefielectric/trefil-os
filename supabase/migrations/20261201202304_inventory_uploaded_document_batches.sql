create table inventory_hub.document_batches (
  id uuid primary key default gen_random_uuid(),
  file_key text not null unique,
  inventory_type text not null check (inventory_type in ('producto_terminado','materia_prima','insumos_fabricacion','chatarra','maquinaria_activos','materiales_terceros')),
  title text not null,
  source_file text not null,
  period_label text not null,
  cutoff_date date,
  source_batch_id uuid references inventory_hub.document_batches(id),
  editable boolean not null default false,
  created_at timestamptz not null default now()
);

create table inventory_hub.document_rows (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references inventory_hub.document_batches(id) on delete cascade,
  source_row integer not null,
  category text,
  family text,
  reference text,
  variant text,
  presentation_unit text,
  documented_code text,
  sku_status text,
  owner text,
  location text,
  documented_quantity numeric,
  quantity_date date,
  quantity_type text,
  quantity_source text,
  add_status text,
  sale_general_cop numeric,
  vendor_rate_cop numeric,
  seller_15d_cop numeric,
  over_20_rate_cop numeric,
  commercial_date text,
  commercial_source text,
  reference_price_cop numeric,
  reference_price_type text,
  reference_price_cutoff text,
  reference_price_source text,
  source_code_inventory text,
  price_status text,
  observations text,
  source_data jsonb not null default '{}'::jsonb,
  counted_quantity numeric,
  counted_note text,
  counted_at timestamptz,
  counted_by uuid references workforce.people(id),
  unique (batch_id, source_row),
  check (documented_quantity is null or (documented_quantity >= 0 and documented_quantity < 'Infinity'::numeric)),
  check (counted_quantity is null or (counted_quantity >= 0 and counted_quantity < 'Infinity'::numeric))
);

create table inventory_hub.document_quantity_history (
  id uuid primary key default gen_random_uuid(),
  row_id uuid not null references inventory_hub.document_rows(id) on delete cascade,
  old_quantity numeric,
  new_quantity numeric not null,
  note text not null,
  actor uuid not null references workforce.people(id),
  request_id uuid not null unique,
  at_time timestamptz not null default now()
);

create index document_rows_batch_source_row_idx on inventory_hub.document_rows(batch_id, source_row);
create index document_rows_search_idx on inventory_hub.document_rows(batch_id, documented_code);

alter table inventory_hub.document_batches enable row level security;
alter table inventory_hub.document_rows enable row level security;
alter table inventory_hub.document_quantity_history enable row level security;
revoke all on inventory_hub.document_batches, inventory_hub.document_rows, inventory_hub.document_quantity_history from public, anon, authenticated;

create or replace function inventory_hub.document_batches_list()
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare actor workforce.people := workforce.require_person();
begin
  if not workforce.has_permission(actor,'inventory_view') then
    raise exception 'Se requiere permiso para consultar inventarios.' using errcode='42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',b.id,'inventory_type',b.inventory_type,'title',b.title,
      'source_file',b.source_file,'period_label',b.period_label,
      'cutoff_date',b.cutoff_date,'source_batch_id',b.source_batch_id,
      'editable',b.editable,'created_at',b.created_at,
      'total',coalesce(x.total,0),'counted',coalesce(x.counted,0)
    ) order by b.inventory_type,b.cutoff_date nulls last,b.created_at,b.title)
    from inventory_hub.document_batches b
    left join lateral (
      select count(*) total,count(r.counted_quantity) counted
      from inventory_hub.document_rows r where r.batch_id=b.id
    ) x on true
  ),'[]'::jsonb);
end $function$;

create or replace function inventory_hub.document_rows_snapshot(p_batch_id uuid,p_search text,p_page integer)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare actor workforce.people := workforce.require_person(); term text:=left(btrim(coalesce(p_search,'')),120); total_count integer; rows jsonb; b inventory_hub.document_batches;
begin
  if not workforce.has_permission(actor,'inventory_view') then
    raise exception 'Se requiere permiso para consultar inventarios.' using errcode='42501';
  end if;
  if p_batch_id is null or p_page is null or p_page not between 1 and 100000 then raise exception 'Filtro inválido.'; end if;
  select * into b from inventory_hub.document_batches where id=p_batch_id;
  if not found then raise exception 'No se encontró ese archivo de inventario.'; end if;
  select count(*) into total_count from inventory_hub.document_rows r
   where r.batch_id=p_batch_id and concat_ws(' ',r.documented_code,r.family,r.reference,r.variant,r.category,r.owner,r.location) ilike '%'||term||'%';
  select coalesce(jsonb_agg(to_jsonb(x) order by x.source_row),'[]'::jsonb) into rows
   from (select r.* from inventory_hub.document_rows r
    where r.batch_id=p_batch_id and concat_ws(' ',r.documented_code,r.family,r.reference,r.variant,r.category,r.owner,r.location) ilike '%'||term||'%'
    order by r.source_row limit 50 offset (p_page-1)*50) x;
  return jsonb_build_object(
   'batch',jsonb_build_object('id',b.id,'inventory_type',b.inventory_type,'title',b.title,'source_file',b.source_file,'period_label',b.period_label,'cutoff_date',b.cutoff_date,'source_batch_id',b.source_batch_id,'editable',b.editable),
   'items',rows,'total',total_count,'page',p_page,'page_size',50,
   'counted',(select count(*) from inventory_hub.document_rows r where r.batch_id=p_batch_id and r.counted_quantity is not null),
   'pending',(select count(*) from inventory_hub.document_rows r where r.batch_id=p_batch_id and r.counted_quantity is null),
   'approve',workforce.has_permission(actor,'inventory_approve')
  );
end $function$;

create or replace function inventory_hub.document_period_create(p_source_batch_id uuid,p_period_label text,p_cutoff_date date)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare actor workforce.people := workforce.require_person(); src inventory_hub.document_batches; new_id uuid; new_key text;
begin
  if not workforce.has_permission(actor,'inventory_approve') then
    raise exception 'Tu rol no permite abrir un nuevo conteo de inventario.' using errcode='42501';
  end if;
  if p_source_batch_id is null or coalesce(length(btrim(p_period_label)),0) not between 1 and 60 or p_cutoff_date is null then
    raise exception 'Indica el inventario, el período y la fecha de corte.';
  end if;
  select * into src from inventory_hub.document_batches where id=p_source_batch_id;
  if not found then raise exception 'No se encontró el archivo de origen.'; end if;
  new_key:=src.file_key||'|'||regexp_replace(lower(btrim(p_period_label)),'[^a-z0-9]+','-','g');
  insert into inventory_hub.document_batches(file_key,inventory_type,title,source_file,period_label,cutoff_date,source_batch_id,editable)
  values(new_key,src.inventory_type,src.title||' · '||btrim(p_period_label),src.source_file,btrim(p_period_label),p_cutoff_date,src.id,true)
  returning id into new_id;
  insert into inventory_hub.document_rows(batch_id,source_row,category,family,reference,variant,presentation_unit,documented_code,sku_status,owner,location,documented_quantity,quantity_date,quantity_type,quantity_source,add_status,sale_general_cop,vendor_rate_cop,seller_15d_cop,over_20_rate_cop,commercial_date,commercial_source,reference_price_cop,reference_price_type,reference_price_cutoff,reference_price_source,source_code_inventory,price_status,observations,source_data)
  select new_id,source_row,category,family,reference,variant,presentation_unit,documented_code,sku_status,owner,location,documented_quantity,quantity_date,quantity_type,quantity_source,add_status,sale_general_cop,vendor_rate_cop,seller_15d_cop,over_20_rate_cop,commercial_date,commercial_source,reference_price_cop,reference_price_type,reference_price_cutoff,reference_price_source,source_code_inventory,price_status,observations,source_data
  from inventory_hub.document_rows where batch_id=src.id;
  return (select jsonb_build_object('id',id,'inventory_type',inventory_type,'title',title,'source_file',source_file,'period_label',period_label,'cutoff_date',cutoff_date,'source_batch_id',source_batch_id,'editable',editable) from inventory_hub.document_batches where id=new_id);
end $function$;

create or replace function inventory_hub.document_quantity_set(p_row_id uuid,p_quantity numeric,p_note text,p_request uuid)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare actor workforce.people := workforce.require_person(); r inventory_hub.document_rows; old inventory_hub.document_quantity_history;
begin
  if not workforce.has_permission(actor,'inventory_approve') then
    raise exception 'Tu rol no permite registrar cantidades de conteo.' using errcode='42501';
  end if;
  if p_row_id is null or p_quantity is null or not(p_quantity>=0 and p_quantity<'Infinity'::numeric) or coalesce(length(btrim(p_note)),0) not between 1 and 500 or p_request is null then
    raise exception 'Revisa la cantidad, la observación y el identificador del registro.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
  select * into old from inventory_hub.document_quantity_history where request_id=p_request;
  if found then
    if old.row_id<>p_row_id or old.new_quantity<>p_quantity or old.note<>btrim(p_note) then raise exception 'La solicitud ya fue usada para otro registro.'; end if;
    return to_jsonb(old);
  end if;
  select * into strict r from inventory_hub.document_rows where id=p_row_id for update;
  if not exists(select 1 from inventory_hub.document_batches b where b.id=r.batch_id and b.editable) then
    raise exception 'Este archivo es un antecedente histórico. Crea un corte nuevo para registrar cantidades.';
  end if;
  insert into inventory_hub.document_quantity_history(row_id,old_quantity,new_quantity,note,actor,request_id)
    values(r.id,r.counted_quantity,p_quantity,btrim(p_note),actor.id,p_request) returning * into old;
  update inventory_hub.document_rows set counted_quantity=p_quantity,counted_note=btrim(p_note),counted_at=now(),counted_by=actor.id where id=r.id;
  return to_jsonb(old);
end $function$;

create or replace function public.inventory_documents_batches()
returns jsonb language sql set search_path to '' as $function$ select inventory_hub.document_batches_list() $function$;
create or replace function public.inventory_documents_snapshot(p_batch_id uuid,p_search text default '',p_page integer default 1)
returns jsonb language sql set search_path to '' as $function$ select inventory_hub.document_rows_snapshot(p_batch_id,p_search,p_page) $function$;
create or replace function public.inventory_documents_create_period(p_source_batch_id uuid,p_period_label text,p_cutoff_date date)
returns jsonb language sql set search_path to '' as $function$ select inventory_hub.document_period_create(p_source_batch_id,p_period_label,p_cutoff_date) $function$;
create or replace function public.inventory_documents_set_quantity(p_row_id uuid,p_quantity numeric,p_note text,p_request uuid)
returns jsonb language sql set search_path to '' as $function$ select inventory_hub.document_quantity_set(p_row_id,p_quantity,p_note,p_request) $function$;

revoke all on function inventory_hub.document_batches_list() from public, anon, authenticated;
revoke all on function inventory_hub.document_rows_snapshot(uuid,text,integer) from public, anon, authenticated;
revoke all on function inventory_hub.document_period_create(uuid,text,date) from public, anon, authenticated;
revoke all on function inventory_hub.document_quantity_set(uuid,numeric,text,uuid) from public, anon, authenticated;
revoke all on function public.inventory_documents_batches() from public, anon;
revoke all on function public.inventory_documents_snapshot(uuid,text,integer) from public, anon;
revoke all on function public.inventory_documents_create_period(uuid,text,date) from public, anon;
revoke all on function public.inventory_documents_set_quantity(uuid,numeric,text,uuid) from public, anon;
grant execute on function public.inventory_documents_batches() to authenticated;
grant execute on function public.inventory_documents_snapshot(uuid,text,integer) to authenticated;
grant execute on function public.inventory_documents_create_period(uuid,text,date) to authenticated;
grant execute on function public.inventory_documents_set_quantity(uuid,numeric,text,uuid) to authenticated;
