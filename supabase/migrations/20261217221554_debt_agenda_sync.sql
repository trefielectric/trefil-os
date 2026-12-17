-- Each obligation has a single schedule. Cash remains the only payment ledger.
alter table daily_cash.obligations alter column due drop not null;
alter table daily_cash.obligations add column schedule_revision integer not null default 0;
create table daily_cash.debt_plans(
 debt uuid not null references daily_cash.obligations(id), revision integer not null,
 actor uuid not null references workforce.people(id), created_at timestamptz not null default now(),
 action text not null, terms jsonb not null, primary key(debt,revision)
);
create table daily_cash.debt_preferences(
 person uuid primary key references workforce.people(id), days integer not null check(days between 1 and 90),
 muted text[] not null default '{}'
);
alter table daily_cash.debt_plans enable row level security;
alter table daily_cash.debt_preferences enable row level security;
revoke all on daily_cash.debt_plans,daily_cash.debt_preferences from public,anon,authenticated;

create view daily_cash.agenda_terms with (security_invoker=true) as
select o.id, o.creditor, o.document, o.owner_id, t.ord, (t.term->>'due')::date due,
 (t.term->>'amount')::bigint amount,
 greatest(0,least((t.term->>'amount')::bigint,
 sum((t.term->>'amount')::bigint) over(partition by o.id order by t.ord) - (o.principal-o.remaining))) remaining
from daily_cash.debt_balances o join daily_cash.obligations b on b.id=o.id
left join daily_cash.debt_plans p on p.debt=o.id and p.revision=b.schedule_revision
cross join lateral jsonb_array_elements(coalesce(p.terms,jsonb_build_array(jsonb_build_object('due',o.due,'amount',o.principal)))) with ordinality t(term,ord);
revoke all on daily_cash.agenda_terms from public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.trefil_obligations(p_new jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u workforce.people:=workforce.require_person(); can_write boolean:=coalesce(workforce.has_permission(u,'debts_register'),false);
 d daily_cash.obligations; bal bigint; dt date; n int; plan jsonb; act text:=p_new->>'action'; k int;
 today date:=(now() at time zone 'America/Bogota')::date;
begin
 if workforce.has_permission(u,'debts_view') is not true then raise exception 'Se requiere consulta de Deudas.';end if;
 if act='preferences' then
  insert into daily_cash.debt_preferences(person,days,muted) values(u.id,(p_new->>'days')::int,
    array(select distinct v from jsonb_array_elements_text(p_new->'muted') v where v in ('next','today','late','paid','unscheduled')))
    on conflict(person) do update set days=excluded.days,muted=excluded.muted;
  return jsonb_build_object('saved',true);
 elsif act in ('schedule','move','renew') then
  select * into d from daily_cash.obligations where id=(p_new->>'id')::uuid for update;
  if not found or not can_write or (d.owner_id<>u.id and workforce.has_permission(u,'debts_approve') is not true)
    then raise exception 'Sin autorización para modificar la programación.'; end if;
  select remaining into bal from daily_cash.debt_balances where id=d.id;
  if bal<=0 or bal is distinct from (p_new->>'remaining')::bigint or d.schedule_revision is distinct from (p_new->>'revision')::integer
    then raise exception 'El saldo o el plan cambió. Actualiza las obligaciones.'; end if;
  dt:=(p_new->>'date')::date;
  if dt is null or not isfinite(dt) or dt<today then raise exception 'Selecciona hoy o una fecha posterior en Colombia.'; end if;
  if act='renew' then
    n:=(p_new->>'months')::int;
    if d.due is null or n is null or n not between 1 and 360 or n>bal then raise exception 'Verifica la programación y el número de cuotas.';end if;
    select coalesce(jsonb_agg(jsonb_build_object('amount',amount-remaining,'due',due) order by ord),'[]')
      into plan from daily_cash.agenda_terms where id=d.id and amount>remaining;
    select plan || jsonb_agg(jsonb_build_object('amount',bal/n+case when i<bal%n then 1 else 0 end,
      'due',(dt+make_interval(months=>i))::date) order by i) into plan from generate_series(0,n-1) i;
  else
    k:=(p_new->>'ord')::int;
    if not exists(select from daily_cash.agenda_terms where id=d.id and ord=k and remaining>0 and (due is null)=(act='schedule'))
      or exists(select from daily_cash.agenda_terms where id=d.id and remaining>0 and ((ord<k and due>=dt) or (ord>k and due<=dt)))
      then raise exception 'La fecha debe respetar el orden de las cuotas pendientes.'; end if;
    select jsonb_agg(jsonb_build_object('amount',amount,'due',case when ord=k then dt else due end) order by ord)
      into plan from daily_cash.agenda_terms where id=d.id;
  end if;
  insert into daily_cash.debt_plans(debt,revision,actor,action,terms) values(d.id,d.schedule_revision+1,u.id,act,plan);
  update daily_cash.obligations set schedule_revision=d.schedule_revision+1 where id=d.id;
  update daily_cash.obligations set due=(select min(due) from daily_cash.agenda_terms where id=d.id and remaining>0) where id=d.id;
 elsif p_new is not null then
  if not can_write or coalesce(length(btrim(p_new->>'creditor')),0) not between 2 and 120 or coalesce(length(btrim(p_new->>'document')),0) not between 1 and 100 or coalesce(p_new->>'principal','') !~ '^[1-9][0-9]{0,12}$' then raise exception 'Verifica permiso, acreedor, documento y capital.';end if;
  insert into daily_cash.obligations(creditor,document,due,principal,owner_id) values(btrim(p_new->>'creditor'),btrim(p_new->>'document'),nullif(p_new->>'due','')::date,(p_new->>'principal')::bigint,u.id);
 end if;
 return jsonb_build_object('today',today,'write',can_write,'pay',can_write and workforce.has_permission(u,'cash_register') and workforce.has_permission(u,'cash_view'),
 'items',coalesce((select jsonb_agg(to_jsonb(o)||jsonb_build_object('revision',b.schedule_revision,'canPlan',can_write and (o.owner_id=u.id or workforce.has_permission(u,'debts_approve')),'terms',(select jsonb_agg(to_jsonb(t) order by t.ord) from daily_cash.agenda_terms t where t.id=o.id),'payments',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('day',j.day,'total',-j.amount)) from daily_cash.payments p join daily_cash.journal j on j.id=p.entry where p.debt=o.id),'[]')) order by o.due) from daily_cash.debt_balances o join daily_cash.obligations b on b.id=o.id),'[]'));
exception when unique_violation then raise exception 'Ya existe el documento para este acreedor.';
end $function$
;

create function daily_cash.refresh_debt_due() returns trigger language plpgsql security definer set search_path='' as $$
declare ref uuid:=case when tg_op='DELETE' then old.debt else new.debt end;
begin
 perform 1 from daily_cash.obligations where id=ref for update;
 if exists(select from daily_cash.debt_balances where id=ref and remaining<0) then raise exception 'Capital insuficiente.';end if;
 update daily_cash.obligations set due=coalesce((select min(due) from daily_cash.agenda_terms where id=ref and remaining>0),due)
 where id=ref and schedule_revision>0;
 return null;
end $$;
revoke all on function daily_cash.refresh_debt_due() from public,anon,authenticated;
create trigger refresh_debt_due after insert or delete on daily_cash.payments for each row execute function daily_cash.refresh_debt_due();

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
 where remaining>0 and (due is null or due<=today+ahead) and not(kind=any(muted_types))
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
end $function$;
