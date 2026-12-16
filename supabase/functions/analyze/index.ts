// ============================================================
// Le Bon Gaucho : fonction serveur « analyze » (Supabase Edge Function)
// Reçoit un lien, un texte et/ou un fichier déjà envoyé dans le stockage,
// demande à Gemini une description + des catégories, et renvoie la proposition.
// Avec { mode: "sources" } : cherche sur Google d'autres sources qui confirment / contredisent le post.
// La clé Gemini est un secret Supabase (GEMINI_API_KEY) : elle n'est jamais dans l'appli.
// ============================================================

import { encodeBase64 } from "jsr:@std/encoding@1/base64";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY") ?? "";
const GEMINI = "https://generativelanguage.googleapis.com";
const MODELS = ["gemini-3.6-flash", "gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-flash-latest"];
const INLINE_MAX = 14 * 1024 * 1024; // au-delà, envoi par l'API Fichiers de Gemini
const UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Expose-Headers": "x-bon-gaucho-version",
  // permet de vérifier quelle version est déployée sur Supabase
  "x-bon-gaucho-version": "2026-12-17-sources",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// ---------- Qui appelle ? (on réutilise le jeton de la personne connectée) ----------
async function caller(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const apikey = req.headers.get("apikey") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  if (!auth.startsWith("Bearer ")) throw new HttpError(401, "Connecte-toi d'abord.");
  const headers = { Authorization: auth, apikey };
  const u = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers });
  if (!u.ok) throw new HttpError(401, "Session expirée : reconnecte-toi.");
  const user = await u.json();
  const p = await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${user.id}&select=role`, { headers });
  const role = (await p.json().catch(() => []))?.[0]?.role;
  if (role !== "publieur" && role !== "admin") throw new HttpError(403, "Tu n'as pas (encore) le droit de publier.");
  return { headers };
}

// ---------- Lecture d'une page web ----------
function decodeEntities(s: string) {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
}

function meta(html: string, key: string) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*>`, "i");
  const tag = html.match(re)?.[0];
  const m = tag?.match(/content="([^"]*)"|content='([^']*)'/i);
  const c = m?.[1] ?? m?.[2];
  return c ? decodeEntities(c).trim() : "";
}

