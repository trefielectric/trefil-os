create schema control_pagos;
revoke all on schema control_pagos from public, anon, authenticated;

create table control_pagos.releases (
  audience text primary key check (audience in ('internal', 'public')),
  snapshot_sha text not null references developer.recovered_documents(sha256_hex),
  released_at timestamptz not null default statement_timestamp()
);
alter table control_pagos.releases enable row level security;
revoke all on control_pagos.releases from public, anon, authenticated;

create function public.control_pagos_snapshot_2026() returns jsonb
language sql stable security definer set search_path = '' as $$
  select convert_from(doc.content, 'UTF8')::jsonb
  from control_pagos.releases as release
  join developer.recovered_documents as doc on doc.sha256_hex = release.snapshot_sha
  where doc.source_url is null
    and doc.source_path = 'TREFIL os/01 - Documentación original/2026/2. Control de pagos'
    and release.audience = case
      when auth.uid() is not null
        and nullif(auth.jwt()->>'client_id', '') is null
        and exists (
          select 1
          from workforce.people as person
          join plant_ops.access as access on access.person = person.id
          where person.user_id = auth.uid()
            and person.active and person.removed_at is null
            and access.profile = 'CREADOR'
        ) then 'internal'
      when jornada.preview_enabled() then 'public'
    end
$$;
revoke all on function public.control_pagos_snapshot_2026() from public, anon, authenticated;
grant execute on function public.control_pagos_snapshot_2026() to anon, authenticated;
notify pgrst, 'reload schema';
