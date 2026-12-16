-- Only the gated public entry point can invoke the original book.
alter function public.trefil_daily_cash(date,text,jsonb) set schema daily_cash;
revoke all on function daily_cash.trefil_daily_cash(date,text,jsonb) from authenticated,anon,public;
alter table daily_cash.concepts add column link text not null default 'none' check(link='none' or link='bill' and direction=1 or link='debt' and direction=-1);
update daily_cash.concepts set link='bill' where label='Pago facturas';
insert into daily_cash.concepts(direction,category,label,link) values(-1,'Administrativos','Pago de obligación','debt');
create table daily_cash.turns(account uuid references daily_cash.registry,day date,actor uuid references workforce.people,started timestamptz default now(),primary key(account,day,actor));
insert into daily_cash.turns(account,day,actor) select distinct account,day,actor from daily_cash.journal where op in ('open','move','transfer');
alter table daily_cash.journal add column version int not null default 1,add column cancelled boolean not null default false,add column support text,add column actual bigint;
create unique index unique_cash_support on daily_cash.journal(lower(support)) where support is not null and not cancelled;
create table daily_cash.changes(id uuid primary key,target uuid references daily_cash.journal,author uuid references workforce.people,reason text not null,original jsonb not null,proposal jsonb not null,status text not null,created timestamptz default now(),reviewer uuid references workforce.people,reviewed timestamptz,closures jsonb);
create unique index pending_correction on daily_cash.changes(target) where status='pending';
create table daily_cash.obligations(id uuid primary key default gen_random_uuid(),creditor text not null,document text not null,due date not null,principal bigint not null check(principal>0),owner_id uuid references workforce.people,created timestamptz default now());
create unique index unique_cash_debt on daily_cash.obligations(lower(creditor),lower(document));
create table daily_cash.payments(entry uuid primary key references daily_cash.journal,debt uuid not null references daily_cash.obligations,capital bigint not null,interest bigint not null,insurance bigint not null,fees bigint not null,other bigint not null,check(least(capital,interest,insurance,fees,other)>=0));
create table daily_cash.allocations(entry uuid references daily_cash.journal,bill text references commerce.receivables,amount bigint not null check(amount>0),primary key(entry,bill));
create table daily_cash.seen(person uuid references workforce.people,notice text,seen_at timestamptz default now(),primary key(person,notice));
create table daily_cash.link_log(ref uuid primary key,actor uuid,concept uuid,previous text,current_link text,changed timestamptz default now());
do $$declare k text;begin
 foreach k in array array['turns','changes','obligations','payments','allocations','seen','link_log'] loop
 execute format('alter table daily_cash.%I enable row level security',k);
 end loop;
end $$;
create view daily_cash.debt_balances as
 select o.*,o.principal-coalesce((select sum(p.capital) from daily_cash.payments p where p.debt=o.id),0) remaining from daily_cash.obligations o;
create or replace view commerce.balances as
 select b.*,b.opening-coalesce((select sum(a.amount) from commerce.applications a join commerce.posted p on p.id=a.receipt where a.bill=b.id),0)
 - coalesce((select sum(x.amount) from daily_cash.allocations x where x.bill=b.id),0) as remaining from commerce.receivables b;
revoke all on all tables in schema daily_cash from public,anon,authenticated;

create function daily_cash.creator(p uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select from plant_ops.access a where a.person=p and a.profile='CREADOR' and not coalesce(a.delegated,false))
$$;
create function daily_cash.visible_bills(u workforce.people) returns setof commerce.balances language sql stable set search_path='' as $$
 select b.* from commerce.balances b where workforce.has_permission(u,'sales_view') and
 (workforce.has_permission(u,'alegra_read') or (b.id not like 'a:%' and b.customer not like 'a:%')) and
 (jornada.ready(u.id) or b.customer not like 's:%')
