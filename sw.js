/* SBCadastro — service worker: guarda o app no PC para abrir sem internet.
 * Ao publicar uma versão nova, aumente VERSAO para os PCs atualizarem. */
const VERSAO = "sbcadastro-v2.19.1";
const ARQUIVOS = [
  "./", "index.html", "css/app.css", "manifest.webmanifest",
  "js/config.js", "js/calc.js", "js/csv.js", "js/sync-core.js", "js/maletas.js", "js/portal.js", "js/fabrica.js", "js/db.js", "js/drive.js", "js/ajuda.js", "js/grid.js", "js/app.js",
  "icons/icon-192.png", "icons/icon-512.png", "icons/favicon-32.png", "icons/favicon-64.png",
  "icons/marca-escuro.png", "icons/marca-claro.png", "icons/logo-impressao.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(ARQUIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k !== VERSAO).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Só o próprio app é guardado; pedidos à Google (login, Drive) passam direto.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  // rede primeiro (para receber atualizações), cache se estiver sem internet
  e.respondWith(
    // "no-cache": confirma sempre com o servidor (evita misturar ficheiros de versões diferentes)
    fetch(e.request, { cache: "no-cache" }).then((resp) => {
      if (resp.ok) { const copia = resp.clone(); caches.open(VERSAO).then((c) => c.put(e.request, copia)); }
      return resp;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match("index.html")))
  );
});
