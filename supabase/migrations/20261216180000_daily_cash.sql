-- Shared operational cash book for the existing Trefil site. The archived workbooks remain read-only.
create schema daily_cash;
revoke all on schema daily_cash from public,anon,authenticated;
create table daily_cash.concepts(
 id uuid primary key default gen_random_uuid(), direction int not null check(direction in (-1,1)),
 category text not null, label text not null check(length(label) between 1 and 80),
 actor uuid references workforce.people(id), created_at timestamptz not null default now());
create unique index unique_cash_label on daily_cash.concepts(direction,category,lower(label));
insert into daily_cash.concepts(direction,category,label) values
(1,'Ingresos ordinarios','Abonos en efectivo'),
(1,'Ingresos ordinarios','Pago facturas'),
(1,'Ingresos ordinarios','Pagos de deudas'),
(1,'Ingresos ordinarios','Consignaciones'),
(1,'Ingresos ordinarios','Transf Bancolombia'),
(1,'Ingresos ordinarios','Pagos interbancarios'),
(1,'Ingresos ordinarios','Pagos desde Nequi'),
(1,'Ingresos ordinarios','Pagos desde Daviplata'),
(1,'Ingresos ordinarios','Pagos origen varios'),
(1,'Préstamos','Prestamos bancarios'),
(1,'Préstamos','Prestamos Fondeprinter'),
(1,'Préstamos','Dinero inversionistas'),
(1,'Préstamos','Prestamos Fondetrefil'),
(1,'Préstamos','Prestamos rápidos'),
(1,'Ingresos extraordinarios','Venta maquinaria'),
(1,'Ingresos extraordinarios','Abonos bancarios'),
(1,'Ingresos extraordinarios','Garantías'),
(1,'Ingresos extraordinarios','Devoluciones'),
(1,'Ingresos extraordinarios','Cuotas Fondeprinter'),
(1,'Ingresos extraordinarios','Pagos El Lloradero'),
(1,'Ingresos extraordinarios','Retiro cuenta'),
(-1,'Locativos','Arriendo'),
(-1,'Locativos','Internet'),
(-1,'Locativos','Agua'),
(-1,'Locativos','Luz'),
(-1,'Locativos','Gas'),
(-1,'Locativos','Botellones de agua'),
(-1,'Locativos','Arreglos locativos'),
(-1,'Locativos','Insumos Aseo'),
(-1,'Administrativos','Cámara comercio'),
(-1,'Administrativos','Documentación'),
(-1,'Administrativos','Impuestos'),
(-1,'Administrativos','Gastos bancarios'),
(-1,'Administrativos','Publicidad digital'),
(-1,'Administrativos','Publicidad física'),
(-1,'Administrativos','Seguridad'),
(-1,'Administrativos','Patrocinio / Donaciones'),
(-1,'Administrativos','Ahorro Fondetrefil'),
(-1,'Administrativos','Abono capital Fondetref'),
(-1,'Administrativos','Cuota inversionistas'),
(-1,'Administrativos','Abono capital inversion'),
(-1,'Administrativos','Cuota créditos bancos'),
(-1,'Administrativos','Abono capital bancos'),
(-1,'Administrativos','Cuota Fondeprinter'),
(-1,'Administrativos','Abonos capital Fondepr'),
(-1,'Administrativos','Sistema Alegra'),
(-1,'Administrativos','Papeleria & varios'),
(-1,'Administrativos','Devoluciones'),
(-1,'Administrativos','Dotación'),
(-1,'Administrativos','Especiales Trefil'),
(-1,'Vehículos','Transporte'),
(-1,'Vehículos','Acarreos'),
(-1,'Vehículos','Gasolina'),
(-1,'Vehículos','Gas'),
(-1,'Vehículos','Impuesto vehículos'),
(-1,'Vehículos','Tecnomecánica'),
(-1,'Vehículos','SOAT'),
(-1,'Vehículos','Mantenimientos vehic'),
(-1,'Vehículos','Repuestos vehiculos'),
(-1,'Colaboradores','Nomina administrativa'),
(-1,'Colaboradores','Nomina operativa'),
(-1,'Colaboradores','Nomina aseo'),
(-1,'Colaboradores','Nomina seguridad'),
(-1,'Colaboradores','Mano de obra servicios'),
(-1,'Colaboradores','Comisión ventas'),
(-1,'Colaboradores','Adelantos de nomina'),
(-1,'Colaboradores','Cuota Fondetrefil Gnral'),
(-1,'Colaboradores','Bonificaciones'),
(-1,'Colaboradores','Alimentación general'),
(-1,'Colaboradores','Alimentación extras'),
(-1,'Colaboradores','Pagos de salud'),
(-1,'Activos','Nuevas adquisiciones'),
(-1,'Activos','Reparación equipos'),
(-1,'Activos','Repuestos maquinas'),
(-1,'Activos','Venta maquinaria'),
(-1,'Activos','Alquiler maquinaria'),
(-1,'Activos','Abonos Clemente'),
(-1,'Activos','Mantenimiento tecnol'),
(-1,'Insumos de trabajo','Compras cobre & alum'),
(-1,'Insumos de trabajo','Compras PVC original'),
(-1,'Insumos de trabajo','Compras PVC 2da'),
(-1,'Insumos de trabajo','Pago proceso PVC'),
(-1,'Insumos de trabajo','Compra Torta PVC'),
(-1,'Insumos de trabajo','Compra Nylon'),
(-1,'Insumos de trabajo','Compra Polietileno orig'),
(-1,'Insumos de trabajo','Compra Polietileno 2da'),
(-1,'Insumos de trabajo','Compra Acero'),
(-1,'Insumos de trabajo','Compra Pigmentos'),
(-1,'Insumos de trabajo','Compra amarres'),
(-1,'Insumos de trabajo','Compra bolsas Cent'),
(-1,'Insumos de trabajo','Compra bolsas Trefil'),
(-1,'Insumos de trabajo','Compra etiquetas Cent'),
(-1,'Insumos de trabajo','Compra etiquetas Trefil'),
(-1,'Insumos de trabajo','Tintas & solvil'),
(-1,'Insumos de trabajo','Tinter & sustancias'),
(-1,'Insumos de trabajo','Gasolina & ACPM'),
(-1,'Insumos de trabajo','Aceites'),
(-1,'Insumos de trabajo','Acidos'),
(-1,'Insumos de trabajo','Insumos empaque'),
(-1,'Varios','Inversiones'),
(-1,'Varios','Prestamos El Lloradero'),
(-1,'Varios','Salidas varias'),
(-1,'Varios','Retiro en efectivo');
create table daily_cash.boxes(
 id uuid primary key default gen_random_uuid(), name text not null check(length(name) between 1 and 60),
 kind text not null check(kind in ('cash','bank','nequi','wallet','other')),
 actor uuid not null references workforce.people(id),created_at timestamptz not null default now());