$$;
create function daily_cash.link_payment(u workforce.people,j daily_cash.journal,p jsonb) returns void language plpgsql set search_path='' as $$
declare k text; line jsonb; b commerce.balances; client text; debt_id uuid; paid daily_cash.payments; total bigint:=0;
begin
 select link into k from daily_cash.concepts where id=j.concept;
 if k='none' then
  if p ? 'debt' or p ? 'allocations' then raise exception 'El concepto seleccionado no admite este vínculo.';end if;
  return;
 end if;
 if length(btrim(coalesce(p->>'support','')))<3 or length(p->>'support')>120 or p->>'verified' is distinct from 'true' then raise exception 'Confirma el titular y la referencia única del soporte.';end if;
 update daily_cash.journal set support=btrim(p->>'support') where id=j.id;
 if k='bill' then
  if j.amount<=0 or jsonb_array_length(p->'allocations') is null then raise exception 'Selecciona las facturas.';end if;
  for line in select * from jsonb_array_elements(p->'allocations') loop
   perform 1 from commerce.receivables where id=line->>'bill' for update;
   select * into b from daily_cash.visible_bills(u) where id=line->>'bill';
   if not found or j.day<b.as_of or (b.id like 'a:%' and j.day=b.as_of) or (client is not null and client<>b.customer) or (line->>'amount')::bigint>b.remaining then raise exception 'Verifica cliente, fecha de corte y saldo de la factura.';end if;
   client:=b.customer;
   insert into daily_cash.allocations values(j.id,b.id,(line->>'amount')::bigint);
   total:=total+(line->>'amount')::bigint;
  end loop;
  if total<>j.amount then raise exception 'Los abonos deben sumar exactamente el ingreso.';end if;
 elsif k='debt' then
  if workforce.has_permission(u,'debts_register') is not true or workforce.has_permission(u,'debts_view') is not true then raise exception 'Falta permiso de Deudas.';end if;
  debt_id:=(p->>'debt')::uuid;
  insert into daily_cash.payments values(j.id,debt_id,(p->>'capital')::bigint,(p->>'interest')::bigint,(p->>'insurance')::bigint,(p->>'fees')::bigint,(p->>'other')::bigint) returning * into paid;
  if paid.capital+paid.interest+paid.insurance+paid.fees+paid.other<>-j.amount or exists(select from daily_cash.debt_balances where id=debt_id and remaining<0) then raise exception 'El desglose debe coincidir con la salida y respetar el saldo de capital.';end if;
 end if;
end $$;

