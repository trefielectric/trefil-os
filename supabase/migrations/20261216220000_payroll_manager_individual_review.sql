-- Decisión individual solicitada para el gerente verificado. No afecta caja ni pagos.
alter table private.payroll_team_rights add column individual_review boolean not null default false;
update private.payroll_team_rights k set individual_review=true from workforce.people w
where k.person=w.id and k.identity_id=w.user_id and w.active and w.access_role='admin' and w.id='295414e6-5220-4846-90e3-3108be941704';
create function private.payroll_individual_review() returns boolean language sql stable security definer set search_path='' as $$
select exists(select from private.payroll_team_rights k join workforce.people w on w.id=k.person and w.user_id=k.identity_id where k.identity_id=auth.uid() and w.active and w.access_role='admin' and k.individual_review and k.codes @> array['read','approve','decide'] and workforce.has_permission(w,'roles_manage') and workforce.has_permission(w,'people_manage'))
$$;
revoke all on function private.payroll_individual_review() from public,anon,authenticated;
do $$
declare src text;
begin
 src:=pg_get_functiondef('private.payroll_input_action(uuid,text,jsonb)'::regprocedure);
 if position('salary.created_by=actor then' in src)=0 or position('event_record.created_by=actor then' in src)=0 then raise exception 'Revisar versión de novedades';end if;
 execute replace(replace(src,'salary.created_by=actor then','salary.created_by=actor and not private.payroll_individual_review() then'),'event_record.created_by=actor then','event_record.created_by=actor and not private.payroll_individual_review() then');
 src:=pg_get_functiondef('private.payroll_period_action(uuid,text,jsonb)'::regprocedure);
 if position('previous.calculated_by=actor then' in src)=0 then raise exception 'Revisar versión de períodos';end if;
 execute replace(src,'previous.calculated_by=actor then','previous.calculated_by=actor and not private.payroll_individual_review() then');
end $$;
