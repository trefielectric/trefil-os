-- Payroll dossiers and source records stay outside the exposed Data API schema.
insert into public.permissions(code, description) values
  ('payroll.read', 'Consultar los registros y resultados de Nómina'),
  ('payroll.manage', 'Administrar colaboradores, condiciones y retenciones'),
  ('payroll.sensitive', 'Consultar documentos y administrar datos bancarios de Nómina'),
  ('payroll.attendance', 'Registrar asistencia y solicitudes de los colaboradores'),
  ('payroll.decide', 'Decidir las novedades y solicitudes de los colaboradores'),
  ('payroll.calculate', 'Liquidar los periodos de Nómina'),
  ('payroll.approve', 'Aprobar condiciones salariales y liquidaciones'),
  ('payroll.pay', 'Conciliar las obligaciones de Nómina desde Caja'),
  ('payroll.rules', 'Administrar parámetros legales e indicadores de Nómina'),
  ('payroll.costs', 'Consultar costos laborales consolidados sin expedientes')
on conflict (code) do nothing;

insert into public.role_permissions(role_code, permission_code)
select r.code, p.code from public.roles r cross join public.permissions p
where r.code in ('owner', 'admin') and p.code like 'payroll.%'
on conflict do nothing;

create function private.payroll_has_permission(p_org uuid, p_code text)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(p_code like 'payroll.%', false)
     and nullif(auth.jwt()->>'client_id', '') is null
     and private.has_access(p_org, null, null)
     and exists (
       select from public.organization_members m
       join public.role_permissions permission on permission.role_code=m.role_code
       where m.organization_id=p_org and m.user_id=auth.uid() and m.active and m.all_locations
         and permission.permission_code=p_code
     )
$$;

create function private.payroll_require(p_org uuid, p_code text)
returns uuid language plpgsql stable security definer set search_path='' as $$
begin
  if not private.payroll_has_permission(p_org, p_code) then
    raise exception 'No tienes el permiso de Nómina requerido para esta acción.' using errcode='42501';
  end if;
  return auth.uid();
end $$;

-- Salary, event, calculation and payment mutations share an organization lock.
create function private.payroll_lock(p_org uuid)
returns void language sql volatile set search_path='' as $$
  select pg_advisory_xact_lock(hashtextextended('trefil-payroll:' || p_org::text, 0))
$$;

create table private.payroll_employees (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  full_name text not null check (length(full_name) between 2 and 180),
  document_type text not null check (length(document_type) between 1 and 32),
  document_number text not null check (length(document_number) between 1 and 40),
  birth_date date check (birth_date is null or isfinite(birth_date)),
  address text,
  email text,
  phone text,
  department text not null check (length(department) between 2 and 100),
  job_title text not null check (length(job_title) between 2 and 100),
  hired_on date not null check (isfinite(hired_on)),
  ended_on date check (ended_on is null or (isfinite(ended_on) and ended_on >= hired_on)),
  contract_type text not null check (length(contract_type) between 2 and 80),
  bank_name text,
  bank_account_type text,
  bank_account text,
  bank_holder text,
  bank_support text check (bank_support !~* '(https?://|data:|javascript:)'),
  emergency_contacts jsonb not null default '[]' check (jsonb_typeof(emergency_contacts)='array'),
  affiliations jsonb not null default '{}' check (jsonb_typeof(affiliations)='object'),
  documents jsonb not null default '[]' check (jsonb_typeof(documents)='array'),
  vacation_balance_on date check (isfinite(vacation_balance_on) and vacation_balance_on >= hired_on - 1),
  vacation_opening_days numeric(8,2) check (vacation_opening_days between 0 and 999999.99),
  vacation_opening_support text check (vacation_opening_support !~* '(https?://|data:|javascript:)'),
  active boolean not null default true check (active = (ended_on is null)),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  unique (organization_id, id),
  unique (organization_id, document_type, document_number),
  check (birth_date is null or birth_date < hired_on),
  check (num_nonnulls(bank_name, bank_account_type, bank_account, bank_holder, bank_support) in (0, 5)),
  check (num_nonnulls(vacation_balance_on, vacation_opening_days, vacation_opening_support) in (0, 3))
);

create table private.payroll_salaries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  employee_id uuid not null,
  effective_on date not null check (isfinite(effective_on)),
  monthly_salary numeric(16,2) not null check (monthly_salary between 0.01 and 99999999999999.99),
  monthly_hours numeric(7,2) not null check (monthly_hours between 1 and 744),
  weekly_hours numeric(5,2) not null check (weekly_hours between 1 and 168),
  minimum_salary_factor numeric(6,5) not null default 1 check (minimum_salary_factor > 0 and minimum_salary_factor <= 1),
  transport_eligible boolean not null default false,
  lunch_cost numeric(16,2) not null default 0 check (lunch_cost between 0 and 99999999999999.99),
  periodicity text not null default 'semimonthly' check (periodicity in ('semimonthly','monthly')),
  notes text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default statement_timestamp(),
  decided_by uuid references public.profiles(id),
  approved_by uuid references public.profiles(id),
  decision_reason text,
  decided_at timestamptz,
  foreign key (organization_id, employee_id) references private.payroll_employees(organization_id, id),
  check ((status = 'approved') = (approved_by is not null))
);
create unique index payroll_salaries_version on private.payroll_salaries(organization_id, employee_id, effective_on)
where status in ('pending', 'approved');