create function public.trefil_daily_cash(p_day date,p_action text default 'read',p_data jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare u workforce.people:=workforce.require_person(); today date:=(now() at time zone 'America/Bogota')::date;
 boss boolean:=daily_cash.creator(u.id); writer boolean:=coalesce(workforce.has_permission(u,'cash_register'),false);
 closer boolean:=coalesce(workforce.has_permission(u,'cash_close'),false);
 a uuid:=(p_data->>'account')::uuid; rid uuid:=(p_data->>'id')::uuid; old daily_cash.journal; j daily_cash.journal;
 req daily_cash.changes; cat daily_cash.concepts; payload jsonb:=p_data; result jsonb; need boolean; delta bigint; prev jsonb;
 m date:=date_trunc('month',p_day)::date; target_id uuid:=(p_data->>'target')::uuid; reason text:=btrim(p_data->>'reason');
begin
 if workforce.has_permission(u,'cash_view') is not true then raise exception 'Sin acceso a Caja.';end if;
 if p_action='read' and p_day is null then p_day:=today;m:=date_trunc('month',today)::date;end if;
 if p_day is null or p_day>today or p_day<'2026-12-01' then raise exception 'Fecha fuera del libro operativo.';end if;
 if p_action<>'read' then
  perform pg_advisory_xact_lock(418752903);
  if rid is null then raise exception 'Falta referencia.';end if;
  if exists(select from daily_cash.changes where id=rid) or exists(select from daily_cash.journal where id=rid) then raise exception 'Solicitud ya registrada. Actualiza antes de reintentar.';end if;
  if p_action in ('turn','open','move','transfer','close') then
   if p_day<>today and not boss then raise exception 'Solo el perfil CREADOR puede operar fechas anteriores.';end if;
   if p_action='turn' then
    if not (writer or closer) or not exists(select from daily_cash.accounts where id=a and active and (expiry is null or expiry>=today))
      or not exists(select from daily_cash.journal where account=a and op='open' and day<=p_day)
      or exists(select from daily_cash.journal where account=a and op='close' and day>=p_day) then raise exception 'Caja no disponible para apertura de turno.';end if;
    insert into daily_cash.turns(account,day,actor) values(a,p_day,u.id) on conflict do nothing;
   else
    if p_action<>'open' and not exists(select from daily_cash.turns where account=a and day=p_day and actor=u.id) then raise exception 'Abre tu turno de caja para esta fecha.';end if;
    if p_action='close' and exists(select from daily_cash.changes c join daily_cash.journal x on x.id=c.target where c.status='pending' and x.account=a and x.day<=p_day) then raise exception 'Resuelve las correcciones pendientes antes de cerrar.';end if;
    if p_action='open' and writer and not closer then raise exception 'El saldo inicial requiere permiso de cierre. Después podrás abrir el turno diario.';end if;
    perform daily_cash.trefil_daily_cash(p_day,p_action,p_data);
    if p_action='open' then insert into daily_cash.turns(account,day,actor) values(a,p_day,u.id);end if;
    if p_action='move' then
     select * into strict j from daily_cash.journal where id=rid;
     perform daily_cash.link_payment(u,j,p_data);
    end if;
   end if;
  elsif p_action in ('box','concept') then
   perform daily_cash.trefil_daily_cash(p_day,p_action,p_data);
   if p_action='concept' then update daily_cash.concepts set link=coalesce(p_data->>'link','none') where id=rid;end if;
  elsif p_action='configure' then
   if not boss then raise exception 'Solo el CREADOR configura vínculos.';end if;
   select * into strict cat from daily_cash.concepts where id=target_id;
   insert into daily_cash.link_log values(rid,u.id,cat.id,cat.link,p_data->>'link',now());
   update daily_cash.concepts set link=p_data->>'link' where id=target_id;
  elsif p_action in ('change','approve','reject') then
   if p_action<>'change' then
    if not boss then raise exception 'Se requiere el perfil CREADOR.';end if;
    select * into strict req from daily_cash.changes where id=target_id and status='pending' for update;
    target_id:=req.target;payload:=req.proposal;
   end if;
   select * into strict old from daily_cash.journal where id=target_id and op='move' and not cancelled for update;
   if p_action='reject' then
    update daily_cash.changes set status='rejected',reviewer=u.id,reviewed=now() where id=req.id;
   else
    if old.version is distinct from (payload->>'version')::int then raise exception 'Versión desactualizada. Consulta el movimiento.';end if;
    if p_action='change' then
     if not writer or (old.actor<>u.id and not boss) then raise exception 'Solo puedes modificar tus movimientos.';end if;
     if payload->>'void' is distinct from 'true' then
      select * into strict cat from daily_cash.concepts where id=(payload->>'concept')::uuid;
      if coalesce(payload->>'amount','') !~ '^[1-9][0-9]{0,12}$' or coalesce(length(btrim(payload->>'party')),0) not between 1 and 120 or length(payload->>'note')>500 then raise exception 'Revisa valor, tercero y nota.';end if;
      if old.support is not null and (old.concept<>cat.id or old.amount<>cat.direction*(payload->>'amount')::bigint or old.party<>btrim(payload->>'party')) then raise exception 'Anula el pago y vuelve a registrarlo para cambiar sus datos vinculados.';end if;
     end if;
     if not writer or (old.actor<>u.id and not boss) or coalesce(length(reason),0) not between 3 and 500 then raise exception 'Verifica autor, permiso y motivo.';end if;
     need:=exists(select from daily_cash.journal where account=old.account and op='close' and day>=old.day)
       or (old.day<>today and not boss) or not exists(select from daily_cash.turns where account=old.account and day=old.day and actor=u.id);
     if exists(select from daily_cash.changes where target=old.id and status='pending') then raise exception 'Ya hay una solicitud pendiente.';end if;
     insert into daily_cash.changes(id,target,author,reason,original,proposal,status) values(rid,old.id,u.id,reason,
      to_jsonb(old)||jsonb_build_object('allocations',(select jsonb_agg(to_jsonb(x)) from daily_cash.allocations x where entry=old.id),'payment',(select to_jsonb(x) from daily_cash.payments x where entry=old.id)),payload,'pending') returning * into req;
    end if;
    if not coalesce(need,false) then
     if payload->>'void'='true' then
      update daily_cash.journal set cancelled=true,amount=0,version=version+1 where id=old.id returning * into j;
     else
      select * into strict cat from daily_cash.concepts where id=(payload->>'concept')::uuid;
      if coalesce(payload->>'amount','') !~ '^[1-9][0-9]{0,12}$' or coalesce(length(btrim(payload->>'party')),0) not between 1 and 120 or length(payload->>'note')>500 then raise exception 'Revisa valor, tercero y nota.';end if;
      update daily_cash.journal set amount=cat.direction*(payload->>'amount')::bigint,concept=cat.id,party=btrim(payload->>'party'),note=coalesce(payload->>'note',''),version=version+1 where id=old.id returning * into j;
     end if;
     delta:=j.amount-old.amount;
     if exists(select from (select day,sum(sum(amount)) over(order by day) running from daily_cash.lines where account=old.account group by day) s where day>=old.day and running<0) then raise exception 'La corrección dejaría un saldo negativo.';end if;
     if exists(select from daily_cash.allocations where entry=old.id) then
      if j.cancelled then delete from daily_cash.allocations where entry=j.id;
      elsif j.amount<>old.amount or j.concept<>old.concept or j.party<>old.party then raise exception 'Anula el recaudo vinculado y regístralo de nuevo para cambiar su aplicación.';end if;
     elsif exists(select from daily_cash.payments where entry=old.id) then
      if j.cancelled then delete from daily_cash.payments where entry=j.id;
      elsif j.amount<>old.amount or j.concept<>old.concept or j.party<>old.party then raise exception 'Anula el pago y regístralo de nuevo para cambiar el desglose.';end if;
     elsif not j.cancelled and cat.link<>'none' and j.concept<>old.concept then raise exception 'Para vincular un pago anula el movimiento y vuelve a registrarlo.';end if;
     select jsonb_agg(to_jsonb(x)) into prev from daily_cash.journal x where account=old.account and op='close' and day>=old.day;
     update daily_cash.journal set actual=coalesce(actual,amount),amount=amount+delta,version=version+1 where account=old.account and op='close' and day>=old.day;
     update daily_cash.changes set status='approved',reviewer=u.id,reviewed=now(),closures=prev where id=req.id;
    end if;
   end if;
  else raise exception 'Acción no válida.'; end if;
 end if;
 result:=daily_cash.trefil_daily_cash(p_day);
 return result||jsonb_build_object('receipt',rid,'person',u.id,'creator',boss,'today',today,'pending',coalesce(need,false),
 'concepts',(select jsonb_agg(jsonb_build_object('id',id,'category',category,'label',label,'direction',direction,'link',link) order by category,label) from daily_cash.concepts),
 'receipts',coalesce((select jsonb_agg(jsonb_build_object('entry',x.entry,'number',b.number,'amount',x.amount)) from daily_cash.allocations x join daily_cash.visible_bills(u) b on b.id=x.bill join daily_cash.journal t on t.id=x.entry where t.day>=m and t.day<m+interval '1 month'),'[]'),
 'turns',coalesce((select jsonb_agg(to_jsonb(t)) from daily_cash.turns t where actor=u.id and day>=m and day<m+interval '1 month'),'[]'),
 'changes',coalesce((select jsonb_agg(to_jsonb(c)||jsonb_build_object('name',w.full_name,'reviewerName',v.full_name) order by c.created desc) from daily_cash.changes c join workforce.people w on w.id=c.author left join workforce.people v on v.id=c.reviewer where boss or c.author=u.id or closer and c.status<>'pending'),'[]'),
 'bills',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'customer',b.customer,'name',coalesce(p.name,b.customer),'number',b.number,'remaining',b.remaining,'as_of',b.as_of)) from daily_cash.visible_bills(u) b left join commerce.people p on p.key=b.customer where b.remaining>0 and writer),'[]'),
 'debts',coalesce((select jsonb_agg(to_jsonb(o)) from daily_cash.debt_balances o where workforce.has_permission(u,'debts_view') and workforce.has_permission(u,'debts_register') and o.remaining>0),'[]'));
