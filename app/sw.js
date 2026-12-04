// Service worker: deixa o app instalável. Arquivos do app: rede primeiro, cache como reserva.
// A API (/api/) NUNCA passa pelo cache — os dados são sempre os do servidor.
const CACHE = "dmlog-v2";
const CASCA = [
  "./", "index.html", "css/app.css", "manifest.webmanifest", "icons/icon-192.png",
  "js/app.js", "js/api.js", "js/ui.js", "js/xlsx.js", "js/etiquetas.js", "js/scanner.js",
  "js/views/login.js", "js/views/painel.js", "js/views/lotes.js", "js/views/lote.js", "js/views/importar.js",
  "js/views/conferencia.js", "js/views/estoque.js", "js/views/pendencias.js", "js/views/fornecedores.js",
  "js/views/usuarios.js", "js/views/config.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CASCA)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r.ok) {
          const copia = r.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copia));
        }
        return r;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("index.html")))
  );
});
