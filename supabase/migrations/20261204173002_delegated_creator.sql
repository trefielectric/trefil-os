-- The principal remains unique. Delegation is explicit and never inherited by new admins.
alter table plant_ops.access add column delegated boolean not null default false
  check (not delegated or profile='CREADOR');
create unique index plant_one_principal on plant_ops.access(profile)
  where profile='CREADOR' and not delegated;
drop index plant_ops.plant_one_creator;

create table plant_ops.creator_delegations (
  person uuid primary key references workforce.people(id),
  granted_at timestamptz not null default now(),
  basis text not null,
  revoked_at timestamptz,
  revoked_by uuid references workforce.people(id)
);
alter table plant_ops.creator_delegations enable row level security;
revoke all on plant_ops.creator_delegations from public,anon,authenticated;

-- Personal account control. No client can grant a creator profile through this function.
create function plant_ops.creator_delegates(p_revoke uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor workforce.people:=workforce.require_person();
begin
 if nullif(auth.jwt()->>'client_id','') is not null or not exists
   (select from plant_ops.access where person=actor.id and profile='CREADOR' and not delegated)
 then raise exception 'Solo el titular administra las delegaciones.' using errcode='42501'; end if;
 if p_revoke is not null then
   delete from plant_ops.access where person=p_revoke and delegated and profile='CREADOR';
   if not found then raise exception 'La delegación ya no está activa.'; end if;
   update plant_ops.creator_delegations set revoked_at=now(),revoked_by=actor.id
     where person=p_revoke and revoked_at is null;
 end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.full_name)),'[]'::jsonb)
   from plant_ops.access a join workforce.people p on p.id=a.person where a.delegated);
end $$;
create function public.creator_delegates(p_revoke uuid default null)
returns jsonb language sql security invoker set search_path='' as $$
 select plant_ops.creator_delegates(p_revoke)
$$;
revoke all on function plant_ops.creator_delegates(uuid),public.creator_delegates(uuid) from public,anon;
grant execute on function plant_ops.creator_delegates(uuid),public.creator_delegates(uuid) to authenticated;
notify pgrst,'reload schema';
