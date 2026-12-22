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
 console.log(JSON.stringify(report));
 if(!response.ok||!Array.isArray(data?.results))process.exitCode=1;
}catch(e){console.error("Live iTunes probe failed:",e?.name||"unknown");process.exitCode=1}
finally{clearTimeout(timer)}
