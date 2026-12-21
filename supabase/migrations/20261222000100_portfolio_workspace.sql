create table daily_cash.portfolio(
 id uuid primary key default gen_random_uuid(), kind text not null check(kind in ('bank','investor','supplier','bill','vendor','series','bankname')),
 debt uuid unique references daily_cash.obligations(id), parent uuid references daily_cash.portfolio(id),
 entry uuid unique references daily_cash.journal(id), actor uuid not null references workforce.people(id), issued date not null, due date, meta jsonb not null, stamp timestamptz default now());
alter table daily_cash.obligations drop constraint obligations_principal_check, add constraint obligations_principal_check check(principal>=0);
create unique index portfolio_identity on daily_cash.portfolio(kind,lower(trim(meta->>'name'))) where kind in ('vendor','bankname');
create unique index portfolio_once on daily_cash.portfolio(parent,due) where kind='bill';
create table daily_cash.portfolio_events(
 id uuid primary key default gen_random_uuid(), target uuid not null references daily_cash.portfolio(id), actor uuid not null references workforce.people(id),
 op text not null, dt date not null, meta jsonb not null, attachment bytea, stamp timestamptz not null default clock_timestamp());
create table daily_cash.portfolio_close(month date primary key,actor uuid not null references workforce.people(id), stamp timestamptz default now());
create table daily_cash.portfolio_alerts(person uuid primary key references workforce.people(id), ahead int not null check(ahead between 0 and 90), hour int not null check(hour between 0 and 23), cadence int not null check(cadence between 1 and 7));
alter table daily_cash.portfolio enable row level security;
alter table daily_cash.portfolio_events enable row level security;
alter table daily_cash.portfolio_close enable row level security;
alter table daily_cash.portfolio_alerts enable row level security;
revoke all on daily_cash.portfolio,daily_cash.portfolio_events,daily_cash.portfolio_close,daily_cash.portfolio_alerts from public,anon,authenticated;
create function daily_cash.portfolio_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare x daily_cash.portfolio; t date;
begin
 if tg_table_name='journal' then
 if exists(select from daily_cash.portfolio where entry=old.id) and (new.cancelled or new.amount<>old.amount or new.party is distinct from old.party or new.concept<>old.concept or new.day<>old.day) then raise exception 'Ingreso vinculado a préstamo. Revisa el acuerdo antes de modificarlo.';end if;
 return new;end if;
 select * into x from daily_cash.portfolio where debt=case when tg_op='DELETE' then old.debt else new.debt end;
 if found then
 perform 1 from daily_cash.obligations where id=x.debt for update;
 select day into t from daily_cash.journal where id=case when tg_op='DELETE' then old.entry else new.entry end;
 if t<x.issued then raise exception 'El pago es anterior a la obligación.';end if;
 if x.kind='supplier' then
 perform pg_advisory_xact_lock(7399101);
 if exists(select from daily_cash.portfolio_close where month>=date_trunc('month',t)::date) then raise exception 'Mes de proveedores cerrado.';end if;
 end if;
 if tg_op='INSERT' and (new.capital>(select remaining from daily_cash.debt_balances where id=x.debt) or (x.kind in ('supplier','bill') and new.capital=0)) then raise exception 'Revisa el capital aplicado.';end if;
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
revoke all on function daily_cash.portfolio_guard() from public,anon,authenticated;
create trigger portfolio_guard before insert or delete on daily_cash.payments for each row execute function daily_cash.portfolio_guard();
create trigger portfolio_income before update of day,amount,cancelled,party,concept on daily_cash.journal for each row execute function daily_cash.portfolio_guard();
create function public.trefil_portfolio(p jsonb default '{}') returns jsonb language plpgsql security definer set search_path='' as $$
declare u workforce.people:=workforce.require_person(); a text:=coalesce(p->>'op','read'); k text:=p->>'kind';
 today date:=(now() at time zone 'America/Bogota')::date; dt date:=coalesce((p->>'date')::date,today); due_on date:=(p->>'due')::date;
 writer boolean:=coalesce(workforce.has_permission(u,'debts_register'),false); boss boolean:=coalesce(workforce.has_permission(u,'debts_approve') or daily_cash.creator(u.id),false);
 inv boolean:=coalesce(workforce.has_permission(u,'inventory_register') and workforce.has_permission(u,'inventory_view'),false);
 x daily_cash.portfolio; d uuid; pid uuid; rid uuid; price numeric; qty numeric; val bigint; party text:=trim(p->>'name'); doc text:=trim(p->>'ref');
 meta jsonb:=p-'data'-'cash'-'op'; raw bytea; it inventory_hub.catalog_items; lot jsonb; j daily_cash.journal; res jsonb; cutoff date;
