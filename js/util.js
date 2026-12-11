// ---------- Petits outils communs ----------

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** Lien http(s) valide, sinon "" */
function safeUrl(u) {
  try {
    const url = new URL(String(u || "").trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch {
    return "";
  }
}

/** Retire les paramètres de pistage (igsh, utm_…, si, fbclid…) */
function cleanUrl(u) {
  const s = safeUrl(u);
  if (!s) return "";
  const url = new URL(s);
  [...url.searchParams.keys()].forEach((k) => {
    if (/^(utm_|igsh|igshid|si$|fbclid|gclid|mc_|ref$|ref_src|feature$|xtor)/i.test(k)) url.searchParams.delete(k);
  });
  url.hash = "";
  return url.href.replace(/\?$/, "");
}

/** Premier lien trouvé dans un texte partagé */
function firstUrl(text) {
  const m = String(text || "").match(/https?:\/\/[^\s<>"']+/i);
  return m ? m[0].replace(/[).,;!?]+$/, "") : "";
}

function hostOf(u) {
  try {
    return new URL(u).hostname.replace(/^www\.|^m\./, "");
  } catch {
    return "";
  }
}

const plain = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

const KIND = {
  article: { icon: "📰", label: "Article" },
  video: { icon: "🎬", label: "Vidéo" },
  image: { icon: "🖼️", label: "Image" },
  texte: { icon: "💬", label: "Texte" },
};

function dayLabel(d) {
  const day = new Date(d);
  const today = new Date();
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(today) - start(day)) / 86400000);
  if (diff === 0) return "Aujourd'hui";
  if (diff === 1) return "Hier";
  const opts = { weekday: "long", day: "numeric", month: "long" };
  if (day.getFullYear() !== today.getFullYear()) opts.year = "numeric";
  return day.toLocaleDateString("fr-FR", opts).replace(/^./, (c) => c.toUpperCase());
}

function timeLabel(d) {
  return new Date(d).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

function shortDate(d) {
  return new Date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
}

/** yyyy-mm-dd (heure locale) pour les champs date */
function isoDay(d) {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}

let toastTimer;
function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 3000);
}

function lsGet(k, fallback = null) {
  try {
    const v = localStorage.getItem(k);
    return v === null ? fallback : v;
  } catch {
    return fallback;
  }
}

function lsSet(k, v) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* stockage indisponible : tant pis */
  }
}
