alter table private.payroll_periods add column sheet_pay_date date, add column sheet_month_days smallint not null default 30 check(sheet_month_days between 1 and 31);
do $check$ begin if pg_get_functiondef('private.payroll_period_action(uuid,text,jsonb)'::regprocedure) <> $old$CREATE OR REPLACE FUNCTION private.payroll_period_action(p_org uuid, p_action text, p_payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid;
  entry record; field_value record;
  pay_period private.payroll_periods;
  previous private.payroll_periods;
  period_start date;
  period_end date;
  days numeric;
  frequency text:=coalesce(p_payload->>'periodicity','semimonthly');
begin
  case p_action
    when 'create','calculate','salary_draft' then actor:=private.payroll_require(p_org,'payroll.calculate');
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
      when 'salary_draft' then
        if previous.approved_at is not null or previous.calculated_at is not null then raise exception 'Periodo fuera de borrador.'; end if;
        if (p_payload->>'revision')::integer is distinct from previous.draft_revision then raise exception 'Actualiza la nómina para recuperar la última versión.'; end if;
        if jsonb_typeof(p_payload->'entries') is distinct from 'object' then raise exception 'Faltan las filas.'; end if;
        for entry in select * from jsonb_each(p_payload->'entries') loop
          if not (exists(select from private.payroll_intake i where i.org=p_org and i.employee_id is null and entry.key='i:'||i.id::text)
             or exists(select from private.payroll_employees e where e.organization_id=p_org and entry.key='e:'||e.id::text))
             or jsonb_typeof(entry.value)<>'object' or not entry.value ? 'days' then raise exception 'Fila inválida.'; end if;
          for field_value in select * from jsonb_each_text(entry.value) loop
            if field_value.key not in ('days','bonus','severance','interest') or coalesce(field_value.value,'') !~ '^[0-9]{1,12}([.][0-9]{1,2})?$' then raise exception 'Valor de borrador inválido.'; end if;
            if field_value.key='days' and field_value.value::numeric>30 then raise exception 'Máximo 30 días.'; end if;
          end loop;
        end loop;
        update private.payroll_periods set salary_draft=p_payload->'entries', draft_revision=draft_revision+1 where id=previous.id returning * into pay_period;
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
$old$ then raise exception 'Revisar cambios concurrentes'; end if; end $check$;
CREATE OR REPLACE FUNCTION private.payroll_period_action(p_org uuid, p_action text, p_payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid;
  entry record; field_value record;
  pay_period private.payroll_periods;
  previous private.payroll_periods;
  period_start date;
  period_end date;
  days numeric;
  frequency text:=coalesce(p_payload->>'periodicity','semimonthly');
begin
  case p_action
    when 'create','calculate','salary_draft' then actor:=private.payroll_require(p_org,'payroll.calculate');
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
      when 'salary_draft' then
        if previous.approved_at is not null or previous.calculated_at is not null then raise exception 'Periodo fuera de borrador.'; end if;
        if (p_payload->>'revision')::integer is distinct from previous.draft_revision then raise exception 'Actualiza la nómina para recuperar la última versión.'; end if;
        if jsonb_typeof(p_payload->'entries') is distinct from 'object' then raise exception 'Faltan las filas.'; end if;
        for entry in select * from jsonb_each(p_payload->'entries') loop
          if not (exists(select from private.payroll_intake i where i.org=p_org and i.employee_id is null and entry.key='i:'||i.id::text)
             or exists(select from private.payroll_employees e where e.organization_id=p_org and entry.key='e:'||e.id::text))
             or jsonb_typeof(entry.value)<>'object' or not entry.value ? 'days' then raise exception 'Fila inválida.'; end if;
          for field_value in select * from jsonb_each_text(entry.value) loop
            if field_value.key not in ('days','bonus','severance','interest','normal','holiday','extra','health','absence','saving','quick','credit','finance','admin','monthly') or coalesce(field_value.value,'') !~ '^[0-9]{1,12}([.][0-9]{1,2})?$' then raise exception 'Valor de borrador inválido.'; end if;
            if field_value.key='admin' and field_value.value not in ('0','1') then raise exception 'Grupo inválido.'; end if;
            if field_value.key in ('normal','holiday') and field_value.value::numeric>744 then raise exception 'Revisa las horas.'; end if;
            if field_value.key='days' and field_value.value::numeric>30 then raise exception 'Máximo 30 días.'; end if;
          end loop;
        end loop;
        if p_payload ? 'month_days' and previous.periodicity <> 'semimonthly' then raise exception 'La planilla requiere una quincena.'; end if;
        update private.payroll_periods set
          sheet_pay_date=case when p_payload ? 'pay_date' then nullif(p_payload->>'pay_date','')::date else previous.sheet_pay_date end,
          sheet_month_days=coalesce((p_payload->>'month_days')::smallint,previous.sheet_month_days),
          salary_draft=p_payload->'entries', draft_revision=draft_revision+1 where id=previous.id returning * into pay_period;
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