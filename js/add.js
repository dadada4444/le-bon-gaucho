// ============================================================
// Page Ajouter : lien et/ou fichier (vidéo, image, capture) et/ou texte
// → l'IA propose type, titre, description et catégories → on corrige → on publie.
// Sert aussi à modifier un post (admin).
// ============================================================

const SHARE_CACHE = "bongaucho-share";
const add = {
  editing: null, // post en cours de modification
  files: [], // [{ file, url }] : fichiers choisis ou partagés (aperçu local), 20 au plus
  draft: null, // proposition en cours { kind, title, description, categories:Set, suggested:[], thumbnail_url, thumb_path, media_path }
  busy: false,
  msg: "",
  srcPromise: null, // recherche de sources en cours
  srcMsg: "",
};

// Instagram bloque les serveurs : la méthode qui marche toujours, c'est l'enregistrement d'écran
const IG_HELP = `⚠️ Instagram n'a pas laissé lire ce post. Pour que l'IA résume la vidéo :
<ol class="help-steps">
  <li>Ouvre le reel dans Instagram, puis lance l'<b>enregistrement d'écran</b> d'Android (glisse deux fois du haut de l'écran → tuile « Enregistrement d'écran » ; choisis le son « Média » ou « Sons de l'appareil »).</li>
  <li>Laisse tourner la vidéo jusqu'au bout, puis arrête l'enregistrement.</li>
  <li>Ici, touche <b>📎 Vidéo / image / capture</b> et choisis l'enregistrement (garde le lien Instagram au-dessus), puis <b>Réanalyser</b>.</li>
</ol>
Pour un carrousel photo : une capture d'écran par photo (20 au plus), puis choisis-les toutes d'un coup avec 📎 (ou sélectionne-les dans ta galerie → Partager → Le Bon Gaucho).<br>Plus rapide pour un long carrousel : lance l'<b>enregistrement d'écran</b>, fais défiler les photos en restant <b>2 à 3 secondes</b> sur chacune, puis envoie la vidéo.`;

const MAX_FILES = 20; // le maximum d'un carrousel Instagram
const isVideo = (f) => f.type.startsWith("video/");
const isImage = (f) => f.type.startsWith("image/");

function emptyDraft() {
  return { kind: "article", title: "", description: "", categories: new Set(), suggested: [], thumbnail_url: "", thumb_path: "", media_path: "", source: "", sources: null, sourcesChanged: false };
}

/** Bloc « Sources » du brouillon : trouvées automatiquement après l'analyse, ou à la demande */
function draftSourcesHtml() {
  const d = add.draft;
  if (!d) return "";
  if (add.srcPromise) return `<div class="label">Sources</div><p class="small muted src-busy">🔎 L'IA cherche d'autres sources qui confirment ou contredisent ce post… (jusqu'à une minute, tu peux continuer à corriger)</p>`;
  const has = hasSources(d.sources);
  return `<div class="label">Sources <span class="muted small">(touche ✕ pour retirer une source)</span></div>
    ${has ? `<div class="sources">${sourcesBody(d.sources, true)}</div>` : ""}
    ${add.srcMsg ? `<p class="small">${add.srcMsg}</p>` : ""}
    <button type="button" class="btn ghost" data-act="find-sources">🔎 ${has ? "Relancer la recherche de sources" : "Chercher des sources (confirment / contredisent)"}</button>`;
}

function renderDraftSources() {
  const el = document.getElementById("draft-sources");
  if (el) el.innerHTML = draftSourcesHtml();
}

/** Lance la recherche de sources pour le brouillon (sans bloquer le reste du formulaire) */
function runSourceSearch() {
  const d = add.draft;
  if (!d || add.srcPromise) return;
  if (!d.title.trim() && !d.description.trim()) {
    add.srcMsg = "Écris d'abord un titre ou une description.";
    renderDraftSources();
    return;
  }
  add.srcMsg = "";
  add.srcPromise = findSources({ title: d.title, description: d.description, url: d.url })
    .then((s) => {
      if (hasSources(s)) {
        d.sources = s;
        d.sourcesChanged = true;
      } else add.srcMsg = "Aucune source fiable trouvée pour ce post.";
    })
    .catch((err) => {
      add.srcMsg = `❌ ${escapeHtml(err.message)}`;
    })
    .finally(() => {
      add.srcPromise = null;
      if (add.draft === d) renderDraftSources();
    });
  renderDraftSources();
}

