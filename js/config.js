// Adresse du projet Supabase et clé « publishable » : elles sont faites pour être publiques.
// La sécurité vient des règles de la base (voir supabase/schema.sql).
// Ne JAMAIS mettre ici la clé « secret / service_role » ni la clé Gemini.
const CONFIG = {
  SUPABASE_URL: "https://hpgpidceyfqmblhcsjia.supabase.co",
  SUPABASE_KEY: "sb_publishable_HBLhCM1S2eSvMNvjsLDMiA_B_CMGRJ9",
  BUCKET: "media",
  MAX_UPLOAD_MB: 50,
};
