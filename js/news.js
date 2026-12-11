// ============================================================
// Page News : les derniers posts, avec filtres (période, catégories, recherche)
// et un badge « nouveau » sur ce qui est arrivé depuis la dernière visite.
// ============================================================

const LAST_VISIT_KEY = "bongaucho:last-visit";
const news = {
  period: "all", // all | new | 7 | 30 | custom
  from: "",
  to: "",
  cats: new Set(),
  q: "",
  open: new Set(), // posts dont la description est dépliée
  baseline: null, // date de la visite précédente
};

/** Date de la visite précédente (gardée pendant toute la session) */
function initLastVisit() {
  let base = null;
  try {
    base = sessionStorage.getItem(LAST_VISIT_KEY);
    if (base === null) {
      base = lsGet(LAST_VISIT_KEY, "");
      sessionStorage.setItem(LAST_VISIT_KEY, base);
    }
  } catch {
    base = lsGet(LAST_VISIT_KEY, "");
  }
  news.baseline = base ? new Date(base) : null;
  lsSet(LAST_VISIT_KEY, new Date().toISOString());
}

const isNew = (p) => news.baseline && new Date(p.created_at) > news.baseline;

function filteredPosts() {
  const now = Date.now();
  const q = plain(news.q);
  return state.posts.filter((p) => {
    const t = new Date(p.created_at).getTime();
    if (news.period === "new" && !isNew(p)) return false;
    if (news.period === "7" && t < now - 7 * 86400000) return false;
    if (news.period === "30" && t < now - 30 * 86400000) return false;
    if (news.period === "custom") {
      if (news.from && t < new Date(`${news.from}T00:00:00`).getTime()) return false;
      if (news.to && t > new Date(`${news.to}T23:59:59.999`).getTime()) return false;
    }
    if (news.cats.size && !p.categories.some((c) => news.cats.has(c))) return false;
    if (q && !plain(`${p.title} ${p.description} ${p.source} ${p.author_name} ${p.categories.join(" ")} ${p.url || ""}`).includes(q)) return false;
    return true;
  });
}

function thumbOf(p) {
  if (p.thumb_path) return state.signed.get(p.thumb_path) || "";
  if (p.media_path && p.kind === "image") return state.signed.get(p.media_path) || "";
  return safeUrl(p.thumbnail_url);
}