function addHtml() {
  const d = add.draft;
  const editing = add.editing;
  const fileInfo = add.files.length
    ? `<div class="file-grid">
        ${add.files.map((f, i) => `<div class="file-tile">
          ${isImage(f.file) ? `<img src="${f.url}" alt="" />` : isVideo(f.file) ? `<video src="${f.url}" muted playsinline preload="metadata"></video><span class="tile-badge">🎬</span>` : ""}
          <span class="tile-num">${i + 1}</span>
          <button type="button" class="tile-del" data-act="drop-file" data-i="${i}" aria-label="Retirer">✕</button>
        </div>`).join("")}
      </div>
      <p class="muted small">${add.files.length} fichier${add.files.length > 1 ? "s" : ""} · ${(add.files.reduce((s, f) => s + f.file.size, 0) / 1048576).toFixed(1)} Mo · l'IA les lit dans cet ordre</p>`
    : "";
  const cats = d ? [...new Set([...state.categories.map((c) => c.name), ...d.categories])] : [];
  const thumb = d && (d.thumb_path ? state.signed.get(d.thumb_path) : d.media_path && d.kind === "image" ? state.signed.get(d.media_path) : safeUrl(d.thumbnail_url));

  return `
  <h1 class="page-title">${editing ? "Modifier le post" : "Ajouter"}</h1>
  ${editing ? "" : `
  <section class="panel">
    <label>Lien (article, YouTube, Instagram…)
      <input type="url" inputmode="url" data-field="url" value="${escapeHtml(add.url || "")}" placeholder="https://…" autocomplete="off" spellcheck="false" />
    </label>
    <div class="file-row">
      <label class="btn ghost file-btn">📎 ${add.files.length ? "Ajouter d'autres fichiers" : "Vidéo / images / captures"}
        <input type="file" accept="image/*,video/*" data-field="file" multiple hidden />
      </label>
      <span class="muted small">Instagram bloque la lecture des liens : pour un reel, fais un <b>enregistrement d'écran</b> ; pour un carrousel, une <b>capture par photo</b> (tu peux en choisir plusieurs d'un coup). Garde aussi le lien ci-dessus.</span>
    </div>
    ${fileInfo}
    <label>Légende ou texte <span class="muted">(facultatif)</span>
      <textarea rows="3" data-field="text" placeholder="Colle la légende du post, ou un passage important…">${escapeHtml(add.text || "")}</textarea>
    </label>
    <div class="actions">
      <button type="button" class="btn ghost" data-act="manual" ${add.busy ? "disabled" : ""}>Écrire moi-même</button>
      <button type="button" class="btn primary" data-act="analyze" ${add.busy ? "disabled" : ""}>🤖 ${d ? "Réanalyser" : "Analyser avec l'IA"}</button>
    </div>
  </section>`}
  <p class="form-msg" role="status">${add.msg}</p>
  ${d ? `
  <section class="panel">
    ${thumb ? `<img class="draft-thumb" src="${escapeHtml(thumb)}" alt="" referrerpolicy="no-referrer" />` : ""}
    <div class="kinds">${Object.entries(KIND).map(([k, v]) => `<button type="button" class="chip${d.kind === k ? " on" : ""}" data-act="kind" data-kind="${k}">${v.icon} ${v.label}</button>`).join("")}</div>
    <label>Titre * <input data-draft="title" value="${escapeHtml(d.title)}" maxlength="200" /></label>
    <label>${d.kind === "video" ? "Description du contenu" : d.kind === "image" ? "Description de l'image" : "Descriptif"}
      <textarea rows="8" data-draft="description">${escapeHtml(d.description)}</textarea>
    </label>
    ${editing ? `<label>Lien <input type="url" data-draft="url" value="${escapeHtml(d.url || "")}" spellcheck="false" /></label>` : ""}
    <div class="label">Catégories <span class="muted small">(touche pour choisir)</span></div>
    <div class="chips wrap">
      ${cats.map((c) => `<button type="button" class="chip cat${d.categories.has(c) ? " on" : ""}" data-act="toggle-cat" data-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join("")}
      ${d.suggested.filter((s) => !cats.some((c) => plain(c) === plain(s))).map((s) => `<button type="button" class="chip suggest" data-act="take-suggest" data-cat="${escapeHtml(s)}">✨ ${escapeHtml(s)} <span class="small">(nouvelle)</span></button>`).join("")}
    </div>
    <div class="new-cat">
      <input data-field="newcat" placeholder="Nouvelle catégorie…" maxlength="40" />
      <button type="button" class="btn ghost" data-act="add-cat">Ajouter</button>
    </div>
    <div id="draft-sources">${draftSourcesHtml()}</div>
    <div class="actions">
      ${editing ? `<button type="button" class="btn ghost" data-act="cancel-edit">Annuler</button>` : ""}
      <button type="button" class="btn primary" data-act="publish" ${add.busy ? "disabled" : ""}>${editing ? "💾 Enregistrer" : "✅ Publier"}</button>
    </div>
  </section>` : ""}`;
}

function renderAdd() {
  document.getElementById("page-ajouter").innerHTML = addHtml();
}

function setMsg(m) {
  add.msg = m;
  const el = document.querySelector("#page-ajouter .form-msg");
  if (el) el.innerHTML = m;
}

function clearFiles() {
  add.files.forEach((f) => URL.revokeObjectURL(f.url));
  add.files = [];
}

function resetAdd() {
  clearFiles();
  Object.assign(add, { editing: null, draft: null, busy: false, msg: "", url: "", text: "", srcPromise: null, srcMsg: "" });
}

/** Ajoute des fichiers (les trop lourds ou en trop sont refusés avec un message) */
function addFiles(list) {
  const problems = [];
  for (const file of list) {
    if (!isImage(file) && !isVideo(file)) continue;
    if (add.files.length >= MAX_FILES) {
      problems.push(`${MAX_FILES} fichiers au maximum.`);
      break;
    }
    if (file.size > CONFIG.MAX_UPLOAD_MB * 1048576) {
      problems.push(`« ${file.name} » est trop lourd (${(file.size / 1048576).toFixed(0)} Mo, maximum ${CONFIG.MAX_UPLOAD_MB} Mo) : pour un enregistrement d'écran, baisse la qualité vidéo dans ses réglages (720p ou moins) ou enregistre un passage plus court.`);
      continue;
    }
    add.files.push({ file, url: URL.createObjectURL(file) });
  }
  // fichiers changés : il faudra les renvoyer à l'IA
  if (add.draft && !add.editing) {
    add.draft.uploaded = null;
    add.draft.media_path = "";
  }
  add.msg = problems.length ? `❌ ${problems.map(escapeHtml).join("<br>")}` : "";
}

