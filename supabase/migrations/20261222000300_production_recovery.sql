CREATE OR REPLACE FUNCTION plant_ops.command(area text, action text, target uuid, expected integer, body jsonb, reason text, request uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor workforce.people:=workforce.require_person(); a plant_ops.access; prior plant_ops.events;
 r plant_ops.records; parent_row plant_ops.records; original jsonb; next_data jsonb; old_access plant_ops.access;
 k text; right_needed text; subject uuid; linked uuid; required_qty numeric; qty numeric; used numeric; rev bigint;
 entry jsonb; item plant_ops.records; lines jsonb:='[]'; sku text; step text; number_label bigint;
 stamp text:=md5(jsonb_build_array(area,action,target,expected,body,reason)::text); content bytea; allowed text[];
begin
 if area is null or area not in ('produccion','control') or request is null or target is null or
    jsonb_typeof(body) is distinct from 'object' or length(body::text)>4300000 or coalesce(length(btrim(reason)),0) not between 2 and 1500 then raise exception 'Revisa los datos, el motivo y la referencia.'; end if;
 -- Serialize transitions, grants, consecutive labels and idempotent retries for this company.
 perform pg_advisory_xact_lock(727714,710);
 select * into a from plant_ops.access where person=actor.id;
 if not plant_ops.permits(a,case area when 'control' then 'control.ver' else 'planta.ver' end) then raise exception 'Acceso restringido.' using errcode='42501'; end if;
 select * into prior from plant_ops.events e where e.request=command.request;
 if found then
   if prior.actor<>actor.id or prior.signature<>stamp then raise exception 'Solicitud en conflicto.'; end if;
   return prior.target;
 end if;
 select * into r from plant_ops.records t where t.id=target for update;
 original:=case when r.id is not null then to_jsonb(r) end;
 if action='acceso' then
   if area<>'control' or not plant_ops.permits(a,'control.administrar_permisos') then raise exception 'Solo CREADOR asigna los perfiles de gobierno.' using errcode='42501'; end if;
   select * into old_access from plant_ops.access where person=target;
   if old_access.profile='CREADOR' or body->>'perfil'='CREADOR' or not exists(select from workforce.people p where p.id=target and p.removed_at is null)
      then raise exception 'Selecciona otra persona del equipo.'; end if;
   perform plant_ops.required(body,array['perfil','permisos']);
   select array(select jsonb_array_elements_text(body->'permisos')) into allowed;
   
    if a.profile<>'CREADOR' and (actor.id=target or body->>'perfil' is distinct from old_access.profile or
      not (allowed <@ a.rights) or not (coalesce(old_access.rights,'{}') <@ a.rights) or 'control.administrar_permisos'=any(allowed)
      or 'control.administrar_permisos'=any(old_access.rights)) then
      raise exception 'Solo puedes administrar funciones propias delegables del perfil ya asignado.' using errcode='42501';
    end if;
  if not allowed <@ plant_ops.permissions() then raise exception 'Permiso desconocido.'; end if;
   original:=to_jsonb(old_access);
   insert into plant_ops.access(person,profile,rights) values(target,body->>'perfil',allowed)
     on conflict(person) do update set profile=excluded.profile,rights=excluded.rights;
   next_data:=body;
 else
   k:=case when action='crear' then body->>'tipo' else r.kind end;
   if k is null or k not in ('ficha','ot','rotulo','lote','carreta','pedido_corte','corte','traslado','entrega','recuperacion','servicio','conteo','costo','garantia','precio','cierre','caso','proyecto','expediente')
     then raise exception 'Tipo de registro inválido.'; end if;
   if area='produccion' and (k in ('proyecto','expediente') or r.scope='control') or area='control' and k not in ('caso','proyecto','expediente') then raise exception 'Módulo incorrecto.'; end if;
   right_needed:=case when k='expediente' then 'archivo.editar' when k='proyecto' then 'control.proyectos'
     when action in ('aprobar','rechazar') and area='control' then 'control.aprobar'
     when k='caso' and area='control' then 'control.seguimiento' when action='recibir' then 'bodega.recibir'
     when action in ('verificar','cerrar') then 'planta.verificar' else 'planta.registrar' end;
   if not plant_ops.permits(a,right_needed) or
     (k='expediente' and (not plant_ops.permits(a,'archivo.ver') or
        (r.data->>'nivel'='CREADOR' or body->>'nivel'='CREADOR') and a.profile<>'CREADOR')) then
     raise exception 'Tu perfil no autoriza esta acción.' using errcode='42501'; end if;
   if action='crear' then
     if r.id is not null then raise exception 'El registro ya existe.'; end if;
     perform plant_ops.required(body,array['titulo']);
     if body ?| array['numero','despachado','primerConteo','recibido','receptor','verificado','cierre','autor','reapertura','necesidades','versiones'] then raise exception 'Hay campos reservados al sistema.'; end if;
     next_data:=body-array['tipo','titulo','padre','archivo'];
     -- Persist only the fields defined by this document. Calculated balances,
     -- historical versions and supervisor decisions are always server-owned.
     allowed:=case k
       when 'ficha' then array['familia','calibre','codigo','unidad','presentacion','origen','ruta','materiales','formula']
       when 'ot' then array['acta','lineas']
       when 'rotulo' then array['ficha','categoria','cantidad','ubicacion','unidad']
       when 'traslado' then array['destino','cantidad','soporte']
       when 'carreta' then array['metros'] when 'pedido_corte' then array['op','codigo','metros','soporte']
       when 'corte' then array['pedido','metros','soporte']
       when 'lote' then array['ficha','soporte','rotulos','compra']
       when 'entrega' then array['ficha','cantidad','bodega','soporte','lote']
       when 'recuperacion' then array['factura','material','destino','facturado','fisico','sinPesaje','proveedor','remision','fecha']
       when 'servicio' then array['proveedor','factura','partida','vencimiento','valor','soporte']
       when 'conteo' then array['ubicacion','codigo','clase','soporte','fisico','teorico']
       when 'costo' then array['codigo','periodo','base','teorico','real','soporte']
       when 'garantia' then array['factura','codigo','familia','medida','cantidad','pagado','origen','dictamen','destino']
       when 'precio' then array['lista','codigo','precio','vigente']
       when 'cierre' then array['periodo','soporte']
       when 'caso' then array['origen','documento','responsable','soporte','importancia','areaResponsable','claseCaso']
       when 'proyecto' then array['objetivo','responsable','fecha','supuestos','presupuesto','documentos','indicador','fechaFin','escenario']
       when 'expediente' then array['asunto','nivel','fecha','responsable','claseDocumento','vigencia','vinculo'] end;
     if exists(select from jsonb_object_keys(next_data) key where not key=any(allowed)) then raise exception 'Campo no válido para este documento.'; end if;
     linked:=nullif(body->>'padre','')::uuid;
     if linked is not null then select * into strict parent_row from plant_ops.records where id=linked; end if;
     if k='ficha' then
       perform plant_ops.required(body,array['codigo','unidad','presentacion','materiales','ruta']);
       if lower(split_part(body->>'ruta',E'\n',1)) not like 'recuperaci%' and body->>'origen' is distinct from 'Comprado terminado' then raise exception 'La ruta interna comienza en Recuperación.'; end if;
       if exists(select from plant_ops.records t where t.kind='ficha' and lower(t.data->>'codigo')=lower(body->>'codigo')) then raise exception 'Ya existe ficha con este código.'; end if;
       for entry in select value from jsonb_array_elements(coalesce(body->'formula','[]')) loop
         perform plant_ops.required(entry,array['codigo','unidad']);perform plant_ops.quantity(entry,'cantidad');perform plant_ops.quantity(entry,'costo',true);
       end loop;
     elsif k='ot' then
       perform plant_ops.required(body,array['acta','lineas']);
       if jsonb_typeof(body->'lineas') is distinct from 'array' or jsonb_array_length(body->'lineas')=0 then raise exception 'Agrega referencias a la OT.'; end if;
       for entry in select value from jsonb_array_elements(body->'lineas') loop
         select * into strict item from plant_ops.records where id=(entry->>'ficha')::uuid and kind='ficha';
         perform plant_ops.required(entry,array['fecha','responsable','prioridad']); perform (entry->>'fecha')::date;
         perform plant_ops.quantity(entry,'cantidad');
         if nullif(entry->>'kg','') is not null then perform plant_ops.quantity(entry,'kg');end if;
         if coalesce(nullif(entry->>'r100','')::integer,0)*100+coalesce(nullif(entry->>'r50','')::integer,0)*50>(entry->>'cantidad')::numeric then raise exception 'Los rollos superan los metros programados.';end if;
         if entry->>'prioridad' not in ('Alta','Media','Baja') or lines @> jsonb_build_array(jsonb_build_object('ficha',item.id)) then raise exception 'Revisa referencias y prioridades.'; end if;
         lines:=lines||jsonb_build_array(entry||jsonb_build_object('ficha',item.id,'version',item.version,'fichaTecnica',item.data,'verificado',false));
       end loop;
       next_data:=jsonb_set(next_data,'{lineas}',lines)||jsonb_build_object('necesidades',plant_ops.material_plan(lines));
     elsif k='lote' then
       if parent_row.kind is distinct from 'ot' or parent_row.state<>'abierto' then raise exception 'Selecciona una OT abierta.'; end if;
       select value into strict entry from jsonb_array_elements(parent_row.data->'lineas') where value->>'ficha'=body->>'ficha';
       if (entry->>'verificado')::boolean is not true then raise exception 'Verifica primero el checklist de la referencia.'; end if;
       if entry#>>'{fichaTecnica,origen}'='Comprado terminado' then perform plant_ops.required(body,array['compra']);
       elsif exists(select from jsonb_array_elements_text(coalesce(body->'rotulos','[]')) t(id)
         where not exists(select from plant_ops.records x where x.kind='rotulo' and x.parent=linked and x.data->>'ficha'=body->>'ficha' and x.id=t.id::uuid)) then raise exception 'Rótulo incompatible con la referencia.'; end if;
       select count(*)+1 into number_label from plant_ops.records where kind='lote';
       next_data:=next_data||jsonb_build_object('numero',number_label);
     elsif k='traslado' then
       if parent_row.kind is distinct from 'rotulo' or parent_row.state<>'abierto' then raise exception 'Selecciona un rótulo abierto.'; end if;
       perform plant_ops.required(body,array['destino','soporte']); perform plant_ops.quantity(body,'cantidad');
       if (body->>'cantidad')::numeric>(parent_row.data->>'cantidad')::numeric then raise exception 'Cantidad mayor que el rótulo.'; end if;
       if exists(select from plant_ops.records where parent=linked and kind='traslado' and state<>'aceptado') then raise exception 'Ya hay un traslado pendiente.'; end if;
       next_data:=next_data||jsonb_build_object('origen',parent_row.data->>'ubicacion');
     elsif k='carreta' then
       if parent_row.kind is distinct from 'entrega' or parent_row.state<>'aceptado' then raise exception 'Selecciona una entrega aceptada.'; end if;
       qty:=plant_ops.quantity(body,'metros');
       if not exists(select from plant_ops.records f where f.id=(parent_row.data->>'ficha')::uuid and lower(f.data->>'unidad') in ('m','metro','metros')) then raise exception 'La referencia debe estar medida en metros.'; end if;
       select coalesce(sum((data->>'metros')::numeric),0) into used from plant_ops.records where parent=linked and kind=k;
       if qty+used>(parent_row.data->>'cantidad')::numeric then raise exception 'Los metros superan la entrega.'; end if;
       next_data:=next_data||jsonb_build_object('codigo',parent_row.data->>'codigo','bodega',parent_row.data->>'bodega');
     elsif k='pedido_corte' then
       if a.profile not in ('CREADOR','VENTAS','GERENTE DE VENTAS') then raise exception 'Ventas confirma la OP de origen.'; end if;
       perform plant_ops.required(body,array['op','codigo','soporte']); perform plant_ops.quantity(body,'metros');
     elsif k='corte' then
       if parent_row.kind is distinct from 'carreta' or parent_row.state<>'abierto' then raise exception 'Selecciona una carreta abierta.'; end if;
       select * into strict item from plant_ops.records where id=(body->>'pedido')::uuid and kind='pedido_corte' and state='abierto' and upper(data->>'codigo')=upper(parent_row.data->>'codigo');
       qty:=plant_ops.quantity(body,'metros');
       select coalesce(sum(coalesce(data->>'despachado',data->>'metros')::numeric),0) into used from plant_ops.records where parent=linked and kind='corte';
       if used+qty>(parent_row.data->>'metros')::numeric then raise exception 'La carreta tiene menos metros disponibles.'; end if;
       select coalesce(sum(coalesce(data->>'despachado',data->>'metros')::numeric),0) into used from plant_ops.records where kind='corte' and data->>'pedido'=item.id::text;
       if used+qty>(item.data->>'metros')::numeric then raise exception 'Excede los metros confirmados para la OP.'; end if;
       perform plant_ops.stock(parent_row.data->>'codigo',parent_row.data->>'bodega','reserva',qty,'CORTE-'||target,request);
       next_data:=next_data||jsonb_build_object('codigo',parent_row.data->>'codigo','bodega',parent_row.data->>'bodega');
     elsif k in ('rotulo','entrega') then
       if parent_row.kind is distinct from 'ot' or parent_row.state<>'abierto' then raise exception 'Selecciona la OT abierta.'; end if;
       select value into strict entry from jsonb_array_elements(parent_row.data->'lineas') where value->>'ficha'=body->>'ficha';
       qty:=plant_ops.quantity(body,'cantidad');
       if k='rotulo' then
         if coalesce(body->>'categoria','') not in ('Alambre Eco','Alambre Plus','Alambre Desnudo','Cable 7 Hilos','Cobre para Pinos','Aluminio') then raise exception 'Categoría de rótulo inválida.'; end if;
         select coalesce(max((data->>'numero')::bigint),0)+1 into number_label from plant_ops.records where kind='rotulo' and data->>'categoria'=body->>'categoria';
         next_data:=next_data||jsonb_build_object('numero',number_label);
       else
         select * into strict item from plant_ops.records where kind='lote' and state='abierto' and parent=linked and id=(body->>'lote')::uuid and data->>'ficha'=body->>'ficha';
         if (entry->>'verificado')::boolean is not true then raise exception 'Verifica primero el checklist del producto.'; end if;
         perform plant_ops.required(body,array['bodega','soporte']);
         select coalesce(sum((data->>'cantidad')::numeric),0) into used from plant_ops.records where kind='entrega' and parent=linked and data->>'ficha'=body->>'ficha';
         if used+qty>(entry->>'cantidad')::numeric then raise exception 'La entrega supera lo programado.'; end if;
         next_data:=next_data||jsonb_build_object('codigo',entry#>>'{fichaTecnica,codigo}');
       end if;
     elsif k='recuperacion' then
       perform plant_ops.required(body,array['factura','material','destino']); perform plant_ops.quantity(body,'facturado');
       if nullif(body->>'fisico','') is null then perform plant_ops.required(body,array['sinPesaje']);
       else perform plant_ops.quantity(body,'fisico',true); end if;
     elsif k='servicio' then
       perform plant_ops.required(body,array['proveedor','factura','partida','vencimiento']); perform plant_ops.quantity(body,'valor');
     elsif k='conteo' then
       perform plant_ops.required(body,array['ubicacion','codigo','clase','soporte']);
       perform plant_ops.quantity(body,'fisico',true); perform plant_ops.quantity(body,'teorico',true);
     elsif k='costo' then
       perform plant_ops.required(body,array['codigo','periodo','base']);
       perform plant_ops.quantity(body,'teorico',true); perform plant_ops.quantity(body,'real',true);
     elsif k='garantia' then
       perform plant_ops.required(body,array['factura','codigo','medida','origen','dictamen','destino']);
       perform plant_ops.quantity(body,'cantidad'); perform plant_ops.quantity(body,'pagado',true);
       if body->>'familia'='Cable 7 Hilos dañado' and body->>'destino'<>'Chatarra' then raise exception 'Cable 7 Hilos dañado se clasifica como chatarra.'; end if;
     elsif k='precio' then
       if a.profile not in ('CREADOR','GERENTE','GERENTE DE VENTAS') then raise exception 'Se requiere autorización comercial.'; end if;
       perform plant_ops.required(body,array['lista','codigo','vigente']); perform (body->>'vigente')::date; perform plant_ops.quantity(body,'precio',true);
     elsif k='cierre' then perform plant_ops.required(body,array['periodo','soporte']);
     elsif k='caso' then perform plant_ops.required(body,array['origen','documento','responsable']);
     elsif k='proyecto' then
       perform plant_ops.required(body,array['objetivo','responsable','fecha','supuestos']); perform plant_ops.quantity(body,'presupuesto',true);
     elsif k='expediente' then
       perform plant_ops.required(body,array['asunto','nivel','fecha','responsable','archivo']);
       if body->>'nivel' not in ('Dirección','CREADOR') then raise exception 'Nivel de acceso inválido.'; end if;
     end if;
     if k='expediente' then
       content:=decode(body->>'archivo','base64');
       if substring(content for 5)<>convert_to('%PDF-','UTF8') then raise exception 'Adjunta un PDF válido.'; end if;
     end if;
     insert into plant_ops.records(id,kind,title,parent,state,data,author,scope)
      values(target,k,btrim(body->>'titulo'),linked,case when k in ('caso','garantia','cierre') then 'pendiente' else 'abierto' end,next_data,actor.id,area) returning * into r;
     if k='expediente' then insert into plant_ops.files values(target,1,content); end if;
     if (k='recuperacion' and nullif(body->>'fisico','')::numeric<>(body->>'facturado')::numeric) or
        (k='conteo' and (body->>'fisico')::numeric<>(body->>'teorico')::numeric) then
       insert into plant_ops.records(kind,title,parent,state,data,author) values('caso','Diferencia · '||r.title,r.id,'pendiente',
          jsonb_build_object('origen','Producción','documento',r.series,'responsable','Gerencia','hecho',next_data),actor.id);
     end if;
   else
     if r.id is null or expected is distinct from r.version then raise exception 'El registro cambió. Actualiza la vista.'; end if;
     if r.state in ('cerrado','aceptado','rechazado','aprobado') and action<>'reabrir' then raise exception 'El registro está cerrado.'; end if;
     case action
     when 'verificar' then
       if k<>'ot' or a.profile not in ('CREADOR','PRODUCCIÓN') then raise exception 'Verificación reservada a Producción.'; end if;
       select value into strict entry from jsonb_array_elements(r.data->'lineas') where value->>'ficha'=body->>'ficha';
       if body->>'ruta' is distinct from entry#>>'{fichaTecnica,ruta}' then raise exception 'Completa la verificación de todas las etapas.'; end if;
       select jsonb_agg(case when e->>'ficha'=body->>'ficha' then e||jsonb_build_object('verificado',true,'verificador',actor.id) else e end order by pos)
         into lines from jsonb_array_elements(r.data->'lineas') with ordinality v(e,pos);
       r.data:=jsonb_set(r.data,'{lineas}',lines);
     when 'recibir' then
       if k not in ('entrega','traslado') or r.author=actor.id or (k='entrega' and a.profile not in ('CREADOR','BODEGA','VENTAS')) then raise exception 'El área receptora debe confirmar con otra cuenta.'; end if;
       if k='traslado' and actor.area is distinct from r.data->>'destino' then raise exception 'Tu área no es el destino del traslado.'; end if;
       qty:=plant_ops.quantity(body,'recibido',true);
       r.data:=r.data||jsonb_build_object('primerConteo',coalesce(r.data->'primerConteo',to_jsonb(qty)),'recibido',qty,'receptor',actor.id);
       if qty<>(r.data->>'cantidad')::numeric then
         r.state:='diferencia';
         if not exists(select from plant_ops.records where parent=r.id and kind='caso') then
           insert into plant_ops.records(kind,title,parent,state,data,author) values('caso','Diferencia en entrega '||r.series,r.id,'pendiente',jsonb_build_object('origen','Producción','documento',r.series,'responsable','Gerencia','primerConteo',qty),actor.id);
         end if;
       else
         if k='entrega' then
           perform plant_ops.stock(r.data->>'codigo',r.data->>'bodega','entrada',qty,'PROD-ENT-'||r.series,request);
         else
           update plant_ops.records set data=jsonb_set(data,'{ubicacion}',r.data->'destino'),version=version+1 where id=r.parent and state='abierto';
         end if;
         r.state:='aceptado';
       end if;
     when 'despachar' then
       if k<>'corte' or a.profile not in ('CREADOR','VENTAS','BODEGA') then raise exception 'Despacho reservado a Bodega o Ventas.'; end if;
       qty:=plant_ops.quantity(body,'real'); required_qty:=(r.data->>'metros')::numeric;
       if qty<>required_qty then
         if r.state<>'autorizado' or qty is distinct from (r.data->>'real')::numeric then
           if r.state in ('diferencia','autorizado') then raise exception 'Revisa el caso abierto y los metros autorizados.'; end if;
           insert into plant_ops.records(kind,title,parent,state,data,author) values('caso','Diferencia de corte '||r.series,r.id,'pendiente',jsonb_build_object('origen','Producción','documento',r.series,'responsable','Gerencia','real',qty),actor.id);
           r.data:=r.data||jsonb_build_object('real',qty);r.state:='diferencia';
         end if;
       elsif r.state='diferencia' then raise exception 'Gerencia debe resolver el caso.'; end if;
       if r.state<>'diferencia' then
         if r.state='autorizado' and (r.data->>'real')::numeric<>qty then raise exception 'Los metros difieren de la decisión autorizada.'; end if;
         if qty>required_qty then
           select * into strict parent_row from plant_ops.records where id=r.parent;
           select coalesce(sum(coalesce(data->>'despachado',data->>'metros')::numeric),0) into used from plant_ops.records where parent=r.parent and kind='corte' and id<>r.id;
           if used+qty>(parent_row.data->>'metros')::numeric then raise exception 'Metros insuficientes en la carreta.'; end if;
           perform plant_ops.stock(r.data->>'codigo',r.data->>'bodega','reserva',qty-required_qty,'EXCESO-'||r.id,gen_random_uuid());
           perform plant_ops.stock(r.data->>'codigo',r.data->>'bodega','despacho',qty-required_qty,'EXCESO-'||r.id,gen_random_uuid());
         elsif qty<required_qty then perform plant_ops.stock(r.data->>'codigo',r.data->>'bodega','liberacion',required_qty-qty,'CORTE-'||r.id,gen_random_uuid()); end if;
         perform plant_ops.stock(r.data->>'codigo',r.data->>'bodega','despacho',least(qty,required_qty),'CORTE-'||r.id,request);
         r.data:=r.data||jsonb_build_object('despachado',qty);r.state:='aceptado';
       end if;
     when 'aprobar','rechazar' then
       if k not in ('cierre','caso','garantia') or a.profile not in ('CREADOR','GERENTE') and not(k='garantia' and a.profile='GERENTE DE VENTAS')
    and not(k='caso' and area='produccion' and a.profile='PRODUCCIÓN' and plant_ops.permits(a,'planta.verificar')
        and exists(select from plant_ops.records source where source.id=r.parent and source.kind in ('recuperacion','traslado')))
  
         then raise exception 'Se requiere el autorizador competente.'; end if;
       
    if k='garantia' and action='aprobar' then
      if coalesce(body->>'solucion','') not in ('Reposición','Reembolso') then raise exception 'Define la solución comercial autorizada.'; end if;
      r.data:=r.data||jsonb_build_object('solucionAutorizada',body->>'solucion');
      if body ? 'adicionales' and nullif(body->>'adicionales','') is not null and plant_ops.quantity(body,'adicionales',true)>0 then
        if a.profile<>'GERENTE DE VENTAS' then raise exception 'Los adicionales requieren decisión de Gerencia de Ventas.'; end if;
        select value into strict entry from jsonb_array_elements(plant_ops.prices()) where value->>'codigo'=upper(btrim(r.data->>'codigo')) and value->>'lista'=lower(btrim(body->>'lista'));
        r.data:=r.data||jsonb_build_object('adicionalesAutorizados',plant_ops.quantity(body,'adicionales'),'precioAdicional',entry,'valorAdicional',round((entry->>'precio')::numeric*(body->>'adicionales')::numeric,2));
      end if;
    end if;
    if r.author=actor.id then raise exception 'Se requiere una segunda persona autorizada.'; end if;
       if k='caso' and r.parent is not null and exists(select from plant_ops.records where id=r.parent and kind in ('entrega','traslado') and state<>'aceptado') and action='aprobar' then raise exception 'Concilia primero la recepción en Bodega.'; end if;
       if k='cierre' and action='aprobar' and exists(select from plant_ops.records t where t.kind='caso' and t.scope='produccion' and to_char(t.created at time zone 'America/Bogota','YYYY-MM')=r.data->>'periodo' and t.state not in ('aprobado','rechazado')) then raise exception 'Concilia las novedades del período.'; end if;
       if k='caso' and r.parent is not null then
         update plant_ops.records set state=case action when 'aprobar' then 'autorizado' else 'abierto' end,version=version+1 where id=r.parent and kind='corte' and state='diferencia';
       end if;
       r.state:=case action when 'aprobar' then 'aprobado' else 'rechazado' end;
     when 'reabrir' then
       if a.profile<>'CREADOR' or not ((r.state='cerrado' and k in ('rotulo','ot','recuperacion','lote') or r.state='aprobado' and k='cierre')) then raise exception 'La reapertura corresponde al CREADOR sobre un cierre conciliado.'; end if;
       if k in ('rotulo','lote') and not exists(select from plant_ops.records where id=r.parent and state='abierto') then raise exception 'Reabre primero la OT.'; end if;
       r.state:=case k when 'cierre' then 'pendiente' else 'abierto' end;
     when 'cerrar' then
       if k not in ('rotulo','ot','recuperacion','proyecto','carreta','lote') then raise exception 'Este registro sigue otro flujo de cierre.'; end if;
       if k='carreta' then
         select coalesce(sum((data->>'despachado')::numeric),0) into used from plant_ops.records where parent=r.id and kind='corte';
         if exists(select from plant_ops.records where parent=r.id and state<>'aceptado') or plant_ops.quantity(body,'saldo',true)<>0 or used<>(r.data->>'metros')::numeric then raise exception 'Concilia todos los cortes y el saldo real antes de cerrar la carreta.'; end if;
       elsif k='lote' then
         if not exists(select from plant_ops.records where data->>'lote'=r.id::text and state='aceptado') or exists(select from plant_ops.records where data->>'lote'=r.id::text and state<>'aceptado') then raise exception 'Bodega debe aceptar todas las entregas del lote.'; end if;
       elsif k='ot' and exists(select from plant_ops.records where parent=r.id and kind='lote' and state<>'cerrado') then raise exception 'Cierra los lotes pendientes.'; end if;
       if k='rotulo' and exists(select from plant_ops.records where parent=r.id and kind='traslado' and state<>'aceptado') then raise exception 'Concilia los traslados del rótulo.'; end if;
       if k='ot' and exists(select from plant_ops.records x where x.parent=r.id and ((x.kind='entrega' and x.state<>'aceptado') or (x.kind='rotulo' and x.state<>'cerrado') or exists(select from plant_ops.records c where c.parent=x.id and c.kind='caso' and c.state not in ('aprobado','rechazado')))) then raise exception 'Concilia los rótulos, novedades y entregas pendientes.'; end if;
       if k='ot' then
         for entry in select value from jsonb_array_elements(r.data->'lineas') loop
           select coalesce(sum((data->>'cantidad')::numeric),0) into used from plant_ops.records where parent=r.id and kind='entrega' and data->>'ficha'=entry->>'ficha';
           if used<(entry->>'cantidad')::numeric and nullif(btrim(body->'faltantes'->>(entry->>'ficha')),'') is null then raise exception 'Justifica el pendiente de cada referencia.'; end if;
         end loop;
       end if;
       if k in ('rotulo','recuperacion') then
         perform plant_ops.required(body,array['unidad','destinos','soporte']);
         
        if jsonb_typeof(body->'partes') is distinct from 'array' or jsonb_array_length(body->'partes')=0 then raise exception 'Detalla las cantidades destinadas a cada clasificación.'; end if;
        used:=0;
        for entry in select value from jsonb_array_elements(body->'partes') loop
          if coalesce(entry->>'clase','') not in ('Producto regular','Cortas','Dañado','Sobrante','Material limpio','Insumo reutilizable','Chatarra comercial','Descarte') then raise exception 'Clasificación de componente inválida.'; end if;
          perform plant_ops.required(entry,array['destino','unidad']);
          qty:=plant_ops.quantity(entry,'cantidad',true); required_qty:=plant_ops.quantity(entry,'factor');
          if lower(btrim(entry->>'unidad'))<>lower(btrim(body->>'unidad')) or required_qty<>1 then perform plant_ops.required(entry,array['conversion']); end if;
          used:=used+qty*required_qty;
        end loop;
        if used<>plant_ops.quantity(body,'conciliado',true) then raise exception 'Los componentes convertidos deben sumar la cantidad conciliada.'; end if;
        if lower(btrim(body->>'unidad'))<>lower(btrim(case when k='recuperacion' then 'kg' else r.data->>'unidad' end)) then raise exception 'La conciliación debe expresarse en la unidad original.'; end if;
       required_qty:=coalesce(nullif(r.data->>'fisico',''),r.data->>'cantidad')::numeric;
         if required_qty is null or plant_ops.quantity(body,'conciliado',true)<>required_qty then raise exception 'Concilia la cantidad física y sus destinos en la misma unidad.'; end if;
       end if;
       if exists(select from plant_ops.records x where x.parent=r.id and x.kind='caso' and x.state not in ('aprobado','rechazado')) then raise exception 'Hay novedades pendientes.'; end if;
       r.data:=r.data||jsonb_build_object('cierre',body); r.state:='cerrado';
     when 'seguimiento' then
       if k not in ('proyecto','caso','ficha','expediente','ot','recuperacion') then raise exception 'Acción inválida.'; end if;
       if k='ficha' then
         if a.profile<>'CREADOR' then raise exception 'Cambiar la ficha requiere CREADOR.'; end if;
         perform plant_ops.required(body,array['ruta','materiales']);
         if r.data->>'origen' is distinct from 'Comprado terminado' and lower(body->>'ruta') not like 'recuperaci%' then raise exception 'La ruta inicia en Recuperación.'; end if;
         r.data:=r.data||jsonb_build_object('ruta',body->>'ruta','materiales',body->>'materiales');
         if body ? 'formula' then
           for entry in select value from jsonb_array_elements(body->'formula') loop
             perform plant_ops.required(entry,array['codigo','unidad']);perform plant_ops.quantity(entry,'cantidad');perform plant_ops.quantity(entry,'costo',true);
           end loop;
           r.data:=jsonb_set(r.data,'{formula}',body->'formula');
         end if;
       elsif k='ot' then
         if a.profile not in ('CREADOR','PRODUCCIÓN') then raise exception 'Reprogramación reservada a Producción.'; end if;
         select value into strict entry from jsonb_array_elements(r.data->'lineas') where value->>'ficha'=body->>'ficha';
         qty:=plant_ops.quantity(body,'cantidad'); perform plant_ops.required(body,array['prioridad','responsable','fecha']); perform (body->>'fecha')::date;
         if body->>'prioridad' not in ('Alta','Media','Baja') or qty<(select coalesce(sum((data->>'cantidad')::numeric),0) from plant_ops.records where parent=r.id and kind='entrega' and data->>'ficha'=body->>'ficha') then raise exception 'Revisa la cantidad comprometida o prioridad.'; end if;
         select jsonb_agg(case when e->>'ficha'=body->>'ficha' then e||jsonb_build_object('cantidad',qty,'prioridad',body->>'prioridad','fecha',body->>'fecha','responsable',body->>'responsable','verificado',false) else e end order by pos) into lines from jsonb_array_elements(r.data->'lineas') with ordinality v(e,pos);
         r.data:=jsonb_set(r.data,'{lineas}',lines)||jsonb_build_object('necesidades',plant_ops.material_plan(lines));
       
       elsif k='recuperacion' then
         if a.profile not in ('PRODUCCIÓN','CREADOR') or nullif(r.data->>'fisico','') is not null then raise exception 'Solo se puede completar el primer pesaje pendiente.'; end if;
         qty:=plant_ops.quantity(body,'fisico',true); perform plant_ops.required(body,array['soporte']);
         r.data:=r.data||jsonb_build_object('fisico',qty,'soportePesaje',body->>'soporte','pesadoPor',actor.id);
         if qty<>(r.data->>'facturado')::numeric then
           insert into plant_ops.records(kind,title,parent,state,data,author) values('caso','Diferencia de peso · '||r.title,r.id,'pendiente',
             jsonb_build_object('origen','Producción','documento',r.series,'responsable','Producción','facturado',r.data->'facturado','fisico',qty),actor.id);
         end if;
       elsif k='expediente' then
         content:=decode(body->>'archivo','base64'); if substring(content for 5)<>convert_to('%PDF-','UTF8') then raise exception 'PDF inválido.'; end if;
         insert into plant_ops.files values(r.id,r.version+1,content);
       else
         if k='proyecto' then perform plant_ops.quantity(body,'ejecutado',true); perform plant_ops.required(body,array['supuestos']); end if;
         perform plant_ops.required(body,array['seguimiento','responsable']);
         r.data:=r.data||jsonb_build_object('seguimiento',body->>'seguimiento','responsable',body->>'responsable');
         if k='proyecto' then r.data:=r.data||jsonb_build_object('ejecutado',body->>'ejecutado','supuestos',body->>'supuestos'); else r.state:='en revisión'; end if;
       end if;
     else raise exception 'Acción desconocida.';
     end case;
     update plant_ops.records t set data=r.data,state=r.state,version=t.version+1 where t.id=r.id returning * into r;
   end if;
   next_data:=to_jsonb(r);
 end if;
 insert into plant_ops.events(request,actor,area,action,target,reason,previous,current_value,signature)
   values(request,actor.id,area,action,target,reason,original,next_data,stamp);
 return target;
end $function$
;
create table plant_ops.mill_entries(id uuid primary key,actor uuid not null,created timestamptz default now(),kind text not null, parent uuid, payload jsonb not null);
alter table plant_ops.mill_entries enable row level security;
revoke all on plant_ops.mill_entries from public,anon,authenticated;
create unique index mill_docs on plant_ops.mill_entries(lower(trim(payload->>'proveedor')),lower(trim(payload->>'factura')),lower(trim(payload->>'viaje'))) where kind='compra';
create unique index mill_weighing on plant_ops.mill_entries(parent,kind,((payload->>'indice')::int),lower(trim(payload->>'soporte'))) where kind in ('muestra','pelada');
create or replace function public.trefil_mill(p jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor workforce.people:=workforce.require_person(); a plant_ops.access; k text:=p->>'kind'; dest uuid:=(p->>'parent')::uuid; v jsonb; t jsonb; l jsonb; lines jsonb:='[]'; x numeric; y numeric; z numeric; d date; n int; 
begin
select * into a from plant_ops.access where person=actor.id;
if plant_ops.permits(a,'planta.ver') is not true then raise exception 'Sin acceso a Producción'; end if;
if k='imagen' then return (select payload->'foto' from plant_ops.mill_entries where parent=dest and kind='foto' order by created desc limit 1);end if;
if k is distinct from 'foto' and workforce.has_permission(actor,'inventory_view') is not true then raise exception 'Se requiere acceso de consulta a Inventarios.';end if;
if k='ver' then
return jsonb_build_object('catalogo',(select jsonb_agg(to_jsonb(q) order by q.ref) from (select i.id,i.inventory_type inv,concat_ws(' · ',i.documented_code,i.reference,i.variant) ref,w.id wh,w.name bodega from inventory_hub.catalog_items i join inventory_hub.catalog_item_warehouses iw on iw.item_id=i.id join inventory_hub.catalog_warehouses w on w.id=iw.warehouse_id where i.active and w.active and w.inventory_type=i.inventory_type and w.name in ('Bodega principal','Bodega Producción') and i.presentation_unit='kg') q),
'registros',(select jsonb_agg(to_jsonb(e) order by created desc) from plant_ops.mill_entries e where kind<>'foto'));
elsif k='lote' then return inventory_hub.catalog_lots_snapshot(p->>'inv',(p->>'wh')::uuid,p->>'serial',1)->'items';end if;
if plant_ops.permits(a,'planta.registrar') is not true or length(p::text)>350000 then raise exception 'Verifica permisos de registro o tamaño.';end if;
if k='foto' then
if not exists(select from plant_ops.records where kind='ficha' and id=dest) or coalesce(p->>'foto','') !~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$' then raise exception 'Foto inválida';end if;
elsif k='compra' then
perform plant_ops.required(p,array['proveedor','factura','fecha','viaje','lineas']);
d:=(p->>'fecha')::date;
if jsonb_array_length(p->'lineas') not between 1 and 100 then raise exception 'Revisa las líneas';end if;
for v in select value from jsonb_array_elements(p->'lineas') loop
perform plant_ops.required(v,array['metal','calibre','bruto','tara','precio','item','wh','inv','gastos']);
x:=plant_ops.quantity(v,'bruto')-plant_ops.quantity(v,'tara',true);
perform plant_ops.quantity(v,'gastos',true);
if x<=0 or v->>'metal' not in ('Cobre','Aluminio') or not exists(select from inventory_hub.catalog_items where active and id=(v->>'item')::uuid and inventory_type=v->>'inv' and presentation_unit='kg') then raise exception 'Revisa peso, metal y destino en kg.';end if;
l:=inventory_hub.catalog_create_lot((v->>'item')::uuid,(v->>'wh')::uuid,'purchase',concat_ws(' · ',p->>'factura',p->>'viaje'),plant_ops.quantity(v,'precio'),x,d,left(concat_ws(' · ',p->>'proveedor',v->>'calibre',v->>'nota'),500));
lines:=lines||jsonb_build_array(v||jsonb_build_object('lp',l,'kg',x));
end loop;
p:=jsonb_set(p,'{lineas}',lines);
elsif k in ('muestra','pelada') then
select payload into strict t from plant_ops.mill_entries where id=dest and kind='compra' for update;
n:=(p->>'indice')::int;
p:=jsonb_set(p,'{indice}',to_jsonb(n));
if n is null or n<0 or t->'lineas'->n is null then raise exception 'Línea inválida';end if;
perform plant_ops.required(p,array['peso','guaya','fecha','soporte','partes']);
d:=(p->>'fecha')::date;
x:=plant_ops.quantity(p,'peso'); y:=plant_ops.quantity(p,'guaya',true);
for v in select value from jsonb_array_elements(p->'partes') loop
perform plant_ops.required(v,array['nombre','kg','valor']);y:=y+plant_ops.quantity(v,'kg',true);perform plant_ops.quantity(v,'valor',true);
end loop;
if y>x or (y<x and nullif(trim(p->>'motivo'),'') is null) then raise exception 'Concilia el peso y explica la merma.';end if;
if k='pelada' then
select coalesce(sum((payload->>'peso')::numeric),0) into z from plant_ops.mill_entries where kind=k and parent=dest and (payload->>'indice')::int=n;
if z+x>(t->'lineas'->n->>'kg')::numeric then raise exception 'Supera el saldo por procesar.';end if;
end if;
else raise exception 'Operación inválida'; end if;
insert into plant_ops.mill_entries values((p->>'id')::uuid,actor.id,now(),k,dest,p);
return 'true'::jsonb;
end $$;
revoke all on function public.trefil_mill(jsonb) from public,anon;
grant execute on function public.trefil_mill(jsonb) to authenticated;