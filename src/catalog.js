// Resilient MusicBrainz access: bounded retries, edge cache, and friendly outages.
export class CatalogUnavailable extends Error { constructor(){super("Музыкальный каталог временно недоступен. Попробуй позже.");this.name="CatalogUnavailable"} }
const headers={"User-Agent":"RelizifyMusic/1.1 (https://github.com/sa11ary/relizify-music)","Accept":"application/json"};
export async function musicbrainz(path,{cacheSeconds=3600}={}){
 const url="https://musicbrainz.org/ws/2/"+path;
 const cache=globalThis.caches?.default;
 const key=new Request("https://relizify-cache.invalid/"+path);
 if(cache){const hit=await cache.match(key);if(hit)return hit.json()}
 for(let attempt=0;attempt<2;attempt++){
  try{
   const response=await fetch(url,{headers,signal:AbortSignal.timeout(6500)});
   if(response.ok){
    const data=await response.json();
    if(cache&&cacheSeconds>0){const resp=new Response(JSON.stringify(data),{headers:{"Cache-Control":"public,max-age="+cacheSeconds,"Content-Type":"application/json"}});await cache.put(key,resp)}
    return data;
   }
   if(![429,500,502,503,504].includes(response.status))throw new Error("MusicBrainz HTTP "+response.status);
  }catch(err){if(attempt===1)throw new CatalogUnavailable()}
  if(attempt===0)await new Promise(r=>setTimeout(r,350));
 }
 throw new CatalogUnavailable();
}
export async function searchArtists(env,query){
 const q=query.trim().slice(0,100);
 if(q.length<2)return [];
 try{
  const data=await musicbrainz("artist?query="+encodeURIComponent('artist:"'+q.replaceAll('"',"")+'"')+"&limit=10&fmt=json",{cacheSeconds:21600});
  return (data.artists||[]).map(a=>({id:a.id,name:a.name,disambiguation:a.disambiguation||""}));
 }catch(err){
  if(!(err instanceof CatalogUnavailable))throw err;
  // Existing artist catalogue remains useful during MusicBrainz outages.
  const rows=await env.DB.prepare("SELECT mbid AS id,name FROM artists WHERE lower(name) LIKE ? ORDER BY CASE WHEN lower(name)=? THEN 0 ELSE 1 END,name LIMIT 10").bind("%"+q.toLowerCase()+"%",q.toLowerCase()).all();
  if(rows.results?.length)return rows.results.map(a=>({...a,disambiguation:"Из локального каталога",cached:true}));
  throw err;
 }
}