// Instagram : la page « embed » publique donne souvent la légende et l'image, sans connexion
async function readInstagram(url: string) {
  const m = url.match(/instagram\.com\/(?:[\w.]+\/)?(p|reel|reels|tv)\/([\w-]+)/i);
  if (!m) return null;
  try {
    const res = await fetch(`https://www.instagram.com/${m[1] === "reels" ? "reel" : m[1]}/${m[2]}/embed/captioned/`, {
      headers: { "User-Agent": UA, "Accept-Language": "fr-FR,fr;q=0.9" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const capHtml = html.match(/<div class="Caption"[^>]*>([\s\S]*?)<div class="CaptionComments"/i)?.[1]
      ?? html.match(/<div class="Caption"[^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? "";
    const caption = decodeEntities(capHtml.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")).replace(/[ \t]+/g, " ").trim();
    const author = html.match(/class="UsernameText"[^>]*>([^<]+)/i)?.[1]?.trim() ?? "";
    const image = decodeEntities(html.match(/class="EmbeddedMediaImage"[^>]*src="([^"]+)"/i)?.[1] ?? "");
    return caption || image ? { caption, author, image } : null;
  } catch {
    return null;
  }
}

// Instagram via Apify (secret APIFY_TOKEN) : légende + toutes les photos du carrousel + vidéo des reels,
// avec juste le lien. Sans le secret, on garde l'ancienne méthode (captures).
const APIFY_TOKEN = Deno.env.get("APIFY_TOKEN") ?? "";
const isInstaPost = (url: string) => /instagram\.com\/(?:[\w.]+\/)?(p|reel|reels|tv)\/[\w-]+/i.test(url);

type InstaPost = { caption: string; author: string; images: string[]; videos: string[]; isVideo: boolean };

async function apifyRun(url: string, resultsType: string) {
  const res = await fetch("https://api.apify.com/v2/actors/apify~instagram-scraper/run-sync-get-dataset-items?timeout=90&format=json", {
    method: "POST",
    headers: { Authorization: `Bearer ${APIFY_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ directUrls: [url], resultsType, resultsLimit: 1, addParentData: false }),
    signal: AbortSignal.timeout(100000),
  });
  if (res.status === 402) throw new HttpError(402, "Crédit Apify du mois épuisé : utilise une capture ou un enregistrement d'écran en attendant le mois prochain.");
  if (!res.ok) return null;
  const items = await res.json().catch(() => null);
  return Array.isArray(items) ? items.find((it) => it && !it.error && (it.caption || it.displayUrl || it.videoUrl)) ?? null : null;
}

async function readApify(url: string): Promise<InstaPost | null> {
  if (!APIFY_TOKEN) return null;
  try {
    const it = (await apifyRun(url, "details")) ?? (await apifyRun(url, "posts"));
    if (!it) return null;
    const images: string[] = [];
    const videos: string[] = [];
    const addImg = (u: unknown) => typeof u === "string" && u.startsWith("http") && !images.includes(u) && images.push(u);
    const addVid = (u: unknown) => typeof u === "string" && u.startsWith("http") && !videos.includes(u) && videos.push(u);
    // carrousel : chaque élément, dans l'ordre
    for (const c of Array.isArray(it.childPosts) ? it.childPosts : []) (c?.videoUrl ? addVid(c.videoUrl) : addImg(c?.displayUrl));
    for (const u of [...(it.images ?? []), ...(it.carouselImages ?? [])]) addImg(u);
    if (it.videoUrl) addVid(it.videoUrl);
    if (!images.length && it.displayUrl) addImg(it.displayUrl);
    return {
      caption: String(it.caption ?? "").slice(0, 6000),
      author: String(it.ownerUsername ?? ""),
      images: images.slice(0, 20),
      videos: videos.slice(0, 3),
      isVideo: it.type === "Video" || !!it.videoUrl,
    };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    return null;
  }
}

async function fetchRemote(url: string, maxBytes: number) {
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(30000) });
    const type = (res.headers.get("content-type") ?? "").split(";")[0];
    if (!res.ok || !(type.startsWith("image/") || type.startsWith("video/"))) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    return bytes.length <= maxBytes ? { bytes, type } : null;
  } catch {
    return null;
  }
}

function pageText(html: string) {
  const body = html
    .replace(/<(script|style|noscript|svg|nav|footer|header|form)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/p>|<\/h\d>|<\/li>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeEntities(body).replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim().slice(0, 25000);
}

async function readPage(url: string) {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.6" },
      redirect: "follow",
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return null;
    const type = res.headers.get("content-type") ?? "";
    if (type.startsWith("image/")) return { isImage: true as const, type };
    if (!type.includes("html")) return null;
    const html = (await res.text()).slice(0, 2_000_000);
    return {
      title: meta(html, "og:title") || decodeEntities(html.match(/<title[^>]*>([^<]*)/i)?.[1] ?? "").trim(),
      description: meta(html, "og:description") || meta(html, "description"),
      image: meta(html, "og:image") || meta(html, "twitter:image"),
      siteName: meta(html, "og:site_name"),
      ogType: meta(html, "og:type"),
      text: pageText(html),
    };
  } catch {
    return null;
  }
}

function youtubeId(url: string) {
  const m = url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})/i);
  return m?.[1] ?? null;
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\.|^m\./, "");
  } catch {
    return "";
  }
}

// ---------- Fichiers ----------
async function downloadMedia(path: string, headers: Record<string, string>) {
  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/authenticated/media/${path.split("/").map(encodeURIComponent).join("/")}`, { headers });
  if (!res.ok) throw new HttpError(400, "Fichier introuvable dans le stockage.");
  return { bytes: new Uint8Array(await res.arrayBuffer()), type: res.headers.get("content-type") ?? "application/octet-stream" };
}

// Copie de la vignette dans notre stockage (les liens d'images d'Instagram expirent)
async function storeThumb(imageUrl: string, headers: Record<string, string>) {
  try {
    const res = await fetch(imageUrl, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10000) });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.startsWith("image/")) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > 3 * 1024 * 1024) return null;
    const ext = type.includes("png") ? "png" : type.includes("webp") ? "webp" : "jpg";
    const path = `thumbs/${crypto.randomUUID()}.${ext}`;
    const up = await fetch(`${SUPABASE_URL}/storage/v1/object/media/${path}`, {
      method: "POST",
      headers: { ...headers, "Content-Type": type },
      body: bytes,
    });
    return up.ok ? path : null;
  } catch {
    return null;
  }
}

async function uploadToGemini(bytes: Uint8Array, mime: string) {
  const start = await fetch(`${GEMINI}/upload/v1beta/files`, {
    method: "POST",
    headers: {
      "x-goog-api-key": GEMINI_KEY,
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(bytes.length),
      "X-Goog-Upload-Header-Content-Type": mime,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ file: { display_name: "bon-gaucho" } }),
  });
  const uploadUrl = start.headers.get("x-goog-upload-url");
  if (!start.ok || !uploadUrl) throw new HttpError(502, `Envoi du fichier à l'IA impossible (${start.status}).`);
  const up = await fetch(uploadUrl, {
    method: "POST",
    headers: { "X-Goog-Upload-Offset": "0", "X-Goog-Upload-Command": "upload, finalize" },
    body: bytes,
  });
  let file = (await up.json().catch(() => ({})))?.file;
  if (!file?.uri) throw new HttpError(502, "Envoi du fichier à l'IA impossible.");
  for (let i = 0; i < 40 && file.state === "PROCESSING"; i++) {
    await new Promise((r) => setTimeout(r, 2500));
    file = await (await fetch(`${GEMINI}/v1beta/${file.name}`, { headers: { "x-goog-api-key": GEMINI_KEY } })).json();
  }
  if (file.state !== "ACTIVE") throw new HttpError(502, "L'IA n'a pas pu lire la vidéo.");
  return { file_data: { mime_type: mime, file_uri: file.uri } };
}

// ---------- Gemini ----------
function prompt(ctx: string, categories: string[]) {
  return `Tu aides un groupe d'amis à archiver des contenus (articles, vidéos, images, posts Instagram) pour les retrouver lors de débats.
${ctx}

Réponds UNIQUEMENT avec un objet JSON (sans texte autour) :
{
  "kind": "article" | "video" | "image" | "texte",
  "title": "titre court et clair, en français (max 100 caractères)",
  "description": "…",
  "categories": ["1 à 3 catégories prises dans la liste"],
  "new_categories": ["0 ou 1 nouvelle catégorie, seulement si aucune de la liste ne convient"]
}
Règles pour "description" (en français) :
- article : un descriptif de 3 à 6 phrases : de quoi ça parle, la thèse, les arguments et chiffres clés, la source.
- video : une description du CONTENU : ce qui est dit et montré, les arguments, exemples et chiffres avancés, qui parle (4 à 8 phrases).
- image : une description de l'image : ce qu'on voit, le texte écrit dessus, le message (2 à 5 phrases).
- Si le contenu n'est pas accessible (page de connexion, contenu vide), décris seulement ce qui est connu et commence par « ⚠️ Contenu non lisible : ».
- N'invente rien. Reste factuel, sans donner ton avis.
Catégories existantes : ${categories.join(", ") || "(aucune)"}.`;
}

function parseJson(text: string) {
  const s = text.indexOf("{");
  const e = text.lastIndexOf("}");
  if (s < 0 || e <= s) throw new HttpError(502, "Réponse de l'IA illisible.");
  return JSON.parse(text.slice(s, e + 1));
}

async function askGemini(parts: unknown[], withUrlTool: boolean) {
  const body: Record<string, unknown> = {
    contents: [{ role: "user", parts }],
    generationConfig: { temperature: 0.2 },
  };
  if (withUrlTool) body.tools = [{ url_context: {} }];
  return parseJson(geminiText(await callGemini(body)));
}

// deno-lint-ignore no-explicit-any
const geminiText = (data: any) => (data.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");

/** Appel brut à Gemini, en essayant les modèles l'un après l'autre */
// Supabase coupe une fonction vers 150 s sans renvoyer d'erreur lisible : on s'arrête avant
const DEADLINE_MS = 120_000;

async function callGemini(body: Record<string, unknown>, deadline = Date.now() + DEADLINE_MS) {
  if (!GEMINI_KEY) throw new HttpError(500, "Clé Gemini absente : ajoute le secret GEMINI_API_KEY dans Supabase.");
  let last = 0;
  let lastMsg = "";
  for (const model of MODELS) {
    const left = deadline - Date.now();
    if (left < 10_000) {
      last = 504;
      break;
    }
    let res: Response;
    try {
      res = await fetch(`${GEMINI}/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Math.min(left, 90_000)),
      });
    } catch {
      // trop long ou coupé : modèle suivant s'il reste du temps
      last = 504;
      lastMsg = "";
      continue;
    }
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data;
    last = res.status;
    lastMsg = data?.error?.message ?? "";
    // modèle inconnu / surchargé / quota de ce modèle épuisé → modèle suivant
    if (!(res.status === 404 || res.status === 429 || res.status >= 500 || (res.status === 400 && /model|tool/i.test(lastMsg)))) break;
  }
  if (last === 429) throw new HttpError(429, "Quota gratuit de l'IA épuisé pour le moment : réessaie plus tard, ou écris la description toi-même.");
  if (last === 400 && /API key/i.test(lastMsg)) throw new HttpError(500, "Clé Gemini refusée : vérifie le secret GEMINI_API_KEY.");
  if (last === 504) throw new HttpError(504, "L'IA a mis trop de temps à répondre : réessaie dans un moment.");
  throw new HttpError(502, `Erreur de l'IA (${last}) ${lastMsg}`.trim());
}

// ---------- Sources qui confirment / contredisent un post (recherche Google via Gemini) ----------
type Source = { title: string; url: string; site: string; summary: string };

function sourcesPrompt(title: string, description: string, url: string) {
  return `Un groupe d'amis archive des contenus pour leurs débats. Voici un contenu archivé :
Titre : ${title}
${url ? `Lien d'origine : ${url}\n` : ""}Description : ${description}

1. Repère l'affirmation principale du contenu (ou les 1 à 2 affirmations factuelles vérifiables).
2. Fais des recherches Google pour trouver d'AUTRES sources sérieuses (presse, études, rapports officiels, fact-checks, déclarations d'experts) qui CONFIRMENT ces affirmations, et d'autres qui les CONTREDISENT ou les nuancent fortement. Cherche activement dans les deux sens, en français et en anglais, y compris chez les fact-checkeurs (AFP Factuel, Les Décodeurs, CheckNews…).
3. N'utilise QUE des pages réellement trouvées par tes recherches. N'invente jamais de source ni de lien. N'utilise pas le lien d'origine lui-même.

Réponds UNIQUEMENT avec un objet JSON (sans texte autour) :
{
  "claim": "l'affirmation principale, en une phrase",
  "verdict": "1 à 2 phrases neutres : ce que disent les sources trouvées, dans l'ensemble",
  "confirm": [{ "site": "domaine.fr", "title": "titre de la page", "url": "lien exact de la page", "summary": "1 à 2 phrases : ce que dit cette source qui va dans le sens du contenu" }],
  "refute": [{ "site": "…", "title": "…", "url": "…", "summary": "1 à 2 phrases : ce que dit cette source qui contredit ou nuance le contenu" }]
}
0 à 4 sources par liste ; une liste peut rester vide si tu n'as rien trouvé de solide. Tout en français.
Si le contenu est une opinion sans affirmation vérifiable, dis-le dans "verdict" et cherche quand même des sources sur les faits évoqués.`;
}

const sameHost = (a: string, b: string) => !!a && !!b && (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`));

/** Les liens trouvés par Gemini passent par une redirection Google : on récupère la vraie adresse */
async function resolveLink(uri: string) {
  try {
    const res = await fetch(uri, { redirect: "manual", signal: AbortSignal.timeout(6000) });
    const loc = res.headers.get("location");
    await res.body?.cancel();
    return loc && /^https?:\/\//i.test(loc) ? loc : uri;
  } catch {
    return uri;
  }
}

async function findSources(title: string, description: string, url: string) {
  // on garde ~20 s pour vérifier les liens trouvés
  const data = await callGemini({
    contents: [{ role: "user", parts: [{ text: sourcesPrompt(title, description, url) }] }],
    tools: [{ google_search: {} }],
    generationConfig: { temperature: 0.2 },
  }, Date.now() + 105_000);
  const ai = parseJson(geminiText(data));
  const gm = data.candidates?.[0]?.groundingMetadata ?? {};
  // pages réellement trouvées par la recherche Google
  // deno-lint-ignore no-explicit-any
  const raw: { uri: string; title: string }[] = (gm.groundingChunks ?? []).map((c: any) => ({ uri: String(c?.web?.uri ?? ""), title: String(c?.web?.title ?? "") })).slice(0, 20);
  const chunks = await Promise.all(
    raw.map(async (c) => {
      const real = c.uri ? await resolveLink(c.uri) : "";
      const host = real.includes("vertexaisearch") ? c.title.toLowerCase().replace(/^www\./, "") : hostOf(real);
      return { url: real, host, used: false };
    }),
  );
  // deno-lint-ignore no-explicit-any
  const supports: { text: string; idx: number[] }[] = (gm.groundingSupports ?? []).map((s: any) => ({
    text: String(s?.segment?.text ?? "").trim(),
    idx: Array.isArray(s?.groundingChunkIndices) ? s.groundingChunkIndices : [],
  }));
  const origin = url.replace(/[?#].*$/, "");
  const seen = new Set<string>();

  // Chaque source proposée par l'IA doit correspondre à une page vraiment trouvée : sinon on l'écarte
  const pick = (list: unknown): Source[] => {
    const out: Source[] = [];
    for (const it of Array.isArray(list) ? list : []) {
      if (!it || typeof it !== "object" || out.length >= 4) continue;
      const item = it as Record<string, unknown>;
      const summary = String(item.summary ?? "").trim().slice(0, 500);
      const wantUrl = String(item.url ?? "").trim();
      const wantHost = String(item.site ?? "").trim().toLowerCase().replace(/^www\./, "") || hostOf(wantUrl);
      let chunk = chunks.find((c) => c.url && c.url === wantUrl) ??
        chunks.find((c) => !c.used && sameHost(c.host, wantHost)) ??
        chunks.find((c) => sameHost(c.host, wantHost));
      if (!chunk && summary) {
        const sup = supports.find((s) => s.text.length > 15 && (summary.includes(s.text) || s.text.includes(summary.slice(0, 60))));
        const i = sup?.idx.find((n) => chunks[n] && !chunks[n].used);
        if (i !== undefined) chunk = chunks[i];
      }
      if (!chunk?.url) continue;
      const key = chunk.url.replace(/[?#].*$/, "");
      if (seen.has(key) || (origin && key === origin)) continue;
      seen.add(key);
      chunk.used = true;
      out.push({
        title: String(item.title ?? "").trim().slice(0, 200) || chunk.host,
        url: chunk.url,
        site: chunk.host || wantHost,
        summary,
      });
    }
    return out;
  };

  return {
    claim: String(ai.claim ?? "").slice(0, 400),
    verdict: String(ai.verdict ?? "").slice(0, 600),
    confirm: pick(ai.confirm),
    refute: pick(ai.refute),
    checked_at: new Date().toISOString(),
  };
}

// ---------- Point d'entrée ----------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST attendu." }, 405);
  try {
    const { headers } = await caller(req);
    const input = await req.json().catch(() => ({}));
    if (input.mode === "sources") {
      const title = typeof input.title === "string" ? input.title.trim().slice(0, 300) : "";
      const description = typeof input.description === "string" ? input.description.trim().slice(0, 6000) : "";
      const link = typeof input.url === "string" ? input.url.trim().slice(0, 2000) : "";
      if (!title && !description) throw new HttpError(400, "Il faut un titre ou une description pour chercher des sources.");
      return json(await findSources(title, description, link));
    }
    const url = typeof input.url === "string" ? input.url.trim().slice(0, 2000) : "";
    const text = typeof input.text === "string" ? input.text.trim().slice(0, 8000) : "";
    // un ou plusieurs fichiers (ex. captures d'un carrousel Instagram), 20 au plus (le max d'Instagram)
    const mediaPaths: string[] = (Array.isArray(input.media_paths) ? input.media_paths : [input.media_path])
      .filter((p: unknown) => typeof p === "string" && p && !p.includes(".."))
      .slice(0, 20);
    const mediaPath = mediaPaths[0] ?? "";
    const categories: string[] = Array.isArray(input.categories) ? input.categories.filter((c: unknown) => typeof c === "string").slice(0, 200) : [];
    if (!url && !text && !mediaPath) throw new HttpError(400, "Donne un lien, un texte ou un fichier.");

    const out: Record<string, unknown> = { source: url ? hostOf(url) : "" };
    const parts: unknown[] = [];
    const ctx: string[] = [];
    let withUrlTool = false;
    let insta: InstaPost | null = null;

    if (mediaPaths.length) {
      let inlineTotal = 0;
      let videos = 0;
      let images = 0;
      for (const p of mediaPaths) {
        const { bytes, type } = await downloadMedia(p, headers);
        // la requête à Gemini doit rester sous ~20 Mo : au-delà, envoi par l'API Fichiers
        if (inlineTotal + bytes.length <= INLINE_MAX) {
          inlineTotal += bytes.length;
          parts.push({ inline_data: { mime_type: type, data: encodeBase64(bytes) } });
        } else {
          parts.push(await uploadToGemini(bytes, type));
        }
        if (type.startsWith("video/")) videos++;
        else images++;
      }
      if (videos) ctx.push(videos > 1 ? `${videos} VIDÉOS sont jointes : regarde-les et écoute-les.` : "Une VIDÉO est jointe : regarde-la et écoute-la. Si c'est un enregistrement d'écran où l'on fait défiler les photos d'un carrousel, lis chaque photo, y compris le texte écrit dessus, et décris l'ensemble.");
      if (images > 1) ctx.push(`${images} IMAGES sont jointes, dans l'ordre (captures d'écran d'un même post, ex. carrousel Instagram : lis-les toutes, y compris le texte écrit dessus, et décris l'ensemble).`);
      else if (images) ctx.push("Une IMAGE (capture d'écran ou photo) est jointe.");
    }

    if (url) {
      const yt = youtubeId(url);
      if (yt) {
        parts.push({ file_data: { file_uri: `https://www.youtube.com/watch?v=${yt}` } });
        out.thumbnail_url = `https://i.ytimg.com/vi/${yt}/hqdefault.jpg`;
        out.kind = "video";
        ctx.push(`Lien YouTube : ${url} (la vidéo est jointe).`);
        const o = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        if (o?.title) ctx.push(`Titre YouTube : ${o.title} — chaîne : ${o.author_name ?? "?"}`);
      } else if (!mediaPaths.length && isInstaPost(url) && (insta = await readApify(url))) {
        // Instagram lu par Apify : légende + photos / vidéo, sans capture
        ctx.push(`Lien Instagram : ${url}`);
        if (insta.author) ctx.push(`Compte Instagram : @${insta.author}`);
        if (insta.caption) ctx.push(`Légende du post Instagram :\n${insta.caption}`);
        if (insta.images[0]) {
          const thumb = await storeThumb(insta.images[0], headers);
          if (thumb) out.thumb_path = thumb;
        }
        let inline = 0;
        const attach = async (f: { bytes: Uint8Array; type: string } | null) => {
          if (!f) return 0;
          if (inline + f.bytes.length <= INLINE_MAX) {
            inline += f.bytes.length;
            parts.push({ inline_data: { mime_type: f.type, data: encodeBase64(f.bytes) } });
          } else parts.push(await uploadToGemini(f.bytes, f.type));
          return 1;
        };
        let gotVideo = 0;
        for (const v of insta.videos) gotVideo += await attach(await fetchRemote(v, 45 * 1024 * 1024));
        // photos téléchargées 5 par 5, jointes dans l'ordre
        let gotImg = 0;
        for (let i = 0; i < insta.images.length; i += 5) {
          const batch = await Promise.all(insta.images.slice(i, i + 5).map((u) => fetchRemote(u, 8 * 1024 * 1024)));
          for (const f of batch) gotImg += await attach(f);
        }
        if (gotVideo) ctx.push(gotVideo > 1 ? `${gotVideo} VIDÉOS du post sont jointes : regarde-les et écoute-les.` : "La VIDÉO du post est jointe : regarde-la et écoute-la.");
        if (gotImg > 1) ctx.push(`${gotImg} IMAGES du post sont jointes, dans l'ordre (carrousel Instagram : lis-les toutes, y compris le texte écrit dessus, et décris l'ensemble).`);
        else if (gotImg) ctx.push(gotVideo ? "La couverture de la vidéo est jointe." : "L'IMAGE du post est jointe.");
        if (insta.isVideo || gotVideo) out.kind = "video";
        if (insta.isVideo && !gotVideo) out.warning = "L'IA a lu la légende et la couverture, mais pas la vidéo (trop lourde ou indisponible).";
      } else {
        const page = await readPage(url);
        if (page && "isImage" in page) {
          out.kind = "image";
          out.thumbnail_url = url;
          ctx.push(`Lien direct vers une image : ${url}`);
          withUrlTool = true;
        } else if (page) {
          if (page.image) {
            const thumb = await storeThumb(page.image, headers);
            if (thumb) out.thumb_path = thumb;
            else out.thumbnail_url = page.image;
          }
          const isInsta = /instagram\.com|facebook\.com|tiktok\.com/.test(out.source as string);
          ctx.push(`Lien : ${url}`);
          if (page.siteName) ctx.push(`Site : ${page.siteName}`);
          if (page.title) ctx.push(`Titre de la page : ${page.title}`);
          if (page.description) ctx.push(`Résumé fourni par la page : ${page.description}`);
          if (page.ogType) ctx.push(`Type annoncé : ${page.ogType}`);
          if (!isInsta && page.text.length > 300) ctx.push(`Texte de la page (extrait) :\n${page.text}`);
          const ig = /instagram\.com/.test(out.source as string) ? await readInstagram(url) : null;
          if (ig) {
            if (ig.author) ctx.push(`Compte Instagram : @${ig.author}`);
            if (ig.caption) ctx.push(`Légende du post Instagram :\n${ig.caption.slice(0, 6000)}`);
            if (ig.image && !out.thumb_path) {
              const thumb = await storeThumb(ig.image, headers);
              if (thumb) out.thumb_path = thumb;
            }
            if (ig.image && !mediaPath) {
              // l'IA regarde aussi l'image du post (ou la couverture de la vidéo)
              const img = await fetch(ig.image, { headers: { "User-Agent": UA } }).catch(() => null);
              const type = img?.headers.get("content-type") ?? "";
              if (img?.ok && type.startsWith("image/")) {
                const bytes = new Uint8Array(await img.arrayBuffer());
                if (bytes.length < 5 * 1024 * 1024) {
                  parts.push({ inline_data: { mime_type: type, data: encodeBase64(bytes) } });
                  ctx.push("L'image du post (ou la couverture de la vidéo) est jointe.");
                }
              }
            }
          }
          if (isInsta && !mediaPath) {
            out.warning = ig?.caption
              ? "L'IA a lu la légende et l'image du post, pas la vidéo. Pour résumer la vidéo elle-même : Partager → Télécharger dans Instagram, puis partage la vidéo vers Le Bon Gaucho."
              : "Instagram ne laisse pas lire ce post : partage plutôt la vidéo (Partager → Télécharger, puis vers Le Bon Gaucho), une capture, ou colle la légende.";
          }
        } else {
          ctx.push(`Lien : ${url} (page illisible depuis le serveur : utilise l'outil de lecture d'URL).`);
          withUrlTool = true;
        }
      }
    }

    if (text) ctx.push(`Texte / légende fourni par l'utilisateur :\n${text}`);
    parts.unshift({ text: prompt(ctx.join("\n"), categories) });

    const ai = await askGemini(parts, withUrlTool);
    const kinds = ["article", "video", "image", "texte"];
    return json({
      ...out,
      kind: kinds.includes(ai.kind) ? (out.kind === "video" ? "video" : ai.kind) : (out.kind ?? "article"),
      title: String(ai.title ?? "").slice(0, 200),
      description: String(ai.description ?? ""),
      categories: (Array.isArray(ai.categories) ? ai.categories : []).map(String).slice(0, 3),
      new_categories: (Array.isArray(ai.new_categories) ? ai.new_categories : []).map(String).slice(0, 1),
    });
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    return json({ error: err instanceof Error ? err.message : String(err) }, status);
  }
});
