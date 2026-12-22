// Apple iTunes Search API: public metadata, no Spotify credentials.
// This is NOT a comprehensive or real-time release feed.
export const CURATED_ARTISTS=["The Weeknd","Taylor Swift","Billie Eilish","Drake","Bad Bunny","Sabrina Carpenter"];
export function artwork(url){
 if(typeof url!=="string"||!/^https:\/\/is\d+-ssl\.mzstatic\.com\//.test(url))return null;
 return url.replace(/\d+x\d+bb(?=\.)/,"300x300bb");
}
export function normalizeReleases(data,artist,now=new Date()){
 const items=Array.isArray(data?.results)?data.results:[];
 const cutoff=now.getTime()-45*86400000;
 const unique=new Map();
 for(const item of items){
  if(item.wrapperType!=="collection"||item.collectionType!=="Album")continue;
  if(String(item.artistName||"").toLocaleLowerCase()!==artist.toLocaleLowerCase())continue;
  const date=Date.parse(item.releaseDate||"");
  if(!Number.isFinite(date)||date>now.getTime()||date<cutoff)continue;
  const id=String(item.collectionId||"");
  if(!/^\d+$/.test(id)||!item.collectionName)continue;
  unique.set(id,{id,title:item.collectionName,artist:item.artistName,date:new Date(date).toISOString().slice(0,10),type:item.trackCount===1?"Сингл":"Альбом / EP",artwork:artwork(item.artworkUrl100),url:/^https:\/\/music\.apple\.com\//.test(item.collectionViewUrl||"")?item.collectionViewUrl:null,source:"Apple iTunes Search API"});
 }
 return [...unique.values()].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,12);
}
export async function artistReleases(artist){
 const name=String(artist||"").trim().slice(0,100);
 if(!name)return [];
 const url="https://itunes.apple.com/search?"+new URLSearchParams({term:name,entity:"album",media:"music",limit:"100",country:"US"});
 const res=await fetch(url,{headers:{"Accept":"application/json"},signal:AbortSignal.timeout(6000)});
 if(!res.ok)throw Error("iTunes HTTP "+res.status);
 return normalizeReleases(await res.json(),name);
}
export async function releaseFeed(names,{maxArtists=6}={}){
 const list=[...new Set(names.filter(Boolean))].slice(0,maxArtists);
 const settled=await Promise.allSettled(list.map(artistReleases));
 const releases=settled.flatMap((r,i)=>r.status==="fulfilled"?r.value:[]);
 const errors=settled.filter(r=>r.status==="rejected").length;
 return {releases:releases.sort((a,b)=>b.date.localeCompare(a.date)).slice(0,36),partial:errors>0,failed:errors,checked:list.length,source:"Apple iTunes Search API",windowDays:45,generatedAt:new Date().toISOString()};
}
