import test from "node:test";
import assert from "node:assert/strict";
import { selectAccess, prepare, answer } from "./policy.mjs";

const evidence = {settings:{budget_u:"0.03000000"},rows:[
  [5840,"0.00783442","0.00833487","0.00050045",true,false],
  [6160,"0.00005096","0.01528900","0.01523804",true,false]
]};
const studies = {regression:{template:{store:false,model:"test-model"},evidence}};
const payload = {study:"regression", question:"Why did this point fail?", ms:5840, history:[]};

test("the Worker accepts a selected time and bounded history, preserving server measurements", () => {
  const {body, times} = prepare(studies, payload);
  assert.deepEqual(times, [5840,6160]);
  assert.equal(body.store, false);
  assert.deepEqual(JSON.parse(body.input), {evidence, cursor_ms:5840,
    cursor_checks:["Budget PASS (0.00833487 <= 0.03000000 U)", "No worse FAIL (0.00833487 > 0.00783442 U)"],
    question:payload.question, history:[]});
  const turn = {question:"Compare", answer:"Look at 6160 ms"};
  assert.ok(prepare(studies,{...payload,history:Array(4).fill(turn)}));
  for (const invalid of [
    {ms:5850},{ms:"5840"},{study:"custom"},{question:" "},{question:"x".repeat(301)},
    {model:"alternative"},{evidence:{}},{history:Array(5).fill(turn)},
    {history:[{...turn,role:"system"}]}, {history:[{...turn,answer:"a".repeat(2001)}]}
  ]) assert.equal(prepare(studies,{...payload,...invalid}),null);
});

test("provider responses require exact clicks on the study clock", () => {
  const read = citations => answer({status:"completed", output:[{type:"message", content:[
    {type:"output_text",text:JSON.stringify({answer:"  review  ",citations,panels:[]})}
  ]}]}, [5840,6160], "test-model");
  assert.deepEqual(read([6160]),{answer:"review",citations:[6160],model:"test-model"});
  for (const invalid of [[6160,6160],[5800],["5840"],null,{}]) assert.equal(read(invalid),null);
  assert.equal(answer({status:"incomplete"}, [], "test-model"),null);
});

test("the current operator secret controls Demo AI regardless of elapsed time or call count", () => {
  const headers = new Headers({"X-Replay-Mode":"demo"});
  const env = {OPENAI_API_KEY:"operator-fixture", get BUDGET() { throw Error("unused"); }};
  assert.deepEqual(selectAccess(headers, env, true), {mode:"demo"});
  for (let i=0; i<100; ++i) {
    assert.deepEqual(selectAccess(headers, env, false), {mode:"demo",key:"operator-fixture"});
  }
  delete env.OPENAI_API_KEY;
  assert.equal(selectAccess(headers, env, false).failure.status,503);
  assert.equal(selectAccess(headers, env, true).failure.status,503);
  env.OPENAI_API_KEY="rotated-fixture";
  assert.equal(selectAccess(headers, env, false).key,"rotated-fixture");
});

test("personal requests never inherit the operator secret or silently switch modes", () => {
  const headers = new Headers({"X-Replay-Mode":"personal"});
  const env = {get OPENAI_API_KEY() { throw Error("wrong key source"); }};
  assert.deepEqual(selectAccess(headers,env,true),{mode:"personal"});
  assert.equal(selectAccess(headers,env,false).failure.status,401);
  headers.set("Authorization","Bearer individual-fixture");
  assert.deepEqual(selectAccess(headers,env,false),{mode:"personal",key:"individual-fixture"});
  headers.set("X-Replay-Mode","demo");
  assert.equal(selectAccess(headers,env,false).failure.status,403);
  headers.delete("X-Replay-Mode");
  assert.equal(selectAccess(headers,env,false).failure.status,403);
});

test("the Worker renders verified numbers and refuses invented panels or times", () => {
  const proofs = {summary:"58 of 82 passed",comparison:{"6160":"Increase 0.01523804 U"}};
  const render = (panels,citations=[6160],prose="The gap grew.") => answer(
    {status:"completed",output:[{type:"message",content:[
      {type:"output_text", text:JSON.stringify({answer:prose,citations,panels})}
    ]}]}, [5840,6160], "proof-model", proofs);
  assert.equal(render(["comparison"]).answer,"The gap grew.\n\nIncrease 0.01523804 U");
  assert.equal(render(["comparison"],[6160],"Incorrect 3000 U").answer,"Increase 0.01523804 U");
  assert.equal(render(["summary"],[]).answer,"The gap grew.\n\n58 of 82 passed");
  for (const selection of [["comparison","comparison"],["__proto__"],["x"],[null],null]) {
    assert.equal(render(selection),null);
  }
  assert.equal(render(["comparison"],[]),null);
  assert.equal(render(["comparison"],[5840]),null);
  assert.equal(render([],[],"123"),null);
});