begin
 if workforce.has_permission(u,'debts_view') is not true then raise exception 'Se requiere consulta de Deudas.';end if;
 if dt is null or dt not between '1900-01-01' and today+36500 then raise exception 'Fecha inválida.';end if;
 if a='catalog' and inv then return (select coalesce(jsonb_agg(jsonb_build_object('item',i.id,'warehouse',w.id,'label',concat(i.inventory_type,' · ',i.reference,' / ',i.presentation_unit,' · ',w.name))),'[]') from inventory_hub.catalog_items i join inventory_hub.catalog_item_warehouses z on i.id=z.item_id join inventory_hub.catalog_warehouses w on z.warehouse_id=w.id where i.active and w.active and i.inventory_type in ('materia_prima','maquinaria_activos','insumos_fabricacion'));end if;
 if a='file' then
 select attachment into raw from daily_cash.portfolio_events where id=(p->>'id')::uuid;
 if raw is null then raise exception 'Archivo no disponible.';end if;
 return to_jsonb(encode(raw,'base64'));end if;
 if a='alerts' then
 insert into daily_cash.portfolio_alerts values(u.id,(p->>'ahead')::int,(p->>'hour')::int,(p->>'cadence')::int)
 on conflict(person) do update set ahead=excluded.ahead,hour=excluded.hour,cadence=excluded.cadence;
 elsif a<>'read' then
 if not writer then raise exception 'Se requiere permiso de registro de Deudas.';end if;
 if a in ('close','offset') or k in ('supplier','vendor') then perform pg_advisory_xact_lock(7399101);end if;
 select max(month) into cutoff from daily_cash.portfolio_close;
 if a='close' then
 if not boss or dt<>date_trunc('month',dt)::date or dt+interval '1 month'>today+1 or (cutoff is not null and dt<>cutoff+interval '1 month') then raise exception 'Solo un responsable puede cerrar meses terminados en orden.';end if;
 insert into daily_cash.portfolio_close(month,actor) values(dt,u.id);
 elsif a in ('doc','revise','move','offset','stop') then
 select * into x from daily_cash.portfolio where id=(p->>'id')::uuid for update;
 if not found or (x.actor<>u.id and not boss) then raise exception 'Se requiere autorización sobre el registro.';end if;
 if a='doc' then
 if lower(coalesce(p->>'filename','')) !~ '\.(pdf|xlsx|xls|png|jpe?g)$' then raise exception 'Formato inválido.';end if;
 raw:=decode(p->>'data','base64');
 if raw is null or octet_length(raw) not between 5 and 8000000 or not(encode(substring(raw from 1 for 5),'hex') like any(array['255044462d','ffd8ff%','89504e470d','504b0304%','d0cf11e0%'])) then raise exception 'Usa PDF, JPG, PNG o Excel hasta 8 MB.';end if;
 elsif a='offset' then
 if x.kind<>'supplier' or dt<x.issued or dt>today or dt<cutoff+interval '1 month' or coalesce(length(doc),0)<2 then raise exception 'Verifica mes abierto, fecha y referencia.';end if;
 perform 1 from daily_cash.obligations where id=x.debt for update;
 val:=(p->>'amount')::bigint;
 if val is null or val<1 or val>(select remaining from daily_cash.debt_balances where id=x.debt) or exists(select from daily_cash.portfolio_events where target=x.id and op=a and portfolio_events.meta->>'ref'=doc) then raise exception 'Revisa saldo y referencia del cruce.';end if;
 update daily_cash.obligations set principal=principal-val where id=x.debt;
 elsif a='revise' then
 if x.kind not in ('investor','bank') or dt<x.issued or dt>today or coalesce((p->>'rate')::numeric,-1) not between 0 and 100 or coalesce((p->>'term')::int,0) not between 1 and 600 or length(trim(coalesce(p->>'reason','')))<2 or exists(select from daily_cash.portfolio_events where target=x.id and op='revise' and (p->>'date')::date<portfolio_events.dt) then raise exception 'Verifica fecha y condiciones.';end if;
 elsif a='stop' then
 if x.kind<>'series' or dt<today then raise exception 'Revisa la fecha final.';end if;
 elsif due_on is null or due_on<today or not isfinite(due_on) then raise exception 'Verifica la fecha.';end if;
 insert into daily_cash.portfolio_events(target,actor,op,dt,meta,attachment) values(x.id,u.id,a,dt,meta,raw);
 elsif a='create' then
 if k is null or k not in ('bank','supplier','vendor','investor','series','bill','bankname') then raise exception 'Tipo inválido.';end if;
 if k in ('supplier','vendor') and dt<cutoff+interval '1 month' then raise exception 'Mes de proveedores cerrado.';end if;
 if k not in ('supplier','bill','investor') and coalesce(length(party),0) not between 2 and 120 then raise exception 'Indica un nombre.';end if;
 if k in ('supplier','bill') then
 pid:=(p->>'parent')::uuid;
 select * into x from daily_cash.portfolio where id=pid and kind=case when k='supplier' then 'vendor' else 'series' end for update;
 if not found then raise exception 'Origen no disponible.';end if;party:=x.meta->>'name';
 end if;
 if k='vendor' and dt>today then raise exception 'Verifica la fecha de apertura.';end if;
 if k='vendor' and coalesce((p->>'opening')::bigint,0)>0 then val:=(p->>'opening')::bigint;doc:='Saldo inicial '||dt;due_on:=coalesce(due_on,dt);end if;
 if k='series' then
 if due_on is null or due_on<'1900-01-01' or due_on>today+36500 or coalesce((p->>'step')::int,-1) not in (0,1,2,3,6,12) or coalesce((p->>'amount')::bigint,1)<1 then raise exception 'Revisa frecuencia e importe.';end if;
 elsif k='bill' then
 if due_on is null or due_on<x.due then raise exception 'Revisa vencimiento.';end if;
 val:=coalesce((x.meta->>'amount')::bigint,(p->>'amount')::bigint);doc:=left(party,65)||' '||due_on||' '||left(pid::text,8);dt:=least(due_on,today);
 elsif k='supplier' then
 qty:=(p->>'qty')::numeric;price:=(p->>'price')::numeric;
 if dt>today or qty is null or price is null or qty<=0 or price<=0 or scale(qty)>3 or scale(price)>2 then raise exception 'Revisa la compra.';end if;
 val:=round(qty*price);
 if p->>'item' is not null then
 if not inv then raise exception 'Falta permiso de Inventarios.';end if;
 select * into it from inventory_hub.catalog_items where id=(p->>'item')::uuid and active and inventory_type in ('materia_prima','insumos_fabricacion','maquinaria_activos');
 if not found then raise exception 'Artículo no disponible.';end if;
 lot:=inventory_hub.catalog_create_lot(it.id,(p->>'warehouse')::uuid,'purchase',doc,price,qty,dt,left(concat(party,' · ',p->>'description'),500));
 meta:=meta||jsonb_build_object('product',it.reference,'unit',it.presentation_unit,'lot',lot->>'serial','destination',it.inventory_type);
 end if;
 elsif k in ('bank','investor') then
 if dt>today or due_on is null or due_on<=dt or coalesce((p->>'rate')::numeric,-1) not between 0 and 100 or coalesce((p->>'term')::int,0) not between 1 and 600 then raise exception 'Revisa el primer pago, tasa y plazo.';end if;
 if k='investor' then
 if exists(select from daily_cash.portfolio where entry=(p->'cash'->>'id')::uuid and actor=u.id) then return public.trefil_daily_cash(dt,'read','{}');end if;
 if coalesce(length(trim(p->>'identity')),0)=0 or p->>'signed' is null or (p->'cash') is null then raise exception 'Registra el ingreso desde Caja.';end if;
 res:=public.trefil_daily_cash(dt,'move',p->'cash');
 select * into strict j from daily_cash.journal where id=(p->'cash'->>'id')::uuid;
 if j.amount<=0 or j.cancelled or not exists(select from daily_cash.concepts where id=j.concept and link='none') then raise exception 'Elige un ingreso sin otro vínculo.';end if;
 party:=j.party;val:=j.amount;rid:=j.id;
 else val:=(p->>'amount')::bigint;end if;
 end if;
 if k in ('bank','supplier','investor','bill') or val is not null then
 if val is null or val not between 1 and 9999999999999 or coalesce(length(doc),0) not between 1 and 100 then raise exception 'Revisa importe y documento.';end if;
 perform pg_advisory_xact_lock(hashtextextended(lower(party||doc),0));
 if exists(select from daily_cash.obligations where lower(creditor)=lower(party) and lower(document)=lower(doc)) then raise exception 'Ya existe el documento para este acreedor.';end if;
 insert into daily_cash.obligations(creditor,document,principal,due,owner_id) values(party,doc,val,due_on,u.id) returning id into d;
 meta:=meta||jsonb_build_object('amount',val,'name',party,'ref',doc);
 end if;
 insert into daily_cash.portfolio(kind,debt,parent,entry,actor,issued,due,meta) values(k,d,pid,rid,u.id,dt,due_on,meta);
 if k='investor' then return res;end if;
 else raise exception 'Acción inválida.';end if;
 end if;

 if a<>'read' then return jsonb_build_object('saved',true,'debt',d);end if;
 return public.trefil_obligations(null)||jsonb_build_object('boss',boss,'records',coalesce((select jsonb_agg(to_jsonb(q)||jsonb_build_object('editable',q.actor=u.id or boss) order by q.stamp) from daily_cash.portfolio q),'[]'),
 'events',coalesce((select jsonb_agg(jsonb_build_object('id',q.id,'target',q.target,'op',q.op,'date',q.dt,'meta',q.meta) order by q.stamp) from daily_cash.portfolio_events q),'[]'),
 'closed',cutoff,'prefs',(select to_jsonb(q) from daily_cash.portfolio_alerts q where q.person=u.id),
 'payroll',coalesce((select jsonb_agg(to_jsonb(z)) from (
 select r.id,coalesce(r.sheet_pay_date,r.ends_on) as due,h.dest, sum(case when h.dest='employee' then l.net_pay else l.fund_deductions end-coalesce((select sum(m.amount) from private.payroll_payments m where m.line_id=l.id and m.destination=h.dest and m.paid_on<=today and private.payroll_payment_status(m.cash_transaction_id)='posted'),0)) as amount
 from private.payroll_periods r join private.payroll_lines l on l.period_id=r.id cross join (values ('employee'),('fund')) h(dest)
 where r.approved_at is not null and private.payroll_has_permission(r.organization_id,'payroll.read') group by 1,2,3) z where z.amount>0),'[]'));