create table private.payroll_daily (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  employee_id uuid not null,
  work_date date not null check (isfinite(work_date)),
  present boolean not null,
  lunch boolean not null default false,
  check_in time,
  check_out time,
  notes text,
  created_by uuid not null references public.profiles(id),
  updated_by uuid not null references public.profiles(id),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  foreign key (organization_id, employee_id) references private.payroll_employees(organization_id, id),
  unique (organization_id, employee_id, work_date),
  check ((present and check_in is distinct from check_out and check_in is not null and check_out is not null)
     or (check_in is null and check_out is null)),
  check (present or not lunch)
);

create table private.payroll_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  employee_id uuid not null,
  kind text not null check (kind in ('overtime','absence','commission','fondetrefil','permission','vacation','adjustment')),
  start_on date not null check (isfinite(start_on)),
  end_on date not null check (isfinite(end_on) and end_on between start_on and start_on + 366),
  units numeric(8,2) check (units between 0.01 and 999999.99),
  concept text not null check (length(concept) between 1 and 100),
  amount numeric(16,2) check (amount between 0.01 and 99999999999999.99),
  paid boolean not null default true,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  support text check (support !~* '(https?://|data:|javascript:)'),
  source_ref text,
  notes text,
  starts_at time,
  ends_at time,
  taken_units numeric(8,2),
  taken_by uuid references public.profiles(id),
  taken_at timestamptz,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default statement_timestamp(),
  decided_by uuid references public.profiles(id),
  decision_reason text,
  decided_at timestamptz,
  foreign key (organization_id, employee_id) references private.payroll_employees(organization_id, id),
  check (kind not in ('overtime', 'commission', 'fondetrefil', 'adjustment') or start_on = end_on),
  check (kind <> 'overtime' or (units is not null and units <= 24)),
  check (kind not in ('commission','fondetrefil','adjustment') or amount is not null),
  check (kind <> 'commission' or source_ref is not null),
  check (kind <> 'fondetrefil' or support is not null),
  check (kind not in ('absence','permission','vacation') or (notes is not null and (paid or units is not null))),
  check (kind <> 'vacation' or (paid and units is not null)),
  check (num_nonnulls(taken_units,taken_by,taken_at)=0 or
     (kind='vacation' and status='approved' and taken_units between 0 and units and taken_by is not null and taken_at is not null)),
  check (kind not in ('absence','permission','vacation') or units is null or units <= end_on - start_on + 1),
  check ((starts_at is null and ends_at is null) or (kind='permission' and start_on=end_on and starts_at < ends_at and starts_at is not null and ends_at is not null))
);
create unique index payroll_sales_commission_reference on private.payroll_events(organization_id, lower(source_ref))
where kind='commission' and status in ('pending','approved');
create index payroll_events_by_employee_date on private.payroll_events(organization_id, employee_id, start_on);
create unique index payroll_overtime_active_type on private.payroll_events(organization_id, employee_id, start_on, lower(concept))
where kind='overtime' and status in ('pending','approved');

create table private.payroll_withholdings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  employee_id uuid not null,
  concept text not null check (length(concept) between 1 and 100),
  amount numeric(16,2) check (amount between 0.01 and 99999999999999.99),
  rate numeric(7,4) check (rate > 0 and rate <= 100),
  start_on date not null check (isfinite(start_on)),
  end_on date check (end_on is null or (isfinite(end_on) and end_on >= start_on)),
  support text not null check (support !~* '(https?://|data:|javascript:)'),
  active boolean not null default true,
  created_by uuid not null references public.profiles(id),
  updated_by uuid not null references public.profiles(id),
  created_at timestamptz not null default statement_timestamp(),
  updated_at timestamptz not null default statement_timestamp(),
  foreign key (organization_id, employee_id) references private.payroll_employees(organization_id, id),
  check (num_nonnulls(amount, rate) = 1)
);
create index payroll_withholdings_by_employee_date on private.payroll_withholdings(organization_id, employee_id, start_on);

create table private.payroll_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  effective_on date not null check (isfinite(effective_on)),
  effective_until date check (effective_until is null or (isfinite(effective_until) and effective_until >= effective_on)),
  source text not null check (length(source) between 2 and 600),
  minimum_salary numeric(16,2) not null check (minimum_salary between 0.01 and 99999999999999.99),
  transport_allowance numeric(16,2) not null check (transport_allowance between 0 and 99999999999999.99),
  transport_salary_limit numeric(16,2) check (transport_salary_limit between 0.01 and 99999999999999.99),
  contribution_floor numeric(16,2) check (contribution_floor between 0 and 99999999999999.99),
  contribution_ceiling numeric(16,2) check (contribution_ceiling between 0.01 and 99999999999999.99),
  health_employee_rate numeric(7,4) not null check (health_employee_rate between 0 and 100),
  pension_employee_rate numeric(7,4) not null check (pension_employee_rate between 0 and 100),
  health_employer_rate numeric(7,4) not null check (health_employer_rate between 0 and 100),
  pension_employer_rate numeric(7,4) not null check (pension_employer_rate between 0 and 100),
  arl_rate numeric(7,4) not null check (arl_rate between 0 and 100),
  compensation_rate numeric(7,4) not null check (compensation_rate between 0 and 100),
  parafiscal_rate numeric(7,4) not null check (parafiscal_rate between 0 and 100),
  bonus_rate numeric(7,4) not null check (bonus_rate between 0 and 100),
  severance_rate numeric(7,4) not null check (severance_rate between 0 and 100),
  severance_interest_rate numeric(7,4) not null check (severance_interest_rate between 0 and 100),
  vacation_rate numeric(7,4) not null check (vacation_rate between 0 and 100),
  vacation_days_year numeric(6,2) check (vacation_days_year > 0 and vacation_days_year <= 366),
  vacation_service_days_year numeric(6,2) check (vacation_service_days_year between 1 and 366),
  overtime_rates jsonb not null default '{}' check (jsonb_typeof(overtime_rates)='object'),
  ipc_rate numeric(7,4) check (ipc_rate between -100 and 100),
  minimum_increase_rate numeric(7,4) check (minimum_increase_rate between 0 and 100),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default statement_timestamp(),
  unique(organization_id, effective_on),
  check ((vacation_days_year is null) = (vacation_service_days_year is null)),
  check (contribution_ceiling is null or contribution_floor is null or contribution_ceiling >= contribution_floor)
);

