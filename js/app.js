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
  form.querySelector(".signup-only").hidden = mode !== "signup";
  form.password.autocomplete = mode === "signup" ? "new-password" : "current-password";
  form.querySelector("button[type=submit]").textContent = mode === "signup" ? "Créer mon compte" : "Se connecter";
  form.querySelector(".form-msg").textContent = "";
}

function authError(error) {
  const m = error?.message || "";
  if (/Invalid login credentials/i.test(m)) return "E-mail ou mot de passe incorrect.";
  if (/already registered|already exists/i.test(m)) return "Ce compte existe déjà : connecte-toi.";
  if (/Email not confirmed/i.test(m)) return "Confirme d'abord ton e-mail (regarde tes mails).";
  if (/Password should be|weak/i.test(m)) return "Mot de passe trop faible (6 caractères minimum).";
  if (/rate limit/i.test(m)) return "Trop d'essais : réessaie dans quelques minutes.";
  if (/fetch|network/i.test(m)) return "Pas de connexion internet.";
  return m || "Erreur de connexion.";
}

async function submitAuth(e) {
  e.preventDefault();
  const form = $("auth-form");
  const msg = form.querySelector(".form-msg");
  const email = form.email.value.trim();
  const password = form.password.value;
  if (!email || password.length < 6) {
    msg.textContent = "E-mail et mot de passe (6 caractères minimum) obligatoires.";
    return;
  }
  const btn = form.querySelector("button[type=submit]");
  btn.disabled = true;
  msg.textContent = "…";
  try {
    if (authMode === "signup") {
      const name = form.name.value.trim();
      if (!name) {
        msg.textContent = "Indique ton prénom ou pseudo.";
        return;
      }
      const { data, error } = await sb.auth.signUp({ email, password, options: { data: { display_name: name } } });
      if (error) throw error;
      if (!data.session) {
        msg.textContent = "📧 Compte créé : clique sur le lien reçu par e-mail, puis connecte-toi.";
        setAuthMode("login");
        form.querySelector(".form-msg").textContent = "📧 Compte créé : clique sur le lien reçu par e-mail, puis connecte-toi.";
        return;
      }
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }
    form.password.value = "";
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
    if (shared && (add.url || add.file)) runAnalyze();
  } catch (err) {
    $("page-news").innerHTML = `<p class="form-msg">❌ ${escapeHtml(err.message)} <button type="button" class="link-btn" onclick="location.reload()">Réessayer</button></p>`;
  }
}

// ---------- Mon compte ----------

function openMe() {
  const d = $("me-dialog");
  const f = d.querySelector("form");
  f.name.value = state.profile?.display_name || "";
  $("me-info").textContent = `${state.profile?.email || ""} · ${ROLES[state.profile?.role] || ""}`;
  f.querySelector(".form-msg").textContent = "";
  d.showModal();
}

async function saveMe() {
  const f = $("me-dialog").querySelector("form");
  const name = f.name.value.trim();
  if (!name) return;
  const { error } = await sb.rpc("set_display_name", { new_name: name });
  if (error) {
    f.querySelector(".form-msg").textContent = `❌ ${dbError(error)}`;
    return;
  }
  state.profile.display_name = name;
  $("me-dialog").close();
  toast("Nom enregistré.");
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
