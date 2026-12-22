// A single Durable Object ID serializes MusicBrainz requests across Worker isolates.
// Never expose this endpoint publicly: only the Worker service binding calls it.
export class MusicBrainzGate {
 constructor(state){this.state=state;this.tail=Promise.resolve()}
 async fetch(request){
  const run=async()=>{
   const path=new URL(request.url).searchParams.get("path");
   if(!path||path.length>500||!/^(artist\?|release-group\?)/.test(path))return new Response("Invalid path",{status:400});
   const last=Number(await this.state.storage.get("lastRequestAt")||0);
   const wait=Math.max(0,last+1150-Date.now());
   if(wait)await new Promise(r=>setTimeout(r,wait));
   await this.state.storage.put("lastRequestAt",Date.now());
   try{return await fetch("https://musicbrainz.org/ws/2/"+path,{headers:{"User-Agent":"RelizifyMusic/1.3 (https://github.com/sa11ary/relizify-music)","Accept":"application/json"},signal:AbortSignal.timeout(6500)})}
   catch{return new Response("Upstream unavailable",{status:503})}
  };
  const result=this.tail.then(run,run);
  this.tail=result.then(()=>{},()=>{});
  return result;
 }
}
