/* Lektrus PWA: only the app shell and versioned public assets are cached.
   Board documents, invitations, authentication, Supabase and realtime are
   deliberately network-only. Offline access does NOT imply offline syncing. */
const CACHE = "lektrus-shell-20261204-v15";
const SHELL = ["/", "/manifest.webmanifest", "/lektrus-icon-192.png", "/lektrus-icon-512.png", "/lektrus-pwa-icon-192.png", "/lektrus-pwa-icon-512.png", "/lektrus-pwa-maskable-512.png", "/service-unavailable.html"];

const CURRICULUM_MANIFEST="/ai-offline-assets.json";
const CURRICULUM_CHUNK=/^assets\/[A-Za-z0-9._-]+\.(?:js|css)$/;
let warmingCurriculum=null,warmedBoard=null;

// Cache the optional local generator and school views without importing or
// evaluating them in the editor. This does not delay the BoardApp response.
function warmCurriculum(boardAsset){
  if(warmedBoard===boardAsset)return Promise.resolve();
  if(warmingCurriculum)return warmingCurriculum;
  warmingCurriculum=(async()=>{
    const listed=await fetch(CURRICULUM_MANIFEST,{cache:"no-store",redirect:"error",credentials:"omit",priority:"low"});
    if(!listed.ok)return;
    const manifest=await listed.text();
    if(manifest.length>8192)return;
    const release=JSON.parse(manifest);
    if(!release||release.board!==boardAsset.slice(1))return; // newer deploy than the open editor
    const paths=release.assets;
    if(!Array.isArray(paths)||!paths.length||paths.length>40||
        new Set(paths).size!==paths.length||
        paths.some(path=>typeof path!=="string"||!CURRICULUM_CHUNK.test(path)))return;
    const cache=await caches.open(CACHE);
    for(let i=0;i<paths.length;i+=4)await Promise.all(paths.slice(i,i+4).map(async path=>{
      const url="/"+path;
      if(await cache.match(url))return;
      const response=await fetch(url,{redirect:"error",credentials:"omit",priority:"low"});
      if(!response.ok||response.type!=="basic")throw Error("curriculum_cache_unavailable");
      await cache.put(url,response);
    }));
    warmedBoard=boardAsset;
  })().catch(()=>{}).finally(()=>{warmingCurriculum=null});
  return warmingCurriculum;
}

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
        const response = await fetch(request, { cache: "no-store" });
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

  // Vite's hashed assets are immutable. No board media or API data is cached.
  if (!url.pathname.startsWith("/assets/") && !SHELL.includes(url.pathname)) return;
  // Recovery probes intentionally verify the network, not an old cached shell.
  if(request.cache==="no-store")return;
  const assetResponse=(async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && response.type === "basic") {
      await cache.put(request, response.clone());
    }
    return response;
  })();
  event.respondWith(assetResponse);
  if(/^\/assets\/BoardApp-[A-Za-z0-9_-]+\.js$/.test(url.pathname))
    event.waitUntil(assetResponse.then(response=>response.ok?warmCurriculum(url.pathname):undefined,()=>undefined));
});
