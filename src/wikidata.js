// Wikidata's P434 stores genuine MusicBrainz artist IDs.
// Never synthesize an MBID from an iTunes/Spotify/Wikidata identifier.
const MBID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const norm=s=>String(s||"").normalize("NFKC").trim().replace(/\s+/g," ").toLocaleLowerCase();
const headers={"Accept":"application/json","User-Agent":"RelizifyMusic/1.4 (https://github.com/sa11ary/relizify-music)"};
async function wikidata(params){
 const url="https://www.wikidata.org/w/api.php?"+new URLSearchParams({...params,format:"json",origin:"*"});
 const r=await fetch(url,{headers,signal:AbortSignal.timeout(6000)});
 if(!r.ok)throw Error("Wikidata HTTP "+r.status);
 return r.json();
}
export async function wikidataArtistSearch(query){
 const q=String(query||"").trim().slice(0,100);
 if(q.length<2)return [];
 const search=await wikidata({action:"wbsearchentities",search:q,language:"en",type:"item",limit:"12"});
 const candidates=(search.search||[]).filter(a=>/^Q\d+$/.test(a.id)&&norm(a.label)===norm(q));
 if(!candidates.length)return [];
 const entities=await wikidata({action:"wbgetentities",ids:candidates.map(a=>a.id).join("|"),props:"claims|labels|descriptions",languages:"en"});
 const results=[],seen=new Set();
 for(const candidate of candidates){
  const entity=entities.entities?.[candidate.id];
  const ids=(entity?.claims?.P434||[]).filter(c=>c.mainsnak?.snaktype==="value").map(c=>c.mainsnak?.datavalue?.value).filter(id=>typeof id==="string"&&MBID.test(id));
  // A Wikidata entity with multiple MBIDs is ambiguous: never guess.
  if(ids.length!==1||seen.has(ids[0].toLowerCase()))continue;
  seen.add(ids[0].toLowerCase());
  results.push({id:ids[0],name:candidate.label,disambiguation:entity?.descriptions?.en?.value||candidate.description||"Wikidata · MusicBrainz ID",source:"Wikidata (P434)",verifiedIdentifier:true});
 }
 return results;
}
