/* SB Joias Revenda — service worker: guarda o app no telemóvel para abrir sem internet.
 * Ao publicar uma versão nova, aumente VERSAO. */
const VERSAO = "sbrevenda-v1.3.0";
const ARQUIVOS = [
  "./", "index.html", "revenda.css", "revenda.js", "manifest.webmanifest",
  "../css/app.css", "../js/config.js", "../js/calc.js", "../js/drive.js", "../js/portal.js",
  "../icons/icon-192.png", "../icons/icon-512.png", "../icons/favicon-32.png", "../icons/marca-escuro.png", "../icons/marca-claro.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith("sbrevenda-") && k !== VERSAO).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Só os ficheiros do próprio site; pedidos à Google (login, Drive, fotos) passam direto.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: "no-cache" }).then((resp) => {
      if (resp.ok) { const copia = resp.clone(); caches.open(VERSAO).then((c) => c.put(e.request, copia)); }
      return resp;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
  );
});
