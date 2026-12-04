// Offline support: cache the site's own files, refresh them in the background.
var CACHE = "study-desk-v55";
var FILES = ["./", "index.html", "css/styles.css", "js/core.js", "js/library.js", "icons/icon.svg", "manifest.webmanifest"];

self.addEventListener("install", function(e){
  e.waitUntil(caches.open(CACHE).then(function(c){ return c.addAll(FILES.map(function(f){ return new Request(f, { cache: "no-cache" }); })); }).then(function(){ return self.skipWaiting(); }));
});
self.addEventListener("activate", function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){ return k !== CACHE; }).map(function(k){ return caches.delete(k); }));
  }).then(function(){ return self.clients.claim(); }));
});
self.addEventListener("fetch", function(e){
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  // Payment and question API: always network, never cached.
  if (/\/(api|pay|qb|exam)(\/|$)/.test(url.pathname)) return;
  var fonts = /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (url.origin !== location.origin && !fonts) return;
  e.respondWith(caches.open(CACHE).then(function(cache){
    return cache.match(req, { ignoreSearch: true }).then(function(hit){
      var net = fetch(req, { cache: "no-cache" }).then(function(res){
        if (res && (res.ok || res.type === "opaque")) cache.put(req, res.clone());
        return res;
      });
      var offline = function(){ return hit || (req.mode === "navigate" ? cache.match("index.html") : undefined); };
      // Fonts never change: serve them from the cache first.
      if (fonts) return hit || net.catch(offline);
      // Site files: get the newest copy so updates show at once. Fall back to the
      // saved copy when offline, or when the network takes more than 4 seconds.
      if (!hit) return net.catch(offline);
      return new Promise(function(resolve){
        var done = false;
        var t = setTimeout(function(){ if (!done){ done = true; resolve(hit); } }, 4000);
        net.then(function(res){ if (!done){ done = true; clearTimeout(t); resolve(res && res.ok ? res : hit); } })
           .catch(function(){ if (!done){ done = true; clearTimeout(t); resolve(hit); } });
      });
    });
  }));
});
