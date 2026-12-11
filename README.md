# Le Bon Gaucho

Appli web (installable sur Android) pour garder les articles, vidéos YouTube, posts Instagram et images
à ressortir pendant les débats. L'IA (Gemini) décrit chaque contenu et propose des catégories.

https://dadada4444.github.io/le-bon-gaucho/

## Fonctionnement
- **Comptes** : pseudo + mot de passe, sans e-mail (en interne, « Léa » devient l'identifiant lea@lebongaucho.fr, jamais utilisé pour envoyer un mail). Le premier compte créé est **admin** ; il peut redonner un mot de passe à un membre (🔑).
  Les suivants sont « en attente » jusqu'à ce que l'admin leur donne un rôle (lecteur ou publieur).
- **Ajouter** (publieurs) : un lien, une vidéo, une image ou un texte → l'IA propose le type, le titre,
  la description et 1 à 3 catégories → on corrige → on publie. Les nouvelles catégories restent disponibles.
- **Partage Android** : une fois l'appli installée (menu ⋮ de Chrome → « Installer l'application »),
  « Partager → Le Bon Gaucho » depuis Instagram, YouTube, Chrome ou la galerie.
- **News** : les derniers posts, badge « Nouveau » depuis la dernière visite, filtres par période,
  dates et catégories, recherche.
- Seul l'admin modifie ou supprime un post.

## Installation côté Supabase (une seule fois)
1. **SQL Editor** → coller `supabase/schema.sql` → Run (puis `supabase/002_mot_de_passe_admin.sql` si la base a été créée avant).
2. **Authentication → Sign In / Providers → Email** : désactiver « Confirm email ».
3. **Edge Functions** → « Deploy a new function » → « Via Editor » → nom `analyze` →
   coller `supabase/functions/analyze/index.ts` → Deploy. Dans ses réglages, désactiver
   « Verify JWT » (la fonction vérifie elle-même la personne connectée).
4. **Edge Functions → Secrets** : ajouter `GEMINI_API_KEY` = ta clé Gemini (aistudio.google.com).

## Sécurité
- `js/config.js` ne contient que l'adresse du projet et la clé *publishable*, prévues pour être publiques.
  Les règles de la base (RLS) décident qui lit, publie, modifie.
- La clé Gemini n'est **que** dans les secrets Supabase. Ne jamais mettre dans ce dépôt public la clé
  *secret / service_role*, le mot de passe de la base ou la clé Gemini.