function dropFile(i) {
  const [f] = add.files.splice(i, 1);
  if (f) URL.revokeObjectURL(f.url);
  if (add.draft && !add.editing) {
    add.draft.uploaded = null;
    add.draft.media_path = "";
  }
}

// ---------- Préparation des fichiers ----------

/** Image réduite (1600 px max, JPEG) pour économiser le stockage */
async function shrinkImage(file, max = 1600, quality = 0.85) {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 1.5 * 1048576) return file;
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", quality));
    return blob || file;
  } catch {
    return file;
  }
}

/** Une image de la vidéo (vers 1 s) pour la vignette */
function videoFrame(url) {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    let done = false;
    const finish = (b) => {
      if (!done) {
        done = true;
        resolve(b);
      }
    };
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.src = url;
    v.addEventListener("loadeddata", () => {
      v.currentTime = Math.min(1, (v.duration || 2) / 2);
    });
    v.addEventListener("seeked", () => {
      try {
        const scale = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight));
        const c = document.createElement("canvas");
        c.width = Math.round(v.videoWidth * scale);
        c.height = Math.round(v.videoHeight * scale);
        c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
        c.toBlob((b) => finish(b), "image/jpeg", 0.8);
      } catch {
        finish(null);
      }
    });
    v.addEventListener("error", () => finish(null));
    setTimeout(() => finish(null), 8000);
  });
}

const extOf = (type, name = "") => (name.match(/\.(\w{2,5})$/)?.[1] || type.split("/")[1] || "bin").toLowerCase().replace("jpeg", "jpg").replace("quicktime", "mov");

// ---------- Actions ----------

/** Envoie les fichiers dans le stockage. La 1re image est gardée (affichage du post) ;
 *  le reste va dans tmp/ et sera supprimé après l'analyse. */
async function uploadAll(draft) {
  const paths = [];
  const id = crypto.randomUUID();
  let keptImage = "";
  let thumb = "";
  for (const [i, { file, url }] of add.files.entries()) {
    setMsg(`📤 Envoi ${add.files.length > 1 ? `du fichier ${i + 1}/${add.files.length}` : isVideo(file) ? "de la vidéo" : "de l'image"}…`);
    if (isVideo(file)) {
      if (!thumb && !keptImage) {
        const frame = await videoFrame(url);
        if (frame) thumb = await uploadFile(`thumbs/${id}.jpg`, frame);
      }
      paths.push({ path: await uploadFile(`tmp/${id}-${i}.${extOf(file.type, file.name)}`, file), tmp: true });
    } else {
      const img = keptImage ? await shrinkImage(file, 1280, 0.8) : await shrinkImage(file); // les suivantes plus légères (20 photos doivent tenir dans une requête)
      const ext = img === file ? extOf(file.type, file.name) : "jpg";
      if (!keptImage) {
        keptImage = await uploadFile(`images/${id}.${ext}`, img);
        paths.push({ path: keptImage, tmp: false });
      } else {
        paths.push({ path: await uploadFile(`tmp/${id}-${i}.${ext}`, img), tmp: true });
      }
    }
  }
  draft.uploaded = paths;
  draft.media_path = keptImage;
  if (thumb) draft.thumb_path = thumb;
}

