// ============================================================
// Accès aux données (Supabase). Les droits sont vérifiés par la base elle-même.
// ============================================================

const sb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});

const state = {
  user: null, // compte Supabase
  profile: null, // { id, email, display_name, role }
  posts: [],
  categories: [],
  signed: new Map(), // chemin de fichier → lien signé temporaire
};

const canPublish = () => ["publieur", "admin"].includes(state.profile?.role);
const isAdmin = () => state.profile?.role === "admin";

function dbError(error, fallback = "Erreur de la base de données.") {
  const m = error?.message || "";
  if (/JWT|session|expired/i.test(m)) return "Session expirée : reconnecte-toi.";
  if (/row-level security|permission denied/i.test(m)) return "Tu n'as pas le droit de faire ça.";
  if (/Failed to fetch|NetworkError|network/i.test(m)) return "Pas de connexion internet.";
  return m || fallback;
}

async function loadProfile() {
  const { data: { user } } = await sb.auth.getUser();
  state.user = user;
  if (!user) {
    state.profile = null;
    return null;
  }
  const { data, error } = await sb.from("profiles").select("id,email,display_name,role").eq("id", user.id).maybeSingle();
  if (error) throw new Error(dbError(error));
  state.profile = data;
  return data;
}

async function loadCategories() {
  const { data, error } = await sb.from("categories").select("id,name").order("name");
  if (error) throw new Error(dbError(error));
  state.categories = data.sort((a, b) => a.name.localeCompare(b.name, "fr", { sensitivity: "base" }));
  return state.categories;
}

async function loadPosts() {
  const { data, error } = await sb.from("posts").select("*").order("created_at", { ascending: false }).limit(1000);
  if (error) throw new Error(dbError(error));
  state.posts = data;
  return data;
}

/** Liens temporaires vers les fichiers privés (vignettes, images) */
async function signPaths(paths) {
  const missing = [...new Set(paths.filter((p) => p && !state.signed.has(p)))];
  if (!missing.length) return;
  const { data, error } = await sb.storage.from(CONFIG.BUCKET).createSignedUrls(missing, 60 * 60 * 6);
  if (error) return;
  data.forEach((d) => d.signedUrl && state.signed.set(d.path, d.signedUrl));
}

async function uploadFile(path, blob) {
  const { error } = await sb.storage.from(CONFIG.BUCKET).upload(path, blob, { contentType: blob.type || "application/octet-stream", upsert: false });
  if (error) throw new Error(dbError(error, "Envoi du fichier impossible."));
  return path;
}

async function removeFiles(paths) {
  const list = paths.filter(Boolean);
  if (list.length) await sb.storage.from(CONFIG.BUCKET).remove(list);
}

/** Demande à l'IA (fonction serveur « analyze ») une description + des catégories */
async function analyze(input) {
  return callAnalyze({ ...input, categories: state.categories.map((c) => c.name) });
}

/** Demande à l'IA d'autres sources (recherche Google) qui confirment ou contredisent le post */
async function findSources({ title, description, url }) {
  let r;
  try {
    r = await callAnalyze({ mode: "sources", title: title || "", description: description || "", url: url || "" });
  } catch (err) {
    if (/injoignable/.test(err.message)) {
      throw new Error("La recherche de sources a été coupée avant la fin. Garde l'appli ouverte et l'écran allumé pendant la recherche, puis réessaie. Si ça recommence, vérifie que la fonction « analyze » a bien été redéployée dans Supabase.");
    }
    throw err;
  }
  // ancienne version de la fonction (elle ne connaît pas la recherche de sources)
  if (!r || !Array.isArray(r.confirm)) {
    throw new Error("La fonction IA sur Supabase n'est pas à jour : remplace le code de « analyze » par le nouveau index.ts, puis Deploy.");
  }
  return r;
}

/** Le post a-t-il au moins une source ? */
const hasSources = (s) => Boolean(s && (s.confirm?.length || s.refute?.length));

async function callAnalyze(body) {
  const { data, error } = await sb.functions.invoke("analyze", { body });
  if (error) {
    let msg = "";
    try {
      msg = (await error.context?.json())?.error || "";
    } catch {
      /* réponse non JSON */
    }
    if (!msg && /Failed to send|fetch/i.test(error.message || "")) msg = "La fonction IA est injoignable (pas encore installée dans Supabase ?).";
    const status = error.context?.status;
    if (!msg && (status === 504 || status === 546)) msg = "L'IA a mis trop de temps à répondre (limite de Supabase) : réessaie.";
    throw new Error(msg || `${error.message || "L'IA n'a pas répondu."}${status ? ` (${status})` : ""}`);
  }
  return data;
}

/** Crée les catégories qui n'existent pas encore ; renvoie les noms avec l'orthographe de la base */
async function ensureCategories(names) {
  const out = [];
  for (const raw of names) {
    const name = String(raw || "").trim().replace(/\s+/g, " ").slice(0, 40);
    if (!name) continue;
    let cat = state.categories.find((c) => plain(c.name) === plain(name));
    if (!cat) {
      const { data, error } = await sb.from("categories").insert({ name, created_by: state.user.id }).select("id,name").single();
      if (error && !/duplicate/i.test(error.message)) throw new Error(dbError(error));
      if (data) {
        cat = data;
        state.categories.push(cat);
        state.categories.sort((a, b) => a.name.localeCompare(b.name, "fr", { sensitivity: "base" }));
      } else {
        await loadCategories();
        cat = state.categories.find((c) => plain(c.name) === plain(name));
      }
    }
    if (cat && !out.includes(cat.name)) out.push(cat.name);
  }
  return out;
}

// Colonne « sources » absente (le script 003_sources.sql n'a pas encore été lancé) ?
const missingSourcesColumn = (error) => /sources/i.test(error?.message || "") && /column|schema cache/i.test(error?.message || "");
const SOURCES_SQL_MSG = "Sources non enregistrées : lance d'abord supabase/003_sources.sql dans Supabase (SQL Editor).";

async function createPost(post) {
  const row = { ...post, author_id: state.user.id, author_name: state.profile.display_name || "" };
  let { data, error } = await sb.from("posts").insert(row).select().single();
  if (error && missingSourcesColumn(error) && "sources" in row) {
    delete row.sources;
    ({ data, error } = await sb.from("posts").insert(row).select().single());
    if (!error) toast(SOURCES_SQL_MSG);
  }
  if (error) throw new Error(dbError(error));
  state.posts.unshift(data);
  return data;
}

async function updatePost(id, fields) {
  const { data, error } = await sb.from("posts").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", id).select().single();
  if (error && missingSourcesColumn(error)) throw new Error(SOURCES_SQL_MSG);
  if (error) throw new Error(dbError(error));
  const i = state.posts.findIndex((p) => p.id === id);
  if (i >= 0) state.posts[i] = data;
  return data;
}

async function deletePost(post) {
  const { error } = await sb.from("posts").delete().eq("id", post.id);
  if (error) throw new Error(dbError(error));
  state.posts = state.posts.filter((p) => p.id !== post.id);
  await removeFiles([post.media_path, post.thumb_path]).catch(() => {});
}
