const CACHE='anthias-static-v15'
const STATIC_ASSETS=new Set([
  '/style.css',
  '/conversation.css',
  '/devui.css',
  '/studio.css',
  '/conductor.css',
  '/extras.css',
  '/browser.css',
  '/manifest.webmanifest',
  '/icon-180.png', '/icon-192.png', '/icon-512.png',
  '/icon.svg'
])

self.addEventListener('install',event=>{
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate',event=>{
  event.waitUntil(
    caches.keys()
      .then(keys=>Promise.all(keys.filter(k=>k.startsWith('anthias-static-')&&k!==CACHE).map(k=>caches.delete(k))))
      .then(()=>self.clients.claim())
  )
})

self.addEventListener('fetch',event=>{
  const {request}=event
  if(request.method!=='GET')return
  if(request.headers?.has('authorization'))return
  const url=new URL(request.url)
  if(url.origin!==self.location.origin)return
  if(!STATIC_ASSETS.has(url.pathname))return
  event.respondWith(
    fetch(request).then(response=>{
      if(response&&response.ok&&response.type==='basic'){
        const copy=response.clone()
        void caches.open(CACHE).then(cache=>cache.put(request,copy)).catch(()=>{})
      }
      return response
    }).catch(()=>caches.match(request))
  )
})

self.addEventListener('push',event=>{
  const data=event.data?.json()||{}
  event.waitUntil(self.registration.showNotification('Anthias · '+(data.status||'작업 알림'),{
    body:data.body||'앱에서 작업 내용을 확인하세요.',tag:data.id,icon:'/icon-192.png',data:{id:data.id}
  }))
})
self.addEventListener('notificationclick',event=>{
  event.notification.close()
  event.waitUntil((async()=>{
    const tabs=await self.clients.matchAll({type:'window',includeUncontrolled:true})
    const tab=tabs.find(t=>new URL(t.url).origin===self.location.origin)
    if(tab){await tab.focus();tab.postMessage({type:'open-job',id:event.notification.data?.id})}
    else await self.clients.openWindow('/#job-'+encodeURIComponent(event.notification.data?.id||''))
  })())
})
