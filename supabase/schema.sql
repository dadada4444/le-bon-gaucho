-- ============================================================
-- Le Bon Gaucho : base de données (à coller une fois dans Supabase → SQL Editor → Run)
-- Rôles : attente (vient de s'inscrire) → lecteur → publieur ; admin = toi.
-- Le tout premier compte créé devient automatiquement admin.
-- ============================================================

-- ---------- Profils (un par compte) ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  display_name text not null default '',
  role text not null default 'attente' check (role in ('attente', 'lecteur', 'publieur', 'admin')),
  created_at timestamptz not null default now()
);

-- Rôle de la personne connectée (utilisé par toutes les règles)
create or replace function public.my_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select role from public.profiles where id = auth.uid()), 'aucun');
$$;

-- Création automatique du profil à l'inscription ; le premier compte devient admin
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name, role)
  values (
    new.id,
    new.email,
    coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), split_part(new.email, '@', 1)),
    case when exists (select 1 from public.profiles where role = 'admin') then 'attente' else 'admin' end
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;

drop policy if exists "profil : soi-même ou admin" on public.profiles;
create policy "profil : soi-même ou admin" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.my_role() = 'admin');

drop policy if exists "profil : l'admin change les rôles" on public.profiles;
create policy "profil : l'admin change les rôles" on public.profiles
  for update to authenticated
  using (public.my_role() = 'admin')
  with check (public.my_role() = 'admin');

-- Chacun peut changer son nom affiché (et rien d'autre)
create or replace function public.set_display_name(new_name text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.profiles set display_name = left(trim(new_name), 40) where id = auth.uid();
$$;

-- ---------- Catégories (communes à tous) ----------
create table if not exists public.categories (
  id bigint generated always as identity primary key,
  name text not null check (length(trim(name)) between 1 and 40),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists categories_name_unique on public.categories (lower(name));

alter table public.categories enable row level security;

drop policy if exists "catégories : lecture" on public.categories;
create policy "catégories : lecture" on public.categories
  for select to authenticated
  using (public.my_role() in ('lecteur', 'publieur', 'admin'));

drop policy if exists "catégories : ajout par les publieurs" on public.categories;
create policy "catégories : ajout par les publieurs" on public.categories
  for insert to authenticated
  with check (public.my_role() in ('publieur', 'admin') and created_by = auth.uid());

drop policy if exists "catégories : l'admin modifie" on public.categories;
create policy "catégories : l'admin modifie" on public.categories
  for update to authenticated
  using (public.my_role() = 'admin');

drop policy if exists "catégories : l'admin supprime" on public.categories;
create policy "catégories : l'admin supprime" on public.categories
  for delete to authenticated
  using (public.my_role() = 'admin');

insert into public.categories (name) values
  ('Économie'), ('Écologie'), ('Politique'), ('Société'), ('Histoire'), ('Sciences'),
  ('Travail'), ('Santé'), ('Éducation'), ('International'), ('Médias'), ('Culture')
on conflict do nothing;

-- ---------- Posts ----------
create table if not exists public.posts (
  id bigint generated always as identity primary key,
  url text,
  kind text not null default 'article' check (kind in ('article', 'video', 'image', 'texte')),
  title text not null default '',
  description text not null default '',
  source text not null default '',
  thumbnail_url text,
  media_path text,
  thumb_path text,
  categories text[] not null default '{}',
  sources jsonb, -- { claim, verdict, confirm: [{title,url,site,summary}], refute: [...], checked_at }
  author_id uuid references auth.users (id) on delete set null,
  author_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists posts_created_at on public.posts (created_at desc);
create index if not exists posts_categories on public.posts using gin (categories);

alter table public.posts enable row level security;

drop policy if exists "posts : lecture" on public.posts;
create policy "posts : lecture" on public.posts
  for select to authenticated
  using (public.my_role() in ('lecteur', 'publieur', 'admin'));

drop policy if exists "posts : ajout par les publieurs" on public.posts;
create policy "posts : ajout par les publieurs" on public.posts
  for insert to authenticated
  with check (public.my_role() in ('publieur', 'admin') and author_id = auth.uid());

drop policy if exists "posts : l'admin modifie" on public.posts;
create policy "posts : l'admin modifie" on public.posts
  for update to authenticated
  using (public.my_role() = 'admin')
  with check (public.my_role() = 'admin');

drop policy if exists "posts : l'admin supprime" on public.posts;
create policy "posts : l'admin supprime" on public.posts
  for delete to authenticated
  using (public.my_role() = 'admin');

-- ---------- Fichiers (captures, vidéos) : dossier privé ----------
insert into storage.buckets (id, name, public, file_size_limit)
values ('media', 'media', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

drop policy if exists "media : lecture" on storage.objects;
create policy "media : lecture" on storage.objects
  for select to authenticated
  using (bucket_id = 'media' and public.my_role() in ('lecteur', 'publieur', 'admin'));

drop policy if exists "media : envoi par les publieurs" on storage.objects;
create policy "media : envoi par les publieurs" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'media' and public.my_role() in ('publieur', 'admin'));

drop policy if exists "media : l'admin supprime" on storage.objects;
-- (et chaque publieur peut supprimer ses propres fichiers temporaires, ex. vidéo déjà analysée)
create policy "media : l'admin supprime" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'media'
    and (public.my_role() = 'admin' or (name like 'tmp/%' and owner_id = auth.uid()::text))
  );

-- ---------- Droits d'accès de base (les règles ci-dessus filtrent ensuite) ----------
revoke all on public.profiles, public.categories, public.posts from anon;
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.categories, public.posts to authenticated;
revoke execute on function public.my_role(), public.set_display_name(text) from public, anon;
grant execute on function public.my_role(), public.set_display_name(text) to authenticated;

-- ---------- Mot de passe oublié : l'admin en donne un nouveau ----------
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
