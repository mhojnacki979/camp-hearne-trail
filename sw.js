// Camp Hearne Trails - offline support.
// Docs/data are network-first so updates always land; media/tiles are cache-first.
// Audio is cache-first in its own cache, and Range requests are served by slicing the
// cached FULL response (see audioResponse) - a 206 is never stored.
const SHELL = 'ch-shell-v5';
const TILES = 'ch-tiles-v1';
const AUDIO = 'ch-audio-v1';
const TILE_CAP = 600;
const TILE_HOSTS = ['server.arcgisonline.com', 'tile.openstreetmap.org'];

const PRECACHE = [
  './', './index.html', './manifest.json', './stops-data.js', './safety-data.js',
  './assets/vendor/leaflet/leaflet.css', './assets/vendor/leaflet/leaflet.js',
  './assets/vendor/leaflet/images/layers.png', './assets/vendor/leaflet/images/layers-2x.png',
  './assets/icons/icon-192.png', './assets/icons/apple-touch-icon.png'
];

// Audio is deliberately NOT precached: it is ~10 MB and this site is rural, so the
// visitor asks for it explicitly via the "Download audio" control (cache-audio message).

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await Promise.allSettled(PRECACHE.map(u => c.add(new Request(u, { cache: 'reload' }))));
    const letters = 'ABCDEFGHIJKLMNOPQRSTUV'.split('');
    await Promise.allSettled(letters.map(L =>
      c.add(new Request('./assets/stops/' + L + '.jpg', { cache: 'reload' }))));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keep = [SHELL, TILES, AUDIO];
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => keep.indexOf(k) === -1).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

function isAudio(u) {
  return u.origin === self.location.origin &&
         u.pathname.indexOf('/assets/audio/') !== -1 &&
         u.pathname.endsWith('.mp3');
}

// Cache key without query string, so a cache-buster can't fragment a 10 MB download.
function audioKey(u) { return u.origin + u.pathname; }

// Build a 206 from a complete cached response. The slice is returned no-store so the
// browser's own HTTP cache never keeps a partial body and replays it as a whole file.
async function sliceResponse(full, rangeHeader) {
  const buf = await full.arrayBuffer();
  const total = buf.byteLength;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
  if (!m) return new Response(buf, { status: 200, headers: fullHeaders(full, total) });

  let start, end;
  if (m[1] === '') {
    const n = parseInt(m[2], 10);
    if (!n || n < 0) return range416(total);
    start = Math.max(0, total - n);
    end = total - 1;
  } else {
    start = parseInt(m[1], 10);
    end = m[2] === '' ? total - 1 : parseInt(m[2], 10);
  }
  if (isNaN(start) || isNaN(end) || start > end || start >= total) return range416(total);
  if (end > total - 1) end = total - 1;

  const body = buf.slice(start, end + 1);
  return new Response(body, {
    status: 206,
    statusText: 'Partial Content',
    headers: {
      'Content-Type': full.headers.get('Content-Type') || 'audio/mpeg',
      'Content-Length': String(body.byteLength),
      'Content-Range': 'bytes ' + start + '-' + end + '/' + total,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store'
    }
  });
}

function fullHeaders(full, total) {
  return {
    'Content-Type': full.headers.get('Content-Type') || 'audio/mpeg',
    'Content-Length': String(total),
    'Accept-Ranges': 'bytes'
  };
}

function range416(total) {
  return new Response('', {
    status: 416,
    statusText: 'Range Not Satisfiable',
    headers: { 'Content-Range': 'bytes */' + total }
  });
}

