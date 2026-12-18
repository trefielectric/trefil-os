alter table private.payroll_periods add column manual_benefits boolean not null default false, add column benefit_entries jsonb not null default '{}';
alter table private.payroll_lines add column benefit_reference jsonb not null default '{}';
do $guard$ begin if md5(pg_get_functiondef('private.payroll_calculate(private.payroll_periods)'::regprocedure)) <> md5($old$CREATE OR REPLACE FUNCTION private.payroll_calculate(pay_period private.payroll_periods)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
end $function$
$old$) then raise exception 'Revisar cambios concurrentes'; end if; end $guard$;
CREATE OR REPLACE FUNCTION private.payroll_calculate(pay_period private.payroll_periods)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
      if pay_period.manual_benefits and component.code in ('bonus','severance','severance_interest') then
        update private.payroll_lines set benefit_reference=benefit_reference||jsonb_build_object(component.code,
          jsonb_build_object('base',component.concept_base,'rate',component.rate,'suggested',amount))
          where id=line_id_value;
        if coalesce(pay_period.benefit_entries#>>array[employee.id::text,component.code],'0') !~ '^[0-9]{1,12}([.][0-9]{1,2})?$' then
          raise exception 'Valor manual inválido para %',component.label;
        end if;
        amount:=coalesce((pay_period.benefit_entries#>>array[employee.id::text,component.code])::numeric,0);
      end if;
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
end $function$
;
do $guard$ begin if md5(pg_get_functiondef('private.payroll_period_action(uuid,text,jsonb)'::regprocedure)) <> md5($old$CREATE OR REPLACE FUNCTION private.payroll_period_action(p_org uuid, p_action text, p_payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid;
  pay_period private.payroll_periods;
  previous private.payroll_periods;
  period_start date;
  period_end date;
  days numeric;
  frequency text:=coalesce(p_payload->>'periodicity','semimonthly');
begin
  case p_action
    when 'create','calculate' then actor:=private.payroll_require(p_org,'payroll.calculate');
    when 'approve' then actor:=private.payroll_require(p_org,'payroll.approve');
    when 'close' then actor:=private.payroll_require(p_org,'payroll.pay');
    else raise exception 'Acción de liquidación inválida.';
  end case;
  perform private.payroll_lock(p_org);
  if p_action='create' then
    period_start:=(p_payload->>'starts_on')::date;
    period_end:=(p_payload->>'ends_on')::date;
    if period_start is null or period_end is null or not isfinite(period_start) or not isfinite(period_end) or period_end not between period_start and period_start+30 then
      raise exception 'Indica un periodo de hasta 31 días calendario.';
    end if;
    if frequency not in ('semimonthly','monthly')
      or date_trunc('month',period_start)<>date_trunc('month',period_end)
      or (frequency='monthly' and (extract(day from period_start)<>1
        or period_end<>(date_trunc('month',period_start)+interval '1 month - 1 day')::date)) then
      raise exception 'Selecciona fechas del mismo mes. La nómina mensual cubre el mes calendario completo.';
    end if;
    select * into pay_period from private.payroll_periods
      where organization_id=p_org and periodicity=frequency and starts_on=period_start and ends_on=period_end;
    if found then return pay_period.id; end if;
    if exists(select from private.payroll_periods where organization_id=p_org and periodicity=frequency
      and starts_on<=period_end and ends_on>=period_start) then raise exception 'El periodo se cruza con otra liquidación.'; end if;
    days:=coalesce((p_payload->>'basis_days')::numeric,case
      when extract(day from period_start)=1 and period_end=period_start+14 then 15
      when extract(day from period_start)=16 and period_end=(date_trunc('month',period_start)+interval '1 month - 1 day')::date then 15
      when extract(day from period_start)=1 and period_end=(date_trunc('month',period_start)+interval '1 month - 1 day')::date then 30
      else least(30,period_end-period_start+1) end);
    insert into private.payroll_periods(organization_id,starts_on,ends_on,periodicity,basis_days)
      values(p_org,period_start,period_end,frequency,days) returning * into pay_period;
  else
    select * into previous from private.payroll_periods
      where organization_id=p_org and id=(p_payload->>'period_id')::uuid for update;
    if not found then raise exception 'Periodo no disponible.'; end if;
    case p_action
      when 'calculate' then
        if previous.approved_at is not null then raise exception 'Una liquidación aprobada solo admite ajustes en otro periodo.'; end if;
        perform private.payroll_calculate(previous);
        update private.payroll_periods set input_version=private.payroll_input_version(previous),calculated_by=actor,calculated_at=now()
          where id=previous.id returning * into pay_period;
      when 'approve' then
        if previous.approved_at is not null then return previous.id; end if;
        if previous.calculated_at is null then raise exception 'Calcula el periodo antes de aprobarlo.'; end if;
        if previous.ends_on>(now() at time zone 'America/Bogota')::date then raise exception 'El periodo todavía está en curso.'; end if;
        if previous.calculated_by=actor and not private.payroll_individual_review() then raise exception 'La aprobación corresponde a otra persona autorizada.' using errcode='42501'; end if;
        if private.payroll_pending_events(previous)>0 then raise exception 'Hay novedades pendientes de decisión en el periodo.'; end if;
        if previous.input_version is distinct from private.payroll_input_version(previous) then
          raise exception 'Los datos cambiaron. Calcula y revisa el periodo otra vez.';
        end if;
        update private.payroll_periods set approved_by=actor,approved_at=now(),approved_by_name=(
          select display_name from public.profiles where id=actor)
          where id=previous.id returning * into pay_period;
      when 'close' then
        if private.payroll_period_status(previous)='closed' then return previous.id; end if;
        if private.payroll_period_status(previous)<>'paid' or exists (
          select from private.payroll_payments p where p.period_id=previous.id and p.destination in ('employee','fund')
            and p.reconciled_at is null and private.payroll_payment_status(p.cash_transaction_id)='posted'
        ) then raise exception 'El cierre requiere conciliar en Caja todos los desembolsos netos del periodo.'; end if;
        update private.payroll_periods set closed_at=now() where id=previous.id returning * into pay_period;
    end case;
  end if;
  perform private.payroll_audit(p_org,'period.'||p_action,pay_period.id,
    coalesce(nullif(btrim(p_payload->>'reason'),''),p_action),
    case when previous.id is not null then to_jsonb(previous) end,to_jsonb(pay_period));
  return pay_period.id;
end $function$
$old$) then raise exception 'Revisar cambios concurrentes'; end if; end $guard$;
CREATE OR REPLACE FUNCTION private.payroll_period_action(p_org uuid, p_action text, p_payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid;
  pay_period private.payroll_periods;
  previous private.payroll_periods;
  period_start date;
  period_end date;
  days numeric;
  frequency text:=coalesce(p_payload->>'periodicity','semimonthly');
begin
  case p_action
    when 'create','calculate' then actor:=private.payroll_require(p_org,'payroll.calculate');
    when 'approve' then actor:=private.payroll_require(p_org,'payroll.approve');
    when 'close' then actor:=private.payroll_require(p_org,'payroll.pay');
    else raise exception 'Acción de liquidación inválida.';
  end case;
  perform private.payroll_lock(p_org);
  if p_action='create' then
    period_start:=(p_payload->>'starts_on')::date;
    period_end:=(p_payload->>'ends_on')::date;
    if period_start is null or period_end is null or not isfinite(period_start) or not isfinite(period_end) or period_end not between period_start and period_start+30 then
      raise exception 'Indica un periodo de hasta 31 días calendario.';
    end if;
    if frequency not in ('semimonthly','monthly')
      or date_trunc('month',period_start)<>date_trunc('month',period_end)
      or (frequency='monthly' and (extract(day from period_start)<>1
        or period_end<>(date_trunc('month',period_start)+interval '1 month - 1 day')::date)) then
      raise exception 'Selecciona fechas del mismo mes. La nómina mensual cubre el mes calendario completo.';
    end if;
    select * into pay_period from private.payroll_periods
      where organization_id=p_org and periodicity=frequency and starts_on=period_start and ends_on=period_end;
    if found then return pay_period.id; end if;
    if exists(select from private.payroll_periods where organization_id=p_org and periodicity=frequency
      and starts_on<=period_end and ends_on>=period_start) then raise exception 'El periodo se cruza con otra liquidación.'; end if;
    days:=coalesce((p_payload->>'basis_days')::numeric,case
      when extract(day from period_start)=1 and period_end=period_start+14 then 15
      when extract(day from period_start)=16 and period_end=(date_trunc('month',period_start)+interval '1 month - 1 day')::date then 15
      when extract(day from period_start)=1 and period_end=(date_trunc('month',period_start)+interval '1 month - 1 day')::date then 30
      else least(30,period_end-period_start+1) end);
    insert into private.payroll_periods(organization_id,starts_on,ends_on,periodicity,basis_days,manual_benefits)
      values(p_org,period_start,period_end,frequency,days,coalesce((p_payload->>'manual_benefits')::boolean,false)) returning * into pay_period;
  else
    select * into previous from private.payroll_periods
      where organization_id=p_org and id=(p_payload->>'period_id')::uuid for update;
    if not found then raise exception 'Periodo no disponible.'; end if;
    case p_action
      when 'calculate' then
        if previous.approved_at is not null then raise exception 'Una liquidación aprobada solo admite ajustes en otro periodo.'; end if;
        pay_period:=previous;
        if previous.manual_benefits and p_payload ? 'benefit_entries' then
          if jsonb_typeof(p_payload->'benefit_entries') <> 'object' or (p_payload->>'version')::timestamptz is distinct from previous.calculated_at then
            raise exception 'Actualiza la nómina antes de continuar.';
          end if;
          pay_period.benefit_entries:=p_payload->'benefit_entries';
          update private.payroll_periods set benefit_entries=pay_period.benefit_entries where id=previous.id;
        end if;
        perform private.payroll_calculate(pay_period);
        update private.payroll_periods set input_version=private.payroll_input_version(previous),calculated_by=actor,calculated_at=now()
          where id=previous.id returning * into pay_period;
      when 'approve' then
        if previous.approved_at is not null then return previous.id; end if;
        if previous.calculated_at is null then raise exception 'Calcula el periodo antes de aprobarlo.'; end if;
        if previous.ends_on>(now() at time zone 'America/Bogota')::date then raise exception 'El periodo todavía está en curso.'; end if;
        if previous.calculated_by=actor and not private.payroll_individual_review() then raise exception 'La aprobación corresponde a otra persona autorizada.' using errcode='42501'; end if;
        if private.payroll_pending_events(previous)>0 then raise exception 'Hay novedades pendientes de decisión en el periodo.'; end if;
        if previous.input_version is distinct from private.payroll_input_version(previous) then
          raise exception 'Los datos cambiaron. Calcula y revisa el periodo otra vez.';
        end if;
        update private.payroll_periods set approved_by=actor,approved_at=now(),approved_by_name=(
          select display_name from public.profiles where id=actor)
          where id=previous.id returning * into pay_period;
      when 'close' then
        if private.payroll_period_status(previous)='closed' then return previous.id; end if;
        if private.payroll_period_status(previous)<>'paid' or exists (
          select from private.payroll_payments p where p.period_id=previous.id and p.destination in ('employee','fund')
            and p.reconciled_at is null and private.payroll_payment_status(p.cash_transaction_id)='posted'
        ) then raise exception 'El cierre requiere conciliar en Caja todos los desembolsos netos del periodo.'; end if;
        update private.payroll_periods set closed_at=now() where id=previous.id returning * into pay_period;
    end case;
  end if;
  perform private.payroll_audit(p_org,'period.'||p_action,pay_period.id,
    coalesce(nullif(btrim(p_payload->>'reason'),''),p_action),
    case when previous.id is not null then to_jsonb(previous) end,to_jsonb(pay_period));
  return pay_period.id;
end $function$
;
