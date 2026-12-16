alter table private.payroll_events
 add column leave_mode text check(leave_mode in ('paid','unpaid','recover')),
 add column leave_minutes integer check(leave_minutes between 1 and 1440),
 add column deadline date,
 add column apply_on date,
 add column credits jsonb not null default '[]',
 add column attachment uuid;
create table private.leave_files(id uuid primary key default gen_random_uuid(),org uuid not null references public.organizations,content text not null,mime text not null);
alter table private.leave_files enable row level security;
revoke all on private.leave_files from public,anon,authenticated;

create function private.leave_used(eid uuid,d date) returns int language sql stable set search_path='' as $$
 select coalesce(sum((c->>'minutes')::int),0)::int from private.payroll_events n cross join lateral jsonb_array_elements(n.credits) c
 where n.employee_id=eid and n.leave_mode='recover' and n.status='approved' and c->>'day'=d::text
$$;
create function private.extra_minutes(eid uuid,d date) returns integer language sql stable set search_path='' as $$
 select greatest(0,(mod(extract(epoch from r.check_out-r.check_in)+86400,86400)-coalesce(extract(epoch from (s.slot->>1)::time-(s.slot->>0)::time),0))/60)::int
 from private.payroll_daily r cross join lateral (
 select week->(extract(dow from d)::int) slot from private.payroll_schedule where employee_id=eid and since<=d order by since desc,id desc limit 1) s
 where r.employee_id=eid and r.work_date=d and r.check_out is not null
$$;
create function private.leave_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare used int; booked numeric; last_paid date;
begin
 if tg_table_name='payroll_daily' then
 if (new.check_in,new.check_out) is distinct from (old.check_in,old.check_out) and private.leave_used(old.employee_id,old.work_date)>0 then raise exception 'Revierte primero las compensaciones del día.';end if;
 return new;
 end if;
 if new.kind='overtime' and new.status in ('pending','approved') then
 used:=private.leave_used(new.employee_id,new.start_on);
 if used>0 then
 select coalesce(sum(units),0) into booked from private.payroll_events where employee_id=new.employee_id and start_on=new.start_on and id<>new.id and kind='overtime' and status in ('approved','pending');
 if round((booked+new.units)*60)>coalesce(private.extra_minutes(new.employee_id,new.start_on),0)-used then raise exception 'Parte del tiempo ya se usó para compensar permisos.';end if;
 end if;
 end if;
 if new.leave_mode is not null and old.status is distinct from new.status then
 if new.status='approved' and new.leave_mode='unpaid' then
 select max(p.ends_on) into last_paid from private.payroll_periods p join private.payroll_lines l on l.period_id=p.id where l.employee_id=new.employee_id and p.approved_at is not null;
 new.apply_on:=greatest(new.start_on,last_paid+1);
 if exists(select from private.payroll_employees where id=new.employee_id and ended_on<new.apply_on) then raise exception 'No hay un período de vinculación abierto para aplicar el descuento.';end if;
 elsif old.status='approved' then
 if jsonb_array_length(old.credits)>0 then raise exception 'Revierte las compensaciones antes de anular.';end if;
 if exists(select from private.payroll_periods p join private.payroll_lines l on l.period_id=p.id where l.employee_id=new.employee_id and p.approved_at is not null and coalesce(old.apply_on,old.start_on) between p.starts_on and p.ends_on) then raise exception 'Este permiso pertenece a una nómina aprobada.';end if;
 end if;
 end if;
 return new;
end $$;
create trigger guard_leave_update before update on private.payroll_daily for each row execute function private.leave_guard();
create trigger guard_leave_events before insert or update on private.payroll_events for each row execute function private.leave_guard();

