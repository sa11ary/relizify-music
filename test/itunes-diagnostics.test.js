import test from "node:test";
import assert from "node:assert/strict";
import {artistReleases,releaseFeed,artwork,confirmedArtist,artistArtwork} from "../src/releases.js";
const now=new Date("2026-12-23T12:00:00Z");
const record=(artistName="The Weeknd")=>({wrapperType:"collection",collectionType:"Album",artistName,collectionId:987654321,collectionName:"Verified test fixture",releaseDate:"2026-12-10T00:00:00Z",trackCount:1,artworkUrl100:"https://is1-ssl.mzstatic.com/image/thumb/fixture/100x100bb.jpg"});
const response=results=>Response.json({resultCount:results.length,results});
test("iTunes 200 with no records is genuinely empty",async()=>{
 const r=await releaseFeed(["The Weeknd"],{now,fetchImpl:async()=>response([])});
 assert.equal(r.status,"empty");assert.equal(r.succeeded,1);assert.equal(r.failed,0);
});
test("iTunes 503 is unavailable, not empty",async()=>{
 const r=await releaseFeed(["The Weeknd"],{now,fetchImpl:async()=>new Response("",{status:503})});
 assert.equal(r.status,"unavailable");assert.equal(r.succeeded,0);assert.equal(r.failureTypes.upstream_5xx,1);
});
test("one successful artist and one 429 are partial",async()=>{
 const r=await releaseFeed(["The Weeknd","Drake"],{now,fetchImpl:async url=>String(url).includes("Drake")?new Response("",{status:429}):response([record()])});
 assert.equal(r.status,"partial");assert.equal(r.releases.length,1);assert.equal(r.failureTypes.rate_limited,1);
});
test("collaboration display name is NOT proof of attribution",async()=>{
 assert.equal(confirmedArtist(record("Justice & The Weeknd"),"The Weeknd"),false);
 const r=await artistReleases("The Weeknd",{now,fetchImpl:async()=>response([record("Justice & The Weeknd")])});
 assert.equal(r.releases.length,0);assert.equal(r.excludedUnverified,1);
});
test("exact attribution and artwork URL are accepted",async()=>{
 const r=await artistReleases("The Weeknd",{now,fetchImpl:async()=>response([record()])});
 assert.equal(r.releases.length,1);assert.match(r.releases[0].artwork,/300x300bb/);
 assert.equal(artwork("https://malicious.example/100x100bb.jpg"),null);
});
test("invalid payload is diagnosed without exposing URLs or secrets",async()=>{
 const r=await releaseFeed(["The Weeknd"],{now,fetchImpl:async()=>Response.json({results:"invalid"})});
 assert.deepEqual(r.failureTypes,{invalid_payload:1});assert.equal(r.status,"unavailable");
});
test("UI distinguishes unavailable from empty",async()=>{
 const fs=await import("node:fs/promises");
 const html=await fs.readFile(new URL("../src/miniapp.html",import.meta.url),"utf8");
 assert.match(html,/data\.status==='unavailable'/);assert.match(html,/data\.status==='empty'/);
 assert.match(html,/img\.onerror=/);assert.match(html,/cover-fallback/);
});

test("exact artist ID lookup recovers recent albums outside first search page",async()=>{
 const calls=[];
 const fetchImpl=async url=>{
  calls.push(String(url));
  const u=new URL(url);
  if(u.pathname==="/lookup")return response([{...record(),artistId:12345}]);
  if(u.searchParams.get("entity")==="musicArtist")return response([{wrapperType:"artist",artistName:"The Weeknd",artistId:12345}]);
  return response([]);
 };
 const r=await artistReleases("The Weeknd",{now,fetchImpl});
 assert.equal(r.lookupUsed,true);assert.equal(r.releases.length,1);
 assert.ok(calls.some(x=>x.includes("/lookup?")&&x.includes("id=12345")));
});
test("ambiguous artist IDs do not trigger lookup",async()=>{
 let lookupCalls=0;
 const fetchImpl=async url=>{
  const u=new URL(url);
  if(u.pathname==="/lookup"){lookupCalls++;return response([record()])}
  if(u.searchParams.get("entity")==="musicArtist")return response([{wrapperType:"artist",artistName:"The Weeknd",artistId:123},{wrapperType:"artist",artistName:"The Weeknd",artistId:456}]);
  return response([]);
 };
 const r=await artistReleases("The Weeknd",{now,fetchImpl});
 assert.equal(lookupCalls,0);assert.equal(r.releases.length,0);
});
test("lookup failure does not discard successful initial search",async()=>{
 const fetchImpl=async url=>{
  const u=new URL(url);
  if(u.pathname==="/lookup")return new Response("",{status:503});
  if(u.searchParams.get("entity")==="musicArtist")return response([{wrapperType:"artist",artistName:"The Weeknd",artistId:123}]);
  return response([record()]);
 };
 const r=await releaseFeed(["The Weeknd"],{now,fetchImpl});
 assert.equal(r.status,"results");assert.equal(r.releases.length,1);
 assert.equal(r.lookupFailures.upstream_5xx,1);
});

