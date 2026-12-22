import test from "node:test";
import assert from "node:assert/strict";
import {normalizeReleases,artwork,releaseFeed,CURATED_ARTISTS} from "../src/releases.js";
const now=new Date("2026-12-23T12:00:00Z");
const album=(overrides={})=>({wrapperType:"collection",collectionType:"Album",artistName:"The Weeknd",collectionId:123,collectionName:"Fixture Album",releaseDate:"2026-12-20T00:00:00Z",artworkUrl100:"https://is1-ssl.mzstatic.com/image/thumb/abc/100x100bb.jpg",collectionViewUrl:"https://music.apple.com/us/album/example/123",trackCount:9,...overrides});
test("real source fixtures normalize dates and artwork",()=>{
 const result=normalizeReleases({results:[album()]}, "The Weeknd",now);
 assert.equal(result.length,1);assert.equal(result[0].date,"2026-12-20");assert.match(result[0].artwork,/300x300bb/);assert.equal(result[0].source,"Apple iTunes Search API");
});
test("no fake releases, old/future/unrelated records excluded",()=>{
 const result=normalizeReleases({results:[album({releaseDate:"2020-01-01"}),album({artistName:"Someone Else"}),album({releaseDate:"2027-01-01"}),{artistName:"The Weeknd",collectionName:"no metadata"}]},"The Weeknd",now);
 assert.deepEqual(result,[]);
});
test("missing or untrusted artwork is null and UI provides fallback",()=>{
 assert.equal(artwork(null),null);assert.equal(artwork("https://example.org/fake.png"),null);
});
test("partial feed remains labelled and no fake items on upstream 503",async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async()=>new Response("busy",{status:503});
 try{const result=await releaseFeed(["The Weeknd"]);assert.equal(result.partial,true);assert.equal(result.releases.length,0);assert.equal(result.failed,1)}
 finally{globalThis.fetch=original}
});
test("curated list is explicitly fixed rather than an asserted popularity chart",()=>{assert.ok(CURATED_ARTISTS.length>=3);assert.ok(CURATED_ARTISTS.includes("The Weeknd"))});
test("Mini App exposes three tabs and safe artwork fallback",async()=>{
 const fs=await import("node:fs/promises");const html=await fs.readFile(new URL("../src/miniapp.html",import.meta.url),"utf8");
 for(const id of ["discoverTab","followingTab","releasesTab","followingReleases","curatedReleases"])assert.ok(html.includes('id="'+id+'"'));
 assert.match(html,/img\.onerror=/);assert.match(html,/не выдуманные релизы/);
});

test("Mini App listening links use Spotify search, not Apple Music",async()=>{
 const fs=await import("node:fs/promises");
 const html=await fs.readFile(new URL("../src/miniapp.html",import.meta.url),"utf8");
 assert.match(html,/https:\/\/open\.spotify\.com\/search\//);
 assert.match(html,/Найти в Spotify/);
 assert.doesNotMatch(html,/Смотреть в Apple Music/);
});
test("global MusicBrainz gate is configured in both production and preview",async()=>{
 const fs=await import("node:fs/promises");
 const config=await fs.readFile(new URL("../wrangler.toml",import.meta.url),"utf8");
 assert.match(config,/\[previews\.vars\]/);
 assert.match(config,/\[\[previews\.d1_databases\]\]/);
 assert.match(config,/\[\[previews\.durable_objects\.bindings\]\]/);
 assert.match(config,/new_sqlite_classes = \["MusicBrainzGate"\]/);
});

test("MusicBrainz Durable Object serializes concurrent calls",async()=>{
 const {MusicBrainzGate}=await import("../src/musicbrainz-gate.js");
 const original=globalThis.fetch;const stamps=[];
 globalThis.fetch=async()=>{stamps.push(Date.now());return new Response('{"artists":[]}')};
 const storage=new Map();const gate=new MusicBrainzGate({storage:{get:async k=>storage.get(k),put:async(k,v)=>storage.set(k,v)}});
 try{
  const url="https://mb-gate.internal/?path="+encodeURIComponent("artist?query=fixture&fmt=json");
  const responses=await Promise.all([gate.fetch(new Request(url)),gate.fetch(new Request(url))]);
  assert.equal(responses[0].status,200);assert.equal(responses[1].status,200);
  assert.ok(stamps[1]-stamps[0]>=1000);
 }finally{globalThis.fetch=original}
});

test("historical catalog is only returned when explicitly requesting a wider window",()=>{
 const older=album({releaseDate:"2026-08-20T00:00:00Z"});
 assert.equal(normalizeReleases({results:[older]},"The Weeknd",now).length,0);
 const historical=normalizeReleases({results:[older]},"The Weeknd",now,365);
 assert.equal(historical.length,1);
 assert.match(historical[0].artwork,/300x300bb/);
});
test("Mini App labels archived releases as older, not new",async()=>{
 const fs=await import("node:fs/promises");
 const html=await fs.readFile(new URL("../src/miniapp.html",import.meta.url),"utf8");
 assert.match(html,/data.status==='archive'/);
 assert.match(html,/НЕ новые релизы/);
});