create function public.trefil_leave(p_org uuid,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=private.payroll_require(p_org,'payroll.read'); eid uuid:=(p_data->>'employee_id')::uuid;
 rec private.payroll_events; first_day date:=(p_data->>'start_on')::date; last_day date:=coalesce((p_data->>'end_on')::date,first_day);
 d date; a time:=nullif(p_data->>'a','')::time; b time:=nullif(p_data->>'b','')::time;
 mode text:=p_data->>'mode'; due date:=nullif(p_data->>'due','')::date; slot jsonb; minutes int; capacity int; n int:=0; file_id uuid; ref uuid; taken int; avail int; prior jsonb; today date:=(now() at time zone 'America/Bogota')::date;
begin
 if p_action='file' then
 perform private.payroll_require(p_org,'payroll.sensitive');
 return (select jsonb_build_object('content',f.content,'mime',f.mime) from private.leave_files f join private.payroll_events t on t.attachment=f.id where f.org=p_org and t.id=(p_data->>'id')::uuid);
 end if;
 perform private.payroll_lock(p_org);
 if p_action='leave' then
 perform private.payroll_require(p_org,'payroll.attendance');
 if first_day is null or not isfinite(first_day) or last_day not between first_day and first_day+365 or mode is null or mode not in ('recover','paid','unpaid') or (due is not null and due<last_day) or (num_nonnulls(a,b)>0 and (num_nonnulls(a,b)<>2 or first_day<>last_day or a>=b)) or coalesce(length(trim(p_data->>'reason')),0)<2 then raise exception 'Verifica motivo, fechas y horario del permiso.';end if;
 if p_data->>'content' is not null then
 perform private.payroll_require(p_org,'payroll.sensitive');
 if length(p_data->>'content')>2796204 or p_data->>'mime' not in ('application/pdf','image/jpeg','image/png') or length(decode(p_data->>'content','base64'))>2097152 then raise exception 'Adjunta un PDF, JPG o PNG de hasta 2 MB.';end if;
 insert into private.leave_files(org,content,mime) values(p_org,p_data->>'content',p_data->>'mime') returning id into file_id;
 end if;
 d:=first_day;
 while d<=last_day loop
 select week->(extract(dow from d)::int) into slot from private.payroll_schedule where employee_id=eid and org=p_org and since<=d order by since desc,id desc limit 1;
 if slot is null then raise exception 'Configura el horario base para %.',d;end if;
 if slot<>'null'::jsonb then
 capacity:=extract(epoch from (slot->>1)::time-(slot->>0)::time)/60-(slot->>2)::int;
 minutes:=case when a is null then capacity else extract(epoch from b-a)/60-coalesce((p_data->>'rest')::int,0) end;
 if a is not null and a=(slot->>0)::time and b=(slot->>1)::time then raise exception 'Para toda la jornada usa el registro de día completo.';end if;
 if a<(slot->>0)::time or b>(slot->>1)::time or minutes not between 1 and capacity or coalesce((p_data->>'rest')::int,0) not between 0 and (slot->>2)::int then raise exception 'El permiso debe estar dentro del horario y excluir el descanso.';end if;
 if exists(select from private.payroll_events t where employee_id=eid and d between start_on and end_on and kind in ('permission','absence','vacation') and status in ('pending','approved') and (a is null or t.starts_at is null or a<t.ends_at and b>t.starts_at)) then raise exception 'Ya existe una novedad para este horario del %.',d;end if;
 ref:=private.payroll_input_action(p_org,'save_event',jsonb_build_object('kind','permission','employee_id',eid,'start_on',d,'starts_at',a,'ends_at',b,'notes',p_data->>'reason','concept',case mode when 'recover' then 'Permiso por reponer' when 'paid' then 'Permiso remunerado' else 'Permiso no remunerado' end,'paid',mode<>'unpaid','units',greatest(0.01,round(minutes::numeric/capacity,2)),'support',p_data->>'support'));
 update private.payroll_events set leave_mode=mode,leave_minutes=minutes,attachment=file_id,deadline=case when mode='recover' then due end where id=ref;
 if p_data->>'approve'='true' then perform private.payroll_input_action(p_org,'decide_event',jsonb_build_object('id',ref,'status','approved','reason',p_data->>'reason'));end if;
 n:=n+1;
 end if;
 d:=d+1;
 end loop;
 if n=0 then raise exception 'El intervalo solo contiene días de descanso.';end if;
 return to_jsonb(n);
 end if;
 perform private.payroll_require(p_org,'payroll.decide');
 select * into strict rec from private.payroll_events where organization_id=p_org and id=(p_data->>'id')::uuid and leave_mode='recover' and status='approved' for update;
 prior:=to_jsonb(rec);
 if p_action='extend' then
 if due is null or due<greatest(today,rec.start_on) or due<=rec.deadline then raise exception 'La nueva fecha debe ampliar el plazo.';end if;
 update private.payroll_events set deadline=due where id=rec.id;
 elsif p_action in ('credit','undo') then
 d:=(p_data->>'day')::date;
 if d is null or d>today or d<rec.start_on or exists(select from private.payroll_periods p join private.payroll_lines l on l.period_id=p.id where l.employee_id=rec.employee_id and p.approved_at is not null and d between p.starts_on and p.ends_on) then raise exception 'Selecciona asistencia posterior al permiso en una nómina abierta.';end if;
 if p_action='credit' then
 minutes:=(p_data->>'minutes')::int;
 select coalesce(sum((c->>'minutes')::int),0) into taken from jsonb_array_elements(rec.credits) c;
 select coalesce(private.extra_minutes(rec.employee_id,d),0)-private.leave_used(rec.employee_id,d)-round(coalesce(sum(units),0)*60) into avail from private.payroll_events where employee_id=rec.employee_id and start_on=d and kind='overtime' and status in ('approved','pending');
 if minutes is null or minutes not between 1 and least(avail,rec.leave_minutes-taken) or exists(select from jsonb_array_elements(rec.credits) c where c->>'day'=d::text) then raise exception 'Revisa el saldo, la asistencia y los cruces previos. Disponibles % min.',avail;end if;
 update private.payroll_events set credits=credits||jsonb_build_array(jsonb_build_object('day',d,'minutes',minutes,'actor',u,'at',now())) where id=rec.id;
 else
 update private.payroll_events set credits=coalesce((select jsonb_agg(c) from jsonb_array_elements(rec.credits)c where c->>'day'<>d::text),'[]') where id=rec.id;
 end if;
 else raise exception 'Acción no válida';end if;
 perform private.payroll_audit(p_org,'payroll_events',rec.id,'Permiso · '||p_action,prior,(select to_jsonb(t) from private.payroll_events t where id=rec.id));
 return 'true';
end $$;
revoke all on function private.leave_used(uuid,date),private.extra_minutes(uuid,date),private.leave_guard(),public.trefil_leave(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.trefil_leave(uuid,text,jsonb) to authenticated;
create or replace function private.payroll_input_version(pay_period private.payroll_periods)
returns text language sql stable set search_path='' as $$
  select md5(jsonb_build_array(
    (select jsonb_agg(jsonb_build_array(e.id,e.full_name,right(e.document_number,4),e.department,e.job_title,
       e.hired_on,e.ended_on,e.active) order by e.id)
       from private.payroll_employees e where e.organization_id=pay_period.organization_id
         and e.hired_on<=pay_period.ends_on and coalesce(e.ended_on,'infinity'::date)>=pay_period.starts_on),
    (select jsonb_agg(to_jsonb(s) order by s.id) from private.payroll_salaries s
       where s.organization_id=pay_period.organization_id and s.effective_on<=pay_period.ends_on and s.approved_by is not null),
    (select jsonb_agg(to_jsonb(d) order by d.employee_id,d.work_date) from private.payroll_daily d
       where d.organization_id=pay_period.organization_id and d.work_date between pay_period.starts_on and pay_period.ends_on),
    (select jsonb_agg(to_jsonb(n) order by n.id) from private.payroll_events n
       where n.organization_id=pay_period.organization_id and coalesce(n.apply_on,n.start_on)<=pay_period.ends_on and coalesce(n.apply_on,n.end_on)>=pay_period.starts_on),
    (select jsonb_agg(to_jsonb(w) order by w.id) from private.payroll_withholdings w
       where w.organization_id=pay_period.organization_id and w.start_on<=pay_period.ends_on and coalesce(w.end_on,'infinity'::date)>=pay_period.starts_on),
    (select jsonb_agg(to_jsonb(r) order by r.id) from private.payroll_rules r
       where r.organization_id=pay_period.organization_id and r.effective_on<=pay_period.ends_on and coalesce(r.effective_until,'infinity'::date)>=pay_period.starts_on)
  )::text)
$$;

create or replace function private.payroll_calculate(pay_period private.payroll_periods)
returns void language plpgsql set search_path='' as $$
declare
  rules private.payroll_rules;
  employee private.payroll_employees;
  wage private.payroll_salaries;
  event private.payroll_events;
  withholding private.payroll_withholdings;
  start_day date;
  end_day date;
  line_id_value uuid;
  active_days numeric;
  day_factor numeric := pay_period.basis_days/(pay_period.ends_on-pay_period.starts_on+1);
  missing_wages integer;
  unlawful_wages integer;
  gross_base numeric;
  monthly_wage numeric;
  transport numeric;
  lunch numeric;
  permit_value numeric;
  docked_days numeric;
  absence_value numeric;
  away_days numeric;
  earned numeric;
  deduction numeric;
  fund numeric;
  business numeric;
  base numeric;
  benefits_base numeric;
  amount numeric;
  multiplier numeric;
  worker_health numeric;
  worker_pension numeric;
  employer_health numeric;
  employer_pension numeric;
  component record;
begin
  select * into rules from private.payroll_rules r
  where r.organization_id=pay_period.organization_id and r.effective_on<=pay_period.starts_on
    and coalesce(r.effective_until,'infinity'::date)>=pay_period.ends_on
  order by r.effective_on desc limit 1;
  if not found or exists (
    select from private.payroll_rules r where r.organization_id=pay_period.organization_id
    and r.effective_on between pay_period.starts_on+1 and pay_period.ends_on
  ) then
    raise exception 'Configura reglas de ley vigentes que cubran el periodo completo. Si cambian durante el periodo, divide la liquidación en las fechas de vigencia.';
  end if;


  delete from private.payroll_lines where period_id=pay_period.id;
  for employee in select e.* from private.payroll_employees e
    where e.organization_id=pay_period.organization_id and e.hired_on<=pay_period.ends_on
      and coalesce(e.ended_on,'infinity'::date)>=pay_period.starts_on and (e.active or e.ended_on is not null)
      and private.payroll_employee_periodicity(e.id,pay_period.starts_on)=pay_period.periodicity
    order by e.id
  loop
    start_day:=greatest(pay_period.starts_on,employee.hired_on);
    end_day:=least(pay_period.ends_on,coalesce(employee.ended_on,pay_period.ends_on));
    active_days:=(end_day-start_day+1)*day_factor;

    select count(*) filter (where s.id is null),
      count(*) filter (where s.monthly_salary<round(rules.minimum_salary*s.minimum_salary_factor,2)),
      round(sum(s.monthly_salary*day_factor/30),2),
      (array_agg(s.monthly_salary order by d.day desc))[1]
    into missing_wages,unlawful_wages,gross_base,monthly_wage
    from generate_series(start_day::timestamp,end_day::timestamp,interval '1 day') d(day)
    left join lateral (
      select s.* from private.payroll_salaries s where s.employee_id=employee.id
        and s.effective_on<=d.day::date and s.approved_by is not null
      order by s.effective_on desc limit 1
    ) s on true;
    if missing_wages>0 then raise exception 'Falta salario aprobado para % en una o más fechas.',employee.full_name; end if;
    if unlawful_wages>0 then raise exception 'El salario aprobado de % es inferior al mínimo parametrizado.',employee.full_name; end if;

    select coalesce(sum(s.lunch_cost),0) into lunch
    from private.payroll_daily d
    join lateral (
      select a.lunch_cost from private.payroll_salaries a where a.employee_id=employee.id
        and a.effective_on<=d.work_date and a.approved_by is not null order by a.effective_on desc limit 1
    ) s on true
    where d.employee_id=employee.id and d.lunch and d.work_date between start_day and end_day;

    insert into private.payroll_lines(period_id,organization_id,employee_id,employee_name,document_last_four,
      department,position,salary_monthly,paid_days,lunch_cost)
    values(pay_period.id,pay_period.organization_id,employee.id,employee.full_name,right(employee.document_number,4),
      employee.department,employee.job_title,monthly_wage,active_days,lunch) returning id into line_id_value;

    insert into private.payroll_items(line_id,category,code,label,amount)
      values(line_id_value,'earning','base_salary','Salario básico',gross_base);
    permit_value:=0;
    docked_days:=0;
    absence_value:=0;
    away_days:=0;
    for event in select n.* from private.payroll_events n where n.employee_id=employee.id and n.status='approved'
        and coalesce(n.apply_on,n.start_on)<=end_day and coalesce(n.apply_on,n.end_on)>=start_day order by n.start_on,n.id
    loop
      if event.kind in ('overtime','commission','fondetrefil','adjustment')
        and (event.start_on<start_day or event.end_on>end_day) then
        raise exception 'La novedad % de % debe asignarse a las fechas de un único periodo vigente.',event.concept,employee.full_name;
      end if;

      case event.kind
        when 'overtime' then
          select * into wage from private.payroll_salaries s where s.employee_id=employee.id
            and s.effective_on<=event.start_on and s.approved_by is not null order by s.effective_on desc limit 1;
          multiplier:=(rules.overtime_rates->>event.concept)::numeric;
          if multiplier is null or multiplier<=0 then raise exception 'Configura el recargo % para liquidar %.',event.concept,employee.full_name; end if;
          amount:=round(event.units*wage.monthly_salary/wage.monthly_hours*multiplier/100,2);
          if amount>0 then
            insert into private.payroll_items(line_id,category,code,label,amount)
              values(line_id_value,'earning','overtime','Horas extra o recargo · '||event.concept,amount);
          end if;
        when 'permission','absence','vacation' then
          if event.leave_mode is not null then
            if event.leave_mode='unpaid' then
              select * into wage from private.payroll_salaries s where s.employee_id=employee.id and s.effective_on<=event.start_on and s.approved_by is not null order by s.effective_on desc limit 1;
              if not found then raise exception 'Falta salario vigente para el permiso del %.',event.start_on;end if;
              amount:=round(case when event.starts_at is null then wage.monthly_salary/30 else event.leave_minutes*wage.monthly_salary/(60*wage.monthly_hours) end,2);
              if amount>0 then
                insert into private.payroll_items(line_id,category,code,label,amount) values(line_id_value,'deduction','leave_'||event.id,'Permiso no remunerado · '||to_char(event.start_on,'DD/MM/YYYY')||' · '||event.leave_minutes||' min',amount);
                permit_value:=permit_value+amount;
              end if;
              if event.apply_on=event.start_on then
                docked_days:=docked_days+event.units*day_factor;
                away_days:=away_days+event.units*day_factor;
              end if;
            end if;
            continue;
          end if;
          amount:=coalesce(event.units,0)*(least(event.end_on,end_day)-greatest(event.start_on,start_day)+1)/(event.end_on-event.start_on+1);
          away_days:=away_days+amount;
          if not event.paid and event.kind<>'vacation' then
            select * into wage from private.payroll_salaries s where s.employee_id=employee.id
              and s.effective_on<=greatest(start_day,event.start_on) and s.approved_by is not null order by s.effective_on desc limit 1;
            docked_days:=docked_days+amount;
            absence_value:=absence_value+round(amount*wage.monthly_salary/30,2);
          end if;
        when 'commission','adjustment','fondetrefil' then
          if event.amount>0 then
            insert into private.payroll_items(line_id,category,code,label,amount)
            values(line_id_value,case event.kind when 'fondetrefil' then 'fund' else 'earning' end,event.kind,event.concept,event.amount);
          end if;
        else null;
      end case;
    end loop;
    if docked_days>active_days or absence_value>gross_base then
      raise exception 'Las ausencias no remuneradas exceden la jornada liquidable de %.',employee.full_name;
    end if;
    if absence_value>0 then
      insert into private.payroll_items(line_id,category,code,label,amount)
        values(line_id_value,'deduction','unpaid_absence','Ausencias no remuneradas',absence_value);
    end if;

    absence_value:=absence_value+permit_value;
    if absence_value>gross_base then raise exception 'Los permisos exceden la base del período.';end if;
    select round(rules.transport_allowance/30*greatest(0,
      count(*) filter (where s.transport_eligible and (rules.transport_salary_limit is null or s.monthly_salary<=rules.transport_salary_limit))*day_factor-away_days),2)
    into transport
    from generate_series(start_day::timestamp,end_day::timestamp,interval '1 day') d(day)
    join lateral (
      select a.transport_eligible,a.monthly_salary from private.payroll_salaries a where a.employee_id=employee.id
        and a.effective_on<=d.day::date and a.approved_by is not null order by a.effective_on desc limit 1
    ) s on true;
    select coalesce(sum(i.amount),0) into earned from private.payroll_items i
      where i.line_id=line_id_value and i.category='earning';
    base:=earned-absence_value;
    if active_days>docked_days then
      if rules.contribution_floor is not null then base:=greatest(base,rules.contribution_floor*(active_days-docked_days)/30); end if;
      if rules.contribution_ceiling is not null then base:=least(base,rules.contribution_ceiling*(active_days-docked_days)/30); end if;
    end if;
    benefits_base:=earned-absence_value+transport;
    if transport>0 then
      insert into private.payroll_items(line_id,category,code,label,amount)
        values(line_id_value,'earning','transport','Auxilio de transporte',transport);
    end if;
    earned:=earned+transport;
    worker_health:=round(base*rules.health_employee_rate/100,2);
    worker_pension:=round(base*rules.pension_employee_rate/100,2);
    employer_health:=round(base*rules.health_employer_rate/100,2);
    employer_pension:=round(base*rules.pension_employer_rate/100,2);
    insert into private.payroll_items(line_id,category,code,label,amount)
    select line_id_value,'deduction',x.code,x.label,x.amount from (values
      ('health_employee','Salud a cargo del colaborador',worker_health),
      ('pension_employee','Pensión a cargo del colaborador',worker_pension)
    ) x(code,label,amount) where x.amount>0;
    insert into private.payroll_items(line_id,category,code,label,amount,employer_cost)
    select line_id_value,'obligation',x.code,x.label,x.amount,x.employer from (values
      ('health','Salud',worker_health+employer_health,employer_health),
      ('pension','Pensión',worker_pension+employer_pension,employer_pension)
    ) x(code,label,amount,employer) where x.amount>0;

    for component in select * from (values
      ('arl','Riesgos laborales',rules.arl_rate,base),
      ('compensation','Caja de compensación',rules.compensation_rate,base),
      ('parafiscal','Parafiscales',rules.parafiscal_rate,base),
      ('bonus','Prima',rules.bonus_rate,benefits_base),
      ('severance','Cesantías',rules.severance_rate,benefits_base),
      ('severance_interest','Intereses sobre cesantías',rules.severance_interest_rate,benefits_base),
      ('vacation','Provisión de vacaciones',rules.vacation_rate,earned-transport-absence_value)
    ) x(code,label,rate,concept_base)
    loop
      amount:=round(component.concept_base*component.rate/100,2);
      if amount>0 then
        insert into private.payroll_items(line_id,category,code,label,amount,employer_cost)
        values(line_id_value,'obligation',component.code,component.label,amount,amount);
      end if;
    end loop;

    for withholding in select w.* from private.payroll_withholdings w where w.employee_id=employee.id and w.active
        and w.start_on<=start_day and coalesce(w.end_on,'infinity'::date)>=end_day
    loop
      amount:=coalesce(withholding.amount,round(earned*withholding.rate/100,2));
      if amount>0 then
        insert into private.payroll_items(line_id,category,code,label,amount)
          values(line_id_value,'deduction','withholding',withholding.concept,amount);
      end if;
    end loop;

    select coalesce(sum(i.amount) filter(where i.category='deduction'),0),
       coalesce(sum(i.amount) filter(where i.category='fund'),0),
       coalesce(sum(i.employer_cost),0)
      into deduction,fund,business from private.payroll_items i where i.line_id=line_id_value;
    if deduction+fund>earned then raise exception 'Las deducciones exceden los devengados de %.',employee.full_name; end if;
    update private.payroll_lines set earnings=earned,company_deductions=deduction,net_before_fund=earned-deduction,
      fund_deductions=fund,net_pay=earned-deduction-fund,business_cost=earned-absence_value+business+lunch,
      paid_days=round(active_days-docked_days,2) where id=line_id_value;
  end loop;
  if not exists (select from private.payroll_lines where period_id=pay_period.id) then
    raise exception 'No hay colaboradores vinculados durante el periodo.';
  end if;
end $$;

create or replace function public.trefil_inbox(p_seen text default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare u workforce.people:=workforce.require_person(); today date:=(now() at time zone 'America/Bogota')::date;
 can_cash boolean:=coalesce(workforce.has_permission(u,'cash_view'),false);boss boolean:=daily_cash.creator(u.id); notices jsonb;
begin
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
