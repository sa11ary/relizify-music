import {releaseFeed,CURATED_ARTISTS} from '../src/releases.js';
// Read-only public API smoke probe. Never uses bot credentials or D1.
const endpoint="https://itunes.apple.com/search?"+new URLSearchParams({term:"The Weeknd",entity:"album",media:"music",limit:"100",country:"US"});
const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),12000);
try{
 const response=await fetch(endpoint,{signal:ctrl.signal,headers:{Accept:"application/json"}});
 const body=await response.text();
 let data;try{data=JSON.parse(body)}catch{}
 const items=Array.isArray(data?.results)?data.results:[];
 const exact=items.filter(x=>String(x.artistName||"").toLocaleLowerCase()==="the weeknd");
 const recent=exact.filter(x=>{const d=Date.parse(x.releaseDate||"");return Number.isFinite(d)&&d>=Date.now()-45*86400000&&d<=Date.now()});
 const report={httpStatus:response.status,contentType:response.headers.get("content-type"),resultCount:data?.resultCount??null,received:items.length,exactArtist:exact.length,recentExact:recent.length,collaborationDisplayNames:items.filter(x=>/the weeknd/i.test(x.artistName||"")&&String(x.artistName).toLocaleLowerCase()!=="the weeknd").length,validArtwork:recent.filter(x=>/^https:\/\/is\d+-ssl\.mzstatic\.com\//.test(x.artworkUrl100||"")).length};
 const artistUrl="https://itunes.apple.com/search?"+new URLSearchParams({term:"The Weeknd",entity:"musicArtist",media:"music",limit:"25",country:"US"});
 const ar=await fetch(artistUrl,{signal:ctrl.signal});const ad=await ar.json();
 const ids=[...new Set((ad.results||[]).filter(x=>x.wrapperType==="artist"&&String(x.artistName||"").toLocaleLowerCase()==="the weeknd"&&Number.isSafeInteger(x.artistId)).map(x=>x.artistId))];
 report.artistSearchHttp=ar.status;report.exactArtistIds=ids.length;
 // Do not print raw IDs or names: inspect whether album-search records
 // corroborate exactly one of the artist-search candidates.
 const exactIds=[...new Set(exact.map(x=>x.artistId).filter(x=>Number.isSafeInteger(x)))];
 report.exactAlbumArtistIds=exactIds.length;
 report.candidateIdsWithExactAlbums=ids.filter(id=>exactIds.includes(id)).length;
 report.candidateExactAlbumCounts=ids.map(id=>exact.filter(x=>x.artistId===id).length);
 const corroborated=ids.filter(id=>exact.some(x=>x.artistId===id));
 report.corroboratedCandidateIds=corroborated.length;
 const selected=ids.length===1?ids[0]:corroborated.length===1?corroborated[0]:null;
 if(selected!==null){
  const lr=await fetch("https://itunes.apple.com/lookup?"+new URLSearchParams({id:String(selected),entity:"album",limit:"200",country:"US"}),{signal:ctrl.signal});
  const ld=await lr.json();const albums=(ld.results||[]).filter(x=>x.wrapperType==="collection"&&x.collectionType==="Album");
  report.lookupHttp=lr.status;report.lookupAlbums=albums.length;
  report.lookupRecentExact=albums.filter(x=>x.artistId===selected&&String(x.artistName||"").toLocaleLowerCase()==="the weeknd"&&Date.parse(x.releaseDate||"")>=Date.now()-45*86400000&&Date.parse(x.releaseDate||"")<=Date.now()).length;
  report.lookupExactAttributed=albums.filter(x=>x.artistId===selected&&String(x.artistName||"").toLocaleLowerCase()==="the weeknd").length;
  report.lookupMismatched=albums.filter(x=>x.artistId!==selected).length;
 }
 console.log(JSON.stringify(report));
 // Exercise the actual feed algorithm, not just one raw Apple endpoint.
 const feed=await releaseFeed(CURATED_ARTISTS);
 console.log(JSON.stringify({feedProbe:true,status:feed.status,checked:feed.checked,succeeded:feed.succeeded,failed:feed.failed,releaseCount:feed.releases.length,lookupUsed:feed.lookupUsed,failureTypes:feed.failureTypes,lookupFailures:feed.lookupFailures,trackFailures:feed.trackFailures,trackDiscoveryCount:feed.trackDiscoveryCount,hasArtwork:feed.releases.filter(x=>!!x.artwork).length}));
 if(feed.succeeded===0)process.exitCode=1;
 if(!response.ok||!Array.isArray(data?.results))process.exitCode=1;
}catch(e){console.error("Live iTunes probe failed:",e?.name||"unknown");process.exitCode=1}
finally{clearTimeout(timer)}
