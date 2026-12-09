-- Administrators with user/access control can open the general work panel
-- without clocking in. Module-specific authorization remains in each RPC.
create or replace function jornada.check_request() returns void
language plpgsql security invoker set search_path='' as $$
declare path text:=current_setting('request.path',true);
begin
  if current_user<>'authenticated' then return; end if;
  if path='/rpc/workforce_preview_enabled' then return; end if;
  if path in (
    '/rpc/workforce_set_preview','/rpc/jornada_access','/rpc/jornada_snapshot',
    '/rpc/jornada_command','/rpc/jornada_history','/rpc/jornada_control',
    '/rpc/workforce_my_account','/rpc/workforce_save_person','/rpc/workforce_save_role',
    '/rpc/workforce_save_member_access','/rpc/workforce_invite_target',
    '/rpc/workforce_remove_person','/rpc/workforce_save_availability'
  ) then
    if nullif(auth.jwt()->>'client_id','') is not null then
      raise exception 'Usa tu sesión personal.' using errcode='42501';
    end if;
    return;
  end if;
  if path='/rpc/workforce_day' and nullif(auth.jwt()->>'client_id','') is null then
    if (jornada.entry()->'capabilities') ?| array['access_manage','people_manage','roles_manage'] then return; end if;
  end if;
  if path in ('/rpc/workforce_bootstrap_admin','/rpc/workforce_bootstrap_available') then return; end if;
  if not jornada.self_ready() then
    if exists (
      select from workforce.people p
      where p.user_id=auth.uid() and p.active and p.removed_at is null
        and p.access_role='admin' and workforce.has_permission(p,'access_manage')
    ) then return; end if;
    raise exception 'Abre Mi jornada y confirma tu plan antes de entrar.' using errcode='42501';
  end if;
end $$;
notify pgrst,'reload schema';
