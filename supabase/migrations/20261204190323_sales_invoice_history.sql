-- Consulta documental limitada a facturas. Alegra comprueba la persona activa
-- y el permiso alegra_read en cada consulta, incluida cada página de búsqueda.
create function public.sales_invoice_history(p_search text default '',p_page integer default 1)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare summary jsonb; rows_page jsonb;
begin
  if nullif(auth.jwt()->>'client_id','') is not null then
    raise exception 'Usa tu sesión personal.' using errcode='42501';
  end if;
  if p_page is null or p_page not between 1 and 100000 then
    raise exception 'Página inválida.' using errcode='22023';
  end if;
  summary:=alegra.snapshot('summary','',1,50);
  if not coalesce((summary->>'ready')::boolean,false) then return jsonb_build_object('ready',false); end if;
  rows_page:=alegra.snapshot('invoices',coalesce(p_search,''),p_page,50);
  return rows_page || jsonb_build_object('first',summary#>>'{batch,invoice_date_min}',
    'last',summary#>>'{batch,invoice_date_max}','count',(summary#>>'{batch,invoices}')::integer);
end $$;
revoke all on function public.sales_invoice_history(text,integer) from public,anon;
grant execute on function public.sales_invoice_history(text,integer) to authenticated;

-- Igual que los demás históricos documentales, se puede consultar sin abrir turno.
-- Los demás controles de jornada permanecen vigentes.
create or replace function jornada.check_request() returns void language plpgsql security invoker set search_path='' as $$
begin
 if current_setting('request.path',true) in ('/rpc/developer_oauth_profile','/rpc/developer_receive_chat_upload','/rpc/chat_uploads','/rpc/inventory_documents_batches','/rpc/inventory_documents_snapshot','/rpc/receive_platform_file','/rpc/developer_receive_onedrive','/rpc/sales_invoice_history') then return; end if;
 perform jornada.check_operational_request();
end $$;
notify pgrst,'reload schema';
