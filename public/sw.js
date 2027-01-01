/* Lektrus PWA: only the app shell and versioned public assets are cached.
   Board documents, invitations, authentication, Supabase and realtime are
   deliberately network-only. Offline access does NOT imply offline syncing. */
const CACHE = "lektrus-shell-20270101-v17";
// Exact public model assets only, lazily cached after first use. Neither
// original board images nor OCR text is ever passed to this cache.
const OCR_ASSETS=new Set(["guarded-worker.js","worker.min.js","core/tesseract-core-lstm.wasm.js","core/tesseract-core-simd-lstm.wasm.js","core/tesseract-core-lstm.wasm","core/tesseract-core-simd-lstm.wasm","lang/rus.traineddata.gz","lang/eng.traineddata.gz"].map(name=>"/ocr/tesseract-6.0.1/"+name));
const SHELL = ["/", "/lektrus-icon-192.png", "/lektrus-icon-512.png", "/lektrus-pwa-icon-192.png", "/lektrus-pwa-icon-512.png", "/lektrus-pwa-maskable-512.png", "/service-unavailable.html"];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith("lektrus-shell-") && name !== CACHE)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    event.waitUntil(self.skipWaiting());
  }
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Direct API navigation must retain JSON status, and secrets must never be
  // cached. A standalone HTML fallback is only for document navigation.
  if(url.pathname==="/manifest.webmanifest")return; // installed app metadata must not come from an old shell
  if(url.pathname==="/api/v1"||url.pathname.startsWith("/api/v1/")||url.pathname==="/web-build.json")return;
  if (request.mode === "navigate") {
    // Do not persist route URLs: /join/:token may contain a secret.
    const offlinePage=async()=>{
      const cached=await caches.match("/service-unavailable.html");
      if(cached)return new Response(await cached.text(),{status:503,headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store"}});
      return new Response("Lektrus временно недоступен. Попробуйте снова.",{status:503,headers:{"Content-Type":"text/plain; charset=utf-8"}});
    };
    event.respondWith((async () => {
      try {
        const isTestOrigin=self.location.origin==="https://lectrus.ru";
        const response = await fetch(request, { cache: "no-store", ...(isTestOrigin?{redirect:"error"}:{}) });
        if(response.status>=500)return offlinePage();
        if (response.ok && url.pathname === "/" && !url.search) {
          const cache = await caches.open(CACHE);
          await cache.put("/", response.clone());
        }
        return response;
      } catch {
        // The local demo and subject tools genuinely support offline use.
        // All server-dependent routes receive the branded fallback instead.
        if(/^\/(demo\/board|tools\/(atlas|laboratory))\/?$/.test(url.pathname)){
          const shell=await caches.match("/");
          if(shell)return shell;
        }
        return offlinePage();
      }
    })());
    return;
  }

  if(OCR_ASSETS.has(url.pathname)&&!url.search&&request.cache!=="no-store"){
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE),cached=await cache.match(request);
      if(cached)return cached;
      const response=await fetch(request,{redirect:"error",credentials:"omit"});
      if(response.ok&&response.type==="basic"&&!response.redirected&&response.url===url.href&&!/text\/html/i.test(response.headers.get("content-type")||""))
        await cache.put(request,response.clone()).catch(()=>{});
      return response;
    })());return;
  }

  // Vite's hashed assets are immutable. No board media or API data is cached.
  if (!url.pathname.startsWith("/assets/") && !SHELL.includes(url.pathname)) return;
  // Recovery probes intentionally verify the network, not an old cached shell.
  if(request.cache==="no-store")return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && response.type === "basic") {
      await cache.put(request, response.clone());
    }
    return response;
  })());
});