alter table daily_cash.boxes enable row level security;
create unique index box_labels on daily_cash.boxes(lower(name));
-- Registry keeps new operational boxes distinct from accounting accounts.
create table daily_cash.registry(id uuid primary key, existing_id uuid references public.accounts(id),box_id uuid references daily_cash.boxes(id),
 check((existing_id is not null and id=existing_id and box_id is null) or (box_id is not null and id=box_id and existing_id is null)));
alter table daily_cash.registry enable row level security;
insert into daily_cash.registry(id,existing_id) select id,id from public.accounts where organization_id='078fbd60-6fc6-4bb3-989a-b825b863f1b4' and location_id='5d00efd6-2b45-494b-bb2c-30b2bd012032' and kind<>'ledger';
create table daily_cash.journal(
 id uuid primary key, actor uuid not null references workforce.people(id), created_at timestamptz not null default now(),
 account uuid not null references daily_cash.registry(id), day date not null,
 op text not null check(op in ('open','move','transfer','close')),
 peer uuid references daily_cash.registry(id), concept uuid references daily_cash.concepts(id),
 amount bigint not null check(abs(amount)<=9999999999999), party text not null, note text not null, counts jsonb);
create unique index one_opening on daily_cash.journal(account) where op='open';
create unique index one_closing on daily_cash.journal(account,day) where op='close';
create index cash_dates on daily_cash.journal(account,day);
create index cash_peer_dates on daily_cash.journal(peer,day);
alter table daily_cash.journal enable row level security;
alter table daily_cash.concepts enable row level security;
revoke all on all tables in schema daily_cash from public,anon,authenticated;

