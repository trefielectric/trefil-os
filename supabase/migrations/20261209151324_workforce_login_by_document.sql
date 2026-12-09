-- Route cédula logins to the Auth identity actually linked to the workforce
-- profile, instead of a historical duplicate synthetic Auth account.
create or replace function workforce.login_address(p_email text) returns text
language sql stable security definer set search_path='' as $$
  with candidates as (
    select distinct u.id,u.email
    from workforce.people p join auth.users u on u.id=p.user_id
    where p.active and p.removed_at is null and u.email_confirmed_at is not null
      and (
        (lower(btrim(p_email)) ~ '^[0-9a-f]{64}$' and p.identifier_hash=lower(btrim(p_email)))
        or lower(u.email)=lower(btrim(p_email))
        or lower(p.contact_email)=lower(btrim(p_email))
        or lower(p.email)=lower(btrim(p_email))
      )
  )
  select case when count(distinct id)=1 then min(email) end from candidates
$$;

-- The admin credential action must target the linked Auth user, which may
-- differ from an orphaned synthetic account left by earlier onboarding.
create or replace function workforce.invite_target(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor workforce.people:=workforce.require_person(); target workforce.people;
begin
  if not workforce.has_permission(actor,'access_manage') then
    raise exception 'Se requiere autorización para administrar accesos.' using errcode='42501';
  end if;
  select * into target from workforce.people where id=p_id and active and removed_at is null;
  if target.id is null then raise exception 'La persona no tiene acceso activo.' using errcode='22023'; end if;
  if target.id<>actor.id and exists(select from plant_ops.access a where a.person=target.id and a.profile='CREADOR') then
    raise exception 'La cuenta creadora administra sus propias credenciales.' using errcode='42501';
  end if;
  return jsonb_build_object(
    'identifier_hash',target.identifier_hash,
    'registered',target.user_id is not null,
    'user_id',target.user_id
  );
end $$;
notify pgrst,'reload schema';
