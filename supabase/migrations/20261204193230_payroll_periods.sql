-- Liquidación y Caja comparten las referencias del libro institucional.
create table private.payroll_periods (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  starts_on date not null,
  ends_on date not null,
  periodicity text not null default 'semimonthly' check (periodicity in ('semimonthly','monthly')),
  basis_days numeric(5,2) not null check (basis_days > 0 and basis_days <= 30),
  input_version text,
  calculated_by uuid references auth.users(id),
  calculated_at timestamptz,
  approved_by uuid references auth.users(id),
  approved_by_name text,
  approved_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (organization_id, periodicity, starts_on, ends_on),
  check (ends_on between starts_on and starts_on + 30)
);
create table private.payroll_lines (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references private.payroll_periods(id),
  organization_id uuid not null references public.organizations(id),
  employee_id uuid not null references private.payroll_employees(id),
  employee_name text not null,
  document_last_four text not null,
  department text not null,
  position text not null,
  salary_monthly numeric(18,2) not null,
  paid_days numeric(5,2) not null,
  earnings numeric(18,2) not null default 0,
  company_deductions numeric(18,2) not null default 0,
  net_before_fund numeric(18,2) not null default 0,
  fund_deductions numeric(18,2) not null default 0,
  net_pay numeric(18,2) not null default 0,
  business_cost numeric(18,2) not null default 0,
  lunch_cost numeric(18,2) not null default 0,
  unique (period_id, employee_id),
  check (net_before_fund = earnings - company_deductions),
  check (net_pay = net_before_fund - fund_deductions and net_pay >= 0)
);
create table private.payroll_items (
  id uuid primary key default gen_random_uuid(),
  line_id uuid not null references private.payroll_lines(id) on delete cascade,
  category text not null check (category in ('earning','deduction','fund','obligation')),
  code text not null,
  label text not null,
  amount numeric(18,2) not null check (amount > 0),
  employer_cost numeric(18,2) not null default 0 check (employer_cost between 0 and amount)
);
create index payroll_item_line on private.payroll_items(line_id);

create table private.payroll_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  period_id uuid not null references private.payroll_periods(id),
  line_id uuid not null references private.payroll_lines(id),
  item_id uuid references private.payroll_items(id),
  destination text not null check (destination in ('employee','fund','obligation')),
  amount numeric(18,2) not null check (amount > 0),
  reference text not null check (length(reference) between 3 and 120),
  paid_on date not null,
  cash_transaction_id uuid not null unique references public.financial_transactions(id),
  registered_by uuid not null references auth.users(id),
  reconciled_by uuid references auth.users(id),
  reconciled_at timestamptz,
  reconciliation_support_id uuid references public.attachments(id),
  check ((destination = 'obligation') = (item_id is not null)),
  check ((reconciled_at is null) = (reconciliation_support_id is null))
);
create unique index payroll_reference_unique on private.payroll_payments(organization_id, lower(btrim(reference)));
create index payroll_payment_period on private.payroll_payments(period_id, line_id);

alter table private.payroll_periods enable row level security;
alter table private.payroll_lines enable row level security;
alter table private.payroll_items enable row level security;
alter table private.payroll_payments enable row level security;
revoke all on private.payroll_periods, private.payroll_lines, private.payroll_items, private.payroll_payments
  from public, anon, authenticated;

create function private.payroll_input_version(pay_period private.payroll_periods)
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
       where n.organization_id=pay_period.organization_id and n.start_on<=pay_period.ends_on and n.end_on>=pay_period.starts_on),
    (select jsonb_agg(to_jsonb(w) order by w.id) from private.payroll_withholdings w
       where w.organization_id=pay_period.organization_id and w.start_on<=pay_period.ends_on and coalesce(w.end_on,'infinity'::date)>=pay_period.starts_on),
    (select jsonb_agg(to_jsonb(r) order by r.id) from private.payroll_rules r
       where r.organization_id=pay_period.organization_id and r.effective_on<=pay_period.ends_on and coalesce(r.effective_until,'infinity'::date)>=pay_period.starts_on)
  )::text)
$$;

create function private.payroll_employee_periodicity(employee_id uuid, start_on date)
returns text language sql stable set search_path='' as $$
  select coalesce((
    select s.periodicity from private.payroll_salaries s join private.payroll_employees e on e.id=s.employee_id
    where s.employee_id=payroll_employee_periodicity.employee_id and s.approved_by is not null
      and s.effective_on<=greatest(date_trunc('month',start_on)::date,e.hired_on)
    order by s.effective_on desc limit 1
  ),'semimonthly')
$$;

