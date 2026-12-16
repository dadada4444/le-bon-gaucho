// Service worker : appli utilisable hors ligne (coquille) + réception des partages Android.
// Les données (Supabase) ne sont JAMAIS mises en cache ici.
const VERSION = "bongaucho-v7";
const SHARE_CACHE = "bongaucho-share";
const ASSETS = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "css/style.css",
  "js/vendor/supabase.js",
  "js/config.js",
  "js/util.js",
  "js/db.js",
  "js/news.js",
  "js/add.js",
  "js/admin.js",
  "js/app.js",
  "img/icon.svg",
  "img/icon-192.png",
  "img/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== SHARE_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Partage reçu : on le garde de côté, puis on ouvre la page Ajouter
async function receiveShare(request) {
  const form = await request.formData();
  const files = form.getAll("media").filter((f) => f && typeof f === "object" && f.size > 0).slice(0, 20);
  const cache = await caches.open(SHARE_CACHE);
  await cache.put("share/meta", new Response(JSON.stringify({
    title: form.get("title") || "",
    text: form.get("text") || "",
    url: form.get("url") || "",
    files: files.map((f) => ({ name: f.name, type: f.type })),
  })));
  for (const [i, f] of files.entries()) {
    await cache.put(`share/file-${i}`, new Response(f, { headers: { "Content-Type": f.type } }));
  }
  return Response.redirect("./?share=1#ajouter", 303);
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return; // Supabase, Gemini, images externes : jamais en cache
  if (e.request.method === "POST" && url.pathname.endsWith("/share-target")) {
    e.respondWith(receiveShare(e.request));
    return;
  }
  if (e.request.method !== "GET") return;
  // Réseau d'abord (toujours la dernière version), cache si hors ligne
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
  );
});