-- A transfer is a single atomic record. Both sides always share the same reference.
create view daily_cash.lines as
 select id,account,day,amount,op from daily_cash.journal where op<>'close'
 union all select id,peer,day,-amount,op from daily_cash.journal where op='transfer';
create view daily_cash.accounts as
 select id,name,case when kind='personal' then 'bank' when kind='wallet' and name ilike '%nequi%' then 'nequi' else kind end as kind,business_use_authorized_until as expiry,active and (kind<>'personal' or business_use_authorized_until is not null) as active from public.accounts
 where organization_id='078fbd60-6fc6-4bb3-989a-b825b863f1b4' and location_id='5d00efd6-2b45-494b-bb2c-30b2bd012032' and kind<>'ledger' and id in (select existing_id from daily_cash.registry)
 union all select id,name,kind,null::date,true from daily_cash.boxes;
revoke all on daily_cash.lines,daily_cash.accounts from public,anon,authenticated;

create function public.trefil_daily_cash(p_day date,p_action text default 'read',p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare
 person workforce.people:=workforce.require_person();
 writable boolean:=coalesce(workforce.has_permission(person,'cash_register'),false);
 closer boolean:=coalesce(workforce.has_permission(person,'cash_close'),false);
 today date:=(now() at time zone 'America/Bogota')::date;
 first_day date:=date_trunc('month',p_day)::date;
 last_day date:=(first_day+interval '1 month')::date;
 acc uuid; other uuid; ref uuid; selected daily_cash.concepts; value bigint; balance bigint;
 party_name text:=btrim(coalesce(p_data->>'party','')); memo text:=btrim(coalesce(p_data->>'note',''));
 title text:=regexp_replace(btrim(p_data->>'label'),'[[:space:]]+',' ','g');
 denominations int[]:=array[100000,50000,20000,10000,5000,2000,1000,500,200,100,50];
 pieces jsonb:=p_data->'counts'; counted bigint:=0; i int;
begin
 if workforce.has_permission(person,'cash_view') is not true then raise exception 'Sin permiso de consulta de caja.';end if;
 if p_day is null or p_day>today or p_day<date '2026-12-01' then raise exception 'Selecciona una fecha entre diciembre de 2026 y hoy. Los meses anteriores están en Histórico.';end if;
 if p_action<>'read' then
  perform pg_advisory_xact_lock(418752903);
  ref:=(p_data->>'id')::uuid;
  if ref is null then raise exception 'Falta la referencia de operación.';end if;
  if exists(select 1 from daily_cash.journal where id=ref) or exists(select 1 from daily_cash.concepts where id=ref) then
    raise exception 'Esta solicitud ya se registró. Actualiza para comprobarla.';
  end if;
  if p_action='box' then
   if not closer or not writable then raise exception 'Se requieren permisos de registro y cierre para crear cajas.';end if;
   title:=btrim(title);
   if title is null or length(title) not between 1 and 60 or exists(select 1 from daily_cash.accounts where translate(lower(name),'áéíóú','aeiou')=translate(lower(title),'áéíóú','aeiou')) then raise exception 'Indica un nombre de caja válido y único.';end if;
   insert into daily_cash.boxes(id,name,kind,actor) values(ref,title,p_data->>'kind',person.id);
   insert into daily_cash.registry(id,box_id) values(ref,ref);
  elsif p_action='concept' then
   if not writable then raise exception 'Sin permiso para crear conceptos.';end if;
   select * into selected from daily_cash.concepts where direction=(p_data->>'direction')::int and category=p_data->>'category' limit 1;
   if not found or title is null or length(btrim(title)) not between 1 and 80 then raise exception 'Revisa categoría y concepto.';end if;
   if exists(select 1 from daily_cash.concepts where category=selected.category and direction=selected.direction and translate(lower(label),'áéíóú','aeiou')=translate(lower(btrim(title)),'áéíóú','aeiou')) then raise exception 'Ya existe ese concepto en la categoría.';end if;
   insert into daily_cash.concepts values(ref,selected.direction,selected.category,btrim(title),person.id,now());
  else
   if p_action in ('open','close') then
    if not closer then raise exception 'Se requiere permiso de cierre de Caja.';end if;
   elsif p_action not in ('move','transfer') or not writable then raise exception 'Operación no autorizada.';end if;
   acc:=(p_data->>'account')::uuid;
   if p_action='transfer' then other:=(p_data->>'peer')::uuid;end if;
   if (select count(*) from daily_cash.accounts where id in(acc,other) and active and (expiry is null or expiry>=greatest(today,p_day)))<>(case when p_action='transfer' then 2 else 1 end) or acc is null then raise exception 'Cuenta no habilitada, vencida o destino inválido.';end if;
   if exists(select 1 from daily_cash.journal where op='close' and account in(acc,other) and day>=p_day) then raise exception 'La fecha ya está cerrada o hay un cierre posterior.';end if;
   if p_action<>'open' and (select count(*) from daily_cash.journal where op='open' and day<=p_day and account in(acc,other))<>(case when other is null then 1 else 2 end) then raise exception 'Confirma la apertura de cada cuenta primero.';end if;
   if coalesce(p_data->>'amount','') !~ '^[0-9]{1,13}$' or length(memo)>500 or length(party_name)>120 then raise exception 'Revisa el importe en pesos y los campos de texto.';end if;
   value:=(p_data->>'amount')::bigint;
   select coalesce(sum(amount),0) into balance from daily_cash.lines where account=acc and day<=p_day;
   if p_action='open' then
    if length(memo)<3 or exists(select 1 from daily_cash.journal where account=acc and op='open') then raise exception 'Apertura existente o soporte faltante.';end if;
   elsif p_action='close' then
    if value<>balance then raise exception 'El saldo cambió o hay una diferencia. Revisa el cierre.';end if;
    if exists(select 1 from daily_cash.accounts where id=acc and kind='cash') then
     if jsonb_array_length(pieces) is distinct from 11 then raise exception 'Completa el arqueo.';end if;
     for i in 1..11 loop
      if coalesce(pieces->>(i-1),'') !~ '^[0-9]{1,8}$' then raise exception 'Cantidad de piezas inválida.';end if;
      counted:=counted+denominations[i]*(pieces->>(i-1))::bigint;
     end loop;
     if counted<>value then raise exception 'El arqueo no coincide.';end if;
    end if;
   else
    if value<=0 then raise exception 'Ingresa un importe positivo.';end if;
    if p_action='move' then
     select * into selected from daily_cash.concepts where id=(p_data->>'concept')::uuid;
     if not found or party_name='' then raise exception 'Selecciona un concepto e indica el tercero.';end if;
     value:=value*selected.direction;
    else
     value:=-value;
    end if;
    if value<0 and (balance+value<0 or exists(select 1 from (select sum(sum(amount)) over(order by day) as running,day from daily_cash.lines where account=acc group by day) x where day>p_day and running+value<0)) then raise exception 'Saldo insuficiente en la fecha o en días posteriores.';end if;
   end if;
   insert into daily_cash.journal(id,actor,account,day,op,peer,concept,amount,party,note,counts)
   values(ref,person.id,acc,p_day,p_action,other,selected.id,value,party_name,memo,case when p_action='close' then pieces end);
  end if;
 end if;
 return jsonb_build_object('register',writable,'close',closer,'receipt',ref,
 'accounts',(select jsonb_agg(to_jsonb(x) order by (kind='cash') desc,name) from (
 select a.*,o.day as opened,coalesce((select sum(l.amount) from daily_cash.lines l where l.account=a.id and (l.day<first_day or (l.op='open' and l.day<last_day))),0) as base,
 (select max(j.day) from daily_cash.journal j where j.account=a.id and j.op='close') as locked
 from daily_cash.accounts a left join daily_cash.journal o on o.account=a.id and o.op='open') x),
 'concepts',(select jsonb_agg(jsonb_build_object('id',id,'category',category,'label',label,'direction',direction) order by category,label) from daily_cash.concepts),
 'entries',coalesce((select jsonb_agg(to_jsonb(j)||jsonb_build_object('author',w.full_name) order by j.day,j.created_at) from daily_cash.journal j join workforce.people w on w.id=j.actor where j.day>=first_day and j.day<last_day),'[]'::jsonb));
end $fn$;
revoke all on function public.trefil_daily_cash(date,text,jsonb) from public,anon;
grant execute on function public.trefil_daily_cash(date,text,jsonb) to authenticated;