create table private.payroll_audit_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  entity text not null,
  entity_id uuid not null,
  reason text not null check (length(reason) between 2 and 1000),
  prior_value jsonb,
  new_value jsonb,
  actor_id uuid not null references public.profiles(id),
  occurred_at timestamptz not null default clock_timestamp()
);
create index payroll_audit_by_organization on private.payroll_audit_events(organization_id, occurred_at desc);

do $$
declare
  relation text;
begin
  foreach relation in array array[
    'payroll_employees','payroll_salaries','payroll_daily','payroll_events',
    'payroll_withholdings','payroll_rules','payroll_audit_events'
  ] loop
    execute format('alter table private.%I enable row level security', relation);
    execute format('revoke all on table private.%I from public, anon, authenticated', relation);
  end loop;
end $$;

create function private.payroll_audit(p_org uuid, p_entity text, p_id uuid, p_reason text, p_before jsonb, p_after jsonb)
returns void language sql volatile set search_path='' as $$
  insert into private.payroll_audit_events(organization_id, entity, entity_id, reason, prior_value, new_value, actor_id)
  values (p_org, p_entity, p_id, btrim(p_reason), p_before, p_after, auth.uid())
$$;

create function private.payroll_access(p_organization_id uuid)
returns text[] language sql stable security definer set search_path='' as $$
  select coalesce(array_agg(p.code order by p.code), '{}'::text[])
  from public.permissions p
  where p.code like 'payroll.%' and private.payroll_has_permission(p_organization_id, p.code)
$$;


-- Opening balances already include leave through the opening date. Later
-- service accrues only when dated rules cover every day in the calculation.
create function private.payroll_vacation_balance(p_org uuid, p_employee uuid, p_as_of date)
returns jsonb language sql stable set search_path='' as $$
  with employee as (
    select e.id, e.hired_on,
      case when e.vacation_balance_on<=p_as_of then e.vacation_balance_on end as opening_on,
      case when e.vacation_balance_on<=p_as_of then e.vacation_opening_days else 0 end as opening_days,
      least(p_as_of,e.ended_on) as accrual_end
    from private.payroll_employees e where e.organization_id=p_org and e.id=p_employee
  ), service as (
    select employee.*, greatest(hired_on,opening_on+1) as accrual_start
    from employee
  ), rule_coverage as (
    select s.id,
      least(r.effective_until,s.accrual_end) - greatest(r.effective_on,s.accrual_start) + 1 as service_days,
      r.vacation_days_year, r.vacation_service_days_year
    from service s
    join private.payroll_rules r on r.organization_id=p_org
      and r.effective_on<=s.accrual_end and coalesce(r.effective_until,s.accrual_end)>=s.accrual_start
      and s.accrual_start<=s.accrual_end and r.vacation_days_year is not null
  ), totals as (
    select s.id, s.opening_on,
      coalesce(sum(r.service_days),0) = greatest(s.accrual_end-s.accrual_start+1,0) as complete,
      s.opening_days+coalesce(sum(r.service_days*r.vacation_days_year/r.vacation_service_days_year),0) as accrued
    from service s left join rule_coverage r on r.id=s.id
    group by s.id,s.opening_on,s.opening_days,s.accrual_end,s.accrual_start
  ), leave_days as (
    select
      coalesce(sum(e.units) filter (where e.status='pending'),0) as requested,
      coalesce(sum(e.units) filter (where e.status='approved' and (e.taken_units is null or e.end_on>p_as_of)),0) as approved,
      coalesce(sum(e.taken_units) filter (where e.status='approved' and e.end_on<=p_as_of),0) as taken
    from totals t
    join private.payroll_events e on e.organization_id=p_org and e.employee_id=t.id
      and e.kind='vacation' and (t.opening_on is null or e.start_on>t.opening_on)
  )
  select jsonb_build_object(
    'employee_id',t.id,'as_of',p_as_of,'complete',t.complete,
    'accrued',case when t.complete then round(t.accrued,2) end,
    'requested',l.requested,'approved',l.approved,'taken',l.taken,
    'remaining',case when t.complete then round(t.accrued-l.approved-l.taken,2) end
  )
  from totals t cross join leave_days l
$$;