exception when unique_violation then raise exception 'Referencia duplicada. Actualiza antes de volver a registrar.';
end $$;
create function public.trefil_obligations(p_new jsonb default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare u workforce.people:=workforce.require_person(); can_write boolean:=coalesce(workforce.has_permission(u,'debts_register'),false);
begin
 if workforce.has_permission(u,'debts_view') is not true then raise exception 'Se requiere consulta de Deudas.';end if;
 if p_new is not null then
  if not can_write or coalesce(length(btrim(p_new->>'creditor')),0) not between 2 and 120 or coalesce(length(btrim(p_new->>'document')),0) not between 1 and 100 or coalesce(p_new->>'principal','') !~ '^[1-9][0-9]{0,12}$' then raise exception 'Verifica permiso, acreedor, documento y capital.';end if;
  insert into daily_cash.obligations(creditor,document,due,principal,owner_id) values(btrim(p_new->>'creditor'),btrim(p_new->>'document'),(p_new->>'due')::date,(p_new->>'principal')::bigint,u.id);
 end if;
 return jsonb_build_object('write',can_write,'pay',can_write and workforce.has_permission(u,'cash_register') and workforce.has_permission(u,'cash_view'),
 'items',coalesce((select jsonb_agg(to_jsonb(o)||jsonb_build_object('payments',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('day',j.day,'total',-j.amount)) from daily_cash.payments p join daily_cash.journal j on j.id=p.entry where p.debt=o.id),'[]')) order by due) from daily_cash.debt_balances o),'[]'));
