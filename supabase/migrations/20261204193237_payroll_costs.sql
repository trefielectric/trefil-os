create index payroll_periods_cost_scope
  on private.payroll_periods(organization_id, ends_on) where approved_at is not null;

create function private.payroll_costs(p_organization_id uuid, p_start_date date, p_end_date date)
returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform private.payroll_require(p_organization_id, 'payroll.costs');
  if p_start_date is null or p_end_date is null or not isfinite(p_start_date)
    or not isfinite(p_end_date) or p_start_date > p_end_date then
    raise exception 'Selecciona fechas de corte válidas.' using errcode='22023';
  end if;

  return (
    with approved_lines as (
      select l.id, l.department, l.position, l.lunch_cost,
        p.starts_on as period_start, p.ends_on as period_end
      from private.payroll_periods p
      join private.payroll_lines l on l.period_id=p.id and l.organization_id=p.organization_id
      where p.organization_id=p_organization_id and p.approved_at is not null
        and p.ends_on between p_start_date and p_end_date
    ), costs as (
      select l.period_start, l.period_end, l.department, l.position,
        case i.code when 'overtime' then 'Horas extra y recargos'
          when 'commission' then 'Comisiones'
          when 'adjustment' then 'Ajustes de nómina'
          else i.label end as concept,
        case when i.category='obligation' then i.employer_cost
             when i.category='deduction' then -i.amount
             else i.amount end as amount
      from approved_lines l
      join private.payroll_items i on i.line_id=l.id
      where i.category in ('earning','obligation')
        or (i.category='deduction' and i.code='unpaid_absence')
      union all
      select l.period_start, l.period_end, l.department, l.position, 'Almuerzo' as concept, l.lunch_cost
      from approved_lines l
    ), totals as (
      select period_start, period_end, department, position, concept, sum(amount)::text as amount
      from costs
      group by period_start, period_end, department, position, concept
      having sum(amount) <> 0
    )
    select coalesce(jsonb_agg(to_jsonb(t) order by t.period_end desc, t.department, t.position, t.concept), '[]'::jsonb)
    from totals t
  );
end;
$$;

create function public.payroll_costs(p_organization_id uuid, p_start_date date, p_end_date date)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.payroll_costs(p_organization_id, p_start_date, p_end_date)
$$;

revoke all on function private.payroll_costs(uuid,date,date),public.payroll_costs(uuid,date,date)
  from public,anon,authenticated;
grant execute on function private.payroll_costs(uuid,date,date),public.payroll_costs(uuid,date,date)
  to authenticated;
notify pgrst, 'reload schema';