async function runAnalyze() {
  const url = cleanUrl(add.url || firstUrl(add.text));
  const text = (add.text || "").trim();
  if (!url && !text && !add.files.length) {
    setMsg("Colle un lien, ajoute un fichier ou un texte.");
    return;
  }
  if (add.url && !url) {
    setMsg("❌ Ce lien n'est pas valide.");
    return;
  }
  add.busy = true;
  renderAdd();
  const draft = add.draft || emptyDraft();
  let tmpToRemove = [];
  let analyzed = false;
  try {
    if (add.files.length && !draft.uploaded) await uploadAll(draft);
    const paths = (draft.uploaded || []).map((u) => u.path);
    tmpToRemove = (draft.uploaded || []).filter((u) => u.tmp).map((u) => u.path);
    const hasVideo = add.files.some((f) => isVideo(f.file));
    setMsg(hasVideo ? "🤖 L'IA regarde la vidéo… (jusqu'à une minute)" : paths.length > 1 ? `🤖 L'IA lit les ${paths.length} images…` : "🤖 L'IA analyse… (quelques secondes)");
    const r = await analyze({ url, text, media_path: paths[0] || "", media_paths: paths });
    // fichiers temporaires analysés : on ne les garde pas (place limitée)
    draft.uploaded = null;
    const known = state.categories.map((c) => c.name);
    draft.kind = hasVideo ? "video" : add.files.length && !url ? "image" : r.kind || draft.kind;
    draft.title = r.title || draft.title;
    draft.description = r.description || draft.description;
    draft.categories = new Set((r.categories || []).map((c) => known.find((k) => plain(k) === plain(c))).filter(Boolean));
    draft.suggested = r.new_categories || [];
    draft.source = r.source || hostOf(url);
    draft.url = url;
    if (!draft.thumb_path && r.thumb_path) draft.thumb_path = r.thumb_path;
    if (r.thumbnail_url) draft.thumbnail_url = r.thumbnail_url;
    add.draft = draft;
    await signPaths([draft.thumb_path, draft.media_path]);
    add.msg = r.warning && !(add.files.length && /instagram/.test(r.source || ""))
      ? /instagram/.test(r.source || "") ? IG_HELP : `⚠️ ${escapeHtml(r.warning)}`
      : "Vérifie, corrige si besoin, puis publie.";
    analyzed = true;
  } catch (err) {
    tmpToRemove = [];
    add.msg = `❌ ${escapeHtml(err.message)}${add.draft ? "" : `<br><button type="button" class="link-btn" data-act="manual">Écrire la description moi-même</button>`}`;
    if (draft.uploaded || draft.media_path || draft.thumb_path) add.draft = add.draft || draft;
  } finally {
    add.busy = false;
    renderAdd();
    removeFiles(tmpToRemove).catch(() => {});
    // nouvelle analyse : on cherche aussi d'autres sources sur le sujet
    if (analyzed) {
      draft.sources = null;
      runSourceSearch();
    }
  }
}

async function publish() {
  const d = add.draft;
  if (!d.title.trim()) {
    setMsg("Il faut au moins un titre.");
    return;
  }
  add.busy = true;
  renderAdd();
  try {
    if (add.srcPromise) {
      setMsg("🔎 On attend la fin de la recherche de sources…");
      await add.srcPromise;
    }
    setMsg(add.editing ? "Enregistrement…" : "Publication…");
    const categories = await ensureCategories([...d.categories]);
    const url = add.editing ? cleanUrl(d.url) || null : d.url || null;
    const fields = {
      url,
      kind: d.kind,
      title: d.title.trim(),
      description: d.description.trim(),
      source: url ? hostOf(url) : d.source || "",
      thumbnail_url: d.thumbnail_url || null,
      thumb_path: d.thumb_path || null,
      media_path: d.media_path || null,
      categories,
    };
    // (on n'envoie les sources que si elles ont changé : l'appli marche même sans la colonne en base)
    if (d.sourcesChanged) fields.sources = hasSources(d.sources) ? d.sources : null;
    if (add.editing) {
      await updatePost(add.editing.id, fields);
      toast("✅ Modifié !");
    } else {
      await createPost(fields);
      toast("✅ Publié !");
    }
    resetAdd();
    location.hash = "#news";
  } catch (err) {
    add.busy = false;
    renderAdd();
    setMsg(`❌ ${escapeHtml(err.message)}`);
  }
}

