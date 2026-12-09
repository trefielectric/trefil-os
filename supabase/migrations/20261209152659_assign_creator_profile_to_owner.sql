-- Give the authenticated owner the plant governance profile expected by
-- Production and Control Administrativo. Never replace another creator.
do $$
declare owner_id uuid := '7546f77d-0b0e-465b-ad4e-20d239262f95';
declare current_creator uuid;
begin
  if not exists (
    select from workforce.people
    where id=owner_id and active and removed_at is null and access_role='admin'
  ) then
    raise exception 'No se encontró el perfil administrativo activo esperado.';
  end if;
  select person into current_creator from plant_ops.access where profile='CREADOR';
  if current_creator is not null and current_creator<>owner_id then
    raise exception 'Ya existe otra persona asignada como Creador.';
  end if;
  insert into plant_ops.access(person,profile,rights)
  values(owner_id,'CREADOR','{}'::text[])
  on conflict(person) do update set profile='CREADOR',rights='{}'::text[];
end $$;
