// Read-only public MusicBrainz smoke test; no D1, tokens, or production Worker.
import {musicBrainzFeed} from "../src/musicbrainz-feed.js";
const artist={mbid:"a74b1b7f-71a5-4011-9441-d0b5e4122711",name:"Radiohead"};
const fetchImpl=async path=>{
 const res=await fetch("https://musicbrainz.org/ws/2/"+path,{headers:{"User-Agent":"RelizifyMusic/1.3 (https://github.com/sa11ary/relizify-music)","Accept":"application/json"},signal:AbortSignal.timeout(10000)});
 if(!res.ok)throw Error("MusicBrainz HTTP "+res.status);
 return res.json();
};
let upstreamStatus=null;
const wrapped=async path=>{try{return await fetchImpl(path)}catch(e){upstreamStatus=String(e?.message||e?.name||"network_error").slice(0,60);throw e}};
const resilient=async path=>{
 for(let attempt=0;attempt<3;attempt++){
  try{return await wrapped(path)}catch(e){
   if(attempt===2||!/MusicBrainz HTTP (429|5\d\d)/.test(String(e.message||"")))throw e;
   await new Promise(resolve=>setTimeout(resolve,(attempt+1)*2000));
  }
 }
};
const r=await musicBrainzFeed([artist],{musicbrainzImpl:resilient});
if(r.succeeded){
 const end=new Date().toISOString().slice(0,10);
 const start=new Date(Date.now()-45*86400000).toISOString().slice(0,10);
 const query="arid:"+artist.mbid+" AND firstreleasedate:["+start+" TO "+end+"]";
 try{
  const search=await resilient("release-group?query="+encodeURIComponent(query)+"&limit=100&fmt=json");
  console.log(JSON.stringify({probe:"date-filtered-search",count:search.count??null,returned:Array.isArray(search["release-groups"])?search["release-groups"].length:null}));
 }catch(e){console.warn("Date-filtered search unavailable: "+String(e?.message||"error").slice(0,60))}
}
console.log(JSON.stringify({source:"MusicBrainz",status:r.status,checked:r.checked,succeeded:r.succeeded,failed:r.failed,releaseCount:r.releases.length,failureTypes:r.failureTypes,scanned:r.scanned,truncated:r.truncated,upstreamStatus}));
if(r.succeeded!==1){
 console.error("::error::MusicBrainz live verification failed; do not consider this source production-ready.");
 process.exitCode=1;
}
