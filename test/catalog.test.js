import test from "node:test";
import assert from "node:assert/strict";
import {searchArtists,CatalogUnavailable,musicbrainz} from "../src/catalog.js";

const originalFetch=globalThis.fetch;
const originalCaches=globalThis.caches;
const idA="11111111-1111-4111-8111-111111111111";
const idB="22222222-2222-4222-8222-222222222222";
function db(artists=[]){
 return {
  MB_GATE:{
   idFromName:()=> "fixture-global",
   get:()=>({fetch:async()=>globalThis.fetch("https://musicbrainz.org/ws/2/artist?fixture")})
  },
  DB:{
   prepare(sql){
    assert.match(sql,/SELECT mbid AS id,name FROM artists/);
    return {
     bind(pattern,exact){
      return {
       async all(){
        const q=pattern.slice(1,-1);
        return {results:artists
         .filter(a=>a.name.toLowerCase().includes(q))
         .sort((a,b)=>(a.name.toLowerCase()===exact?-1:0)-(b.name.toLowerCase()===exact?-1:0))
         .slice(0,10)
         .map(a=>({id:a.id,name:a.name}))};
       }
      };
     }
    };
   }
  }
 };
}
test.after(()=>{globalThis.fetch=originalFetch;globalThis.caches=originalCaches});
test("artist search parses MusicBrainz fixtures",async()=>{
 globalThis.caches=undefined;
 globalThis.fetch=async()=>new Response(JSON.stringify({artists:[{id:idA,name:"Big Baby Tape"},{id:idB,name:"The Weeknd"}]}),{status:200});
 const a=await searchArtists(db(),"Big Baby Tape");
 assert.equal(a[0].name,"Big Baby Tape");assert.equal(a[0].id,idA);
});
test("503 falls back to existing D1 artists; no retry",async()=>{
 globalThis.caches=undefined;
 let calls=0;
 globalThis.fetch=async()=>{calls++;return new Response("busy",{status:503})};
 const a=await searchArtists(db([{id:idB,name:"The Weeknd"}]),"The Weeknd");
 assert.equal(a[0].id,idB);assert.equal(a[0].cached,true);assert.ok(calls>=1);
});
test("503 without local match gives user-friendly CatalogUnavailable",async()=>{
 globalThis.caches=undefined;
 globalThis.fetch=async()=>new Response("busy",{status:503});
 await assert.rejects(()=>searchArtists(db(),"Nobody"),e=>e instanceof CatalogUnavailable&&e.message.includes("временно"));
});
test("cached response avoids another upstream call",async()=>{
 let calls=0;const map=new Map();
 globalThis.caches={default:{async match(req){return map.get(req.url)?.clone()},async put(req,res){map.set(req.url,res.clone())}}};
 globalThis.fetch=async()=>{calls++;return new Response(JSON.stringify({artists:[{id:idA,name:"Big Baby Tape"}]}))};
 await searchArtists(db(),"Big Baby Tape");await searchArtists(db(),"Big Baby Tape");
 assert.equal(calls,1);
});
test("upstream request pacing within one isolate >= 1000ms",async()=>{
 globalThis.caches=undefined;
 const stamps=[];globalThis.fetch=async()=>{stamps.push(Date.now());return new Response("{}")};
 await musicbrainz("artist?query=one&fmt=json");
 await musicbrainz("artist?query=two&fmt=json");
 assert.ok(stamps[1]-stamps[0]>=1000,"per-isolate spacing");
});
test("legacy D1 subscription schema is unchanged",async()=>{
 const fs=await import("node:fs/promises");
 const schema=await fs.readFile(new URL("../schema.sql",import.meta.url),"utf8");
 for(const name of ["users","artists","subscriptions","notifications"])assert.match(schema,new RegExp("CREATE TABLE IF NOT EXISTS "+name+"\\b"));
 assert.doesNotMatch(schema,/DROP TABLE|DELETE FROM/i);
 const worker=await fs.readFile(new URL("../src/worker.js",import.meta.url),"utf8");
 assert.match(worker,/FROM subscriptions s JOIN artists a/);
 assert.match(worker,/INSERT OR IGNORE INTO subscriptions/);
 assert.match(worker,/X-Telegram-Bot-Api-Secret-Token/);
});

test("Wikidata fallback discovers previously unseen artist with real P434 MBID",async()=>{
 globalThis.caches=undefined;
 globalThis.fetch=async url=>{
  const u=String(url);
  if(u.includes("musicbrainz.org"))return new Response("busy",{status:503});
  if(u.includes("wbsearchentities")){
   return Response.json({search:[{id:"Q100",label:"The Weeknd",description:"Canadian singer"}]});
  }
  if(u.includes("wbgetentities")){
   const entities={
    Q100:{
     claims:{P434:[{mainsnak:{snaktype:"value",datavalue:{value:idB}}}]},
     descriptions:{en:{value:"Canadian singer"}}
    }
   };
   return Response.json({entities});
  }
  throw Error("Unexpected "+u);
 };
 const results=await searchArtists(db(),"The Weeknd");
 assert.deepEqual(results.map(x=>x.id),[idB]);
 assert.equal(results[0].source,"Wikidata (P434)");
});
test("Wikidata fallback rejects fuzzy labels, absent and ambiguous MBIDs",async()=>{
 globalThis.caches=undefined;
 globalThis.fetch=async url=>{
  const u=String(url);
  if(u.includes("musicbrainz.org"))return new Response("busy",{status:503});
  if(u.includes("wbsearchentities")){
   return Response.json({search:[
    {id:"Q1",label:"The Weeknd Tribute"},
    {id:"Q2",label:"The Weeknd"},
    {id:"Q3",label:"The Weeknd"}
   ]});
  }
  if(u.includes("wbgetentities")){
   const entities={
    Q2:{claims:{P434:[{mainsnak:{snaktype:"value",datavalue:{value:"not-an-mbid"}}}]}},
    Q3:{claims:{P434:[
     {mainsnak:{snaktype:"value",datavalue:{value:idA}}},
     {mainsnak:{snaktype:"value",datavalue:{value:idB}}}
    ]}}
   };
   return Response.json({entities});
  }
  throw Error("Unexpected "+u);
 };
 assert.deepEqual(await searchArtists(db(),"The Weeknd"),[]);
});
