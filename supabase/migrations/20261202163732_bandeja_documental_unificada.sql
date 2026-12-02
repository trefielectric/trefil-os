-- El acceso al archivo histórico conserva el alcance privado de Control Administrativo.
alter table developer.chat_uploads add column origin text not null default 'ChatGPT' check (origin in ('ChatGPT','Plataforma'));

create table developer.recovered_documents (
  id uuid primary key default gen_random_uuid(),
  source_path text not null,
  source_url text,
  filename text not null,
  content bytea not null check (octet_length(content)>0),
  sha256_hex text not null unique check (sha256_hex=encode(sha256(content),'hex')),
  imported_at timestamptz not null default now()
);
alter table developer.recovered_documents enable row level security;
revoke all on developer.recovered_documents from public,anon,authenticated;

create function developer.receive_platform_file(p_name text,p_mime text,p_content text) returns uuid
language plpgsql security definer set search_path='' as $$
declare actor workforce.people:=workforce.require_person(); raw bytea; fingerprint text; receipt uuid;
begin
  if not workforce.has_permission(actor,'documents_upload') or nullif(auth.jwt()->>'client_id','') is not null then
    raise exception 'Se requiere una sesión personal con permiso para cargar documentos.' using errcode='42501';
  end if;
  if length(btrim(coalesce(p_name,''))) not between 1 and 220 or p_name ~ '[[:cntrl:]/\\]' or
     length(coalesce(p_mime,'')) not between 1 and 180 or length(coalesce(p_content,'')) not between 1 and 5592408 then
    raise exception 'Revisa el nombre, el tipo y el tamaño del archivo.' using errcode='22023';
  end if;
  raw:=decode(p_content,'base64');
  if octet_length(raw) not between 1 and 4194304 then raise exception 'El archivo debe tener entre 1 byte y 4 MiB.' using errcode='22023'; end if;
  fingerprint:=encode(sha256(raw),'hex');
  -- Ambos canales comparten el mismo bloqueo y la misma clave de deduplicación.
  perform pg_advisory_xact_lock(hashtextextended('chat:'||fingerprint||':'||encode(sha256(convert_to('archivo','UTF8')),'hex'),0));
  select u.id into receipt from developer.chat_uploads u where u.actor=actor.id and u.digest=fingerprint and u.context_key='archivo';
  if receipt is null then
    insert into developer.chat_uploads(actor,filename,mime,content,digest,context_key,note,origin)
      values(actor.id,btrim(p_name),p_mime,raw,fingerprint,'archivo','Archivo recibido','Plataforma') returning id into receipt;
  end if;
  return receipt;
end $$;
create function public.receive_platform_file(p_name text,p_mime text,p_content text) returns uuid
language sql security invoker set search_path='' as $$select developer.receive_platform_file(p_name,p_mime,p_content)$$;
revoke all on function developer.receive_platform_file(text,text,text),public.receive_platform_file(text,text,text) from public,anon;
grant execute on function developer.receive_platform_file(text,text,text),public.receive_platform_file(text,text,text) to authenticated;