function openEditor(post) {
  resetAdd();
  add.editing = post;
  add.draft = {
    ...emptyDraft(),
    kind: post.kind,
    title: post.title,
    description: post.description,
    categories: new Set(post.categories),
    thumbnail_url: post.thumbnail_url || "",
    thumb_path: post.thumb_path || "",
    media_path: post.media_path || "",
    source: post.source,
    url: post.url || "",
    sources: post.sources ? structuredClone(post.sources) : null, // copie : ✕ ne touche pas le post avant l'enregistrement
  };
  if (location.hash === "#ajouter") renderAdd();
  else location.hash = "#ajouter";
}

function setupAdd() {
  const page = document.getElementById("page-ajouter");
  page.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]");
    if (!b || add.busy) return;
    const d = add.draft;
    switch (b.dataset.act) {
      case "analyze":
        runAnalyze();
        return;
      case "manual":
        add.draft = add.draft || { ...emptyDraft(), url: cleanUrl(add.url || firstUrl(add.text)) };
        if (!add.draft.description && add.text) add.draft.description = add.text;
        add.msg = "";
        break;
      case "drop-file":
        dropFile(Number(b.dataset.i));
        add.msg = "";
        break;
      case "kind":
        d.kind = b.dataset.kind;
        break;
      case "toggle-cat": {
        const c = b.dataset.cat;
        d.categories.has(c) ? d.categories.delete(c) : d.categories.add(c);
        break;
      }
      case "take-suggest":
        d.categories.add(b.dataset.cat);
        d.suggested = d.suggested.filter((s) => s !== b.dataset.cat);
        break;
      case "add-cat": {
        const input = page.querySelector("[data-field=newcat]");
        const name = input.value.trim().replace(/\s+/g, " ");
        if (!name) return;
        const existing = state.categories.find((c) => plain(c.name) === plain(name));
        d.categories.add(existing ? existing.name : name); // créée en base à la publication
        break;
      }
      case "publish":
        publish();
        return;
      case "find-sources":
        runSourceSearch();
        return;
      case "drop-source": {
        const list = d.sources?.[b.dataset.side];
        if (list) list.splice(Number(b.dataset.i), 1);
        d.sourcesChanged = true;
        renderDraftSources();
        return;
      }
      case "cancel-edit":
        resetAdd();
        location.hash = "#news";
        return;
      default:
        return;
    }
    renderAdd();
  });
  page.addEventListener("input", (e) => {
    const t = e.target;
    if (t.dataset.field === "url") add.url = t.value;
    else if (t.dataset.field === "text") add.text = t.value;
    else if (t.dataset.draft && add.draft) add.draft[t.dataset.draft] = t.value;
  });
  page.addEventListener("change", (e) => {
    if (e.target.dataset.field === "file") {
      addFiles([...e.target.files]);
      e.target.value = "";
      renderAdd();
    }
  });
  page.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.dataset.field === "newcat") {
      e.preventDefault();
      page.querySelector("[data-act=add-cat]").click();
    }
  });
}

/** Contenu partagé depuis une autre appli (Android : Partager → Le Bon Gaucho) */
async function takeSharedContent() {
  if (!new URLSearchParams(location.search).has("share")) return false;
  history.replaceState(null, "", location.pathname + "#ajouter");
  try {
    const cache = await caches.open(SHARE_CACHE);
    const metaRes = await cache.match("share/meta");
    if (!metaRes) return false;
    const meta = await metaRes.json();
    const files = [];
    for (let i = 0; i < (meta.files || []).length; i++) {
      const res = await cache.match(`share/file-${i}`);
      if (res) files.push(new File([await res.blob()], meta.files[i].name || `partage-${i + 1}`, { type: meta.files[i].type }));
      await cache.delete(`share/file-${i}`);
    }
    await cache.delete("share/meta");
    resetAdd();
    const url = cleanUrl(meta.url || firstUrl(meta.text) || firstUrl(meta.title));
    add.url = url;
    const rest = [meta.title, meta.text].filter(Boolean).join("\n").replace(/https?:\/\/\S+/g, "").trim();
    add.text = rest;
    addFiles(files);
    return Boolean(url || add.files.length || rest);
  } catch {
    return false;
  }
}