create function private.payroll_pending_events(pay_period private.payroll_periods)
returns bigint language sql stable set search_path='' as $$
  select count(*) from private.payroll_events n join private.payroll_employees e on e.id=n.employee_id
  where n.organization_id=pay_period.organization_id and n.status='pending'
    and private.payroll_employee_periodicity(e.id,pay_period.starts_on)=pay_period.periodicity
    and n.start_on<=least(pay_period.ends_on,coalesce(e.ended_on,'infinity'::date))
    and n.end_on>=greatest(pay_period.starts_on,e.hired_on)
$$;

create function private.payroll_calculate(pay_period private.payroll_periods)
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
    docked_days:=0;
    absence_value:=0;
    away_days:=0;
    for event in select n.* from private.payroll_events n where n.employee_id=employee.id and n.status='approved'
        and n.start_on<=end_day and n.end_on>=start_day order by n.start_on,n.id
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

create function private.payroll_payment_status(p_transaction uuid)
returns text language sql stable set search_path='' as $$
  select case when exists(select from public.financial_transactions reversal
    where reversal.reversal_of=t.id and reversal.status='posted') then 'reversed'
    else t.status end
  from public.financial_transactions t where t.id=p_transaction
$$;

create function private.payroll_period_status(pay_period private.payroll_periods)
returns text language plpgsql stable set search_path='' as $$
declare
 wage_total numeric;
 wage_paid numeric;
 wage_open numeric;
 last_reconciled timestamptz;
begin
  if pay_period.approved_at is null then
    return case when pay_period.calculated_at is null then 'draft' else 'calculated' end;
  end if;
  select coalesce(sum(l.net_before_fund),0) into wage_total from private.payroll_lines l where l.period_id=pay_period.id;
  select coalesce(sum(p.amount),0),coalesce(sum(p.amount) filter (where p.reconciled_at is null),0),max(p.reconciled_at)
    into wage_paid,wage_open,last_reconciled from private.payroll_payments p
    where p.period_id=pay_period.id and p.destination in ('employee','fund') and private.payroll_payment_status(p.cash_transaction_id)='posted';
  if wage_paid<wage_total then return case when wage_paid=0 then 'approved' else 'partial' end; end if;
  if pay_period.closed_at is not null and wage_open=0 and coalesce(last_reconciled,pay_period.closed_at)<=pay_period.closed_at then return 'closed'; end if;
  return 'paid';
end $$;

create function private.payroll_periods_read(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not (private.payroll_has_permission(p_org,'payroll.read') or private.payroll_has_permission(p_org,'payroll.calculate')
    or private.payroll_has_permission(p_org,'payroll.approve') or private.payroll_has_permission(p_org,'payroll.pay')) then
    raise exception 'Tu perfil no tiene acceso a las liquidaciones de nómina.' using errcode='42501';
  end if;
  return jsonb_build_object(
    'can_calculate',private.payroll_has_permission(p_org,'payroll.calculate'),
    'can_approve',private.payroll_has_permission(p_org,'payroll.approve'),
    'can_pay',private.payroll_has_permission(p_org,'payroll.pay'),
    'periods',coalesce((select jsonb_agg(to_jsonb(p)-'input_version'||jsonb_build_object(
      'status',private.payroll_period_status(p),
      'pending_events',case when p.approved_at is null then private.payroll_pending_events(p) else 0 end) order by p.starts_on desc)
      from private.payroll_periods p where p.organization_id=p_org),'[]'::jsonb),
    'lines',coalesce((select jsonb_agg(to_jsonb(l)||jsonb_build_object(
      'salary_monthly',l.salary_monthly::text,'earnings',l.earnings::text,'company_deductions',l.company_deductions::text,
      'net_before_fund',l.net_before_fund::text,'fund_deductions',l.fund_deductions::text,'net_pay',l.net_pay::text,
      'business_cost',l.business_cost::text,'lunch_cost',l.lunch_cost::text) order by l.employee_name,l.id)
      from private.payroll_lines l where l.organization_id=p_org),'[]'::jsonb),
    'items',coalesce((select jsonb_agg(to_jsonb(i)||jsonb_build_object(
      'amount',i.amount::text,'employer_cost',i.employer_cost::text) order by i.category,i.label,i.id)
      from private.payroll_items i join private.payroll_lines l on l.id=i.line_id where l.organization_id=p_org),'[]'::jsonb),
    'payments',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'item_id',p.item_id,'line_id',p.line_id,
      'period_id',p.period_id,'destination',p.destination,'amount',p.amount::text,'reference',p.reference,
      'paid_on',p.paid_on,'cash_transaction_id',p.cash_transaction_id,'reconciled',p.reconciled_at is not null,
      'reversed',state.status='reversed') order by p.paid_on desc,p.id)
      from private.payroll_payments p cross join lateral (select private.payroll_payment_status(p.cash_transaction_id) status) state
      where p.organization_id=p_org and state.status in ('posted','reversed')),'[]'::jsonb));
