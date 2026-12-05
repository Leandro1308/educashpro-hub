importScripts('./voice-assets.js?v=1');
const SPEECH_CACHE='educashpro-speech-v1';
const PAGE='/app/audiolivro/';
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);
 if(event.request.method!=='GET'||url.origin!==self.location.origin||!url.pathname.startsWith(PAGE))return;
 event.respondWith((async()=>{
  const cache=await caches.open(SPEECH_CACHE);
  const cached=await cache.match(event.request);
  const asset=url.pathname.startsWith(PAGE+'voice/');
  if(asset&&cached)return cached;
  try{
   const response=asset?await localVoiceRoute(url.pathname):await fetch(event.request);
   if(response.ok)await cache.put(event.request,response.clone()).catch(()=>{});
   return response;
  }catch(error){if(cached)return cached;throw error}
 })());
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 event.waitUntil((async()=>{
  const clients=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const existing=clients.find(client=>new URL(client.url).pathname===PAGE);
  return existing?existing.focus():self.clients.openWindow(PAGE);
 })());
});