create table developer.onedrive_sources (
  receipt uuid not null references developer.chat_uploads(id),
  source_url text not null check(source_url ~ '^https://trefielectric(-my)?[.]sharepoint[.]com/'),
  primary key(receipt,source_url)
);
alter table developer.onedrive_sources enable row level security;
revoke all on developer.onedrive_sources from public,anon,authenticated;
create function developer.receive_onedrive(p_name text,p_mime text,p_content text,p_url text,p_size integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; entry developer.chat_uploads;
begin
  if p_url is null or length(p_url)>2048 or p_url !~ '^https://trefielectric(-my)?[.]sharepoint[.]com/[^?#[:cntrl:]]+(\?sourcedoc=[a-zA-Z0-9%{}-]+)?$' or p_size is null or p_size not between 1 and 4194304 then
    raise exception 'Se requiere el vínculo institucional y tamaño del original.' using errcode='22023';
  end if;
  result:=developer.receive_chat_upload(p_name,p_mime,p_content,'','',null,'','[]'::jsonb);
  select * into strict entry from developer.chat_uploads where id=(result->>'comprobante')::uuid;
  if octet_length(entry.content)<>p_size then raise exception 'El tamaño no coincide con el original de Microsoft.' using errcode='22023'; end if;
  insert into developer.onedrive_sources(receipt,source_url) values(entry.id,p_url) on conflict do nothing;
  return result||jsonb_build_object('origen','OneDrive','bytes',p_size,'sha256',entry.digest);
end $$;
create function public.developer_receive_onedrive(p_name text,p_mime text,p_content text,p_url text,p_size integer)
returns jsonb language sql security invoker set search_path='' as $$select developer.receive_onedrive(p_name,p_mime,p_content,p_url,p_size)$$;
revoke all on function developer.receive_onedrive(text,text,text,text,integer),public.developer_receive_onedrive(text,text,text,text,integer) from public,anon;
grant execute on function developer.receive_onedrive(text,text,text,text,integer),public.developer_receive_onedrive(text,text,text,text,integer) to authenticated;


create or replace function developer.read_chat_uploads(p_id uuid,p_offset integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  actor workforce.people:=workforce.require_person();
  manager boolean:=workforce.has_permission(actor,'documents_manage');
  reviewer boolean:=nullif(auth.jwt()->>'client_id','') is null and exists(select 1 from plant_ops.access a where a.person=actor.id and a.profile='CREADOR');
  can_read_sharepoint boolean:=reviewer and jornada.ready(actor.id);
  see_inventory boolean:=workforce.has_permission(actor,'inventory_view');
  result jsonb;
begin
  if p_offset is null or p_offset<0 then raise exception 'Página inválida.'; end if;
  if p_id is not null then
    select jsonb_build_object('filename',f.filename,'content',encode(f.content,'base64')) into result from (
      select u.filename,u.content from developer.chat_uploads u where u.id=p_id and (manager or u.actor=actor.id)
      union all select d.filename,d.content from plant_ops.document_imports d where can_read_sharepoint and d.id=p_id
      union all select d.filename,d.content from developer.recovered_documents d where reviewer and d.id=p_id
    ) f;
    if not found then raise exception 'Sin acceso al archivo.' using errcode='42501'; end if;
    return result;
  end if;
  return (with visible as materialized (
    select u.id,u.filename,u.created_at,u.note,u.batch,p.full_name as person,octet_length(u.content) as bytes,case when exists(select 1 from developer.onedrive_sources o where o.receipt=u.id) then 'OneDrive · ChatGPT' else u.origin end as source,true as downloadable
      from developer.chat_uploads u join workforce.people p on p.id=u.actor where manager or u.actor=actor.id
    union all
    select d.id,d.filename,b.imported_at,b.folder_path,null::uuid,null::text,octet_length(d.content),'SharePoint',true
      from plant_ops.document_imports d join plant_ops.document_batches b on d.batch_id=b.id where can_read_sharepoint
    union all
    select d.id,d.filename,d.imported_at,d.source_path,null::uuid,null::text,octet_length(d.content),case when d.source_url is null then 'Archivo del proyecto' else 'OneDrive' end,true
      from developer.recovered_documents d where reviewer
    union all
    select b.id,b.source_file,b.created_at,b.period_label,b.id,null::text,null::integer,'Inventario documental',false
      from inventory_hub.document_batches b where see_inventory and not exists
      (select 1 from developer.chat_uploads u where u.batch=b.id and (manager or u.actor=actor.id))
  ), page as (select * from visible order by created_at desc,id limit 30 offset p_offset)
  select jsonb_build_object('files',coalesce((select jsonb_agg(to_jsonb(page) order by created_at desc,id) from page),'[]'::jsonb),
    'total',(select count(*) from visible),'can_upload',workforce.has_permission(actor,'documents_upload') and nullif(auth.jwt()->>'client_id','') is null,
    'archive_shift_needed',reviewer and not can_read_sharepoint,'chat_total',(select count(*) from visible where source in ('ChatGPT','OneDrive · ChatGPT'))));
end $$;

create or replace function jornada.check_request() returns void language plpgsql security invoker set search_path='' as $$
begin
 if current_setting('request.path',true) in ('/rpc/developer_oauth_profile','/rpc/developer_receive_chat_upload','/rpc/chat_uploads','/rpc/inventory_documents_batches','/rpc/inventory_documents_snapshot','/rpc/receive_platform_file','/rpc/developer_receive_onedrive') then return; end if;
 perform jornada.check_operational_request();
end $$;
create or replace function developer.oauth_profile() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor workforce.people:=developer.require_oauth_actor(); profile jsonb:=developer.oauth_profile_base();
begin
 return jsonb_set(profile,'{tools}',(profile->'tools')
   || case when workforce.has_permission(actor,'documents_upload') then '["trefil_subir_archivo","trefil_guardar_texto","trefil_importar_onedrive"]'::jsonb else '[]'::jsonb end
   || case when workforce.has_permission(actor,'inventory_register') then '["trefil_importar_inventario"]'::jsonb else '[]'::jsonb end);
end $$;

notify pgrst,'reload schema';
