create table private.payroll_intake(
 id uuid primary key default gen_random_uuid(),org uuid not null references public.organizations,
 full_name text not null,job_title text not null,monthly numeric not null check(monthly>0),
 employee_id uuid references private.payroll_employees,unique(org,full_name));
create table private.payroll_schedule(
 id bigint generated always as identity primary key,org uuid not null,employee_id uuid not null,
 since date not null,week jsonb not null,actor uuid not null,created timestamptz default now(),
 foreign key(org,employee_id) references private.payroll_employees(organization_id,id));
alter table private.payroll_schedule enable row level security;
alter table private.payroll_intake enable row level security;
revoke all on private.payroll_schedule,private.payroll_intake from public,anon,authenticated;
-- Allow a single arrival mark while a shift is in progress.
do $$
declare k name;
begin
 select conname into strict k from pg_constraint where conrelid='private.payroll_daily'::regclass and contype='c' and pg_get_constraintdef(oid) like '%check_in%';
 execute format('alter table private.payroll_daily drop constraint %I',k);
end $$;
alter table private.payroll_daily add constraint payroll_punch_order check(
 (check_in is null and check_out is null) or (present and check_in is not null and (check_out is null or check_in<>check_out)));
create function private.payroll_planner(p_org uuid,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid; eid uuid; item private.payroll_intake; w jsonb; d date; slot jsonb;
begin
 u:=private.payroll_require(p_org,'payroll.read');
 if p_action='read' then
 return jsonb_build_object('intake',case when private.payroll_has_permission(p_org,'payroll.manage') and private.payroll_has_permission(p_org,'payroll.sensitive')
 then coalesce((select jsonb_agg(to_jsonb(i) order by full_name) from private.payroll_intake i where org=p_org),'[]') else '[]'::jsonb end,
 'plans',coalesce((select jsonb_agg(to_jsonb(s) order by since desc,id desc) from private.payroll_schedule s where org=p_org),'[]'));
 end if;
 perform private.payroll_require(p_org,'payroll.manage');
 perform private.payroll_lock(p_org);
 if p_action='complete' then
 perform private.payroll_require(p_org,'payroll.sensitive');
 select * into strict item from private.payroll_intake where org=p_org and id=(p_data->>'intake')::uuid and employee_id is null for update;
 eid:=private.payroll_input_action(p_org,'save_employee',p_data-'id'-'intake');
 update private.payroll_intake set employee_id=eid where id=item.id;
 elsif p_action='schedule' then
 eid:=(p_data->>'employee_id')::uuid;
 d:=(p_data->>'since')::date;
 w:=p_data->'week';
 if not exists(select from private.payroll_employees where organization_id=p_org and id=eid and hired_on<=d and (ended_on is null or ended_on>=d)) or not isfinite(d) or jsonb_array_length(w) is distinct from 7 then raise exception 'Verifica la vigencia y los siete días.';end if;
 if exists(select from private.payroll_daily where organization_id=p_org and employee_id=eid and work_date>=d) then raise exception 'Elige una vigencia posterior a las asistencias ya registradas.';end if;
 for slot in select jsonb_array_elements(w) loop
 if slot='null'::jsonb then continue;end if;
 if not coalesce((slot->>0)::time<(slot->>1)::time and (slot->>2)::int>=0 and (slot->>2)::int*60<extract(epoch from (slot->>1)::time-(slot->>0)::time),false) then raise exception 'Revisa la entrada, salida y descanso.';end if;
 end loop;
 insert into private.payroll_schedule(org,employee_id,since,week,actor) values(p_org,eid,d,w,u);
 else raise exception 'Acción desconocida';end if;
 return to_jsonb(eid);
end $$;
create function public.payroll_planner(p_org uuid,p_action text,p_data jsonb) returns jsonb language sql security invoker set search_path='' as $$select private.payroll_planner(p_org,p_action,p_data)$$;
revoke all on function private.payroll_planner(uuid,text,jsonb),public.payroll_planner(uuid,text,jsonb) from public,anon;
grant execute on function private.payroll_planner(uuid,text,jsonb),public.payroll_planner(uuid,text,jsonb) to authenticated;
-- Keep attendance and submitted overtime consistent under the existing organization lock.
create function private.payroll_check_shift() returns trigger language plpgsql security definer set search_path='' as $$
declare rec private.payroll_daily; slot jsonb; minutes numeric; used numeric;
begin
 if tg_table_name='payroll_daily' then
   if exists(select from private.payroll_periods p where p.organization_id=new.organization_id and p.approved_at is not null and new.work_date between p.starts_on and p.ends_on) then raise exception 'Período aprobado. No se puede cambiar la asistencia.';end if;
   if tg_op='UPDATE' and (old.check_in,old.check_out) is distinct from (new.check_in,new.check_out) and exists(select from private.payroll_events where employee_id=new.employee_id and start_on=new.work_date and kind='overtime' and status in ('pending','approved') and source_ref=old.id::text) then raise exception 'Cancela primero las extras vinculadas a esta asistencia.';end if;
   return new;
 end if;
 if new.kind<>'overtime' or new.source_ref is null or new.status not in ('pending','approved') then return new; end if;
 select * into rec from private.payroll_daily where employee_id=new.employee_id and work_date=new.start_on and id::text=new.source_ref;
 select week->(extract(dow from rec.work_date)::int) into slot from private.payroll_schedule where employee_id=rec.employee_id and since<=rec.work_date order by since desc,id desc limit 1;
 if slot is null or rec.check_out is null then raise exception 'Falta horario o jornada completa.';end if;
 minutes:=mod(extract(epoch from rec.check_out-rec.check_in)/60+1440,1440)-coalesce(extract(epoch from (slot->>1)::time-(slot->>0)::time)/60,0);
 select coalesce(sum(units),0) into used from private.payroll_events where employee_id=new.employee_id and start_on=new.start_on and kind='overtime' and status in ('pending','approved') and id<>new.id;
 if used+new.units>round(minutes/60,2) then raise exception 'Las extras exceden el tiempo disponible. Actualiza la planilla.';end if;
 return new;
end $$;
revoke all on function private.payroll_check_shift() from public,anon,authenticated;
create trigger payroll_daily_guard before insert or update on private.payroll_daily for each row execute function private.payroll_check_shift();
create trigger payroll_hours_guard before insert or update on private.payroll_events for each row execute function private.payroll_check_shift();
