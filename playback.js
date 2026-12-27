// Forward only temporary, in-page media reads to the tab that owns them.
// No keys, decrypted media or account information are stored in the worker.
'use strict';
const directory=new URL('./',self.location.href), routes=new Map();
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('message',event=>{
 const data=event.data;
 if(!event.source||!data||data.type!=='screen-open'||!/^[a-f0-9]{32}$/.test(data.tag))return;
 if(routes.size>80)routes.clear();
 routes.set(data.tag,event.source.id);
 if(event.ports[0])event.ports[0].postMessage('ready');
});
const empty=(code,more={})=>new Response(null,{status:code,headers:{'Cache-Control':'no-store',...more}});
function byteRange(header,size){
 if(!header)return [0,size-1];
 const pair=/^bytes=(\d*)-(\d*)$/i.exec(header.trim());
 if(!pair||(!pair[1]&&!pair[2]))return null;
 const start=pair[1]?Number(pair[1]):Math.max(0,size-Number(pair[2]));
 const end=pair[1]&&pair[2]?Math.min(size-1,Number(pair[2])):size-1;
 return Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=0&&start<=end?[start,end]:null;
}
async function respond(event,parts){
 const [,tag,item,total]=parts, size=Number(total),film=Number(item);
 if(size>25000000||!size||!film||film===2||film===15||film>19)return empty(404);
 const owner=routes.get(tag)||event.clientId;
 if(!owner)return empty(404);
 const tab=await self.clients.get(owner);
 if(!tab||!tab.url.startsWith(directory.href))return empty(404);
 const header=event.request.headers.get('range'), bounds=byteRange(header,size);
 if(!bounds)return empty(416,{'Content-Range':'bytes */'+size});
 const [start,end]=bounds;
 const headers={'Content-Type':'video/mp4','Accept-Ranges':'bytes','Cache-Control':'private,no-store','Cross-Origin-Resource-Policy':'same-origin','Content-Length':String(end-start+1)};
 if(header)headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
 const opts={status:header?206:200,headers};
 if(event.request.method==='HEAD')return new Response(null,opts);
 let cursor=start, cancelled=false, stop;
 const stream=new ReadableStream({
   async pull(controller){
     if(cancelled)return;
     const chan=new MessageChannel();
     try{
       const chunk=await new Promise((resolve,reject)=>{
         const timeout=setTimeout(()=>reject(Error('Media timeout')),23000);
         stop=()=>{clearTimeout(timeout);resolve(null)};
         chan.port1.onmessage=event=>{clearTimeout(timeout);resolve(event.data)};
         tab.postMessage({type:'screen-read',tag,film,size,cursor,end},[chan.port2]);
       });
       if(cancelled)return;
       if(!(chunk instanceof ArrayBuffer)||chunk.byteLength<1||cursor+chunk.byteLength>end+1)throw Error('Media unavailable');
       cursor+=chunk.byteLength;
       controller.enqueue(new Uint8Array(chunk));
       if(cursor>end)controller.close();
     }catch(err){if(!cancelled)controller.error(err)}
     finally{chan.port1.close();stop?.()}
   },
   cancel(){cancelled=true;stop?.()}
 });
 return new Response(stream,opts);
}
self.addEventListener('fetch',event=>{
 const url=new URL(event.request.url);
 if(url.origin!==directory.origin||!url.pathname.startsWith(directory.pathname)||!['GET','HEAD'].includes(event.request.method))return;
 const match=/^_watch\/([a-f0-9]{32})\/(\d{1,2})\/(\d{1,8})\.mp4$/.exec(url.pathname.slice(directory.pathname.length));
 if(match)event.respondWith(respond(event,match));
});
