// ============================================================
// Le Bon Gaucho : démarrage, connexion, navigation
// ============================================================

const $ = (id) => document.getElementById(id);
let authMode = "login";
let started = false;

function show(screen) {
  $("auth-screen").hidden = screen !== "auth";
  $("wait-screen").hidden = screen !== "wait";
  $("app").hidden = screen !== "app";
}

// ---------- Connexion / inscription ----------

function setAuthMode(mode) {
  authMode = mode;
  document.querySelectorAll("[data-auth-tab]").forEach((t) => t.classList.toggle("active", t.dataset.authTab === mode));
  const form = $("auth-form");
  form.querySelectorAll(".signup-only").forEach((el) => (el.hidden = mode !== "signup"));
  form.password.autocomplete = mode === "signup" ? "new-password" : "current-password";
  form.querySelector("button[type=submit]").textContent = mode === "signup" ? "Créer mon compte" : "Se connecter";
  form.querySelector(".form-msg").textContent = "";
}

/**
 * Pas d'e-mail : Supabase a besoin d'un identifiant au format e-mail, on en fabrique un
 * à partir du pseudo (jamais affiché, aucun mail n'est envoyé). « Léa » → lea@lebongaucho.fr
 */
const LOGIN_DOMAIN = "lebongaucho.fr";
function pseudoSlug(pseudo) {
  return plain(pseudo).replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
const loginOf = (pseudo) => `${pseudoSlug(pseudo)}@${LOGIN_DOMAIN}`;

function authError(error) {
  const m = error?.message || "";
  if (/Invalid login credentials/i.test(m)) return "Pseudo ou mot de passe incorrect.";
  if (/already registered|already exists/i.test(m)) return "Ce pseudo est déjà pris : choisis-en un autre (ou connecte-toi si c'est le tien).";
  if (/Email not confirmed/i.test(m)) return "Compte pas encore activé : l'admin doit désactiver « Confirm email » dans Supabase.";
  if (/Password should be|weak/i.test(m)) return "Mot de passe trop faible (6 caractères minimum).";
  if (/rate limit/i.test(m)) return "Trop d'essais : réessaie dans quelques minutes.";
  if (/invalid.*email|email.*invalid/i.test(m)) return "Ce pseudo n'est pas accepté : utilise des lettres et des chiffres.";
  if (/fetch|network/i.test(m)) return "Pas de connexion internet.";
  return m || "Erreur de connexion.";
}

async function submitAuth(e) {
  e.preventDefault();
  const form = $("auth-form");
  const msg = form.querySelector(".form-msg");
  const pseudo = form.pseudo.value.trim().replace(/\s+/g, " ");
  const password = form.password.value;
  const slug = pseudoSlug(pseudo);
  if (slug.length < 2 || slug.length > 30) {
    msg.textContent = "Pseudo de 2 à 30 lettres ou chiffres.";
    return;
  }
  if (password.length < 6) {
    msg.textContent = "Mot de passe : 6 caractères minimum.";
    return;
  }
  if (authMode === "signup" && password !== form.password2.value) {
    msg.textContent = "Les deux mots de passe sont différents.";
    return;
  }
  const btn = form.querySelector("button[type=submit]");
  btn.disabled = true;
  msg.textContent = "…";
  try {
    if (authMode === "signup") {
      const { data, error } = await sb.auth.signUp({ email: loginOf(pseudo), password, options: { data: { display_name: pseudo } } });
      if (error) throw error;
      if (!data.session) throw new Error("Email not confirmed");
    } else {
      const { error } = await sb.auth.signInWithPassword({ email: loginOf(pseudo), password });
      if (error) throw error;
    }
    form.password.value = "";
    form.password2.value = "";
    await route();
  } catch (err) {
    msg.textContent = `❌ ${authError(err)}`;
  } finally {
    btn.disabled = false;
  }
}

async function logout() {
  await sb.auth.signOut().catch(() => {});
  state.posts = [];
  state.profile = null;
  $("me-dialog").close();
  show("auth");
}

// ---------- Navigation ----------

function currentRoute() {
  const r = location.hash.replace("#", "") || "news";
  if (r === "ajouter" && !canPublish()) return "news";
  if (r === "admin" && !isAdmin()) return "news";
  return ["news", "ajouter", "admin"].includes(r) ? r : "news";
}

async function renderRoute() {
  const r = currentRoute();
  document.querySelectorAll(".page").forEach((p) => (p.hidden = p.id !== `page-${r}`));
  document.querySelectorAll("[data-route]").forEach((a) => a.classList.toggle("active", a.dataset.route === r));
  if (r === "news") renderNews();
  if (r === "ajouter") renderAdd();
  if (r === "admin") renderAdmin();
}

/** Décide quel écran afficher selon la session et le rôle */
async function route() {
  let profile = null;
  try {
    profile = await loadProfile();
  } catch (err) {
    show("auth");
    $("auth-form").querySelector(".form-msg").textContent = `❌ ${err.message}`;
    return;
  }
  if (!state.user) {
    show("auth");
    return;
  }
  if (!profile || profile.role === "attente") {
    show("wait");
    return;
  }
  show("app");
  document.querySelectorAll(".publish-only").forEach((el) => (el.hidden = !canPublish()));
  document.querySelectorAll(".admin-only").forEach((el) => (el.hidden = !isAdmin()));
  if (!started) {
    started = true;
    setupNews();
    setupAdd();
    setupAdmin();
  }
  const shared = canPublish() && (await takeSharedContent());
  $("page-news").innerHTML = `<p class="muted">Chargement…</p>`;
  if (shared) location.hash = "#ajouter";
  await renderRoute();
  try {
    await refreshNews();
    if (isAdmin()) loadMembers().catch(() => {});
    if (currentRoute() === "ajouter") renderAdd();
    if (shared && (add.url || add.files.length)) runAnalyze();
  } catch (err) {
    $("page-news").innerHTML = `<p class="form-msg">❌ ${escapeHtml(err.message)} <button type="button" class="link-btn" onclick="location.reload()">Réessayer</button></p>`;
  }
}

// ---------- Mon compte ----------

const loginPseudo = (p) => String(p?.email || "").split("@")[0];

function openMe() {
  const d = $("me-dialog");
  const f = d.querySelector("form");
  f.name.value = state.profile?.display_name || "";
  f.password.value = "";
  $("me-info").textContent = `Pseudo de connexion : ${loginPseudo(state.profile)} · ${ROLES[state.profile?.role] || ""}`;
  f.querySelector(".form-msg").textContent = "";
  d.showModal();
}

async function saveMe() {
  const f = $("me-dialog").querySelector("form");
  const msg = f.querySelector(".form-msg");
  const name = f.name.value.trim();
  const password = f.password.value;
  if (password && password.length < 6) {
    msg.textContent = "Mot de passe : 6 caractères minimum.";
    return;
  }
  if (name && name !== state.profile.display_name) {
    const { error } = await sb.rpc("set_display_name", { new_name: name });
    if (error) {
      msg.textContent = `❌ ${dbError(error)}`;
      return;
    }
    state.profile.display_name = name;
  }
  if (password) {
    const { error } = await sb.auth.updateUser({ password });
    if (error) {
      msg.textContent = `❌ ${authError(error)}`;
      return;
    }
  }
  $("me-dialog").close();
  toast(password ? "Enregistré (nouveau mot de passe actif)." : "Enregistré.");
}

// ---------- Démarrage ----------

function init() {
  document.querySelectorAll("[data-auth-tab]").forEach((t) => t.addEventListener("click", () => setAuthMode(t.dataset.authTab)));
  $("auth-form").addEventListener("submit", submitAuth);
  document.querySelectorAll("[data-logout]").forEach((b) => b.addEventListener("click", logout));
  $("wait-check").addEventListener("click", route);
  $("me-btn").addEventListener("click", openMe);
  $("me-save").addEventListener("click", saveMe);
  $("me-dialog").querySelector("[data-close]").addEventListener("click", () => $("me-dialog").close());
  window.addEventListener("hashchange", () => {
    if (!$("app").hidden) {
      if (location.hash !== "#ajouter" && add.editing) resetAdd();
      renderRoute();
      window.scrollTo(0, 0);
    }
  });
  sb.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") show("auth");
  });
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  route();
}

init();
