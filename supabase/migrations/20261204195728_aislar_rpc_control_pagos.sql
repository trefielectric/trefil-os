alter function public.control_pagos_snapshot_2026() set schema control_pagos;
alter function control_pagos.control_pagos_snapshot_2026() rename to read_snapshot_2026;

create function public.control_pagos_snapshot_2026() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select control_pagos.read_snapshot_2026()
$$;

grant usage on schema control_pagos to anon, authenticated;
revoke all on function control_pagos.read_snapshot_2026(), public.control_pagos_snapshot_2026()
from public, anon, authenticated;
grant execute on function control_pagos.read_snapshot_2026(), public.control_pagos_snapshot_2026()
to anon, authenticated;
notify pgrst, 'reload schema';
