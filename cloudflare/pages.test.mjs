import assert from "node:assert/strict";
import test from "node:test";
import pages from "./pages.mjs";

const host="ecg.team.test",site="https://"+host;
const request=(path,origin=site,method="GET",headers={})=>new Request(origin+path,{method,headers});
const api="/api/replay-ai/";
const off={PUBLIC_HOST:host,REPLAY:{fetch:()=>{throw Error("No connection in tests");}}};

test("Pages delivers static files separately from the three AI routes",async()=>{
  const env={...off,ASSETS:{fetch:async req=>new Response(new URL(req.url).pathname)}};
  for(const path of ["/","/organ-lab","/replay-studio","/downloads/organ-replay"]){
    const reply=await pages.fetch(request(path),env);
    assert.equal(await reply.text(),path);
  }
  for(const path of ["other","status?unexpected=1","ask","debug"]){
    assert.equal((await pages.fetch(request(api+path),env)).status,404);
  }
});

test("The same-origin request reaches the service unchanged, without a second secret",async()=>{
  for(const op of ["ask","debug","status"]){
    const req=new Request(site+api+op,op==="status"?{}:{
      method:"POST",headers:{"Origin":site,"Sec-Fetch-Site":"same-origin","Content-Type":"application/json"},
      body:'{"question":"Test"}'
    });
    let hit=false;
    const env={PUBLIC_HOST:host,REPLAY:{fetch:async r=>{
      hit=true;assert.equal(r,req);assert.equal(new URL(r.url).origin,site);
      if(op!=="status")assert.deepEqual(await r.json(),{question:"Test"});
      return Response.json({op});
    }}};
    const reply=await pages.fetch(req,env);
    assert.ok(hit);assert.equal(reply.status,200);assert.deepEqual(await reply.json(),{op});
  }
});

test("Preview and unrelated origins do not forward requests to the published Worker",async()=>{
  const blocked=[request(api+"status","https://preview."+host),request(api+"status","http://"+host),
    request(api+"debug",site,"POST"),request(api+"ask",site,"POST",{Origin:site+".other.test"}),
    request(api+"status",site,"GET",{"Sec-Fetch-Site":"cross-site"})];
  for(const req of blocked){
    const reply=await pages.fetch(req,off);
    assert.equal(reply.status,403);
    assert.equal(reply.headers.get("Cache-Control"),"no-store");
  }
  const failure=await pages.fetch(request(api+"status"),off);
  assert.equal(failure.status,503);
  assert.match((await failure.json()).error,/Local AI/);
});
