-- The private schema owns the workflow. Source rows remain intact. Only
-- authenticated, non-delegated sessions can use the invoker RPC below.
create schema commerce;
revoke all on schema commerce from public,anon,authenticated;
grant usage on schema commerce to authenticated;

create table commerce.customers (
 id uuid primary key default gen_random_uuid(), name text not null,
 identity_no text not null, phone text, actor uuid not null, created timestamptz default now()
);
create unique index commerce_document on commerce.customers(regexp_replace(upper(identity_no),'[^A-Z0-9]','','g'));
create table commerce.orders (
 id uuid primary key default gen_random_uuid(), seq bigint generated always as identity unique,
 customer text not null, customer_name text not null, lines jsonb not null,
 stage text not null check(stage in ('quote','order','reserved','dispatched','invoiced','cancelled')),
 total numeric(18,2) not null check(total>0), note text not null, actor uuid not null,
 created timestamptz not null default now(), changed timestamptz not null default now(),
 invoice text, warehouse text, stock jsonb
);
create unique index commerce_invoice on commerce.orders(upper(invoice)) where invoice is not null;
create table commerce.events (
 request uuid primary key, actor uuid not null, action text not null, payload jsonb not null,
 result jsonb not null, at_time timestamptz not null default now()
);
-- An old invoice can be linked only by a reviewer. A documented balance
-- is distinct from a confirmed opening balance, even when both are zero.
create table commerce.receivables (
 id text primary key, customer text not null, number text not null, issued date not null,
 opening numeric(18,2) not null check(opening>=0), as_of date not null, proof text not null, actor uuid not null
);
create table commerce.applications (
 request uuid primary key, bill text not null references commerce.receivables(id),
 receipt uuid not null references public.financial_transactions(id), amount numeric(18,2) not null check(amount>0),
 actor uuid not null, applied timestamptz not null default now(), unique(bill,receipt)
);
alter table commerce.customers enable row level security;
alter table commerce.orders enable row level security;
alter table commerce.events enable row level security;
alter table commerce.receivables enable row level security;
alter table commerce.applications enable row level security;
create view commerce.batch as select * from alegra.import_batches where status='completed' order by completed_at desc,id desc limit 1;
create view commerce.people as
 select 'a:'||a.source_key as key,a.full_name as name,a.identification as doc,coalesce(nullif(a.mobile,''),a.phone) phone,a.email,a.municipality city,a.price_list tariff,
 a.status, 'Alegra' origin,a.address,a.payment_term::text terms,null::text source_detail from alegra.contacts a join commerce.batch b on b.id=a.batch_id
 union all
 select 's:'||md5(jsonb_build_array(source_document,sheet,source_row)::text),btrim(given_names||' '||surnames),
 document_number,phone,null,null,null,source_status,'OneDrive',address,null,sheet||' · fila '||source_row from plant_ops.sharepoint_sales_contacts
 union all select 't:'||id,name,identity_no,phone,null,null,null,'Activo','Trefil OS',null,null,null from commerce.customers;
create view commerce.products as
 select 'a:'||p.source_code as key,p.source_code as code,p.name,p.unit,
 case when p.prices->>'General' ~ '^[0-9]+([.][0-9]+)?$' then nullif((p.prices->>'General')::numeric,0) end price,
 'Lista de Alegra · importada '||(p.imported_at at time zone 'America/Bogota')::date as evidence,
 l.code physical,l.factor,'Alegra' origin from alegra.products p join commerce.batch b on b.id=p.batch_id
 left join inventory_hub.links l on l.source='alegra' and l.external_id=p.source_code
 union all
 select 'i:'||i.code,i.code,i.name,i.base_unit,d.price,d.evidence,i.code,1,'Inventario central'
 from inventory_hub.items i left join lateral (
   select nullif(r.sale_general_cop::numeric,0) price,'Lista general · '||coalesce(nullif(r.commercial_date,''),b.period_label) evidence
   from inventory_hub.document_rows r join inventory_hub.document_batches b on b.id=r.batch_id
   where r.documented_code=i.code and r.sale_general_cop::numeric>0
   order by b.cutoff_date desc nulls last,b.created_at desc,r.id limit 1
 ) d on true;