function postCard(p) {
  const k = KIND[p.kind] || KIND.article;
  const img = thumbOf(p);
  const url = safeUrl(p.url);
  const long = p.description.length > 260;
  const open = news.open.has(p.id);
  return `
  <article class="card${isNew(p) ? " is-new" : ""}" data-id="${p.id}">
    ${img ? `<a class="card-thumb" ${url ? `href="${escapeHtml(url)}" target="_blank" rel="noopener"` : ""}><img src="${escapeHtml(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" /></a>` : ""}
    <div class="card-body">
      <div class="card-meta">
        <span class="kind">${k.icon} ${k.label}</span>
        ${isNew(p) ? `<span class="new-pill">Nouveau</span>` : ""}
        ${p.source ? `<span>· ${escapeHtml(p.source)}</span>` : ""}
      </div>
      <h3>${url ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener">${escapeHtml(p.title || "(sans titre)")}</a>` : escapeHtml(p.title || "(sans titre)")}</h3>
      <p class="desc${long && !open ? " clamp" : ""}">${escapeHtml(p.description)}</p>
      ${long ? `<button type="button" class="link-btn" data-act="toggle">${open ? "Réduire" : "Lire la suite"}</button>` : ""}
      <div class="chips">${p.categories.map((c) => `<button type="button" class="chip small${news.cats.has(c) ? " on" : ""}" data-act="cat" data-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join("")}</div>
      <div class="card-foot">
        <span class="muted small">${escapeHtml(p.author_name || "?")} · ${timeLabel(p.created_at)}</span>
        <span class="card-actions">
          <button type="button" class="icon-btn small" data-act="share" aria-label="Partager">📤</button>
          ${isAdmin() ? `<button type="button" class="icon-btn small" data-act="edit" aria-label="Modifier">✏️</button><button type="button" class="icon-btn small" data-act="delete" aria-label="Supprimer">🗑️</button>` : ""}
        </span>
      </div>
    </div>
  </article>`;
}

function newsHtml() {
  const list = filteredPosts();
  const newCount = state.posts.filter(isNew).length;
  const periods = [
    ["all", "Tout"],
    ["new", `Nouveaux${newCount ? ` (${newCount})` : ""}`],
    ["7", "7 jours"],
    ["30", "30 jours"],
    ["custom", "Dates…"],
  ];
  const used = new Set(state.posts.flatMap((p) => p.categories));
  const cats = state.categories.map((c) => c.name).filter((n) => used.has(n) || news.cats.has(n));

  let groups = "";
  let lastDay = "";
  list.forEach((p) => {
    const d = dayLabel(p.created_at);
    if (d !== lastDay) {
      groups += `<h2 class="day">${escapeHtml(d)}</h2>`;
      lastDay = d;
    }
    groups += postCard(p);
  });

  const hello = news.baseline
    ? newCount
      ? `<b>${newCount} nouveau${newCount > 1 ? "x" : ""} post${newCount > 1 ? "s" : ""}</b> depuis ta dernière visite (${shortDate(news.baseline)}).`
      : `Rien de neuf depuis ta dernière visite (${shortDate(news.baseline)}).`
    : `Bienvenue ! ${state.posts.length} post${state.posts.length > 1 ? "s" : ""} pour l'instant.`;

  return `
    <section class="hello">${hello}</section>
    <section class="filters">
      <input type="search" class="search" placeholder="🔎 Rechercher (titre, sujet, auteur…)" value="${escapeHtml(news.q)}" data-input="q" />
      <div class="chips scroll">${periods.map(([v, l]) => `<button type="button" class="chip${news.period === v ? " on" : ""}" data-act="period" data-period="${v}">${l}</button>`).join("")}</div>
      ${news.period === "custom" ? `<div class="dates">
        <label>Du <input type="date" data-input="from" value="${news.from}" max="${isoDay(Date.now())}" /></label>
        <label>au <input type="date" data-input="to" value="${news.to}" max="${isoDay(Date.now())}" /></label>
      </div>` : ""}
      ${cats.length ? `<div class="chips scroll">${cats.map((c) => `<button type="button" class="chip cat${news.cats.has(c) ? " on" : ""}" data-act="cat" data-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join("")}</div>` : ""}
      ${news.cats.size || news.period !== "all" || news.q ? `<p class="small muted">${list.length} résultat${list.length > 1 ? "s" : ""} · <button type="button" class="link-btn" data-act="reset">tout effacer</button></p>` : ""}
    </section>
    <section class="feed">${groups || `<p class="empty">${state.posts.length ? "Aucun post ne correspond à ces filtres." : canPublish() ? "Aucun post pour l'instant : touche « ＋ Ajouter » pour publier le premier !" : "Aucun post pour l'instant."}</p>`}</section>`;
}

function renderNews() {
  const page = document.getElementById("page-news");
  const search = page.querySelector(".search");
  const hadFocus = search && document.activeElement === search;
  const caret = hadFocus ? search.selectionStart : 0;
  page.innerHTML = newsHtml();
  if (hadFocus) {
    const s = page.querySelector(".search");
    s.focus();
    s.setSelectionRange(caret, caret);
  }
}

async function refreshNews() {
  await Promise.all([loadPosts(), loadCategories()]);
  await signPaths(state.posts.flatMap((p) => [p.thumb_path, p.kind === "image" ? p.media_path : null]));
  renderNews();
}

function setupNews() {
  initLastVisit();
  const page = document.getElementById("page-news");
  page.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const card = b.closest(".card");
    const post = card && state.posts.find((p) => p.id === Number(card.dataset.id));
    const act = b.dataset.act;
    if (act === "period") news.period = b.dataset.period;
    else if (act === "cat") {
      const c = b.dataset.cat;
      news.cats.has(c) ? news.cats.delete(c) : news.cats.add(c);
      if (card) window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (act === "reset") {
      news.period = "all";
      news.cats.clear();
      news.q = "";
      news.from = news.to = "";
    } else if (act === "toggle" && post) {
      news.open.has(post.id) ? news.open.delete(post.id) : news.open.add(post.id);
    } else if (act === "share" && post) {
      await sharePost(post);
      return;
    } else if (act === "edit" && post) {
      openEditor(post);
      return;
    } else if (act === "delete" && post) {
      if (!confirm(`Supprimer « ${post.title} » ?`)) return;
      try {
        await deletePost(post);
        toast("Post supprimé.");
      } catch (err) {
        toast(`❌ ${err.message}`);
      }
    }
    renderNews();
  });
  page.addEventListener("input", (e) => {
    const k = e.target.dataset.input;
    if (!k) return;
    news[k] = e.target.value;
    renderNews();
  });
}

/** Partage (ou copie) d'un post : pratique pour le ressortir en plein débat */
async function sharePost(p) {
  const url = safeUrl(p.url);
  const text = `${p.title}\n\n${p.description}${url ? `\n\n${url}` : ""}`;
  try {
    if (navigator.share) {
      await navigator.share({ title: p.title, text: `${p.title}

${p.description}`, url: url || undefined });
      return;
    }
  } catch (err) {
    if (err?.name === "AbortError") return;
  }
  try {
    await navigator.clipboard.writeText(text);
    toast("Copié : tu peux le coller où tu veux.");
  } catch {
    toast("Impossible de copier.");
  }
}
