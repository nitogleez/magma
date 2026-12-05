/* Magma: guarda la app en el móvil para que abra rápido y funcione sin conexión,
   y lleva la notificación del entreno en curso. Tus datos no pasan por aquí. */
const C = 'magma-v5';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C && k !== 'magma-act').map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const cp = r.clone(); caches.open(C).then(c => c.put(e.request, cp)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});

/* ---------- Entreno en la pantalla bloqueada ---------- */
const TAG = 'magma-entreno';
const hhmm = ms => new Date(ms).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
async function kv(key, val) {
  const c = await caches.open('magma-act');
  if (val === undefined) { const r = await c.match(key); return r ? r.json() : null; }
  if (val === null) return c.delete(key);
  return c.put(key, new Response(JSON.stringify(val), { headers: { 'content-type': 'application/json' } }));
}
async function visibleClient() {
  const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return cs.find(c => c.visibilityState === 'visible');
}
async function render(st, loud) {
  const now = Date.now(), nx = st.steps[0], resting = st.restEnd > now;
  let title, body, actions = [];
  if (!nx) { title = 'Entreno completado 🔥'; body = `${st.done} de ${st.total} series. Abre MAGMA para terminar y guardar.`; }
  else if (resting) {
    title = `Descanso hasta las ${hhmm(st.restEnd)} · ${st.done}/${st.total}`;
    body = `Siguiente: ${nx.ex} · ${nx.set}\n${nx.w}`;
    actions = [{ action: 'done', title: '✓ Serie hecha' }, { action: 'plus', title: '+30 s' }];
  } else {
    title = loud ? `¡A por ella! ${nx.ex}` : `${nx.ex} · ${nx.set}`;
    body = `${loud ? nx.set + ' · ' : ''}${nx.w}\n${st.done}/${st.total} series · ${nx.pos}`;
    actions = [{ action: 'done', title: '✓ Serie hecha' }];
  }
  const opt = { body, tag: TAG, renotify: !!loud, silent: !loud, requireInteraction: true, icon: 'icon-192.png', badge: 'icon-192.png', data: { wid: st.wid }, actions };
  if (loud) opt.vibrate = [250, 120, 250, 120, 400];
  if (resting) opt.timestamp = st.restEnd;
  try { await self.registration.showNotification(title, opt); }
  catch (e) { delete opt.actions; await self.registration.showNotification(title, opt); }
}
/* Espera al final del descanso y avisa, mientras el móvil deje al service worker despierto */
async function waitRest(st) {
  const ms = st.restEnd - Date.now();
  if (ms <= 0 || ms > 9 * 60 * 1000) return;
  await new Promise(r => setTimeout(r, ms + 300));
  const cur = await kv('estado');
  if (!cur || cur.tk !== st.tk) return;
  const vis = await visibleClient();
  await render(cur, !vis);
}
async function show(st) { st.tk = Math.random(); await kv('estado', st); await render(st, false); await waitRest(st); }
async function clear() {
  await kv('estado', null);
  const ns = await self.registration.getNotifications({ tag: TAG });
  ns.forEach(n => n.close());
}
async function queue(a) {
  const list = (await kv('cola')) || []; list.push(a); await kv('cola', list.slice(-100));
  const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  cs.forEach(c => c.postMessage({ t: 'act' }));
}
self.addEventListener('message', e => {
  const m = e.data || {};
  if (m.t === 'show' && m.st) e.waitUntil(show(m.st));
  if (m.t === 'clear') e.waitUntil(clear());
});
self.addEventListener('notificationclick', e => {
  const n = e.notification, act = e.action;
  e.waitUntil((async () => {
    if (n.data && n.data.url) {  /* aviso push de la red social */
      n.close();
      const url = new URL(n.data.url, self.registration.scope).href;
      const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const c = cs.find(x => x.url.startsWith(self.registration.scope));
      if (c) { await c.focus().catch(() => {}); c.navigate ? await c.navigate(url).catch(() => {}) : null; return; }
      await self.clients.openWindow(url); return;
    }
    const st = await kv('estado');
    if (st && (act === 'done' || act === 'plus')) {
      const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      if (act === 'done' && st.steps.length) {
        const s = st.steps.shift();
        st.done++; st.restEnd = Date.now() + (s.rest || 90) * 1000;
        await queue({ id, a: 'done', wid: st.wid, i: s.i, j: s.j, restEnd: st.restEnd });
      } else if (act === 'plus') {
        st.restEnd = Math.max(st.restEnd, Date.now()) + 30000;
        await queue({ id, a: 'plus', wid: st.wid, restEnd: st.restEnd });
      }
      await show(st);
      return;
    }
    n.close();
    const cs = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const c = cs[0];
    if (c) { await c.focus().catch(() => {}); return; }
    await self.clients.openWindow('./');
    if (st) await render(st, false);
  })());
});

/* ---------- Notificaciones push de la red social ---------- */
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (er) { d = { title: 'MAGMA', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'MAGMA', {
    body: d.body || '', icon: 'icon-192.png', badge: 'icon-192.png', tag: d.tag || 'magma-push-' + Date.now(), renotify: true,
    data: { url: d.url || './' }
  }));
});
