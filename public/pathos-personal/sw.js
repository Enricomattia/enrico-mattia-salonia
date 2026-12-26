/* Πathos Personal offline application shell. No access to /pathos or Supabase. */
const CACHE='pathos-personal-shell-v51';
const COVERS='pathos-personal-covers-v1';
const SHELL=[
 '/pathos-personal/index.html',
 '/pathos-personal/year-wrap.js',
 '/pathos-personal/year-wrap.css',
 '/pathos-personal/catalogue-setup.js',
 '/pathos-personal/catalogue-setup.css',
 '/pathos-personal/publish.css',
 '/pathos-personal/friends.css',
 '/pathos-personal/friends.js',
 '/pathos-personal/public-profile.mjs',
 '/pathos-personal/publish.js',
 '/pathos-personal/publish-config.js',
 '/pathos-personal/publish-core.mjs',
 '/pathos-personal/publish-netlify.mjs',
 '/pathos-personal/publish-hosted.mjs',
 '/pathos-personal/publish-cloudflare.mjs',
 '/pathos-personal/published-reader.txt',
 '/pathos-personal/published-reader.css',
 '/pathos-personal/published-reader.js',
 '/pathos-personal/markdown-it.min.js',
 '/pathos-personal/markdown-it.LICENSE.txt',
 '/pathos-personal/fonts/LICENSE.txt',
 '/pathos-personal/review-format.js',
 '/pathos-personal/review-editor.js',
 '/pathos-personal/review-format.css',
 '/pathos-personal/starter-terms.js',
 '/pathos-personal/cover-accent.mjs',
 '/pathos-personal/book-catalogue.mjs',
 '/pathos-personal/manifest.webmanifest',
 '/pathos-personal/icon-192.png',
 '/pathos-personal/icon-512.png',
 '/pathos-personal/fonts/newsreader-latin.woff2',
 '/pathos-personal/fonts/newsreader-latin-ext.woff2',
 '/pathos-personal/fonts/newsreader-italic-latin.woff2',
 '/pathos-personal/fonts/newsreader-italic-latin-ext.woff2',
 '/pathos-personal/fonts/instrument-sans-latin.woff2',
 '/pathos-personal/fonts/instrument-sans-latin-ext.woff2'
];
self.addEventListener('install',event=>{
 // Cache the new shell, but do not replace the running app until accepted.
 event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL.map(url=>new Request(url,{cache:'reload'})))));
});
self.addEventListener('message',event=>{
 if(event.data?.type==='SKIP_WAITING')self.skipWaiting();
});
self.addEventListener('activate',event=>{
 event.waitUntil(Promise.all([
  caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('pathos-personal-')&&!([CACHE,COVERS].includes(key))).map(key=>caches.delete(key)))),
  self.clients.claim()
 ]));
});
self.addEventListener('fetch',event=>{
 const req=event.request;
 if(req.method!=='GET')return;
 const url=new URL(req.url);
 if(url.origin===self.location.origin){
   if(!url.pathname.startsWith('/pathos-personal/'))return;
   if(url.pathname==='/pathos-personal/sw.js')return;
   // OAuth callback assets never become offline navigation fallbacks.
   if(['/pathos-personal/netlify-auth.html','/pathos-personal/netlify-auth.js'].includes(url.pathname))return;
   if(req.mode==='navigate'||SHELL.includes(url.pathname)){
     event.respondWith(caches.open(CACHE).then(cache=>cache.match(req,{ignoreSearch:true})).then(hit=>hit||fetch(req).then(response=>{
        if(response.ok){const copy=response.clone();event.waitUntil(caches.open(CACHE).then(c=>c.put(req,copy)));}
        return response;
     }).catch(()=>caches.match('/pathos-personal/index.html'))));
   }
   return;
 }
 if(req.destination==='image'&&['covers.openlibrary.org','image.tmdb.org','books.google.com','books.googleusercontent.com','copertine.hoepli.it'].includes(url.hostname)){
   event.respondWith(caches.open(COVERS).then(async cache=>{
     const cached=await cache.match(req);
     if(cached)return cached;
     try{
       const response=await fetch(req);
       if(response.ok||response.type==='opaque'){
         const copy=response.clone();
         event.waitUntil((async()=>{
           await cache.put(req,copy);
           const keys=await cache.keys();
           if(keys.length>130)await Promise.all(keys.slice(0,keys.length-130).map(key=>cache.delete(key)));
         })());
       }
       return response;
     }catch(error){return cached||Response.error();}
   }));
 }
});
