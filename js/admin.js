// ============================================================
// Page Admin (toi seul) : valider les comptes, donner le droit de publier,
// gérer les catégories.
// ============================================================

const ROLES = {
  attente: "⏳ En attente",
  lecteur: "👀 Lecteur",
  publieur: "✍️ Publieur",
  admin: "👑 Admin",
};
let members = [];

async function loadMembers() {
  const { data, error } = await sb.from("profiles").select("id,email,display_name,role,created_at").order("created_at");
  if (error) throw new Error(dbError(error));
  members = data;
  updatePendingBadge();
  return data;
}

function updatePendingBadge() {
  const n = members.filter((m) => m.role === "attente").length;
  const b = document.getElementById("pending-badge");
  b.hidden = !n;
  b.textContent = n;
}

function adminHtml() {
  const counts = new Map();
  state.posts.forEach((p) => p.categories.forEach((c) => counts.set(c, (counts.get(c) || 0) + 1)));
  const sorted = [...members].sort((a, b) => (a.role === "attente" ? -1 : 0) - (b.role === "attente" ? -1 : 0));
  return `
  <h1 class="page-title">Admin</h1>
  <section class="panel">
    <h2>Membres</h2>
    <p class="muted small">Un ami crée son compte, puis tu choisis son rôle ici. Lecteur : lit les posts. Publieur : peut aussi publier. Toi seul modifies et supprimes.</p>
    <ul class="members">
      ${sorted.map((m) => `
      <li class="${m.role === "attente" ? "pending" : ""}">
        <div><b>${escapeHtml(m.display_name || "?")}</b><br><span class="muted small">pseudo : ${escapeHtml(loginPseudo(m))}</span></div>
        ${m.id === state.user.id ? "" : `<button type="button" class="icon-btn small" data-reset="${m.id}" aria-label="Nouveau mot de passe pour ${escapeHtml(m.display_name)}" title="Nouveau mot de passe">🔑</button>`}
        <select data-member="${m.id}" ${m.id === state.user.id ? "disabled" : ""} aria-label="Rôle de ${escapeHtml(m.display_name)}">
          ${Object.entries(ROLES).map(([r, l]) => `<option value="${r}" ${m.role === r ? "selected" : ""}>${l}</option>`).join("")}
        </select>
      </li>`).join("")}
    </ul>
  </section>
  <section class="panel">
    <h2>Catégories</h2>
    <ul class="cats-admin">
      ${state.categories.map((c) => `
      <li>
        <span>${escapeHtml(c.name)} <span class="muted small">(${counts.get(c.name) || 0})</span></span>
        <span>
          <button type="button" class="icon-btn small" data-cat-rename="${c.id}" aria-label="Renommer">✏️</button>
          <button type="button" class="icon-btn small" data-cat-delete="${c.id}" aria-label="Supprimer">🗑️</button>
        </span>
      </li>`).join("")}
    </ul>
  </section>`;
}

async function renderAdmin() {
  const page = document.getElementById("page-admin");
  page.innerHTML = `<p class="muted">Chargement…</p>`;
  try {
    await Promise.all([loadMembers(), loadCategories()]);
    page.innerHTML = adminHtml();
  } catch (err) {
    page.innerHTML = `<p class="form-msg">❌ ${escapeHtml(err.message)}</p>`;
  }
}

/** Renomme / retire une catégorie aussi dans tous les posts qui l'utilisent */
async function retagPosts(oldName, newName) {
  const touched = state.posts.filter((p) => p.categories.includes(oldName));
  for (const p of touched) {
    const cats = [...new Set(p.categories.map((c) => (c === oldName ? newName : c)).filter(Boolean))];
    await updatePost(p.id, { categories: cats });
  }
}

function setupAdmin() {
  const page = document.getElementById("page-admin");
  page.addEventListener("change", async (e) => {
    const id = e.target.dataset.member;
    if (!id) return;
    const role = e.target.value;
    const { error } = await sb.from("profiles").update({ role }).eq("id", id);
    if (error) {
      toast(`❌ ${dbError(error)}`);
      renderAdmin();
      return;
    }
    const m = members.find((x) => x.id === id);
    if (m) m.role = role;
    updatePendingBadge();
    toast(`${m?.display_name || "Membre"} : ${ROLES[role]}`);
    page.querySelector(`[data-member="${id}"]`)?.closest("li")?.classList.toggle("pending", role === "attente");
  });
  page.addEventListener("click", async (e) => {
    const reset = e.target.closest("[data-reset]");
    if (reset) {
      const m = members.find((x) => x.id === reset.dataset.reset);
      const pw = prompt(`Nouveau mot de passe pour ${m?.display_name} (6 caractères minimum) :`);
      if (!pw) return;
      if (pw.length < 6) {
        toast("6 caractères minimum.");
        return;
      }
      const { error } = await sb.rpc("admin_reset_password", { target: reset.dataset.reset, new_password: pw });
      toast(error ? `❌ ${dbError(error)}` : `Mot de passe changé : donne-le à ${m?.display_name}.`);
      return;
    }
    const ren = e.target.closest("[data-cat-rename]");
    const del = e.target.closest("[data-cat-delete]");
    const cat = state.categories.find((c) => String(c.id) === (ren?.dataset.catRename || del?.dataset.catDelete));
    if (!cat) return;
    try {
      if (ren) {
        const name = prompt("Nouveau nom :", cat.name)?.trim().replace(/\s+/g, " ");
        if (!name || name === cat.name) return;
        if (state.categories.some((c) => c.id !== cat.id && plain(c.name) === plain(name))) {
          toast("Cette catégorie existe déjà.");
          return;
        }
        const { error } = await sb.from("categories").update({ name }).eq("id", cat.id);
        if (error) throw new Error(dbError(error));
        await retagPosts(cat.name, name);
        toast("Catégorie renommée.");
      } else {
        const n = state.posts.filter((p) => p.categories.includes(cat.name)).length;
        if (!confirm(`Supprimer la catégorie « ${cat.name} »${n ? ` ? Elle sera retirée de ${n} post${n > 1 ? "s" : ""}` : ""} ?`)) return;
        const { error } = await sb.from("categories").delete().eq("id", cat.id);
        if (error) throw new Error(dbError(error));
        await retagPosts(cat.name, "");
        toast("Catégorie supprimée.");
      }
    } catch (err) {
      toast(`❌ ${err.message}`);
    }
    renderAdmin();
  });
}
