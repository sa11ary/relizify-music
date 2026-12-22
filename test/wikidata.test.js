import test from "node:test";
import assert from "node:assert/strict";
import {wikidataArtistSearch} from "../src/wikidata.js";
import {searchArtists} from "../src/catalog.js";
const mbid="11111111-1111-4111-8111-111111111111";
const orig=globalThis.fetch;
const fixture={search:[{id:"Q1",label:"The Weeknd",description:"Canadian singer"},{id:"Q2",label:"The Weeknd Tribute",description:"tribute band"}]};
function fakeFetch({ambiguous=false,empty=false}={}){
 return async url=>{
  const u=String(url);
  if(u.includes("wbsearchentities"))return Response.json(empty?{search:[]}:fixture);
  if(u.includes("wbgetentities"))return Response.json({entities:{Q1:{claims:{P434:ambiguous?[{mainsnak:{snaktype:"value",datavalue:{value:mbid}}},{mainsnak:{snaktype:"value",datavalue:{value:"22222222-2222-4222-8222-222222222222"}}}]:[{mainsnak:{snaktype:"value",datavalue:{value:mbid}}}]},descriptions:{en:{value:"Canadian singer"}}}}});
  throw Error("Unexpected request "+u);
 };
}
test.after(()=>{globalThis.fetch=orig});
test("Wikidata exact artist label maps to real P434 MBID",async()=>{
 globalThis.fetch=fakeFetch();
 const r=await wikidataArtistSearch("The Weeknd");
 assert.equal(r.length,1);assert.equal(r[0].id,mbid);assert.equal(r[0].verifiedIdentifier,true);
});
test("No partial-name or tribute-band matches",async()=>{
 globalThis.fetch=fakeFetch();
 assert.deepEqual(await wikidataArtistSearch("Weeknd"),[]);
});
test("Ambiguous multiple MusicBrainz IDs are rejected",async()=>{
 globalThis.fetch=fakeFetch({ambiguous:true});
 assert.deepEqual(await wikidataArtistSearch("The Weeknd"),[]);
});
test("No invented artist ID when Wikidata has no results",async()=>{
 globalThis.fetch=fakeFetch({empty:true});
 assert.deepEqual(await wikidataArtistSearch("Unknown artist"),[]);
});
test("503 on MusicBrainz can find a NEW artist through Wikidata P434",async()=>{
 globalThis.caches=undefined;
 const fetchW=fakeFetch();let calls=0;
 globalThis.fetch=async url=>{if(String(url).includes("musicbrainz")){calls++;return new Response("busy",{status:503})}return fetchW(url)};
 const env={MB_GATE:{idFromName:()=> "test",get:()=>({fetch:async()=>new Response("busy",{status:503})})},DB:{prepare:()=>({bind:()=>({all:async()=>({results:[]})})})}};
 const r=await searchArtists(env,"The Weeknd");
 assert.equal(r[0].id,mbid);assert.equal(r[0].source,"Wikidata (P434)");
});