create function private.payroll_inputs(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  sensitive boolean;
begin
  perform private.payroll_require(p_organization_id, 'payroll.read');
  sensitive := private.payroll_has_permission(p_organization_id, 'payroll.sensitive');
  return jsonb_build_object(
    'permissions', private.payroll_access(p_organization_id),
    'employees', coalesce((select jsonb_agg(
      case when sensitive then to_jsonb(e) else to_jsonb(e) - array[
        'document_type','document_number','birth_date','address','email','phone','bank_name','bank_account_type',
        'bank_account','bank_holder','bank_support','emergency_contacts','affiliations','documents',
        'vacation_balance_on','vacation_opening_days','vacation_opening_support'
      ] end order by e.active desc, e.full_name, e.id
    ) from private.payroll_employees e where e.organization_id=p_organization_id), '[]'::jsonb),
    'salaries', coalesce((select jsonb_agg(to_jsonb(s) order by s.effective_on desc, s.id)
      from private.payroll_salaries s where s.organization_id=p_organization_id), '[]'::jsonb),
    'daily', coalesce((select jsonb_agg(to_jsonb(d) order by d.work_date desc, d.id)
      from private.payroll_daily d where d.organization_id=p_organization_id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(
      case when sensitive then to_jsonb(e) else to_jsonb(e)-'support' end order by e.start_on desc, e.id
    ) from private.payroll_events e where e.organization_id=p_organization_id), '[]'::jsonb),
    'withholdings', coalesce((select jsonb_agg(
      case when sensitive then to_jsonb(w) else to_jsonb(w)-'support' end order by w.start_on desc, w.id
    ) from private.payroll_withholdings w where w.organization_id=p_organization_id), '[]'::jsonb),
    'rules', coalesce((select jsonb_agg(to_jsonb(r) order by r.effective_on desc, r.id)
      from private.payroll_rules r where r.organization_id=p_organization_id), '[]'::jsonb),
    'vacation_balances', coalesce((select jsonb_agg(
        private.payroll_vacation_balance(p_organization_id,e.id,(statement_timestamp() at time zone 'America/Bogota')::date)
        order by e.full_name,e.id
      ) from private.payroll_employees e where e.organization_id=p_organization_id), '[]'::jsonb),
    'audit', case when sensitive then coalesce((select jsonb_agg(to_jsonb(a) order by a.occurred_at desc)
      from (select * from private.payroll_audit_events where organization_id=p_organization_id
            order by occurred_at desc limit 100) a), '[]'::jsonb) else '[]'::jsonb end
  );
end $$;

create function public.payroll_access(p_organization_id uuid)
returns text[] language sql stable security invoker set search_path='' as $$
  select private.payroll_access(p_organization_id)
$$;
create function public.payroll_inputs(p_organization_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.payroll_inputs(p_organization_id)
$$;

revoke all on function private.payroll_has_permission(uuid,text), private.payroll_require(uuid,text),
  private.payroll_lock(uuid), private.payroll_audit(uuid,text,uuid,text,jsonb,jsonb),
  private.payroll_vacation_balance(uuid,uuid,date)
from public, anon, authenticated;
revoke all on function private.payroll_access(uuid), private.payroll_inputs(uuid),
  public.payroll_access(uuid), public.payroll_inputs(uuid)
from public, anon, authenticated;
grant execute on function private.payroll_access(uuid), private.payroll_inputs(uuid),
  public.payroll_access(uuid), public.payroll_inputs(uuid)
to authenticated;

create function private.payroll_input_action(p_organization_id uuid, p_action text, p_data jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  actor uuid;
  result_id uuid;
  target_employee_id uuid;
  record_id uuid;
  required_permission text;
  reason text;
  previous_value jsonb;
  new_value jsonb;
  event_kind text;
  decision text;
  day date;
  last_day date;
  employee private.payroll_employees;
  employee_before private.payroll_employees;
  salary private.payroll_salaries;
  daily_record private.payroll_daily;
  event_record private.payroll_events;
  withholding private.payroll_withholdings;
  rule_record private.payroll_rules;
  preceding_rule private.payroll_rules;
  vacation_balance jsonb;
  sensitive_fields constant text[] := array[
    'document_type','document_number','birth_date','address','email','phone','bank_name','bank_account_type',
    'bank_account','bank_holder','bank_support','emergency_contacts','affiliations','documents',
    'vacation_balance_on','vacation_opening_days','vacation_opening_support'
  ];
begin
  perform private.payroll_require(p_organization_id, 'payroll.read');
  if coalesce(jsonb_typeof(p_data), '') <> 'object' or octet_length(p_data::text) > 32768 then
    raise exception 'Revisa los datos enviados a Nómina.' using errcode='22023';
  end if;

  reason := nullif(btrim(p_data->>'reason'), '');
  record_id := nullif(p_data->>'id', '')::uuid;
  target_employee_id := nullif(p_data->>'employee_id', '')::uuid;
  event_kind := p_data->>'kind';
  decision := p_data->>'status';
  required_permission := case p_action
    when 'save_employee' then 'payroll.manage'
    when 'save_salary' then 'payroll.manage'
    when 'decide_salary' then 'payroll.approve'
    when 'save_daily' then 'payroll.attendance'
    when 'save_event' then case when event_kind in ('commission', 'fondetrefil', 'adjustment')
                                    then 'payroll.manage' else 'payroll.attendance' end
    when 'decide_event' then 'payroll.decide'
    when 'mark_vacation_taken' then 'payroll.attendance'
    when 'save_withholding' then 'payroll.manage'
    when 'save_rule' then 'payroll.rules'
  end;
  if required_permission is null then
    raise exception 'La acción de Nómina no es válida.' using errcode='22023';
  end if;
  actor := private.payroll_require(p_organization_id, required_permission);
  perform private.payroll_lock(p_organization_id);

  if p_action in ('save_salary', 'save_daily', 'save_event', 'save_withholding') then
    select * into employee from private.payroll_employees e
      where e.organization_id=p_organization_id and e.id=target_employee_id;
    if employee.id is null then
      raise exception 'Selecciona un colaborador de esta organización.' using errcode='22023';
    end if;
  end if;

  case p_action
    when 'save_employee' then
      if record_id is not null then
        select * into employee_before from private.payroll_employees e
          where e.organization_id=p_organization_id and e.id=record_id;
        if employee_before.id is null then
          raise exception 'No se encontró el colaborador.' using errcode='22023';
        end if;
        if reason is null then
          raise exception 'Registra el motivo del cambio en la ficha.' using errcode='22023';
        end if;
        previous_value := to_jsonb(employee_before);
      end if;
      if record_id is null or p_data ?| sensitive_fields then
        perform private.payroll_require(p_organization_id, 'payroll.sensitive');
      end if;

      employee := jsonb_populate_record(employee_before, p_data
        - array['id','organization_id','created_by','created_at','updated_at']);
      employee.full_name := nullif(btrim(employee.full_name), '');
      employee.document_type := nullif(upper(btrim(employee.document_type)), '');
      employee.document_number := nullif(upper(btrim(employee.document_number)), '');
      employee.department := nullif(btrim(employee.department), '');
      employee.job_title := nullif(btrim(employee.job_title), '');
      employee.contract_type := nullif(btrim(employee.contract_type), '');
      employee.bank_name := nullif(btrim(employee.bank_name), '');
      employee.bank_account_type := nullif(btrim(employee.bank_account_type), '');
      employee.bank_account := nullif(btrim(employee.bank_account), '');
      employee.bank_holder := nullif(btrim(employee.bank_holder), '');
      employee.bank_support := nullif(btrim(employee.bank_support), '');
      employee.vacation_opening_support := nullif(btrim(employee.vacation_opening_support), '');
      employee.active := coalesce(employee.active, true);
      employee.emergency_contacts := coalesce(employee.emergency_contacts, '[]'::jsonb);
      employee.affiliations := coalesce(employee.affiliations, '{}'::jsonb);
      employee.documents := coalesce(employee.documents, '[]'::jsonb);

      if employee.active = (employee.ended_on is not null) then
        raise exception 'La ficha inactiva requiere fecha de retiro. La ficha activa no tiene fecha de retiro.' using errcode='22023';
      end if;
      if (employee.bank_name,employee.bank_account_type,employee.bank_account,employee.bank_holder,employee.bank_support)
         is distinct from
         (employee_before.bank_name,employee_before.bank_account_type,employee_before.bank_account,employee_before.bank_holder,employee_before.bank_support)
         and (reason is null or employee.bank_support is null) then
        raise exception 'Para cambiar la cuenta bancaria, registra el motivo y la referencia de la certificación.' using errcode='22023';
      end if;
      if (employee.vacation_balance_on,employee.vacation_opening_days,employee.vacation_opening_support)
         is distinct from
         (employee_before.vacation_balance_on,employee_before.vacation_opening_days,employee_before.vacation_opening_support) then
        if reason is null then
          raise exception 'Registra el motivo y el soporte del saldo inicial de vacaciones.' using errcode='22023';
        end if;
        if employee.vacation_balance_on>(statement_timestamp() at time zone 'America/Bogota')::date then
          raise exception 'El saldo inicial de vacaciones requiere una fecha ya cumplida.' using errcode='22023';
        end if;
        if exists(select from private.payroll_events e where e.organization_id=p_organization_id
          and e.employee_id=employee_before.id and e.kind='vacation' and e.status in ('pending','approved')
          and e.start_on<=employee.vacation_balance_on and e.end_on>employee.vacation_balance_on) then
          raise exception 'El saldo inicial no puede dividir una solicitud de vacaciones existente.' using errcode='22023';
        end if;
      end if;
      if jsonb_typeof(employee.emergency_contacts) <> 'array'
         or jsonb_typeof(employee.documents) <> 'array'
         or jsonb_typeof(employee.affiliations) <> 'object' then
        raise exception 'Revisa los contactos, afiliaciones y documentos de la ficha.' using errcode='22023';
      end if;
      if exists(
        select from jsonb_array_elements(employee.emergency_contacts) contact
        where jsonb_typeof(contact) <> 'object' or nullif(btrim(contact->>'name'), '') is null
          or nullif(btrim(contact->>'relationship'), '') is null or nullif(btrim(contact->>'phone'), '') is null
      ) or exists(
        select from jsonb_array_elements(employee.documents) document
        where jsonb_typeof(document) <> 'object' or nullif(btrim(document->>'name'), '') is null
          or nullif(btrim(document->>'reference'), '') is null
          or (document->>'reference') ~* '(https?://|data:|javascript:)'
      ) then
        raise exception 'Completa nombre, parentesco y teléfono de cada contacto y nombre y referencia de cada soporte.' using errcode='22023';
      end if;
      if record_id is null then
        insert into private.payroll_employees(
          organization_id,full_name,document_type,document_number,birth_date,address,email,phone,department,job_title,
          hired_on,ended_on,contract_type,bank_name,bank_account_type,bank_account,bank_holder,bank_support,
          emergency_contacts,affiliations,documents,vacation_balance_on,vacation_opening_days,vacation_opening_support,
          active,created_by
        ) values (
          p_organization_id,employee.full_name,employee.document_type,employee.document_number,employee.birth_date,
          employee.address,employee.email,employee.phone,employee.department,employee.job_title,employee.hired_on,
          employee.ended_on,employee.contract_type,employee.bank_name,employee.bank_account_type,employee.bank_account,
          employee.bank_holder,employee.bank_support,employee.emergency_contacts,employee.affiliations,
          employee.documents,employee.vacation_balance_on,employee.vacation_opening_days,employee.vacation_opening_support,
          employee.active,actor
        ) returning * into employee;
      else
        update private.payroll_employees e set
          full_name=employee.full_name, document_type=employee.document_type, document_number=employee.document_number,
          birth_date=employee.birth_date, address=employee.address, email=employee.email, phone=employee.phone,
          department=employee.department, job_title=employee.job_title, hired_on=employee.hired_on, ended_on=employee.ended_on,
          contract_type=employee.contract_type, bank_name=employee.bank_name, bank_account_type=employee.bank_account_type,
          bank_account=employee.bank_account, bank_holder=employee.bank_holder, bank_support=employee.bank_support,
          emergency_contacts=employee.emergency_contacts, affiliations=employee.affiliations, documents=employee.documents,
          vacation_balance_on=employee.vacation_balance_on, vacation_opening_days=employee.vacation_opening_days,
          vacation_opening_support=employee.vacation_opening_support, active=employee.active, updated_at=statement_timestamp()
        where e.organization_id=p_organization_id and e.id=record_id returning * into employee;
      end if;
      result_id := employee.id;
      new_value := to_jsonb(employee);
      reason := coalesce(reason, 'Creación de ficha');

    when 'save_salary' then
      day := nullif(p_data->>'effective_on', '')::date;
      if record_id is not null or day is null or not isfinite(day)
         or day < employee.hired_on or (employee.ended_on is not null and day > employee.ended_on) then
        raise exception 'La condición salarial requiere una fecha de vigencia dentro de la vinculación.' using errcode='22023';
      end if;
      reason := coalesce(reason, nullif(btrim(p_data->>'notes'), ''));
      if reason is null then
        raise exception 'Registra el motivo de la propuesta salarial.' using errcode='22023';
      end if;
      insert into private.payroll_salaries(
        organization_id,employee_id,effective_on,monthly_salary,monthly_hours,weekly_hours,minimum_salary_factor,
        transport_eligible,lunch_cost,periodicity,notes,created_by
      ) values (
        p_organization_id,employee.id,day,(p_data->>'monthly_salary')::numeric,(p_data->>'monthly_hours')::numeric,
        (p_data->>'weekly_hours')::numeric,coalesce(nullif(p_data->>'minimum_salary_factor','')::numeric,1),
        coalesce((p_data->>'transport_eligible')::boolean,false),coalesce(nullif(p_data->>'lunch_cost','')::numeric,0),
        coalesce(nullif(p_data->>'periodicity',''),'semimonthly'),p_data->>'notes',actor
      ) returning * into salary;
      result_id := salary.id;
      new_value := to_jsonb(salary);

    when 'decide_salary' then
      select * into salary from private.payroll_salaries s
        where s.organization_id=p_organization_id and s.id=record_id and s.status='pending';
      if salary.id is null or decision is null or decision not in ('approved', 'rejected') or reason is null then
        raise exception 'Selecciona una propuesta pendiente y registra la decisión y el motivo.' using errcode='22023';
      end if;
      if salary.created_by=actor then
        raise exception 'La propuesta salarial requiere una decisión de otro usuario autorizado.' using errcode='42501';
      end if;
      if decision='approved' then
        select * into rule_record from private.payroll_rules r
          where r.organization_id=p_organization_id and r.effective_on<=salary.effective_on
          and (r.effective_until is null or r.effective_until>=salary.effective_on)
          order by r.effective_on desc limit 1;
        if rule_record.id is null then
          raise exception 'Configura el parámetro legal vigente para aprobar la condición salarial.' using errcode='22023';
        end if;
        if salary.monthly_salary < round(rule_record.minimum_salary * salary.minimum_salary_factor, 2) then
          raise exception 'El salario propuesto es inferior al mínimo configurado para esta jornada.' using errcode='22023';
        end if;
      end if;
      previous_value := to_jsonb(salary);
      update private.payroll_salaries s set status=decision, decided_by=actor, decision_reason=reason,
        decided_at=statement_timestamp(), approved_by=case when decision='approved' then actor end
      where s.organization_id=p_organization_id and s.id=record_id returning * into salary;
      result_id := salary.id;
      new_value := to_jsonb(salary);

    when 'save_daily' then
      day := nullif(p_data->>'work_date','')::date;
      if day is null or not isfinite(day) or day < employee.hired_on or (employee.ended_on is not null and day > employee.ended_on) then
        raise exception 'Selecciona una fecha de asistencia dentro de la vinculación.' using errcode='22023';
      end if;
      select * into daily_record from private.payroll_daily d
      where d.organization_id=p_organization_id and d.employee_id=employee.id and d.work_date=day;
      if daily_record.id is not null then
        if reason is null then raise exception 'Registra el motivo de la corrección de asistencia.' using errcode='22023'; end if;
        previous_value := to_jsonb(daily_record);
      end if;
      insert into private.payroll_daily as daily(
        organization_id,employee_id,work_date,present,lunch,check_in,check_out,notes,created_by,updated_by
      ) values (
        p_organization_id,employee.id,day,(p_data->>'present')::boolean,coalesce((p_data->>'lunch')::boolean,false),
        nullif(p_data->>'check_in','')::time,nullif(p_data->>'check_out','')::time,nullif(btrim(p_data->>'notes'),''),
        actor,actor
      ) on conflict (organization_id,employee_id,work_date) do update set
        present=excluded.present, lunch=excluded.lunch, check_in=excluded.check_in, check_out=excluded.check_out,
        notes=excluded.notes, updated_by=excluded.updated_by, updated_at=statement_timestamp()
      returning * into daily_record;
      result_id := daily_record.id;
      new_value := to_jsonb(daily_record);
      reason := coalesce(reason, 'Registro de asistencia');

    when 'save_event' then
      day := nullif(p_data->>'start_on','')::date;
      last_day := coalesce(nullif(p_data->>'end_on','')::date, day);
      if record_id is not null or day is null or not isfinite(day) or not isfinite(last_day)
         or day < employee.hired_on or (employee.ended_on is not null and last_day > employee.ended_on) then
        raise exception 'Registra la novedad con fechas dentro de la vinculación.' using errcode='22023';
      end if;
      if event_kind='vacation' and day<=employee.vacation_balance_on then
        raise exception 'La solicitud debe empezar después del saldo inicial de vacaciones.' using errcode='22023';
      end if;
      insert into private.payroll_events(
        organization_id,employee_id,kind,start_on,end_on,units,concept,amount,paid,support,source_ref,notes,starts_at,ends_at,created_by
      ) values (
        p_organization_id,employee.id,event_kind,day,last_day,nullif(p_data->>'units','')::numeric,
        coalesce(nullif(btrim(p_data->>'concept'),''),event_kind),nullif(p_data->>'amount','')::numeric,
        coalesce((p_data->>'paid')::boolean,true),nullif(btrim(p_data->>'support'),''),
        nullif(btrim(p_data->>'source_ref'),''),nullif(btrim(p_data->>'notes'),''),
        nullif(p_data->>'starts_at','')::time,nullif(p_data->>'ends_at','')::time,actor
      ) returning * into event_record;
      result_id := event_record.id;
      new_value := to_jsonb(event_record);
      reason := coalesce(reason, 'Registro de novedad');

    when 'decide_event' then
      select * into event_record from private.payroll_events e
        where e.organization_id=p_organization_id and e.id=record_id
          and (e.status='pending' or (e.status='approved' and decision='cancelled' and e.taken_units is null));
      if event_record.id is null or decision is null or decision not in ('approved','rejected','cancelled') or reason is null then
        raise exception 'Selecciona una novedad disponible y registra la decisión y el motivo.' using errcode='22023';
      end if;
      if event_record.created_by=actor then
        raise exception 'La novedad requiere una decisión de otro usuario autorizado.' using errcode='42501';
      end if;
      if decision='approved' and event_record.kind in ('absence','permission','vacation') and exists(
        select from private.payroll_events e where e.organization_id=p_organization_id
          and e.employee_id=event_record.employee_id and e.status='approved'
          and e.kind in ('absence','permission','vacation')
          and daterange(e.start_on,e.end_on,'[]') && daterange(event_record.start_on,event_record.end_on,'[]')
          and (
            e.starts_at is null or event_record.starts_at is null
            or (e.starts_at < event_record.ends_at and event_record.starts_at < e.ends_at)
          )
      ) then
        raise exception 'La novedad ya se encuentra cubierta por un permiso, una ausencia o vacaciones aprobadas.' using errcode='22023';
      end if;
      if decision='approved' and event_record.kind='vacation' then
        if exists(select from private.payroll_employees e where e.id=event_record.employee_id
          and e.vacation_balance_on>=event_record.start_on) then
          raise exception 'La solicitud debe empezar después del saldo inicial de vacaciones.' using errcode='22023';
        end if;
        vacation_balance := private.payroll_vacation_balance(
          p_organization_id,event_record.employee_id,event_record.start_on-1
        );
        if not coalesce((vacation_balance->>'complete')::boolean,false) then
          raise exception 'Completa los parámetros históricos o registra un saldo inicial para validar las vacaciones.' using errcode='22023';
        end if;
        if (vacation_balance->>'remaining')::numeric<event_record.units then
          raise exception 'Los días solicitados superan el saldo de vacaciones disponible.' using errcode='22023';
        end if;
      end if;
      previous_value := to_jsonb(event_record);
      update private.payroll_events e set status=decision, decided_by=actor, decision_reason=reason, decided_at=statement_timestamp()
      where e.organization_id=p_organization_id and e.id=record_id returning * into event_record;
      result_id := event_record.id;
      new_value := to_jsonb(event_record);

    when 'mark_vacation_taken' then
      select * into event_record from private.payroll_events e
        where e.organization_id=p_organization_id and e.id=record_id and e.kind='vacation' and e.status='approved';
      if event_record.id is null or reason is null or nullif(p_data->>'units','') is null
         or event_record.end_on>(statement_timestamp() at time zone 'America/Bogota')::date then
        raise exception 'Selecciona vacaciones aprobadas que ya terminaron e indica los días y el motivo.' using errcode='22023';
      end if;
      previous_value := to_jsonb(event_record);
      update private.payroll_events e set taken_units=(p_data->>'units')::numeric, taken_by=actor, taken_at=statement_timestamp()
        where e.organization_id=p_organization_id and e.id=record_id returning * into event_record;
      result_id := event_record.id;
      new_value := to_jsonb(event_record);

    when 'save_withholding' then
      if record_id is not null then
        select * into withholding from private.payroll_withholdings w
          where w.organization_id=p_organization_id and w.employee_id=employee.id and w.id=record_id;
        if withholding.id is null or reason is null then
          raise exception 'Selecciona la retención existente y registra el motivo del cambio.' using errcode='22023';
        end if;
        previous_value := to_jsonb(withholding);
      end if;
      day := nullif(p_data->>'start_on','')::date;
      last_day := nullif(p_data->>'end_on','')::date;
      if day is null or not isfinite(day) or day < employee.hired_on
         or (employee.ended_on is not null and day > employee.ended_on) then
        raise exception 'La retención requiere una fecha de inicio dentro de la vinculación.' using errcode='22023';
      end if;
      if coalesce((p_data->>'active')::boolean,true) and exists(
        select from private.payroll_withholdings w where w.organization_id=p_organization_id
          and w.employee_id=employee.id and w.active and w.id is distinct from record_id
          and lower(w.concept)=lower(btrim(p_data->>'concept'))
          and daterange(w.start_on,w.end_on,'[]') && daterange(day,last_day,'[]')
      ) then
        raise exception 'Ya hay una retención activa del mismo concepto durante esa vigencia.' using errcode='22023';
      end if;
      if record_id is null then
        insert into private.payroll_withholdings(
          organization_id,employee_id,concept,amount,rate,start_on,end_on,support,active,created_by,updated_by
        ) values (
          p_organization_id,employee.id,nullif(btrim(p_data->>'concept'),''),nullif(p_data->>'amount','')::numeric,
          nullif(p_data->>'rate','')::numeric,day,last_day,nullif(btrim(p_data->>'support'),''),
          coalesce((p_data->>'active')::boolean,true),actor,actor
        ) returning * into withholding;
      else
        update private.payroll_withholdings w set
          concept=nullif(btrim(p_data->>'concept'),''),amount=nullif(p_data->>'amount','')::numeric,
          rate=nullif(p_data->>'rate','')::numeric,start_on=day,end_on=last_day,
          support=coalesce(nullif(btrim(p_data->>'support'),''),withholding.support),
          active=coalesce((p_data->>'active')::boolean,true),updated_by=actor,updated_at=statement_timestamp()
        where w.organization_id=p_organization_id and w.id=record_id returning * into withholding;
      end if;
      result_id := withholding.id;
      new_value := to_jsonb(withholding);
      reason := coalesce(reason, 'Registro de retención');

    when 'save_rule' then
      day := nullif(p_data->>'effective_on','')::date;
      last_day := nullif(p_data->>'effective_until','')::date;
      if record_id is not null or day is null or not isfinite(day)
         or (last_day is not null and (not isfinite(last_day) or last_day < day)) then
        raise exception 'Registra los parámetros con una vigencia válida.' using errcode='22023';
      end if;
      rule_record := jsonb_populate_record(null::private.payroll_rules, p_data);
      if jsonb_typeof(coalesce(rule_record.overtime_rates,'{}')) <> 'object' then
        raise exception 'Registra los recargos por tipo con su factor porcentual.' using errcode='22023';
      end if;
      if exists(
        select from jsonb_each(coalesce(rule_record.overtime_rates,'{}')) r(key, value)
        where length(btrim(r.key)) not between 1 and 100 or
           case when jsonb_typeof(r.value)='number' then (r.value #>> '{}')::numeric not between 0.0001 and 1000
                else true end
      ) then
        raise exception 'Los multiplicadores de extras deben ser positivos y hasta 1000%%.' using errcode='22023';
      end if;

      select * into preceding_rule from private.payroll_rules r
        where r.organization_id=p_organization_id and r.effective_on<day and r.effective_until is null
        order by r.effective_on desc limit 1;
      if preceding_rule.id is not null then
        update private.payroll_rules set effective_until=day-1 where id=preceding_rule.id
        returning to_jsonb(payroll_rules.*) into new_value;
        perform private.payroll_audit(p_organization_id,'save_rule',preceding_rule.id,
          'Fin de vigencia por nuevo parámetro',to_jsonb(preceding_rule),new_value);
      end if;
      if exists(
        select from private.payroll_rules r where r.organization_id=p_organization_id
          and daterange(r.effective_on,r.effective_until,'[]') && daterange(day,last_day,'[]')
      ) then
        raise exception 'Los parámetros legales se superponen con una vigencia existente.' using errcode='22023';
      end if;
      insert into private.payroll_rules(
        organization_id,effective_on,effective_until,source,minimum_salary,transport_allowance,transport_salary_limit,
        contribution_floor,contribution_ceiling,health_employee_rate,pension_employee_rate,health_employer_rate,
        pension_employer_rate,arl_rate,compensation_rate,parafiscal_rate,bonus_rate,severance_rate,
        severance_interest_rate,vacation_rate,vacation_days_year,vacation_service_days_year,
        overtime_rates,ipc_rate,minimum_increase_rate,created_by
      ) values (
        p_organization_id,day,last_day,nullif(btrim(rule_record.source),''),rule_record.minimum_salary,
        rule_record.transport_allowance,rule_record.transport_salary_limit,rule_record.contribution_floor,
        rule_record.contribution_ceiling,rule_record.health_employee_rate,rule_record.pension_employee_rate,
        rule_record.health_employer_rate,rule_record.pension_employer_rate,rule_record.arl_rate,
        rule_record.compensation_rate,rule_record.parafiscal_rate,rule_record.bonus_rate,rule_record.severance_rate,
        rule_record.severance_interest_rate,rule_record.vacation_rate,rule_record.vacation_days_year,
        rule_record.vacation_service_days_year,coalesce(rule_record.overtime_rates,'{}'),rule_record.ipc_rate,rule_record.minimum_increase_rate,actor
      ) returning * into rule_record;
      result_id := rule_record.id;
      new_value := to_jsonb(rule_record);
      reason := coalesce(reason, 'Definición de parámetros vigentes');
  end case;

  perform private.payroll_audit(p_organization_id,p_action,result_id,reason,previous_value,new_value);
  return result_id;
exception
  when check_violation or not_null_violation or invalid_text_representation
       or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'Revisa los campos obligatorios, formatos y valores permitidos de Nómina.' using errcode='22023';
  when unique_violation then
    raise exception 'Ya existe un registro de Nómina con esta identificación, concepto o vigencia.' using errcode='23505';
end $$;

create function public.payroll_input_action(p_organization_id uuid, p_action text, p_data jsonb)
returns uuid language sql security invoker set search_path='' as $$
  select private.payroll_input_action(p_organization_id, p_action, p_data)
$$;
revoke all on function private.payroll_input_action(uuid,text,jsonb), public.payroll_input_action(uuid,text,jsonb)
from public, anon, authenticated;
grant execute on function private.payroll_input_action(uuid,text,jsonb), public.payroll_input_action(uuid,text,jsonb)
to authenticated;
notify pgrst,'reload schema';
