// 홈 화면에 추가했을 때 인터넷 없이도 열리게 한다. 사용자 자료나 캡처는 여기에 저장하지 않는다.
const SHELL = "capture-shell-v2", ENGINE = "capture-engine-v1";
const FILES = ["./", "app.js", "charts.js", "importer.js", "model.js", "views.js", "ocr.js", "parse.js", "store.js", "style.css", "manifest.webmanifest", "icon-192.png"];

self.addEventListener("install", e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys()
  .then(keys => Promise.all(keys.filter(k => k.startsWith("capture-") && ![SHELL, ENGINE].includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (url.origin === "https://cdn.jsdelivr.net") { // 버전이 고정된 인식 프로그램: 한 번 받으면 다시 받지 않는다
    e.respondWith(caches.open(ENGINE).then(async c => {
      const hit = await c.match(url.href);
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok && r.type === "cors") await c.put(url.href, r.clone());
      return r;
    }));
  } else if (url.origin === location.origin && url.href.startsWith(self.registration.scope)) { // 새 버전을 먼저, 안 되면 저장본
    e.respondWith(fetch(e.request).then(async r => {
      if (r.ok && FILES.some(f => new URL(f, self.registration.scope).href === url.href)) { const copy = r.clone(); await caches.open(SHELL).then(c => c.put(url.href, copy)); }
      return r;
    }).catch(async () => await caches.match(url.href) || Response.error()));
  }
});
