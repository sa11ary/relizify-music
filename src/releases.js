// Public iTunes metadata only. Not a complete, chronological or real-time release catalog.
export const CURATED_ARTISTS=["The Weeknd","Taylor Swift","Billie Eilish","Drake","Bad Bunny","Sabrina Carpenter"];
const DAYS=45;
const normalized=s=>String(s||"").normalize("NFKC").trim().replace(/\s+/g," ").toLocaleLowerCase();
export function artwork(url){
 if(typeof url!=="string"||!/^https:\/\/is\d+-ssl\.mzstatic\.com\//.test(url))return null;
 return url.replace(/\d+x\d+bb(?=\.)/,"300x300bb");
}
export function confirmedArtist(item,artist){
 const target=normalized(artist),name=normalized(item.artistName);
 if(!target||!name)return false;
 if(name===target)return true;
 // Search's artistName can contain collaborations. Only accept a contributor
 // when the API supplies an explicit, unambiguous artist identifier elsewhere.
 // Never infer identity by substring or split a display-name string.
 return false;
}
export function normalizeReleases(data,artist,now=new Date(),windowDays=DAYS){
 const items=Array.isArray(data?.results)?data.results:[];
 const cutoff=now.getTime()-windowDays*86400000,unique=new Map();
 for(const item of items){
  if(item.wrapperType!=="collection"||item.collectionType!=="Album"||!confirmedArtist(item,artist))continue;
  const date=Date.parse(item.releaseDate||"");
  if(!Number.isFinite(date)||date>now.getTime()||date<cutoff)continue;
  const id=String(item.collectionId||"");
  if(!/^\d+$/.test(id)||!item.collectionName)continue;
  unique.set(id,{id,title:item.collectionName,artist:item.artistName,date:new Date(date).toISOString().slice(0,10),type:item.trackCount===1?"Сингл":"Альбом / EP",artwork:artwork(item.artworkUrl100),url:/^https:\/\/music\.apple\.com\//.test(item.collectionViewUrl||"")?item.collectionViewUrl:null,source:"Apple iTunes Search API"});
 }
 return [...unique.values()].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,12);
}
function failure(error){
 if(error?.name==="TimeoutError"||error?.name==="AbortError")return "timeout";
 if(/^iTunes HTTP 429$/.test(error?.message||""))return "rate_limited";
 if(/^iTunes HTTP 5\d\d$/.test(error?.message||""))return "upstream_5xx";
 if(/^iTunes HTTP 4\d\d$/.test(error?.message||""))return "upstream_4xx";
 if(error?.message==="invalid_itunes_payload")return "invalid_payload";
 return "network_or_unknown";
}
async function itunesJson(url,fetchImpl){
 const res=await fetchImpl(url,{headers:{"Accept":"application/json"},signal:AbortSignal.timeout(6000)});
 if(!res.ok)throw Error("iTunes HTTP "+res.status);
 const data=await res.json();
 if(!data||!Array.isArray(data.results)||!Number.isInteger(data.resultCount))throw Error("invalid_itunes_payload");
 return data;
}
// Track search is a second discovery path. A recent track alone is not
// evidence of a recent album: verify its collection release date by ID.
async function discoverRecentCollections(name,fetchImpl,now,windowDays=DAYS){
 const url="https://itunes.apple.com/search?"+new URLSearchParams({term:name,entity:"song",media:"music",limit:"200",country:"US"});
 const data=await itunesJson(url,fetchImpl);
 const cutoff=now.getTime()-windowDays*86400000;
 const ids=[...new Set(data.results.filter(x=>x.kind==="song"&&confirmedArtist(x,name)&&Number.isSafeInteger(x.collectionId)&&x.collectionId>0&&Number.isFinite(Date.parse(x.releaseDate||""))&&Date.parse(x.releaseDate)>=cutoff&&Date.parse(x.releaseDate)<=now.getTime()).map(x=>x.collectionId))].slice(0,8);
 if(!ids.length)return [];
 const checked=await itunesJson("https://itunes.apple.com/lookup?"+new URLSearchParams({id:ids.join(","),entity:"album",country:"US"}),fetchImpl);
 return checked.results.filter(x=>x.wrapperType==="collection"&&x.collectionType==="Album"&&ids.includes(x.collectionId)&&confirmedArtist(x,name));
}
export async function artistReleases(artist,{fetchImpl=fetch,now=new Date(),windowDays=DAYS}={}){
 const name=String(artist||"").trim().slice(0,100);
 if(!name)return {releases:[],resultCount:0,excludedUnverified:0};
 const searchUrl="https://itunes.apple.com/search?"+new URLSearchParams({term:name,entity:"album",media:"music",limit:"100",country:"US"});
 const data=await itunesJson(searchUrl,fetchImpl);
 // Artist lookup supplements the limited relevance-ranked search results.
 // Require exactly one matching artist identity, never infer a collaboration
 // from a substring of a collection's display name.
 let lookupData=null,lookupFailure=null,trackDiscovery=[],trackFailure=null;
 try{
  const artists=await itunesJson("https://itunes.apple.com/search?"+new URLSearchParams({term:name,entity:"musicArtist",media:"music",limit:"25",country:"US"}),fetchImpl);
  const matches=artists.results.filter(a=>a.wrapperType==="artist"&&normalized(a.artistName)===normalized(name)&&Number.isSafeInteger(a.artistId)&&a.artistId>0);
  const ids=[...new Set(matches.map(a=>a.artistId))];
  const corroborated=ids.filter(id=>data.results.some(a=>a.wrapperType==="collection"&&a.collectionType==="Album"&&confirmedArtist(a,name)&&a.artistId===id));
  const selected=ids.length===1?ids[0]:corroborated.length===1?corroborated[0]:null;
  if(selected!==null){
   lookupData=await itunesJson("https://itunes.apple.com/lookup?"+new URLSearchParams({id:String(selected),entity:"album",limit:"200",country:"US"}),fetchImpl);
   // Identity comes from both the exact artist search and matching album artistId.
   // Never include a lookup record with a different or missing artistId.
   lookupData={...lookupData,results:lookupData.results.filter(a=>a.wrapperType!=="collection"||(a.artistId===selected&&confirmedArtist(a,name)))};
  }
 }catch(e){lookupFailure=failure(e)}
 try{trackDiscovery=await discoverRecentCollections(name,fetchImpl,now,windowDays)}catch(e){trackFailure=failure(e)}
 const results=[...data.results,...(lookupData?.results||[]),...trackDiscovery];
 const releases=normalizeReleases({results},name,now,windowDays);
 return {releases,resultCount:data.resultCount,excludedUnverified:results.filter(item=>item.wrapperType==="collection"&&item.collectionType==="Album"&&!confirmedArtist(item,name)).length,lookupFailure,trackFailure,trackDiscoveryCount:trackDiscovery.length,lookupUsed:!!lookupData};
}
export async function releaseFeed(names,{maxArtists=6,fetchImpl=fetch,now=new Date(),windowDays=DAYS}={}){
 const list=[...new Set(names.filter(Boolean))].slice(0,maxArtists);
 // Limit parallel outbound calls to reduce Apple 429 responses. Each artist
 // may need search + artist search + lookup, so six-way fan-out is excessive.
 const settled=[];
 for(let i=0;i<list.length;i+=2){
  const batch=await Promise.allSettled(list.slice(i,i+2).map(name=>artistReleases(name,{fetchImpl,now,windowDays})));
  settled.push(...batch);
 }
 const releases=settled.flatMap(r=>r.status==="fulfilled"?r.value.releases:[]);
 const failed=settled.filter(r=>r.status==="rejected").length,success=settled.length-failed;
 const failureTypes={};
 for(const result of settled)if(result.status==="rejected"){const kind=failure(result.reason);failureTypes[kind]=(failureTypes[kind]||0)+1}
 const lookupFailures={};
 for(const result of settled)if(result.status==="fulfilled"&&result.value.lookupFailure){const kind=result.value.lookupFailure;lookupFailures[kind]=(lookupFailures[kind]||0)+1}
 const trackFailures={};
 for(const result of settled)if(result.status==="fulfilled"&&result.value.trackFailure){const kind=result.value.trackFailure;trackFailures[kind]=(trackFailures[kind]||0)+1}
 const status=!list.length?"no_artists":!success?"unavailable":failed?"partial":releases.length?"results":"empty";
 return {releases:releases.sort((a,b)=>b.date.localeCompare(a.date)).slice(0,36),status,partial:failed>0,failed,succeeded:success,checked:list.length,failureTypes,lookupFailures,trackFailures,trackDiscoveryCount:settled.reduce((n,r)=>n+(r.status==="fulfilled"?r.value.trackDiscoveryCount:0),0),lookupUsed:settled.filter(r=>r.status==="fulfilled"&&r.value.lookupUsed).length,excludedUnverified:0+settled.reduce((n,r)=>n+(r.status==="fulfilled"?r.value.excludedUnverified:0),0),source:"Apple iTunes Search API (US search, first 100 matches; not exhaustive)",windowDays,generatedAt:now.toISOString()};
}

/** Representative album artwork, not an artist portrait. Never use unverified matches. */
export async function artistArtwork(artist,{fetchImpl=fetch}={}){
 const name=String(artist||"").trim().slice(0,100);
 if(!name)return null;
 const url="https://itunes.apple.com/search?"+new URLSearchParams({term:name,entity:"album",media:"music",limit:"100",country:"US"});
 const data=await itunesJson(url,fetchImpl);
 const candidates=data.results.filter(item=>item.wrapperType==="collection"&&item.collectionType==="Album"&&confirmedArtist(item,name)&&artwork(item.artworkUrl100));
 candidates.sort((a,b)=>Date.parse(b.releaseDate||"")-Date.parse(a.releaseDate||""));
 return candidates.length?artwork(candidates[0].artworkUrl100):null;
}
