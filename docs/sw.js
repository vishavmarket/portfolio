// Keeps the page itself available offline. Your data is never stored here: it is fetched fresh, encrypted, from GitHub.
const CACHE = "portfolio-shell-v8";
const SHELL = ["./", "index.html", "style.css", "manifest.webmanifest", "icons/icon-192.png",
  "js/app.js", "js/calc.js", "js/classes.js", "js/crypto.js", "js/curve.js", "js/goals.js", "js/other.js", "js/csv.js", "js/github.js", "js/importer.js", "js/state.js", "js/ui.js", "js/views.js", "js/views_more.js", "js/journal.js", "js/xlsx.js"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Newest version when online, the saved copy when not.
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin) return;
  event.respondWith(fetch(event.request).then((response) => {
    if (response.ok) { const copy = response.clone(); caches.open(CACHE).then((cache) => cache.put(event.request, copy)); }
    return response;
  }).catch(() => caches.match(event.request).then((hit) => hit || caches.match("index.html"))));
});