end $$;
revoke all on function public.trefil_portfolio(jsonb) from public,anon;
grant execute on function public.trefil_portfolio(jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.trefil_inbox(p_seen text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u workforce.people:=workforce.require_person(); today date:=(now() at time zone 'America/Bogota')::date;
 can_cash boolean:=coalesce(workforce.has_permission(u,'cash_view'),false);boss boolean:=daily_cash.creator(u.id); notices jsonb;
 ahead int; muted_types text[];
begin
 select days,muted into ahead,muted_types from daily_cash.debt_preferences where person=u.id;
 ahead:=coalesce(ahead,5); muted_types:=coalesce(muted_types,'{}');
 with events(key,title,day,done,route,stamp) as (
 select 'leave:'||n.id||':'||n.status||':'||x.label||':'||x.dt||':'||jsonb_array_length(n.credits),
 'Nómina · '||x.label||' · '||e.full_name,x.dt,false,'#nomina/permisos',n.decided_at
 from private.payroll_events n join private.payroll_employees e on e.id=n.employee_id
 cross join lateral (values
 ('Permiso por aprobar',n.start_on,n.status='pending'),
 ('Permiso de hoy',n.start_on,n.status='approved' and n.start_on=today),
 (case when n.deadline<today then 'Reposición vencida' else 'Tiempo por reponer' end,coalesce(n.deadline,today),n.status='approved' and n.leave_mode='recover' and n.start_on<=today and n.leave_minutes>(select coalesce(sum((c->>'minutes')::int),0) from jsonb_array_elements(n.credits)c)),
 ('Descuento pendiente',n.apply_on,n.status='approved' and n.leave_mode='unpaid' and not exists(select from private.payroll_periods p join private.payroll_lines l on l.period_id=p.id where l.employee_id=n.employee_id and p.approved_at is not null and n.apply_on between p.starts_on and p.ends_on))
 ) x(label,dt,visible)
 where n.leave_mode is not null and x.visible and private.payroll_has_permission(n.organization_id,'payroll.read') and (n.created_by=auth.uid() or private.payroll_has_permission(n.organization_id,'payroll.decide'))
 union all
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
 select 'due:'||kind||':'||o.id||':'||ord||':'||coalesce(due::text,'-')||':'||remaining,
 case kind when 'unscheduled' then 'Por programar' when 'late' then 'Pago vencido' when 'today' then 'Pago de hoy' else 'Próximo pago' end
 ||' · '||creditor||' · '||document||' · Cuota '||ord||' · $'||remaining,coalesce(due,today),false,'#deudas/'||o.id,null
 from daily_cash.agenda_terms o cross join lateral (select case when due is null then 'unscheduled' when due<today then 'late' when due=today then 'today' else 'next' end kind) c
 where not exists(select 1 from daily_cash.portfolio pf where pf.debt=o.id) and remaining>0 and (due is null or due<=today+ahead) and not(kind=any(muted_types))
 and workforce.has_permission(u,'debts_view') and (o.owner_id=u.id or workforce.has_permission(u,'debts_approve'))
 union all
 select 'paid:'||p.entry,'Pago en Caja · '||o.creditor||' · '||o.document||' · $'||abs(j.amount),j.day,true,'#deudas/'||o.id,j.created_at
 from daily_cash.payments p join daily_cash.journal j on j.id=p.entry join daily_cash.obligations o on o.id=p.debt
 where not j.cancelled and not('paid'=any(muted_types)) and workforce.has_permission(u,'debts_view') and (o.owner_id=u.id or j.actor=u.id)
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
 return jsonb_build_object('today',today,'items',notices,'preferences',case when workforce.has_permission(u,'debts_view') then jsonb_build_object('days',ahead,'muted',muted_types) end);
end $function$
;