-- Las cuentas existentes conservan los permisos asignados desde Equipo.
grant execute on function inventory_hub.document_batches_list(),inventory_hub.document_rows_snapshot(uuid,text,integer) to authenticated;

create table developer.chat_uploads (
 id uuid primary key default gen_random_uuid(),
 actor uuid not null references workforce.people(id),
 filename text not null, mime text not null,
 content bytea not null check(octet_length(content) between 1 and 4194304),
 digest text not null check(digest=encode(sha256(content),'hex')),
 context_key text not null, batch uuid references inventory_hub.document_batches(id),
 created_at timestamptz not null default now(), note text not null default '',
 unique(actor,digest,context_key)
);
alter table developer.chat_uploads enable row level security;
revoke all on developer.chat_uploads from public,anon,authenticated;

create function developer.receive_chat_upload(p_name text,p_mime text,p_content text,p_type text,p_period text,p_cutoff date,p_sheet text,p_rows jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor workforce.people:=developer.require_oauth_actor();
 raw bytea; fingerprint text; context_id text; batch_key text; lot uuid;
 receipt uuid; existing boolean:=false; detail text:='Archivo recibido'; row_count integer:=0;
begin
 if p_type is null or (p_type<>'' and p_type not in ('producto_terminado','materia_prima','insumos_fabricacion','chatarra','maquinaria_activos','materiales_terceros')) then raise exception 'Tipo de inventario inválido.'; end if;
 if not workforce.has_permission(actor,case when p_type='' then 'documents_upload' else 'inventory_register' end) then raise exception 'Falta permiso para esta carga.' using errcode='42501'; end if;
 if p_content is null or length(p_content) not between 1 and 5592408 or p_name is null or length(btrim(p_name)) not between 1 and 220 or p_name ~ '[[:cntrl:]/\\]' or coalesce(length(p_mime),0) not between 1 and 180 then raise exception 'Revisa el nombre, el tipo o el tamaño del archivo (máximo 4 MiB).'; end if;
 raw:=decode(p_content,'base64');
 if octet_length(raw) not between 1 and 4194304 then raise exception 'Archivo vacío o superior a 4 MiB.'; end if;
 fingerprint:=encode(sha256(raw),'hex');
 if p_type='' then
   context_id:='archivo';
 else
   if length(btrim(coalesce(p_period,''))) not between 1 and 60 or length(coalesce(p_sheet,''))>150 or jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'Se requieren período y filas del inventario.'; end if;
   row_count:=jsonb_array_length(p_rows);
   if row_count not between 1 and 5000 or octet_length(p_rows::text)>12000000 then raise exception 'Revisa el número y el tamaño de las filas.'; end if;
   if exists (select 1 from jsonb_to_recordset(p_rows) as r(line integer,reference text,code text,original jsonb)
     where r.line is null or r.line < 1 or coalesce(nullif(btrim(r.reference),''),nullif(btrim(r.code),'')) is null or jsonb_typeof(r.original) is distinct from 'object') then
     raise exception 'Cada fila necesita número, origen y referencia o código.';
   end if;
   context_id:=jsonb_build_array(p_type,lower(btrim(p_period)),p_cutoff,coalesce(p_sheet,''))::text;
 end if;
 batch_key:='chat:'||fingerprint||':'||encode(sha256(convert_to(context_id,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended(batch_key,0));
 select u.id,u.batch,u.note into receipt,lot,detail from developer.chat_uploads u where u.actor=actor.id and u.digest=fingerprint and u.context_key=context_id;
 if found then existing:=true;
 else
   detail:='Archivo recibido';
   if p_type<>'' then
     select id into lot from inventory_hub.document_batches where file_key=batch_key;
     if found then existing:=true; detail:='Lote ya importado';
     else
       select id into lot from inventory_hub.document_batches where source_file=p_name and inventory_type=p_type and lower(btrim(period_label))=lower(btrim(p_period)) and cutoff_date is not distinct from p_cutoff and file_key not like 'chat:%' order by created_at desc limit 1;
       if found then
         detail:='Archivo recibido para revisión: coincide el nombre y período de un lote anterior. Se conserva el original recibido y el lote anterior.';
       else
         insert into inventory_hub.document_batches(file_key,inventory_type,title,source_file,period_label,cutoff_date)
           values(batch_key,p_type,p_name,p_name,btrim(p_period),p_cutoff) returning id into lot;
         insert into inventory_hub.document_rows(batch_id,source_row,category,family,reference,variant,presentation_unit,documented_code,owner,location,documented_quantity,source_data)
           select lot,r.line,r.category,r.family,r.reference,r.variant,r.unit,r.code,r.owner,r.location,r.quantity,r.original
           from jsonb_to_recordset(p_rows) as r(line integer,category text,family text,reference text,variant text,unit text,code text,owner text,location text,quantity numeric,original jsonb);
         detail:='Filas de inventario documental importadas';
       end if;
     end if;
   end if;
   insert into developer.chat_uploads(actor,filename,mime,content,digest,context_key,batch,note) values(actor.id,p_name,p_mime,raw,fingerprint,context_id,lot,detail) returning id into receipt;
 end if;
 return jsonb_build_object('comprobante',receipt,'lote',lot,'filas_en_lote',(select count(*) from inventory_hub.document_rows where batch_id=lot),'repetido',existing,'estado',detail);
end $$;

create function public.developer_receive_chat_upload(p_name text,p_mime text,p_content text,p_type text,p_period text,p_cutoff date,p_sheet text,p_rows jsonb)
returns jsonb language sql security invoker set search_path='' as $$select developer.receive_chat_upload(p_name,p_mime,p_content,p_type,p_period,p_cutoff,p_sheet,p_rows)$$;

create function developer.read_chat_uploads(p_id uuid,p_offset integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor workforce.people:=workforce.require_person(); manager boolean:=workforce.has_permission(actor,'documents_manage'); result jsonb;
begin
 if p_offset is null or p_offset<0 then raise exception 'Página inválida.'; end if;
 if p_id is not null then
   select jsonb_build_object('filename',u.filename,'content',encode(u.content,'base64')) into result from developer.chat_uploads u where u.id=p_id and (manager or u.actor=actor.id);
   if not found then raise exception 'Sin acceso al archivo.' using errcode='42501'; end if;
   return result;
 end if;
 return (with page as (
   select u.id,u.filename,u.created_at,u.note,u.batch,p.full_name as person,octet_length(u.content) as bytes
   from developer.chat_uploads u join workforce.people p on p.id=u.actor
   where manager or u.actor=actor.id order by u.created_at desc,u.id limit 30 offset p_offset
 ) select jsonb_build_object('files',coalesce((select jsonb_agg(to_jsonb(page) order by created_at desc,id) from page),'[]'::jsonb),'total',(select count(*) from developer.chat_uploads u where manager or u.actor=actor.id)));
end $$;
create function public.chat_uploads(p_id uuid default null,p_offset integer default 0) returns jsonb
language sql stable security invoker set search_path='' as $$select developer.read_chat_uploads(p_id,p_offset)$$;

revoke all on function developer.receive_chat_upload(text,text,text,text,text,date,text,jsonb),public.developer_receive_chat_upload(text,text,text,text,text,date,text,jsonb),developer.read_chat_uploads(uuid,integer),public.chat_uploads(uuid,integer) from public,anon;
grant execute on function developer.receive_chat_upload(text,text,text,text,text,date,text,jsonb),public.developer_receive_chat_upload(text,text,text,text,text,date,text,jsonb),developer.read_chat_uploads(uuid,integer),public.chat_uploads(uuid,integer) to authenticated;

alter function developer.oauth_profile() rename to oauth_profile_base;
create function developer.oauth_profile() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor workforce.people:=developer.require_oauth_actor(); profile jsonb:=developer.oauth_profile_base();
begin
 return jsonb_set(profile,'{tools}',(profile->'tools')
   || case when workforce.has_permission(actor,'documents_upload') then '["trefil_subir_archivo","trefil_guardar_texto"]'::jsonb else '[]'::jsonb end
   || case when workforce.has_permission(actor,'inventory_register') then '["trefil_importar_inventario"]'::jsonb else '[]'::jsonb end);
end $$;
create or replace function public.developer_oauth_profile() returns jsonb language sql stable security invoker set search_path='' as $$select developer.oauth_profile()$$;
revoke all on function developer.oauth_profile(),developer.oauth_profile_base() from public,anon,authenticated;
grant execute on function developer.oauth_profile() to authenticated;

-- El consentimiento y la recepción documental preceden a la jornada. Las operaciones del libro mantienen su control normal.
alter function jornada.check_request() rename to check_operational_request;
create function jornada.check_request() returns void language plpgsql security invoker set search_path='' as $$
begin
 if current_setting('request.path',true) in ('/rpc/developer_oauth_profile','/rpc/developer_receive_chat_upload','/rpc/chat_uploads','/rpc/inventory_documents_batches','/rpc/inventory_documents_snapshot') then return; end if;
 perform jornada.check_operational_request();
end $$;
revoke all on function jornada.check_request() from public;
grant execute on function jornada.check_request() to anon,authenticated,service_role;
notify pgrst,'reload schema';
