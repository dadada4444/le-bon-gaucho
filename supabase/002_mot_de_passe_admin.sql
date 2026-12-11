-- ============================================================
-- Le Bon Gaucho : l'admin peut donner un nouveau mot de passe à un membre
-- (pas d'e-mail dans l'appli, donc pas de « mot de passe oublié » automatique).
-- À coller dans Supabase → SQL Editor → Run.
-- ============================================================
create or replace function public.admin_reset_password(target uuid, new_password text)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if public.my_role() <> 'admin' then
    raise exception 'Réservé à l''admin.';
  end if;
  if length(coalesce(new_password, '')) < 6 then
    raise exception 'Mot de passe trop court (6 caractères minimum).';
  end if;
  update auth.users
     set encrypted_password = extensions.crypt(new_password, extensions.gen_salt('bf')),
         updated_at = now()
   where id = target;
end;
$$;

revoke execute on function public.admin_reset_password(uuid, text) from public, anon;
grant execute on function public.admin_reset_password(uuid, text) to authenticated;