test("two same-name artist IDs: only unique corroborated album artistId allows lookup",async()=>{
 let lookedUp=0;
 const fetchImpl=async url=>{
  const u=new URL(url);
  if(u.pathname==="/lookup"){lookedUp++;return response([{...record(),collectionId:888,artistId:111},{...record(),collectionId:889,artistId:222}])}
  if(u.searchParams.get("entity")==="musicArtist")return response([{wrapperType:"artist",artistName:"The Weeknd",artistId:111},{wrapperType:"artist",artistName:"The Weeknd",artistId:222}]);
  return response([{...record(),artistId:111,releaseDate:"2020-01-01"}]);
 };
 const r=await artistReleases("The Weeknd",{now,fetchImpl});
 assert.equal(lookedUp,1);assert.equal(r.lookupUsed,true);
 assert.deepEqual(r.releases.map(x=>x.id),["888"]);
});
test("duplicate candidate IDs with no corroboration never lookup",async()=>{
 let lookedUp=0;
 const fetchImpl=async url=>{
  const u=new URL(url);
  if(u.pathname==="/lookup"){lookedUp++;return response([record()])}
  if(u.searchParams.get("entity")==="musicArtist")return response([{wrapperType:"artist",artistName:"The Weeknd",artistId:111},{wrapperType:"artist",artistName:"The Weeknd",artistId:222}]);
  return response([]);
 };
 const r=await artistReleases("The Weeknd",{now,fetchImpl});
 assert.equal(lookedUp,0);assert.equal(r.lookupUsed,false);
});

test("artist thumbnail uses only exact attributed album artwork",async()=>{
 const fetchImpl=async()=>response([record("Justice & The Weeknd"),record()]);
 assert.match(await artistArtwork("The Weeknd",{fetchImpl}),/300x300bb/);
 assert.equal(await artistArtwork("Drake",{fetchImpl}),null);
});

test("song discovery only includes a recent independently verified collection",async()=>{
 const fetchImpl=async url=>{
  const u=new URL(url),entity=u.searchParams.get("entity");
  if(entity==="song")return response([{kind:"song",artistName:"The Weeknd",collectionId:901,releaseDate:"2026-12-12T00:00:00Z"}]);
  if(u.pathname==="/lookup")return response([{...record(),collectionId:901,releaseDate:"2026-12-12T00:00:00Z"}]);
  return response([]);
 };
 const r=await artistReleases("The Weeknd",{fetchImpl,now});
 assert.deepEqual(r.releases.map(x=>x.id),["901"]);assert.equal(r.trackDiscoveryCount,1);
});
test("song discovery rejects old collection dates and collaboration attribution",async()=>{
 const fetchImpl=async url=>{
  const u=new URL(url),entity=u.searchParams.get("entity");
  if(entity==="song")return response([{kind:"song",artistName:"The Weeknd",collectionId:901,releaseDate:"2026-12-12T00:00:00Z"},{kind:"song",artistName:"Justice & The Weeknd",collectionId:902,releaseDate:"2026-12-12T00:00:00Z"}]);
  if(u.pathname==="/lookup")return response([{...record(),collectionId:901,releaseDate:"2020-01-01T00:00:00Z"},{...record(),collectionId:902,artistName:"Justice & The Weeknd"}]);
  return response([]);
 };
 const r=await artistReleases("The Weeknd",{fetchImpl,now});
 assert.equal(r.releases.length,0);
});
test("song discovery failure is diagnostic and does not erase album search",async()=>{
 const fetchImpl=async url=>{
  if(new URL(url).searchParams.get("entity")==="song")return new Response("",{status:429});
  return response([record()]);
 };
 const r=await releaseFeed(["The Weeknd"],{fetchImpl,now});
 assert.equal(r.status,"results");assert.equal(r.releases.length,1);
 assert.equal(r.trackFailures.rate_limited,1);
});