exception when unique_violation then raise exception 'Ya existe el documento para este acreedor.';
end $$;

create function public.trefil_inbox(p_seen text default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare u workforce.people:=workforce.require_person(); today date:=(now() at time zone 'America/Bogota')::date;
 can_cash boolean:=coalesce(workforce.has_permission(u,'cash_view'),false);boss boolean:=daily_cash.creator(u.id); notices jsonb;
begin
 with events(key,title,day,done,route,stamp) as (
 select 'task:'||t.id||':'||t.status||':'||extract(epoch from t.updated_at), t.title,
 case when t.status='done' then (t.completed_at at time zone 'America/Bogota')::date else coalesce(t.deadline,t.scheduled_on) end,t.status='done','/usuario/',t.completed_at
 from workforce.tasks t where (t.person_id=u.id or (t.assigned_by=u.id and t.status='done')) and t.status<>'cancelled'
 union all
 select 'cash:'||j.id||':'||j.version, (case when j.cancelled then 'Anulación' when j.op='open' then 'Apertura' when j.op='close' then 'Cierre' when j.op='transfer' then 'Traslado' when j.amount>0 then 'Entrada' else 'Salida' end)||' · '||a.name||' · $'||abs(j.amount),j.day,true,'#caja/dia/'||j.account||'/'||j.day,j.created_at
 from daily_cash.journal j join daily_cash.accounts a on a.id=j.account where can_cash and (j.actor=u.id or boss or workforce.has_permission(u,'cash_close'))
 union all
 select 'review:'||c.id||':'||c.status,'Corrección de caja · '||case c.status when 'pending' then 'Pendiente' when 'approved' then 'Aprobada' else 'Rechazada' end,
 (coalesce(c.reviewed,c.created) at time zone 'America/Bogota')::date,c.status<>'pending','#caja/revision',c.reviewed
 from daily_cash.changes c where can_cash and (c.author=u.id or boss)
 union all
 select 'due:'||o.id||':'||case when due<today then 'late' when due=today then 'today' else 'next' end,'Pago pendiente · '||creditor||' · '||document||' · $'||remaining,due,false,'#deudas/'||o.id,null
 from daily_cash.debt_balances o where remaining>0 and workforce.has_permission(u,'debts_view') and (o.owner_id=u.id or workforce.has_permission(u,'debts_approve'))
 union all
 select 'paid:'||p.entry,'Abono · '||o.creditor||' · '||o.document||' · $'||abs(j.amount),j.day,true,'#deudas/'||o.id,j.created_at
 from daily_cash.payments p join daily_cash.journal j on j.id=p.entry join daily_cash.obligations o on o.id=p.debt where workforce.has_permission(u,'debts_view') and (o.owner_id=u.id or j.actor=u.id)
 union all
 select 'stock:'||x.id,'Inventarios · '||case x.kind when 'inbound' then 'Entrada' when 'outbound' then 'Salida' when 'adjustment' then 'Ajuste' when 'initial' then 'Inventario inicial' else 'Devolución' end||coalesce(' · '||x.reference,''),x.occurred_on,true,'#inventarios',x.created_at
 from inventory_hub.catalog_inventory_events x where x.actor=u.id and workforce.has_permission(u,'inventory_view')
 union all
 select 'plant:'||x.request,'Producción · '||x.action,(x.at_time at time zone 'America/Bogota')::date,true,'/produccion/',x.at_time
 from plant_ops.events x where x.actor=u.id and x.area='produccion'
 union all
 select 'payroll:'||x.id,'Nómina · Pago registrado',x.paid_on,true,'/nomina/',null
 from private.payroll_payments x where x.registered_by=auth.uid() and private.payroll_has_permission(x.organization_id,'payroll.pay')
 union all
 select 'order:'||o.id||':'||o.stage,'Ventas · Pedido '||o.seq||' · '||o.stage,(o.changed at time zone 'America/Bogota')::date,true,'#ventas/pedidos/'||o.id,o.changed
 from commerce.orders o where workforce.has_permission(u,'sales_view') and o.actor=u.id
 )
 select coalesce(jsonb_agg(to_jsonb(e)||jsonb_build_object('read',s.person is not null or coalesce(e.key=p_seen,false)) order by day desc,stamp desc),'[]') into notices from events e left join daily_cash.seen s on s.person=u.id and s.notice=e.key;
 if p_seen is not null and exists(select from jsonb_array_elements(notices) n where n->>'key'=p_seen) then insert into daily_cash.seen(person,notice) values(u.id,p_seen) on conflict do nothing;end if;
 return jsonb_build_object('today',today,'items',notices);
end $$;
revoke all on all functions in schema daily_cash from public,anon,authenticated;
revoke all on function public.trefil_daily_cash(date,text,jsonb),public.trefil_obligations(jsonb),public.trefil_inbox(text) from public,anon;
grant execute on function public.trefil_daily_cash(date,text,jsonb),public.trefil_obligations(jsonb),public.trefil_inbox(text) to authenticated;