end $$;

create function private.payroll_period_action(p_org uuid,p_action text,p_payload jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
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
        if previous.calculated_by=actor then raise exception 'La aprobación corresponde a otra persona autorizada.' using errcode='42501'; end if;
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
end $$;

-- The liability settlement does not debit a wage expense a second time.
alter table public.financial_transactions drop constraint financial_transactions_kind_check;
alter table public.financial_transactions add constraint financial_transactions_kind_check
  check(kind in ('income','expense','transfer','opening','advance','reimbursement','salary','loan','adjustment',
    'reversal','debt_payment','personal_expense','payroll_settlement'));

create function private.check_payroll_settlement()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.kind='payroll_settlement' and (
    (select count(*) from public.transaction_entries e where e.transaction_id=new.id)<>2
    or not exists(select from public.transaction_entries e join public.accounts a on a.id=e.account_id
      where e.transaction_id=new.id and a.kind in ('bank','cash','wallet','personal') and e.credit>0)
    or not exists(select from public.transaction_entries e join public.accounts a on a.id=e.account_id
      where e.transaction_id=new.id and a.kind='ledger' and a.ledger_class='liability' and e.debit>0)
    or not exists(select from private.payroll_payments p where p.cash_transaction_id=new.id)
  ) then
    raise exception 'La transferencia de nómina requiere una obligación vinculada y una partida de pasivo.';
  end if;
  return null;
end $$;
create constraint trigger payroll_settlement_guard after insert or update on public.financial_transactions
  deferrable initially deferred for each row execute function private.check_payroll_settlement();

create function private.payroll_cash_read(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform private.payroll_require(p_org,'payroll.pay');
  return jsonb_build_object(
    'destinations',coalesce((
      select jsonb_agg(to_jsonb(target)||jsonb_build_object('total',target.total::text,'allocated',target.allocated::text)
        order by target.starts_on desc,target.employee_name,target.destination,target.label)
      from (
        select choices.*, l.id line_id,l.employee_name,p.id period_id,p.starts_on,p.ends_on,
          coalesce((select sum(payment.amount) from private.payroll_payments payment where payment.line_id=l.id
            and payment.destination=choices.destination and payment.item_id is not distinct from choices.item_id
            and private.payroll_payment_status(payment.cash_transaction_id) in ('posted','pending')),0) allocated
        from private.payroll_periods p join private.payroll_lines l on l.period_id=p.id
        cross join lateral (
          select 'employee'::text destination,null::uuid item_id,'Neto del colaborador'::text label,l.net_pay total
          union all select 'fund',null::uuid,'Fondetrefil',l.fund_deductions
          union all select 'obligation',i.id,i.label,i.amount from private.payroll_items i where i.line_id=l.id and i.category='obligation'
        ) choices
        where p.organization_id=p_org and p.approved_at is not null and choices.total>0
      ) target where target.allocated<target.total
    ),'[]'::jsonb),
    'payments',coalesce((
      select jsonb_agg(jsonb_build_object('id',p.id,'employee_name',l.employee_name,'destination',p.destination,
        'label',i.label,'amount',p.amount::text,'reference',p.reference,'paid_on',p.paid_on,'cash_reference',t.reference,
        'transaction_id',t.id,'location_id',t.location_id,'support_id',t.support_id,'reconciliation_support_id',p.reconciliation_support_id,
        'status',private.payroll_payment_status(t.id),'reconciled',p.reconciled_at is not null,
        'can_decide',p.registered_by<>auth.uid() and private.has_access(p_org,t.location_id,array['owner','admin']))
        order by p.paid_on desc,p.id)
      from private.payroll_payments p join private.payroll_lines l on l.id=p.line_id
      join public.financial_transactions t on t.id=p.cash_transaction_id
      left join private.payroll_items i on i.id=p.item_id where p.organization_id=p_org
        and private.has_access(p_org,t.location_id,array['owner','admin','treasury','accounting'])
    ),'[]'::jsonb));
end $$;

create function private.payroll_cash_action(p_org uuid,p_action text,p_data jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=private.payroll_require(p_org,'payroll.pay');
  payment private.payroll_payments;
  line private.payroll_lines;
  period private.payroll_periods;
  account public.accounts;
  account_counterpart public.accounts;
  tx public.financial_transactions;
  movement_id uuid;
  support uuid:=(p_data->>'support_id')::uuid;
  destination_value text:=p_data->>'destination';
  item uuid:=nullif(p_data->>'item_id','')::uuid;
  bank_reference text:=btrim(p_data->>'reference');
  days date:=(p_data->>'paid_on')::date;
  amount_value numeric;
  payable numeric;
  allocated numeric;
  notes text:=btrim(p_data->>'reason');
begin
  perform private.payroll_lock(p_org);
  case p_action
    when 'register' then
      select * into line from private.payroll_lines where organization_id=p_org and id=(p_data->>'line_id')::uuid;
      if not found then raise exception 'Liquidación no disponible.'; end if;
      select * into period from private.payroll_periods where id=line.period_id;
      if period.approved_at is null then raise exception 'El periodo requiere aprobación para admitir desembolsos.'; end if;
      if destination_value is null or destination_value not in ('employee','fund','obligation')
        or (destination_value='obligation')<>(item is not null) then raise exception 'Selecciona un destino de pago válido.'; end if;

      select * into account from public.accounts a where a.organization_id=p_org and a.id=(p_data->>'account_id')::uuid
        and a.active and a.kind in ('bank','cash','wallet','personal') and (a.kind<>'personal' or a.business_use_authorized_until>=days);
      if not found then raise exception 'Selecciona una cuenta de Caja activa y autorizada.'; end if;
      perform private.require_access(p_org,account.location_id,array['owner','admin','treasury','accounting']);
      select * into account_counterpart from public.accounts a where a.organization_id=p_org and a.location_id=account.location_id
        and a.id=(p_data->>'counterpart_id')::uuid and a.active and a.kind='ledger'
        and a.ledger_class=case destination_value when 'employee' then 'expense' else 'liability' end;
      if not found then raise exception 'Selecciona la cuenta contable correspondiente de la misma sede.'; end if;

      if support is null or not exists(select from public.attachments a where a.id=support
        and a.organization_id=p_org and a.location_id=account.location_id) then
        raise exception 'El desembolso requiere un comprobante de Caja de la misma sede.';
      end if;
      if bank_reference is null or length(bank_reference) not between 3 and 120 then raise exception 'Indica la referencia única del desembolso.'; end if;
      if days is null or days<period.starts_on or days>(now() at time zone 'America/Bogota')::date then
        raise exception 'Indica la fecha efectiva del desembolso.';
      end if;
      amount_value:=private.parse_money(p_data->>'amount');
      select * into payment from private.payroll_payments p where p.organization_id=p_org and lower(btrim(p.reference))=lower(bank_reference);
      if found then
        if payment.line_id<>line.id or payment.destination<>destination_value or payment.item_id is distinct from item
          or payment.amount<>amount_value or payment.paid_on<>days or not exists(
            select from public.financial_transactions t where t.id=payment.cash_transaction_id
              and t.support_id=support and t.request_fingerprint->>'account'=account.id::text
              and t.request_fingerprint->>'counterpart'=account_counterpart.id::text)
          or private.payroll_payment_status(payment.cash_transaction_id) not in ('pending','posted')
        then raise exception 'La referencia ya se usó para otro desembolso o fue anulada.'; end if;
        return payment.id;
      end if;
      if exists(select from public.financial_transactions t
        join public.attachments existing_support on existing_support.id=t.support_id
        join public.attachments current_support on current_support.id=support
        where t.organization_id=p_org and existing_support.sha256=current_support.sha256
          and private.payroll_payment_status(t.id) in ('pending','posted')) then
        raise exception 'El comprobante ya está aplicado a un movimiento de Caja.';
      end if;
      case destination_value
        when 'employee' then payable:=line.net_pay;
        when 'fund' then payable:=line.fund_deductions;
        when 'obligation' then select i.amount into payable from private.payroll_items i
          where i.id=item and i.line_id=line.id and i.category='obligation';
      end case;
      select coalesce(sum(p.amount),0) into allocated from private.payroll_payments p where p.line_id=line.id
        and p.destination=destination_value and p.item_id is not distinct from item
        and private.payroll_payment_status(p.cash_transaction_id) in ('posted','pending');
      if payable is null or amount_value>payable-allocated then raise exception 'El desembolso excede el saldo de la obligación.'; end if;

      insert into public.financial_transactions(organization_id,location_id,kind,occurred_on,description,party,category,
        idempotency_key,request_fingerprint,requested_by,support_id,source)
      values(p_org,account.location_id,case destination_value when 'employee' then 'salary' else 'payroll_settlement' end,days,
        'Desembolso de nómina · '||bank_reference,
        case destination_value when 'employee' then line.employee_name when 'fund' then 'Fondetrefil' else 'Obligaciones de ley' end,
        case destination_value when 'employee' then 'Nómina' when 'fund' then 'Fondetrefil · Pasivo' else 'Obligaciones laborales · Pasivo' end,
        'nomina:'||lower(bank_reference),jsonb_build_object('account',account.id,'counterpart',account_counterpart.id),actor,support,'payroll')
      returning id into movement_id;
      insert into public.transaction_entries(organization_id,location_id,transaction_id,account_id,debit,credit)
      values (p_org,account.location_id,movement_id,account.id,0,amount_value),
        (p_org,account.location_id,movement_id,account_counterpart.id,amount_value,0);
      insert into private.payroll_payments(organization_id,period_id,line_id,item_id,destination,
        amount,reference,paid_on,cash_transaction_id,registered_by)
      values(p_org,period.id,line.id,item,destination_value,amount_value,bank_reference,days,movement_id,actor)
      returning * into payment;
      if amount_value>=5000000 then
        insert into public.approvals(organization_id,location_id,transaction_id,reason_required,requested_by)
        values(p_org,account.location_id,movement_id,'Desembolso mayor o igual a COP 5.000.000',actor);
      else
        update public.financial_transactions set status='posted',updated_at=now() where id=movement_id;
      end if;
      perform private.payroll_audit(p_org,'cash.register',payment.id,bank_reference,null,to_jsonb(payment));
    when 'reconcile' then
      select * into payment from private.payroll_payments p where p.organization_id=p_org and p.id=(p_data->>'payment_id')::uuid;
      if not found then raise exception 'Desembolso no disponible.'; end if;
      select * into tx from public.financial_transactions where id=payment.cash_transaction_id for update;
      perform private.require_access(p_org,tx.location_id,array['owner','admin','treasury','accounting']);
      if private.payroll_payment_status(tx.id)<>'posted' then raise exception 'Solo se concilian desembolsos contabilizados y vigentes.'; end if;
      if payment.reconciled_at is not null then return payment.id; end if;
      if notes is null or length(notes) not between 8 and 500 then raise exception 'Describe cómo se verificó el desembolso con el extracto.'; end if;
      if support is null or not exists(select from public.attachments a where a.id=support
        and a.organization_id=p_org and a.location_id=tx.location_id) then
        raise exception 'Adjunta un soporte de conciliación de la misma sede.';
      end if;
      perform private.payroll_audit(p_org,'cash.reconcile',payment.id,notes,to_jsonb(payment),
        jsonb_build_object('actor',actor,'at',now(),'support_id',support));
      update private.payroll_payments set reconciled_by=actor,reconciled_at=now(),reconciliation_support_id=support where id=payment.id;
    else raise exception 'Acción de Caja inválida.';
  end case;
  return payment.id;
end $$;

create function public.payroll_periods(p_org uuid)
returns jsonb language sql stable security invoker set search_path='' as $$select private.payroll_periods_read(p_org)$$;
create function public.payroll_period_command(p_org uuid,p_action text,p_payload jsonb)
returns uuid language sql security invoker set search_path='' as $$select private.payroll_period_action(p_org,p_action,p_payload)$$;
create function public.payroll_cash(p_org uuid)
returns jsonb language sql stable security invoker set search_path='' as $$select private.payroll_cash_read(p_org)$$;
create function public.payroll_cash_command(p_org uuid,p_action text,p_data jsonb)
returns uuid language sql security invoker set search_path='' as $$select private.payroll_cash_action(p_org,p_action,p_data)$$;

revoke all on function private.payroll_input_version(private.payroll_periods), private.payroll_calculate(private.payroll_periods),
  private.payroll_pending_events(private.payroll_periods), private.payroll_employee_periodicity(uuid,date),
  private.payroll_payment_status(uuid), private.payroll_period_status(private.payroll_periods), private.check_payroll_settlement()
  from public,anon,authenticated;
revoke all on function public.payroll_periods(uuid), public.payroll_period_command(uuid,text,jsonb),
  public.payroll_cash(uuid), public.payroll_cash_command(uuid,text,jsonb),
  private.payroll_periods_read(uuid), private.payroll_period_action(uuid,text,jsonb),
  private.payroll_cash_read(uuid), private.payroll_cash_action(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.payroll_periods(uuid), public.payroll_period_command(uuid,text,jsonb),
  public.payroll_cash(uuid), public.payroll_cash_command(uuid,text,jsonb),
  private.payroll_periods_read(uuid), private.payroll_period_action(uuid,text,jsonb),
  private.payroll_cash_read(uuid), private.payroll_cash_action(uuid,text,jsonb) to authenticated;
