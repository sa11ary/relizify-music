import {wikidataArtistSearch} from "./wikidata.js";
// No automatic retries: a 350ms delay is not compliant with MusicBrainz's
// one-request-per-second guidance under concurrent Worker invocations.
// A per-isolate gate is best-effort only; global rate limiting requires a
// shared coordinator (e.g. Durable Object) before production rollout.
export class CatalogUnavailable extends Error {
 constructor(){super("Музыкальный каталог временно недоступен. Попробуй позже.");this.name="CatalogUnavailable"}
}
const headers={"User-Agent":"RelizifyMusic/1.2 (https://github.com/sa11ary/relizify-music)","Accept":"application/json"};
let nextRequestAt=0;
let queue=Promise.resolve();
async function gate(){
 const previous=queue;
 let unlock;
 queue=new Promise(resolve=>{unlock=resolve});
 await previous;
 const delay=Math.max(0,nextRequestAt-Date.now());
 if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
 nextRequestAt=Date.now()+1100;
 unlock();
}
export async function musicbrainz(path,{cacheSeconds=3600,env}={}){
 const url="https://musicbrainz.org/ws/2/"+path;
 const cache=globalThis.caches?.default;
 const key=new Request("https://relizify-cache.invalid/"+path);
 if(cache){try{const hit=await cache.match(key);if(hit)return hit.json()}catch(e){console.warn("Catalog cache read unavailable",String(e))}}
 if(!env?.MB_GATE && env)throw new CatalogUnavailable();
 if(!env)await gate(); // fixture-only legacy call; production always uses global gate.
 let response;
 try{response=env?.MB_GATE ? await env.MB_GATE.get(env.MB_GATE.idFromName("global-musicbrainz")).fetch("https://mb-gate.internal/?path="+encodeURIComponent(path)) : await fetch(url,{headers,signal:AbortSignal.timeout(6500)})}
 catch{throw new CatalogUnavailable()}
 if([429,500,502,503,504].includes(response.status))throw new CatalogUnavailable();
 if(!response.ok)throw new Error("MusicBrainz HTTP "+response.status);
 const data=await response.json();
 if(cache&&cacheSeconds>0){
  try{await cache.put(key,new Response(JSON.stringify(data),{headers:{"Cache-Control":"public,max-age="+cacheSeconds,"Content-Type":"application/json"}}))}catch(e){console.warn("Catalog cache unavailable",String(e))}
 }
 return data;
}
export async function searchArtists(env,query){
 const q=String(query||"").trim().slice(0,100);
 if(q.length<2)return [];
 try{
  const data=await musicbrainz("artist?query="+encodeURIComponent('artist:"'+q.replaceAll('"',"")+'"')+"&limit=10&fmt=json",{cacheSeconds:21600,env});
  return (data.artists||[]).map(a=>({id:a.id,name:a.name,disambiguation:a.disambiguation||""}));
 }catch(err){
  if(!(err instanceof CatalogUnavailable))throw err;
  const rows=await env.DB.prepare("SELECT mbid AS id,name FROM artists WHERE lower(name) LIKE ? ORDER BY CASE WHEN lower(name)=? THEN 0 ELSE 1 END,name LIMIT 10").bind("%"+q.toLowerCase()+"%",q.toLowerCase()).all();
  const local=(rows.results||[]).map(a=>({...a,disambiguation:"Из локального каталога",cached:true}));
  try {
   const remote=await wikidataArtistSearch(q);
   const seen=new Set(local.map(a=>a.id.toLowerCase()));
   return [...local,...remote.filter(a=>!seen.has(a.id.toLowerCase()))];
  }catch(e){console.warn("Wikidata fallback failed",String(e));if(local.length)return local;throw err}

 }
}
