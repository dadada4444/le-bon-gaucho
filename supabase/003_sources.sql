-- ============================================================
-- Le Bon Gaucho : sources qui confirment / contredisent un post
-- (trouvées par l'IA avec une recherche Google).
-- À coller dans Supabase → SQL Editor → Run (une seule fois).
-- Forme : { claim, verdict, confirm: [{title,url,site,summary}], refute: [...], checked_at }
-- ============================================================
alter table public.posts add column if not exists sources jsonb;
