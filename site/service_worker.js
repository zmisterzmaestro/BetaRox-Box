const cacheName = "BetaRox-v2";
const encoderPath = "/editor/lame-1.2.0.min.js";
const offlineAssets = ["/", "/editor/", "/editor/beepbox_editor.min.js", encoderPath, "/betarox-icon.svg"];

self.addEventListener("install", event => {
    event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(offlineAssets)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", event => {
    if (event.request.method !== "GET") return;
    event.respondWith(caches.open(cacheName).then(async cache => {
        // The filename is versioned, so this asset can come straight from the offline cache.
        if (event.request.url === self.location.origin + encoderPath) {
            const cached = await cache.match(event.request);
            if (cached) return cached;
        }
        try {
            const response = await fetch(event.request);
            if (event.request.url.startsWith(self.location.origin)) cache.put(event.request, response.clone());
            return response;
        } catch {
            return (await cache.match(event.request)) || Response.error();
        }
    }));
});
