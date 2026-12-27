/* NUSA: Last Signal. Keeps the game on the device so it opens without internet.
   It asks GitHub on every start whether index.html changed, so an update only needs a new index.html. */
const C = 'nusa-shell-1', PAGE = 'index.html', TAG = 'nusa-tag', FILES = [PAGE, 'nusa.webmanifest', 'nusa-180.png', 'nusa-192.png', 'nusa-512.png'];
const url = f => new URL(f, self.registration.scope).href;
const tagNow = async () => { const r = await fetch(url(PAGE), { method: 'HEAD', cache: 'no-store' }); return r.ok ? (r.headers.get('etag') || r.headers.get('last-modified') || '').replace(/^W\//, '') : ''; };
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(C); await c.addAll(FILES.map(f => new Request(url(f), { cache: 'reload' })));
  try { await c.put(url(TAG), new Response(await tagNow())); } catch (x) { } await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('nusa-shell-') && k !== C) await caches.delete(k); await self.clients.claim();
})()));
// the page asks for this once it is listening
self.addEventListener('message', e => { if (e.data && e.data.t === 'nusa-check') e.waitUntil(check(e.source)); });
async function check(who) {
  try {
    const c = await caches.open(C), t = await tagNow(), o = await c.match(url(TAG)); if (!t || o && await o.text() === t) return;
    const r = await fetch(url(PAGE), { cache: 'reload' }); if (!r.ok) return; const old = await c.match(url(PAGE)), a = await r.clone().text(), b = old ? await old.text() : '';
    if (!a.includes('NUSA')) return; await c.put(url(PAGE), r); await c.put(url(TAG), new Response(t));
    if (b && a !== b && who) who.postMessage({ t: 'nusa-new' });
  } catch (x) { }
}
self.addEventListener('fetch', e => {
  const q = e.request, u = new URL(q.url); if (q.method !== 'GET' || !u.href.startsWith(self.registration.scope)) return; const nav = q.mode === 'navigate', key = nav ? url(PAGE) : u.origin + u.pathname;
  e.respondWith((async () => {
    const c = await caches.open(C), hit = await c.match(key); if (hit) return hit;
    const r = await fetch(q); if (r.ok && (nav || FILES.some(f => url(f) === key))) await c.put(key, r.clone()); return r;
  })());
});