create view commerce.posted as
 select t.id,t.organization_id,t.location_id,t.reference,t.occurred_on,t.party,t.support_id,sum(e.debit) amount
 from public.financial_transactions t join public.transaction_entries e on e.transaction_id=t.id
 join public.accounts a on a.id=e.account_id and a.kind in ('bank','cash','wallet')
 where t.kind='income' and t.status='posted' and t.reversal_of is null and e.debit>0
 and not exists(select 1 from public.financial_transactions r where r.reversal_of=t.id and r.status='posted')
 group by t.id;
create view commerce.balances as
 select b.*,b.opening-coalesce((select sum(a.amount) from commerce.applications a
 join commerce.posted p on p.id=a.receipt where a.bill=b.id),0) as remaining
 from commerce.receivables b;
revoke all on all tables in schema commerce from public,anon,authenticated;
revoke all on all sequences in schema commerce from public,anon,authenticated;

create function commerce.run(op text, arg jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u workforce.people:=workforce.require_person();
 ag boolean:=coalesce(workforce.has_permission(u,'alegra_read'),false);
 inv boolean:=coalesce(workforce.has_permission(u,'inventory_view'),false);
 sp boolean:=coalesce(jornada.ready(u.id),false);
 edit boolean:=coalesce(workforce.has_permission(u,'sales_register'),false);
 approve boolean:=coalesce(workforce.has_permission(u,'sales_approve'),false);
 stock_write boolean:=inv and coalesce(workforce.has_permission(u,'inventory_register'),false);
 cash boolean:=coalesce(workforce.has_permission(u,'cash_view'),false) and coalesce(workforce.has_permission(u,'cash_register'),false);
 today date:=(now() at time zone 'America/Bogota')::date;
 person commerce.people%rowtype; prod commerce.products%rowtype; ord commerce.orders%rowtype;
 rec commerce.receivables%rowtype; old commerce.events%rowtype; bill alegra.invoices%rowtype;
 payment commerce.posted%rowtype; bal inventory_hub.balances%rowtype;
 item jsonb; lines jsonb:='[]'; result jsonb; req uuid; qty numeric; price numeric; amt numeric:=0; used numeric;
 k text:=arg->>'customer'; proof text:=btrim(coalesce(arg->>'proof','')); next_stage text;
 term text:=left(lower(btrim(coalesce(arg->>'q',''))),150); pos integer:=greatest(0,coalesce((arg->>'offset')::integer,0));
 wh text; ref text; cutoff date;
begin
 if nullif(auth.jwt()->>'client_id','') is not null or workforce.has_permission(u,'sales_view') is not true then
   raise exception 'Se requiere una sesión personal con acceso a Ventas.' using errcode='42501';
 end if;
 -- The existing API gateway checks the shift, including its admin exception.
 -- The OneDrive contact directory retains its stricter individual shift rule.
 if not sp and not (coalesce(workforce.has_permission(u,'people_manage'),false) or coalesce(workforce.has_permission(u,'roles_manage'),false) or coalesce(workforce.has_permission(u,'access_manage'),false)) then
   raise exception 'Abre Mi jornada y confirma el plan.' using errcode='42501';
 end if;
 if op='desk' then
  return jsonb_build_object(
   'rights',jsonb_build_object('alegra',ag,'inventory',inv,'drive',sp,'write',edit,'approve',approve,'stock',stock_write,'cash',cash,'map',ag and inv and workforce.has_permission(u,'inventory_approve')),
   'cut',(select invoice_date_max from commerce.batch),
   'invoices',case when ag then (select count(*) from alegra.invoices i join commerce.batch b on b.id=i.batch_id) end,
   'open',case when ag then (select count(*) from alegra.invoices i join commerce.batch b on b.id=i.batch_id where i.balance>0 and not exists(select from commerce.receivables r where r.id='a:'||i.external_id)) end,
   'customers',coalesce((select jsonb_agg(to_jsonb(p) order by p.name,p.key) from commerce.people p where p.origin='Trefil OS' or (ag and p.origin='Alegra') or (sp and p.origin='OneDrive')),'[]'::jsonb),
   'products',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object(
     'physical',case when inv then p.physical end,'factor',case when inv then p.factor end,
     'stock',case when inv then (select jsonb_agg(jsonb_build_object('warehouse',b.warehouse,'physical',b.physical,'reserved',b.reserved,'revision',b.revision,
       'unit',(select i.base_unit from inventory_hub.items i where i.code=b.code),'date',(select max(m.at_time at time zone 'America/Bogota')::date from inventory_hub.movements m where m.kind='conteo' and m.code=b.code and m.warehouse=b.warehouse))) from inventory_hub.balances b where b.code=p.physical) end
   ) order by p.name,p.key) from commerce.products p where (ag and p.origin='Alegra') or (inv and p.origin='Inventario central')),'[]'::jsonb),
   'prices',coalesce(plant_ops.prices(),'[]'::jsonb),
   'orders',coalesce((select jsonb_agg((to_jsonb(o)-'actor'-'stock') order by o.changed desc) from commerce.orders o
      where (ag or o.customer not like 'a:%') and (sp or o.customer not like 's:%')
      and not exists(select from jsonb_array_elements(o.lines) e where (not inv and e->>'key' like 'i:%') or (not ag and e->>'key' like 'a:%'))),'[]'::jsonb),
   'bills',coalesce((select jsonb_agg(((to_jsonb(r)-'actor'-'proof') || case when cash then jsonb_build_object('proof',r.proof,'applications',coalesce((
         select jsonb_agg(jsonb_build_object('ref',t.reference,'date',t.occurred_on,'amount',a.amount,'active',p.id is not null) order by a.applied)
         from commerce.applications a join public.financial_transactions t on t.id=a.receipt left join commerce.posted p on p.id=t.id
         where a.bill=r.id and private.has_access(t.organization_id,t.location_id)
       ),'[]'::jsonb)) else '{}'::jsonb end) order by r.issued desc) from commerce.balances r
      where (ag or (r.id not like 'a:%' and r.customer not like 'a:%')) and (sp or r.customer not like 's:%')),'[]'::jsonb),
   'receipts',case when cash then coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'ref',p.reference,'date',p.occurred_on,'party',p.party,'amount',p.amount-coalesce((select sum(a.amount) from commerce.applications a where a.receipt=p.id),0))) from commerce.posted p where p.support_id is not null and private.has_access(p.organization_id,p.location_id)),'[]'::jsonb) end
  );
 end if;
 if op='history' then
  if not ag then raise exception 'Sin acceso a las facturas de Alegra.' using errcode='42501'; end if;
  return (with f as (
   select i.external_id as id,i.number,i.customer,i.issued_on,i.due_on,i.status,i.total,i.balance,
     (r.id is not null) linked,case when sp or r.customer not like 's:%' then r.customer end owner
   from alegra.invoices i join commerce.batch b on b.id=i.batch_id left join commerce.receivables r on r.id='a:'||i.external_id
   where (term='' or strpos(lower(i.customer||' '||i.number),term)>0)
    and (coalesce(arg->>'open','false')<>'true' or (i.balance>0 and r.id is null))
    and (k is null or r.customer=k or (r.id is null and exists(select from commerce.people p where p.key=k and (sp or p.origin<>'OneDrive') and lower(btrim(p.name))=lower(btrim(i.customer)))))
  ), page as (select * from f order by issued_on desc,id limit (case when k is null then 30 end) offset pos)
  select jsonb_build_object('total',(select count(*) from f),'rows',coalesce((select jsonb_agg(to_jsonb(page) order by issued_on desc,id) from page),'[]'::jsonb)));
 end if;
 req:=(arg->>'request')::uuid;
 if req is null or length(arg::text)>48000 then raise exception 'Solicitud incompleta o demasiado extensa.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(req::text,74));
 select * into old from commerce.events where request=req;
 if found then
   if old.actor<>u.id or old.action<>op or old.payload<>arg then raise exception 'La solicitud ya se utilizó.'; end if;
   return old.result;
 end if;
 if op in ('customer','create','confirm','cancel') and not edit then raise exception 'Sin permiso para registrar ventas.' using errcode='42501'; end if;
 if op in ('create','link') then
   select * into person from commerce.people p where p.key=k and (p.origin='Trefil OS' or (ag and p.origin='Alegra') or (sp and p.origin='OneDrive'));
   if not found then raise exception 'Selecciona una ficha accesible.'; end if;
 end if;
 if op='customer' then
   if length(btrim(coalesce(arg->>'name',''))) not between 2 and 200 or (length(btrim(coalesce(arg->>'doc',''))) not between 3 and 50 or length(regexp_replace(upper(arg->>'doc'),'[^A-Z0-9]','','g'))<3) then raise exception 'Revisa el nombre y el documento.'; end if;
   if exists(select from commerce.people p where regexp_replace(upper(p.doc),'[^A-Z0-9]','','g')=regexp_replace(upper(arg->>'doc'),'[^A-Z0-9]','','g') and (p.origin='Trefil OS' or (ag and p.origin='Alegra') or (sp and p.origin='OneDrive'))) then raise exception 'Ya hay una ficha con este documento. Búscala antes de continuar.'; end if;
   insert into commerce.customers(name,identity_no,phone,actor) values(btrim(arg->>'name'),btrim(arg->>'doc'),left(arg->>'phone',80),u.id) returning jsonb_build_object('customer','t:'||id) into result;
 elsif op='create' then
   if lower(coalesce(person.status,'')) in ('inactivo','inactiva') then raise exception 'La ficha está inactiva. Revisa su estado antes de vender.'; end if;
   next_stage:=arg->>'stage';
   if next_stage is null or next_stage not in ('quote','order') or jsonb_typeof(arg->'lines') is distinct from 'array' or jsonb_array_length(arg->'lines') not between 1 and 60 or arg->>'verified' is distinct from 'true' then raise exception 'Confirma el cliente, los productos, sus unidades y los precios.'; end if;
   for item in select value from jsonb_array_elements(arg->'lines') loop
     select * into prod from commerce.products p where p.key=item->>'key' and ((ag and p.origin='Alegra') or (inv and p.origin='Inventario central'));
     if not found then raise exception 'Referencia no disponible.'; end if;
     qty:=(item->>'qty')::numeric;price:=(item->>'price')::numeric;
     if qty is null or price is null or not(qty>0 and qty<=100000000 and qty=round(qty,4) and price>0 and price<=100000000000 and price=round(price,2)) or round(qty*price,2)<=0 or nullif(btrim(prod.unit),'') is null then raise exception 'Revisa cantidades, unidades y precios positivos.'; end if;
     if lower(prod.unit) like 'rollo%' and trunc(qty)<>qty then raise exception 'Para cortes parciales selecciona la referencia por metro.'; end if;
     if exists(select from jsonb_array_elements(lines) e where e->>'key'=prod.key) then raise exception 'Agrupa las cantidades de la misma referencia.'; end if;
     lines:=lines||jsonb_build_array(jsonb_build_object('key',prod.key,'code',prod.code,'name',prod.name,'unit',prod.unit,'qty',qty,'price',price,'total',round(qty*price,2)));
     amt:=amt+round(qty*price,2);
   end loop;
   insert into commerce.orders(customer,customer_name,lines,stage,total,note,actor) values(k,person.name,lines,next_stage,amt,left(coalesce(arg->>'note',''),500),u.id) returning * into ord;
   result:=jsonb_build_object('id',ord.id,'seq',ord.seq);
 elsif op='map' then
   if not ag or not inv or workforce.has_permission(u,'inventory_approve') is not true or arg->>'verified' is distinct from 'true' or length(proof) not between 8 and 400 then raise exception 'Valida la equivalencia con autorización de Inventario.'; end if;
   select * into strict prod from commerce.products p where p.key='i:'||(arg->>'code');
   if not exists(select from commerce.products p where p.key=arg->>'key' and p.origin='Alegra') then raise exception 'Referencia no disponible.'; end if;
   perform inventory_hub.verify_link('alegra',substr(arg->>'key',3),prod.code,prod.name,prod.unit,(arg->>'factor')::numeric);
   result:=jsonb_build_object('code',prod.code);
 elsif op='link' then
   if not approve or not ag or not cash then raise exception 'Se requiere aprobación de Ventas y registro de Caja.' using errcode='42501'; end if;
   select i.* into strict bill from alegra.invoices i join lateral (select id bid from commerce.batch) b on i.batch_id=b.bid where i.external_id=arg->>'bill' for update of i;
   amt:=(arg->>'balance')::numeric;cutoff:=(arg->>'date')::date;
   if exists(select from commerce.orders where invoice=upper(btrim(bill.number))) then raise exception 'Esa factura ya está registrada en un pedido. Revisa su cartera.'; end if;
   if bill.status in ('Anulada','Borrador') or length(proof) not between 8 and 400 or amt is null or amt<0 or amt>bill.total or round(amt,2)<>amt or cutoff is null or cutoff<greatest(bill.issued_on,(select invoice_date_max from commerce.batch)) or cutoff>today or arg->>'verified' is distinct from 'true' then raise exception 'Confirma identidad, soporte, fecha de corte y saldo conciliado.'; end if;
   insert into commerce.receivables values('a:'||bill.external_id,k,bill.number,bill.issued_on,amt,cutoff,proof,u.id);
   result:=jsonb_build_object('customer',k);
 elsif op='apply' then
   if not cash then raise exception 'Sin permiso de Caja.' using errcode='42501'; end if;
   select * into strict rec from commerce.receivables where id=arg->>'bill' for update;
   if (not ag and (rec.id like 'a:%' or rec.customer like 'a:%')) or (not sp and rec.customer like 's:%') then raise exception 'Factura restringida.'; end if;
   perform 1 from public.financial_transactions where id=(arg->>'receipt')::uuid for update;
   select * into payment from commerce.posted p where p.id=(arg->>'receipt')::uuid and p.support_id is not null and private.has_access(p.organization_id,p.location_id);
   if not found or payment.occurred_on<rec.as_of or (rec.id like 'a:%' and payment.occurred_on=rec.as_of) or arg->>'verified' is distinct from 'true' then raise exception 'Verifica el ingreso contabilizado, su soporte, el titular y la fecha posterior al corte de apertura.'; end if;
   amt:=(arg->>'amount')::numeric;
   select coalesce(sum(a.amount),0) into used from commerce.applications a where a.receipt=payment.id;
   if amt is null or amt<=0 or round(amt,2)<>amt or amt+used>payment.amount or amt>(select remaining from commerce.balances where id=rec.id) or exists(select from commerce.applications a join commerce.receivables b on b.id=a.bill where a.receipt=payment.id and b.customer<>rec.customer) then raise exception 'El importe supera lo disponible o el ingreso pertenece a otro cliente.'; end if;
   insert into commerce.applications(request,bill,receipt,amount,actor) values(req,rec.id,payment.id,amt,u.id);
   result:=jsonb_build_object('customer',rec.customer);
 else
   select * into ord from commerce.orders where id=(arg->>'id')::uuid for update;
   if not found or (not ag and ord.customer like 'a:%') or (not sp and ord.customer like 's:%') or exists(select from jsonb_array_elements(ord.lines) e where (not inv and e->>'key' like 'i:%') or (not ag and e->>'key' like 'a:%')) then raise exception 'Pedido no disponible.'; end if;
   if op='confirm' and ord.stage='quote' then next_stage:='order';
   elsif op='cancel' and ord.stage in ('quote','order') then next_stage:='cancelled';
   elsif (op='reserve' and ord.stage='order') or (op in ('ship','release') and ord.stage='reserved') then
     if not stock_write or length(proof) not between 8 and 400 or arg->>'verified' is distinct from 'true' then raise exception 'Bodega debe verificar el material y la ubicación con permiso de registro.'; end if;
     wh:=case when op='reserve' then upper(btrim(arg->>'warehouse')) else ord.warehouse end;
     if op='reserve' then
       ord.stock:='[]';
       for item in select value from jsonb_array_elements(ord.lines) loop
         select * into strict prod from commerce.products where key=item->>'key';
         if prod.physical is null or prod.factor is null or coalesce(prod.unit,'') is distinct from item->>'unit' then raise exception 'Valida la equivalencia y la unidad en Inventario central antes de reservar.'; end if;
         ord.stock:=ord.stock||jsonb_build_array(jsonb_build_object('code',prod.physical,'qty',(item->>'qty')::numeric*prod.factor));
       end loop;
     end if;
     for ref,qty in select e->>'code',sum((e->>'qty')::numeric) from jsonb_array_elements(ord.stock) e group by 1 order by 1 loop
       select * into bal from inventory_hub.balances b where b.code=ref and b.warehouse=wh for update;
       if lower((select base_unit from inventory_hub.items where code=ref)) like 'rollo%' and trunc(qty)<>qty then raise exception 'La reserva requiere rollos completos. Verifica la presentación.'; end if;
       if bal.code is null then raise exception 'Falta el conteo de esta referencia en la bodega elegida.'; end if;
       if op='reserve' and (arg->'revisions'->>ref)::bigint is distinct from bal.revision then raise exception 'La existencia cambió. Actualiza y revisa la bodega.'; end if;
       perform inventory_hub.record(ref,wh,case op when 'reserve' then 'reserva' when 'ship' then 'despacho' else 'liberacion' end,qty,'VENTA-'||ord.id||'-'||coalesce((ord.stock->0->>'cycle'),req::text),bal.revision,gen_random_uuid());
     end loop;
     if op='reserve' then ord.stock:=jsonb_set(ord.stock,'{0,cycle}',to_jsonb(req::text)); end if;
     ord.warehouse:=wh;next_stage:=case op when 'reserve' then 'reserved' when 'ship' then 'dispatched' else 'order' end;
   elsif op='invoice' and ord.stage='dispatched' and approve then
     ref:=upper(btrim(arg->>'number'));cutoff:=(arg->>'date')::date;
     if arg->>'verified' is distinct from 'true' or coalesce(length(ref),0) not between 1 and 80 or length(proof) not between 8 and 400 or cutoff is null or cutoff<(ord.created at time zone 'America/Bogota')::date or cutoff>today or exists(select from alegra.invoices i where upper(btrim(i.number))=ref) then raise exception 'Revisa el número único, la fecha y el soporte de la factura emitida.'; end if;
     insert into commerce.receivables values('t:'||ord.id,ord.customer,ref,cutoff,ord.total,cutoff,proof,u.id);
     ord.invoice:=ref;next_stage:='invoiced';
   else raise exception 'Esta acción no corresponde al estado o a tus permisos. Actualiza la ficha.'; end if;
   update commerce.orders o set stage=next_stage,warehouse=ord.warehouse,stock=ord.stock,invoice=ord.invoice,changed=now() where o.id=ord.id;
   result:=jsonb_build_object('id',ord.id,'seq',ord.seq);
 end if;
 insert into commerce.events(request,actor,action,payload,result) values(req,u.id,op,arg,result);
 return result;
end $$;
create function public.commercial_workspace(p_action text,p_data jsonb default '{}') returns jsonb
 language sql security invoker set search_path='' as $$ select commerce.run(p_action,p_data) $$;
revoke all on function commerce.run(text,jsonb),public.commercial_workspace(text,jsonb) from public,anon,authenticated;
grant execute on function commerce.run(text,jsonb),public.commercial_workspace(text,jsonb) to authenticated;
notify pgrst,'reload schema';
