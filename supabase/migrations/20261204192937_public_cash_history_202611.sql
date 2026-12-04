-- Public Caja 2026 is a fixed publication. Later uploads stay private.
create schema cash_publication;
revoke all on schema cash_publication from public, anon, authenticated, service_role;
grant usage on schema cash_publication to anon;

create view cash_publication.originals_2026
with (security_invoker = true) as
select d.id, d.filename, d.content, manifest.position
from developer.recovered_documents d
join (
  values
    (1, 'f9c5286c4b12c12f569876b8d64da99b0070613bb7123e3b025d79ecef4e6a50'),
    (2, 'ab653bf06ecf98a1bb19c53f4dcf5fe0a56df40128784bd980faa218f5ddb7f4'),
    (3, 'b0b5fb34d92c90e64215715e331e3a2fc033b674db6caf37179b01807ac756fc'),
    (4, 'b6a479dddbde5dd78a069b51f15db6ffa8cbb6b6d7bc9e68c071029274acb5bd'),
    (5, '278aefbe3453c14a20c4bcd82ef1f586e526f1603e89cf65bdf2cc0eff59676f'),
    (6, 'ba992b271c256f65ee8f9e3972a65a405b88b1a9e520d08d59bf605e1623c665'),
    (7, '535e3a56e324dca89df24c74e107fccbb2c49222e9cefaf64754cda1ff470ecf'),
    (8, '6322415ac7ebb54ab6470590ea3d61e90386523ae8b433a7cd07f2920622dcfe'),
    (9, 'b17d4fb925fbd16220657a5963f4c813a1ddb504dc60d31915105792fa6b58a8'),
    (10, '472ce044a0442254e846c4c8d6adcc4ec65dc2280a9b5a2908daad9eeda6f21a'),
    (11, '9ea50ac43feb4dfdeb83ae73c2b2b2f538724c97383c49f33b650f99420c6d75'),
    (12, '70f486ef9145c1c4610115db70a782212d305f0560f130890ec0cf9f2b965164'),
    (13, '7744edd799b7a2b08f9ac748e1e56b9b28055cb78201abb9d139d507c047757a'),
    (14, 'd09717444e5edd34e62f4afe4635ac3e6fd1e885d66ecda1c63bb2612a2bfc12'),
    (15, 'b2ef3589442135e66ee25d827da1da7f3a014f1f7614576bee69b2273e9765b5'),
    (16, 'a8a22e23dc8cc0e28337c356c12e3a80d68108e92e10f5d64fa0437647560ad6'),
    (17, '03a8c851ea2252f9cf741956c49f1784dae0b927003f72aed83865faeff11382'),
    (18, 'e36d0293de207ab4b5325a0a412f8453419b21b3ee7143572c7e54fe9222d9db'),
    (19, '8011d1373b095dd62be26454450447ffd26805fcff9762a74dca7348dcbb77e0'),
    (20, 'b3c9afc6f6939b39e42adb2896e3348d921acd2ee22e53dc9daa2db7bfa4802d'),
    (21, '6a9098f5047e02b78c6900e0ec7a4ecdbf5a214956bc18b554fe3a0bb183bd3b'),
    (22, '7ff8be28fce9c2323ff7e96b610a3304f2821b89925a9b0dcf4c99dadf3a1c24'),
    (23, '7db400275cd6debb4572c9174f436a02aca5c33e4671295ac7e267e5a2d9719d'),
    (24, '2a2774a830cb59ac5d469274da68ac7ba9e34fe00b3a877c2e63e79864b168f6'),
    (25, '768eb3112d4c919154a19fda76ea7322d2a4441bb170372f949eac8a193bf649'),
    (26, '3a4c7567d028f08ee0f245c63f63adb26f15111e8c85560c1b2bd762072eb871'),
    (27, '1e3da71eedc6a2077f4db34ee8f431cb38c04b4e22e1c1284c85053413784df8'),
    (28, '3dacd0186ac3966b739a0ebe911a693f67cb7de8136dc6968cf41925cfccb6cb'),
    (29, 'cb4161112a519311acaf91e89489a034f1203e44f751825059901e12846386bb'),
    (30, '40faa4b9946f3b314b7b644de7078aa071d66fc0797865810c1791f3fce7494c'),
    (31, 'fcdf1622177778a31cdfbfc063624b1e0df591f9dc91f89789ba206349065839')
) as manifest(position, sha256_hex) using (sha256_hex)
where d.source_url is not null
  and (
    d.source_path = 'TREFIL os/01 - Documentación original/2026/1. Manejo de caja'
    or starts_with(d.source_path, 'TREFIL os/01 - Documentación original/2026/1. Manejo de caja/')
  );
revoke all on cash_publication.originals_2026 from public, anon, authenticated, service_role;

create function cash_publication.history_202611() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when jornada.preview_enabled() then (
    select convert_from(d.content, 'UTF8')::jsonb
    from developer.recovered_documents d
    where d.filename = 'CorteCaja202611.json'
      and d.source_url is null
      and d.sha256_hex = '24844f474338d07940cf957478ec156ed88af06c48dc08f15248dc64df42c056'
  ) end
$$;

create function cash_publication.files_2026() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when jornada.preview_enabled() then (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', d.id, 'filename', d.filename, 'bytes', octet_length(d.content)
    ) order by d.position), '[]'::jsonb)
    from cash_publication.originals_2026 d
  ) end
$$;

create function cash_publication.file_2026(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when jornada.preview_enabled() then (
    select jsonb_build_object('filename', d.filename, 'content', encode(d.content, 'base64'))
    from cash_publication.originals_2026 d
    where d.id = p_id
  ) end
$$;

create function public.cash_history_public_202611() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select cash_publication.history_202611()
$$;

create function public.cash_history_public_files() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select cash_publication.files_2026()
$$;

create function public.cash_history_public_file(p_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select cash_publication.file_2026(p_id)
$$;

revoke all on function
  cash_publication.history_202611(),
  cash_publication.files_2026(),
  cash_publication.file_2026(uuid),
  public.cash_history_public_202611(),
  public.cash_history_public_files(),
  public.cash_history_public_file(uuid)
from public, anon, authenticated, service_role;

grant execute on function
  cash_publication.history_202611(),
  cash_publication.files_2026(),
  cash_publication.file_2026(uuid),
  public.cash_history_public_202611(),
  public.cash_history_public_files(),
  public.cash_history_public_file(uuid)
to anon;

notify pgrst, 'reload schema';