async function audioResponse(req) {
  const u = new URL(req.url);
  const key = audioKey(u);
  const range = req.headers.get('range');
  const c = await caches.open(AUDIO);

  let full = await c.match(key);
  if (!full) {
    // Always fetch the COMPLETE file, never the requested range, so what lands in the
    // cache is a 200 that can be sliced for any future range.
    let res;
    try {
      res = await fetch(key, { cache: 'reload' });
    } catch (err) {
      return new Response('', { status: 504, statusText: 'Offline and not cached' });
    }
    if (!res || !res.ok) return res || new Response('', { status: 504 });
    try { await c.put(key, res.clone()); } catch (err) { /* quota - still serve it */ }
    full = res;
  }

  if (!range) {
    // Rebuild so the response always advertises Accept-Ranges; without it a player can
    // decide the clip is not seekable and refuse to scrub.
    const buf = await full.arrayBuffer();
    return new Response(buf, { status: 200, headers: fullHeaders(full, buf.byteLength) });
  }
  return sliceResponse(full, range);
}

async function netFirst(req) {
  const c = await caches.open(SHELL);
  try {
    const res = await fetch(req);
    if (res && res.ok) c.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await c.match(req, { ignoreSearch: true });
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(req, cacheName) {
  const c = await caches.open(cacheName);
  const hit = await c.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res && (res.ok || res.type === 'opaque')) c.put(req, res.clone());
  return res;
}

async function tileFirst(req) {
  const c = await caches.open(TILES);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res && (res.ok || res.type === 'opaque')) {
    c.put(req, res.clone());
    const keys = await c.keys();
    if (keys.length > TILE_CAP) {
      for (let i = 0; i < keys.length - TILE_CAP; i++) c.delete(keys[i]);
    }
  }
  return res;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let u;
  try { u = new URL(req.url); } catch (err) { return; }

  // Audio is handled before the Range bypass below: it is the one media type we
  // deliberately cache, and audioResponse answers ranges from the cached full file.
  if (isAudio(u)) {
    e.respondWith(audioResponse(req).catch(() => new Response('', { status: 504 })));
    return;
  }

  // Any other Range request still bypasses the SW: a cached 206 would later be
  // replayed as if it were the whole file and break playback.
  if (req.headers.get('range')) return;

  if (TILE_HOSTS.some(h => u.hostname.endsWith(h))) {
    e.respondWith(tileFirst(req).catch(() => new Response('', { status: 504 })));
    return;
  }
  if (u.origin !== self.location.origin) return;

  const isDoc = req.mode === 'navigate' || u.pathname.endsWith('/') || u.pathname.endsWith('.html');
  const isData = u.pathname.endsWith('.js') || u.pathname.endsWith('.json');
  if (isDoc || isData) { e.respondWith(netFirst(req)); return; }
  e.respondWith(cacheFirst(req, SHELL).catch(() => new Response('', { status: 504 })));
});

// ---- on-demand bulk download, driven by the page ----

async function reply(src, msg) {
  if (src && src.postMessage) { src.postMessage(msg); return; }
  const all = await self.clients.matchAll({ includeUncontrolled: true });
  all.forEach(cl => cl.postMessage(msg));
}

async function audioStatus(urls) {
  const c = await caches.open(AUDIO);
  let cached = 0;
  for (const raw of urls) {
    const hit = await c.match(audioKey(new URL(raw, self.location.href)));
    if (hit) cached++;
  }
  return cached;
}

self.addEventListener('message', e => {
  const d = e.data || {};
  const urls = Array.isArray(d.urls) ? d.urls : [];

  if (d.type === 'audio-status') {
    e.waitUntil((async () => {
      reply(e.source, { type: 'audio-status', cached: await audioStatus(urls), total: urls.length });
    })());
    return;
  }

  if (d.type !== 'cache-audio') return;

  e.waitUntil((async () => {
    const c = await caches.open(AUDIO);
    let done = 0, failed = 0;
    for (const raw of urls) {
      const key = audioKey(new URL(raw, self.location.href));
      try {
        const hit = await c.match(key);
        if (!hit) {
          const res = await fetch(key, { cache: 'reload' });
          if (res && res.ok) await c.put(key, res.clone());
          else failed++;
        }
      } catch (err) { failed++; }
      done++;
      reply(e.source, { type: 'cache-audio-progress', done: done, total: urls.length, failed: failed });
    }
    reply(e.source, { type: 'cache-audio-done', total: urls.length, failed: failed });
  })());
});
