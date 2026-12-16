-- No role grants. An access manager explicitly assigns each employee's payroll functions.
create table private.payroll_team_rights(
 person uuid primary key references workforce.people(id) on delete cascade,
 identity_id uuid not null, codes text[] not null, updated_by uuid not null, updated_at timestamptz default now());
create table private.payroll_team_log(person uuid,actor uuid,changed timestamptz default now(),prior text[],current_codes text[]);
alter table private.payroll_team_rights enable row level security;
alter table private.payroll_team_log enable row level security;
revoke all on private.payroll_team_rights,private.payroll_team_log from public,anon,authenticated;
create function public.trefil_payroll_rights(p_person uuid,p_codes text[]) returns text[] language plpgsql security definer set search_path='' as $$
declare u workforce.people:=workforce.require_person(); target workforce.people; previous text[];
begin
 if nullif(auth.jwt()->>'client_id','') is not null or not workforce.has_permission(u,'people_manage') or not workforce.has_permission(u,'roles_manage') then raise exception 'Se requiere administración de Equipo.';end if;
 select * into strict target from workforce.people where id=p_person and active and user_id is not null for update;
 select codes into previous from private.payroll_team_rights where person=p_person and identity_id=target.user_id;
 if p_codes is null then return coalesce(previous,'{}');end if;
 if p_person=u.id then raise exception 'Otro administrador de Equipo debe asignar tus permisos.';end if;
 if not (p_codes <@ array['read','manage','sensitive','attendance','decide','calculate','approve','rules']) or (cardinality(p_codes)>0 and not ('read'=any(p_codes))) then raise exception 'Permisos no válidos.';end if;
 insert into private.payroll_team_rights(person,identity_id,codes,updated_by) values(p_person,target.user_id,p_codes,u.id)
 on conflict(person) do update set codes=excluded.codes,identity_id=excluded.identity_id,updated_by=excluded.updated_by,updated_at=now();
 insert into private.payroll_team_log(person,actor,prior,current_codes) values(p_person,u.id,previous,p_codes);
 return p_codes;
end $$;
revoke all on function public.trefil_payroll_rights(uuid,text[]) from public,anon;
grant execute on function public.trefil_payroll_rights(uuid,text[]) to authenticated;
alter function private.payroll_has_permission(uuid,text) rename to payroll_institutional_permission;
create function private.payroll_has_permission(p_org uuid,p_code text)
returns boolean language sql stable security definer set search_path='' as $$
select private.payroll_institutional_permission(p_org,p_code) or (
 nullif(auth.jwt()->>'client_id','') is null and
 exists(select from workforce.people w join public.organizations o on o.id=p_org and o.slug='trefielectric'
 join private.payroll_team_rights k on k.person=w.id and k.identity_id=w.user_id
 where w.user_id=auth.uid() and w.active and p_code like 'payroll.%'
 and not exists(select from public.profiles f where f.id=w.user_id and not f.active)
 and 'read'=any(k.codes) and p_code=any(array(select 'payroll.'||unnest(k.codes)))))
$$;
revoke all on function private.payroll_has_permission(uuid,text) from public,anon,authenticated;
create function public.trefil_payroll_session() returns jsonb language plpgsql security definer set search_path='' as $$
declare org uuid; actor workforce.people;
begin
 select id into strict org from public.organizations where slug='trefielectric';
 actor:=workforce.require_person();
 if not private.payroll_has_permission(org,'payroll.read') then return null;end if;
 -- Existing payroll audit records reference profiles, never grant financial membership.
 insert into public.profiles(id,display_name) values(actor.user_id,actor.full_name) on conflict(id) do nothing;
 return jsonb_build_object('organization',org,'permissions',private.payroll_access(org));
end $$;
revoke all on function public.trefil_payroll_session() from public,anon;
grant execute on function public.trefil_payroll_session() to authenticated;
