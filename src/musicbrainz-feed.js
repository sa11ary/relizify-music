// Independent release-group catalog for artists with verified MusicBrainz IDs.
// Uses the existing globally serialized MusicBrainz gate; never guesses artist identity.
import {musicbrainz} from "./catalog.js";
const MBID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const WINDOW_DAYS=45;
const MAX_ARTISTS=6;
export function normalizeMusicBrainzGroups(data,artist,now=new Date()){
 const cutoff=now.getTime()-WINDOW_DAYS*86400000;
 const unique=new Map();
 for(const g of Array.isArray(data?.["release-groups"])?data["release-groups"]:[]){
  if(!MBID.test(g?.id||"")||typeof g.title!=="string"||!g.title.trim())continue;
  if(!["Album","Single","EP"].includes(g["primary-type"]))continue;
  // Full YYYY-MM-DD precision is essential to enforce a 45-day window.
  const raw=g["first-release-date"];
  if(typeof raw!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(raw))continue;
  const date=Date.parse(raw+"T00:00:00Z");
  if(!Number.isFinite(date)||new Date(date).toISOString().slice(0,10)!==raw||date<cutoff||date>now.getTime())continue;
  const credits=g["artist-credit"];
  if(!Array.isArray(credits)||!credits.some(c=>c?.artist?.id?.toLowerCase()===artist.mbid.toLowerCase()))continue;
  unique.set(g.id,{id:"mb:"+g.id,title:g.title,artist:artist.name,date:raw,type:g["primary-type"]==="Single"?"Сингл":g["primary-type"]==="EP"?"EP":"Альбом",artwork:"https://coverartarchive.org/release-group/"+g.id+"/front-250",url:"https://musicbrainz.org/release-group/"+g.id,source:"MusicBrainz"});
 }
 return [...unique.values()].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,12);
}
export async function musicBrainzFeed(artists,{env,now=new Date(),musicbrainzImpl=musicbrainz}={}){
 const list=(Array.isArray(artists)?artists:[]).filter(a=>a&&MBID.test(a.mbid||"")&&a.name).slice(0,MAX_ARTISTS);
 const releases=[],failures={};let succeeded=0,failed=0,scanned=0,truncated=0,shortCircuited=0;
 // Serial requests through the existing DO rate limiter, no parallel bursts.
 // A 503 on the shared upstream should not trigger five more failing calls.
 for(const artist of list){
  if(shortCircuited){failed++;failures.catalog_unavailable=(failures.catalog_unavailable||0)+1;continue}
  try{
   // Search is constrained by first-release date, avoiding the oldest-first
   // 100-record browse page for prolific artists.
   const start=new Date(now.getTime()-WINDOW_DAYS*86400000).toISOString().slice(0,10);
   const end=now.toISOString().slice(0,10);
   const query="arid:"+artist.mbid+" AND firstreleasedate:["+start+" TO "+end+"]";
   const path="release-group?query="+encodeURIComponent(query)+"&limit=100&fmt=json";
   const data=await musicbrainzImpl(path,{env,cacheSeconds:3600});
   if(!Array.isArray(data?.["release-groups"]))throw Error("invalid_musicbrainz_payload");
   scanned+=data["release-groups"].length;
   if((data.count??data["release-group-count"]??0)>data["release-groups"].length)truncated++;
   releases.push(...normalizeMusicBrainzGroups(data,artist,now));succeeded++;
  }catch(e){
   failed++;const kind=e?.message==="invalid_musicbrainz_payload"?"invalid_payload":"catalog_unavailable";
   failures[kind]=(failures[kind]||0)+1;
   if(kind==="catalog_unavailable")shortCircuited=1;
  }
 }
 const status=!list.length?"no_artists":!succeeded?"unavailable":failed||truncated?"partial":releases.length?"results":"empty";
 return {releases:releases.sort((a,b)=>b.date.localeCompare(a.date)).slice(0,36),status,partial:failed>0||truncated>0,failed,succeeded,checked:list.length,failureTypes:failures,upstreamShortCircuited:shortCircuited===1&&failed>1,scanned,truncated,source:"MusicBrainz date-filtered release-group search (first 100 matches; not exhaustive)",windowDays:WINDOW_DAYS,generatedAt:now.toISOString()};
}
