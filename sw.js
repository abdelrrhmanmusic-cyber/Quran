/* معاملات One — service worker
   الصفحة والملفات بتتخزن أول مرة، وبيانات المحتوى والتلاوات بتتخزن بعد أول استخدام. */

var V = 'v3';
var SHELL = 'mo-shell-' + V;
var DATA  = 'mo-data-' + V;
var MEDIA = 'mo-media-' + V;

var PRECACHE = [
  './', './index.html', './quran-reader.html', './config.js',
  './manifest.json', './icon-192.png', './icon-512.png',
  './icon-maskable-512.png', './apple-touch-icon.png'
];

var AUDIO_HOSTS = ['mp3quran.net', 'everyayah.com'];
var IMAGE_HOSTS = ['files.catbox.moe', 'res.cloudinary.com'];
var API_HOSTS   = ['api.quranpedia.net'];
var AUDIO_MAX   = 40 * 1024 * 1024;   /* مش بنخزّن ملف صوت أكبر من كده */

function hostIn(url, list) {
  return list.some(function (h) { return url.hostname === h || url.hostname.endsWith('.' + h); });
}

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(SHELL).then(function (c) {
      return Promise.all(PRECACHE.map(function (u) {
        return fetch(new Request(u, { cache: 'reload' }))
          .then(function (r) { if (r && (r.ok || r.type === 'opaque')) return c.put(u, r.clone()); })
          .catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== SHELL && k !== DATA && k !== MEDIA) return caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

async function cacheFirst(cacheName, req, key, maxBytes) {
  var c = await caches.open(cacheName);
  var hit = await c.match(key, { ignoreVary: true });
  if (hit) return hit;
  var res = await fetch(req);
  if (res && res.status === 200) {
    var len = parseInt(res.headers.get('content-length') || '0', 10);
    if (!maxBytes || !len || len <= maxBytes) {
      try { await c.put(key, res.clone()); } catch (err) {}
    }
  }
  return res;
}

async function networkFirst(cacheName, req) {
  var c = await caches.open(cacheName);
  try {
    var res = await fetch(req);
    if (res && res.status === 200) { try { await c.put(req, res.clone()); } catch (err) {} }
    return res;
  } catch (err) {
    var hit = await c.match(req, { ignoreVary: true });
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);

  /* الأدمن مش بيتخزن ولا بيشتغل أوفلاين */
  if (url.origin === location.origin && url.pathname.indexOf('/admin') === 0) return;

  /* التلاوات: كاش أولاً، وبنطلب الملف كامل من غير Range عشان ينفع يتخزن */
  if (hostIn(url, AUDIO_HOSTS)) {
    e.respondWith((async function () {
      var c = await caches.open(MEDIA);
      var key = req.url;
      var hit = await c.match(key, { ignoreVary: true });
      if (hit) return hit;
      try {
        var res = await fetch(new Request(key, { mode: 'cors', credentials: 'omit', headers: {} }));
        if (res && res.status === 200) {
          var len = parseInt(res.headers.get('content-length') || '0', 10);
          if (!len || len <= AUDIO_MAX) { try { await c.put(key, res.clone()); } catch (err) {} }
        }
        return res;
      } catch (err) {
        var again = await c.match(key, { ignoreVary: true });
        if (again) return again;
        throw err;
      }
    })());
    return;
  }

  /* صور الهدية */
  if (hostIn(url, IMAGE_HOSTS)) {
    e.respondWith(cacheFirst(DATA, req, req.url));
    return;
  }

  /* توقيتات التلاوة */
  if (hostIn(url, API_HOSTS)) {
    e.respondWith(networkFirst(DATA, req).catch(function () {
      return new Response('{}', { headers: { 'Content-Type': 'application/json' } });
    }));
    return;
  }


  /* بيانات الموقع من الـ API: نعرض المخزّن فورًا ونجدّد في الخلفية */
  if (url.pathname === '/api/content' && url.hostname.endsWith('.workers.dev') && !req.headers.get('authorization')) {
    e.respondWith((async function () {
      var c = await caches.open(DATA);
      var hit = await c.match(req, { ignoreVary: true });
      var net = fetch(req).then(function (res) {
        if (res && res.status === 200) { c.put(req, res.clone()).catch(function () {}); }
        return res;
      });
      if (hit) { net.catch(function () {}); return hit; }
      return net;
    })());
    return;
  }

  if (url.origin === location.origin) {
    /* صفحات: من الشبكة، ولو النت قطع نرجّع آخر نسخة متخزنة */
    if (req.mode === 'navigate') {
      e.respondWith((async function () {
        try {
          var res = await fetch(req);
          if (res && res.ok) {
            var c = await caches.open(SHELL);
            try { await c.put(url.pathname === '/' ? './index.html' : url.pathname, res.clone()); } catch (err) {}
          }
          return res;
        } catch (err) {
          var c2 = await caches.open(SHELL);
          var hit = await c2.match(url.pathname) || await c2.match('./index.html');
          if (hit) return hit;
          return new Response('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><body style="font-family:sans-serif;padding:40px;text-align:center;background:#F6F3EA;color:#0F3E2E"><h2>محتاج نت مرة واحدة عشان الصفحة تتخزن</h2></body></html>',
            { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        }
      })());
      return;
    }
    /* باقي ملفات الموقع */
    e.respondWith(cacheFirst(SHELL, req, url.pathname));
  }
});
