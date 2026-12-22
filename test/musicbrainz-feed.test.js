import test from "node:test";
import assert from "node:assert/strict";
import {normalizeMusicBrainzGroups,musicBrainzFeed} from "../src/musicbrainz-feed.js";
const mbid="c8b03190-306c-4120-bb0b-6f2ebfc06ea9",id="bb45e7b7-24a2-4d67-9e2e-69d75bff01e8";
const artist={mbid,name:"Example Artist"};
const now=new Date("2026-12-23T12:00:00Z");
const group=(overrides={})=>({id,title:"New verified single","primary-type":"Single","first-release-date":"2026-12-10","artist-credit":[{artist:{id:mbid,name:"Example Artist"}}],...overrides});
test("verified MBID and full recent date produce a real release-group link",()=>{
 const result=normalizeMusicBrainzGroups({"release-groups":[group()]},artist,now);
 assert.equal(result.length,1);assert.equal(result[0].id,"mb:"+id);
 assert.equal(result[0].source,"MusicBrainz");assert.match(result[0].artwork,/^https:\/\/coverartarchive\.org\/release-group\//);
});
test("reject other artists, ambiguous dates, old releases, and future releases",()=>{
 const results=normalizeMusicBrainzGroups({"release-groups":[
  group({"artist-credit":[{artist:{id:"a7a1e8ba-f4c3-47c8-88f1-3e7fd931938d"}}]}),
  group({"first-release-date":"2026-12"}),
  group({"first-release-date":"2024-01-01"}),
  group({"first-release-date":"2027-01-01"})
 ]},artist,now);
 assert.equal(results.length,0);
});
test("independent catalog returns recent release with exact artist MBID",async()=>{
 const r=await musicBrainzFeed([artist],{now,musicbrainzImpl:async path=>{
  assert.match(path,/release-group\?query=/);assert.match(decodeURIComponent(path),/arid:/);return {"release-groups":[group()]};
 }});
 assert.equal(r.status,"results");assert.equal(r.releases.length,1);assert.equal(r.failed,0);
});
test("catalog outage is unavailable, not falsely empty",async()=>{
 const r=await musicBrainzFeed([artist],{now,musicbrainzImpl:async()=>{throw Error("503")}});
 assert.equal(r.status,"unavailable");assert.equal(r.failureTypes.catalog_unavailable,1);
});
test("partial results preserve valid releases",async()=>{
 const second={mbid:"00000000-0000-4000-8000-000000000001",name:"Other"};
 const r=await musicBrainzFeed([artist,second],{now,musicbrainzImpl:async path=>{
  if(path.includes(second.mbid))throw Error("503");return {"release-groups":[group()]};
 }});
 assert.equal(r.status,"partial");assert.equal(r.releases.length,1);
});

test("incomplete first MusicBrainz page is reported, not treated as exhaustive",async()=>{
 const r=await musicBrainzFeed([artist],{now,musicbrainzImpl:async()=>({"release-group-count":350,"release-groups":[group()]})});
 assert.equal(r.scanned,1);assert.equal(r.truncated,1);
});
test("malformed catalog response is diagnosed without invented releases",async()=>{
 const r=await musicBrainzFeed([artist],{now,musicbrainzImpl:async()=>({unexpected:true})});
 assert.equal(r.status,"unavailable");assert.equal(r.failureTypes.invalid_payload,1);
});

test("reject nonexistent calendar dates instead of rolling them into March",()=>{
 const r=normalizeMusicBrainzGroups({"release-groups":[group({"first-release-date":"2026-02-30"})]},artist,new Date("2026-03-20T12:00:00Z"));
 assert.equal(r.length,0);
});

test("catalog outage short-circuits subsequent artists without losing failure counts",async()=>{
 const artists=[artist,{mbid:"00000000-0000-4000-8000-000000000001",name:"Two"},{mbid:"00000000-0000-4000-8000-000000000002",name:"Three"}];
 let calls=0;
 const r=await musicBrainzFeed(artists,{now,musicbrainzImpl:async()=>{calls++;throw Error("503")}});
 assert.equal(calls,1);assert.equal(r.failed,3);assert.equal(r.status,"unavailable");assert.equal(r.upstreamShortCircuited,true);
});

test("truncated date-filtered catalog never reports an exhaustive empty feed",async()=>{
 const r=await musicBrainzFeed([artist],{now,musicbrainzImpl:async()=>({count:101,"release-groups":[]})});
 assert.equal(r.truncated,1);
 assert.equal(r.status,"partial");
 assert.equal(r.partial,true);
 assert.equal(r.succeeded,1);
 assert.equal(r.releases.length,0);
});
