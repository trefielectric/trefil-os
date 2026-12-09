create or replace function control_pagos.read_snapshot_2026() returns jsonb
language sql stable security definer set search_path = '' as $$
  select convert_from(doc.content, 'UTF8')::jsonb
  from control_pagos.releases as release
  join developer.recovered_documents as doc on doc.sha256_hex = release.snapshot_sha
  where doc.source_url is null
    and doc.source_path = 'TREFIL os/01 - Documentación original/2026/2. Control de pagos'
    and (
      (
        release.audience = 'internal'
        and auth.uid() is not null
        and nullif(auth.jwt()->>'client_id', '') is null
        and exists (
          select 1
          from workforce.people as person
          where person.user_id = auth.uid()
            and person.active
            and person.removed_at is null
            and workforce.has_permission(person, 'debts_view')
        )
      )
      or (
        release.audience = 'public'
        and jornada.preview_enabled()
      )
    )
$$;

comment on function control_pagos.read_snapshot_2026() is
  'Read-only historical payment snapshot for active workforce profiles with debts_view permission, or the public demo snapshot when preview is enabled.';

notify pgrst, 'reload schema';
