// ============================================================
// Page Ajouter : lien et/ou fichier (vidéo, image, capture) et/ou texte
// → l'IA propose type, titre, description et catégories → on corrige → on publie.
// Sert aussi à modifier un post (admin).
// ============================================================

const SHARE_CACHE = "bongaucho-share";
const add = {
  editing: null, // post en cours de modification
  file: null, // File choisi ou partagé
  fileUrl: "", // aperçu local
  draft: null, // proposition en cours { kind, title, description, categories:Set, suggested:[], thumbnail_url, thumb_path, media_path }
  busy: false,
  msg: "",
};

// Instagram bloque les serveurs : la méthode qui marche toujours, c'est l'enregistrement d'écran
const IG_HELP = `⚠️ Instagram n'a pas laissé lire ce post. Pour que l'IA résume la vidéo :
<ol class="help-steps">
  <li>Ouvre le reel dans Instagram, puis lance l'<b>enregistrement d'écran</b> d'Android (glisse deux fois du haut de l'écran → tuile « Enregistrement d'écran » ; choisis le son « Média » ou « Sons de l'appareil »).</li>
  <li>Laisse tourner la vidéo jusqu'au bout, puis arrête l'enregistrement.</li>
  <li>Ici, touche <b>📎 Vidéo / image / capture</b> et choisis l'enregistrement (garde le lien Instagram au-dessus), puis <b>Réanalyser</b>.</li>
</ol>
Pour un post photo : une simple capture d'écran suffit.`;

function emptyDraft() {
  return { kind: "article", title: "", description: "", categories: new Set(), suggested: [], thumbnail_url: "", thumb_path: "", media_path: "", source: "" };
}

function addHtml() {
  const d = add.draft;
  const editing = add.editing;
  const fileInfo = add.file
    ? `<div class="file-preview">
        ${add.file.type.startsWith("image/") ? `<img src="${add.fileUrl}" alt="" />` : add.file.type.startsWith("video/") ? `<video src="${add.fileUrl}" muted playsinline controls preload="metadata"></video>` : ""}
        <div><b>${escapeHtml(add.file.name || "fichier")}</b><br><span class="muted small">${(add.file.size / 1048576).toFixed(1)} Mo</span>
        <br><button type="button" class="link-btn" data-act="drop-file">Retirer</button></div>
      </div>`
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
      <label class="btn ghost file-btn">📎 Vidéo / image / capture
        <input type="file" accept="image/*,video/*" data-field="file" hidden />
      </label>
      <span class="muted small">Instagram bloque la lecture des liens : pour une vidéo, fais un <b>enregistrement d'écran</b> du reel et ajoute-le ici (ou partage-le vers Le Bon Gaucho), en gardant aussi le lien ci-dessus.</span>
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

function resetAdd() {
  if (add.fileUrl) URL.revokeObjectURL(add.fileUrl);
  Object.assign(add, { editing: null, file: null, fileUrl: "", draft: null, busy: false, msg: "", url: "", text: "" });
}

function setFile(file) {
  if (add.fileUrl) URL.revokeObjectURL(add.fileUrl);
  if (file && file.size > CONFIG.MAX_UPLOAD_MB * 1048576) {
    add.file = null;
    add.fileUrl = "";
    setMsg(`❌ Fichier trop lourd (${(file.size / 1048576).toFixed(0)} Mo, maximum ${CONFIG.MAX_UPLOAD_MB} Mo). Pour un enregistrement d'écran, baisse la qualité vidéo dans ses réglages (720p ou moins) ou enregistre un passage plus court.`);
    return;
  }
  add.file = file || null;
  add.fileUrl = file ? URL.createObjectURL(file) : "";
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

async function runAnalyze() {
  const url = cleanUrl(add.url || firstUrl(add.text));
  const text = (add.text || "").trim();
  if (!url && !text && !add.file) {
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
  const tmpToRemove = [];
  try {
    let mediaPath = "";
    if (add.file && !draft.media_path && !draft.tmp_path) {
      const id = crypto.randomUUID();
      if (add.file.type.startsWith("video/")) {
        setMsg("📤 Envoi de la vidéo…");
        const frame = await videoFrame(add.fileUrl);
        if (frame) draft.thumb_path = await uploadFile(`thumbs/${id}.jpg`, frame);
        draft.tmp_path = await uploadFile(`tmp/${id}.${extOf(add.file.type, add.file.name)}`, add.file);
      } else {
        setMsg("📤 Envoi de l'image…");
        const img = await shrinkImage(add.file);
        draft.media_path = await uploadFile(`images/${id}.${img === add.file ? extOf(add.file.type, add.file.name) : "jpg"}`, img);
      }
    }
    mediaPath = draft.tmp_path || draft.media_path;
    setMsg(add.file?.type.startsWith("video/") ? "🤖 L'IA regarde la vidéo… (jusqu'à une minute)" : "🤖 L'IA analyse… (quelques secondes)");
    const r = await analyze({ url, text, media_path: mediaPath });
    // vidéo analysée : on ne la garde pas (place limitée), la vignette suffit
    if (draft.tmp_path) {
      tmpToRemove.push(draft.tmp_path);
      draft.tmp_path = "";
    }
    const known = state.categories.map((c) => c.name);
    draft.kind = add.file?.type.startsWith("video/") ? "video" : add.file?.type.startsWith("image/") && !url ? "image" : r.kind || draft.kind;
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
    add.msg = r.warning
      ? /instagram/.test(r.source || "") ? IG_HELP : `⚠️ ${escapeHtml(r.warning)}`
      : "Vérifie, corrige si besoin, puis publie.";
  } catch (err) {
    add.draft = add.draft || null;
    add.msg = `❌ ${escapeHtml(err.message)}${add.draft ? "" : `<br><button type="button" class="link-btn" data-act="manual">Écrire la description moi-même</button>`}`;
    if (draft.tmp_path || draft.media_path || draft.thumb_path) add.draft = add.draft || draft;
  } finally {
    add.busy = false;
    renderAdd();
    removeFiles(tmpToRemove).catch(() => {});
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
  setMsg(add.editing ? "Enregistrement…" : "Publication…");
  try {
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
        setFile(null);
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
      setFile(e.target.files[0]);
      if (add.draft && !add.editing) {
        add.draft.media_path = "";
        add.draft.tmp_path = "";
      }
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
    const fileRes = meta.hasFile ? await cache.match("share/file") : null;
    await cache.delete("share/meta");
    await cache.delete("share/file");
    resetAdd();
    const url = cleanUrl(meta.url || firstUrl(meta.text) || firstUrl(meta.title));
    add.url = url;
    const rest = [meta.title, meta.text].filter(Boolean).join("\n").replace(/https?:\/\/\S+/g, "").trim();
    add.text = rest;
    if (fileRes) {
      const blob = await fileRes.blob();
      setFile(new File([blob], meta.fileName || "partage", { type: meta.fileType || blob.type }));
    }
    return Boolean(url || add.file || rest);
  } catch {
    return false;
  }
}
