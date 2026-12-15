import assert from "node:assert/strict";
import {test} from "node:test";
import {digest} from "../tools/watchdog_io.mjs";
import {loadProof} from "../tools/validation_files.mjs";
import {reviewFile,readReviewExamples} from "../web/delivery-review.js";
import {fixFile,readFixExamples,fixExample} from "../web/delivery-validation-example.js";
import {ipcFile,readExampleIPC,exampleTraces} from "../web/delivery-ipc.js";
import {verifiedReplies,checkReplies} from "../web/reply-limit.js";
import {readFileSync} from "node:fs";
import {proposedLimit,replyQuestion,replyAnswer,replyTopics,replyLocalPlan,validReplyPlan} from "../web/reply-assistant.js";
import {prepareDebug,answerDebug} from "../cloudflare/policy.mjs";

const read=name=>readFileSync(new URL("../evidence/"+name,import.meta.url),"utf8").replaceAll("\r\n","\n");
const proof=await loadProof(),cases=await readReviewExamples(read(reviewFile),digest);
const records=await readFixExamples(read(fixFile),digest);
const all=await readExampleIPC(read(ipcFile),records,proof,digest);
async function recording(variant){
  const result=await fixExample(records,variant,cases,proof,digest);
  const runs=await exampleTraces(all,result,proof,digest);
  return {result,runs,pair:verifiedReplies(result,runs)};
}
const guard=await recording("guard"),trial=await recording("trial");

const make=(run=guard,pos=4954,ns=1000000)=>({...run,pos,check:checkReplies(run.pair,ns)});
const c=make();
function explain(question,state=c){
  const query=replyQuestion(state,question);
  return query.direct?[query.direct]:replyAnswer(state,query.pos,query.plan(),"command",query.run);
}

test("the local classifier separates displayed values, deadlines, code and unsupported requests",()=>{
  for(const [q,key] of [
    ["What did QNX do?","qnx"],["Which PID was the receiver?","qnx"],
    ["Compare both runs","compare"],["Why did this pass or fail?","display"],
    ["Show the worst latency","slowest"],["How do I run this in CI?","ci"],
    ["Was the same packet late twice?","repeat"],["Which interval crossed the limit?","delay"],
    ["Does this prove a hard real-time bound?","limits"],["What's the weather today?","unknown"],
    ["How long did the receiver take?","delay"],["Which clock is used?","qnx"]
  ])assert.equal(replyLocalPlan(q)[0],key,q);
  for(const q of ["Is this a diagnosis?","Patient treatment?","heart attack"])
    assert.match(replyQuestion(c,q).direct.title,/Engineering/);
  for(const q of ["test@example.org","sk-"+"A".repeat(34),"Bearer "+"0".repeat(20),"x".repeat(301),"\u0000?"])
    assert.match(replyQuestion(c,q).direct.title,/Check the question/);
});

test("the selected record supplies the sequence, both durations, crossing, references and CI results",()=>{
  const [display,delay]=explain("Why did this pass or fail?");
  assert.equal(display.title,"Display PASS · Timing FAIL");
  assert.match(delay.title,/Packet #4955 · CSV line 4956 · Run 2/);
  for(const t of ["1300.949 µs","300.949 µs","1299.017 µs","121 ns","1.811 µs","cannot identify the cause"])assert.ok(delay.body.includes(t));
  assert.equal(delay.links[0].run,1);assert.equal(delay.links[0].pos,4954);
  const compare=explain("Compare both runs")[0];
  for(const t of ["1.804 µs","1300.949 µs","1299.145 µs"])assert.ok(compare.body.includes(t));
  const other=make(trial,255);
  const [screen,timing]=explain("Why did this pass or fail?",other);
  assert.equal(screen.title,"Display FAIL · Timing PASS");
  assert.match(screen.body,/expected #256.*showed #255.*78 of 20,000/);
  assert.match(timing.body,/met 1 ms/);
  const ci=explain("How do I run this in CI?",other)[0];
  assert.match(ci.body,/Expect exit 1/);assert.equal(ci.code,"command");
  assert.match(explain("What did QNX do?")[0].body,new RegExp("receiver PID "+guard.runs[1].receiver));
  assert.equal(explain("Was the same packet late twice?",make(guard,0,10000))[0].title,"Late in both runs · 1");
});

test("explicit rows override focus while ambiguous sequences and unsupported input never guess",()=>{
  for(const q of ["Show #4,955","Why was packet 4955, late?","Inspect arrival 4955","CSV line 4956","Explain packet #4955."])
    assert.equal(replyQuestion(make(guard,0),q).pos,4954,q);
  for(const q of ["Compare #1 to #2","packet 0","arrival 0","CSV line 1","packet 20001","packet 1.3","packet #44,00"])
    assert.match(replyQuestion(c,q).direct.title,/Check the packet/,q);
  const pair={ipc:{packets:3},traces:[{run:{rows:[{seq:0},{seq:1},{seq:0}]}}]};
  assert.match(replyQuestion({pair},"Explain #0").direct.body,/appears 2 times/);
  assert.equal(replyQuestion({pair},"Explain arrival 3").pos,2);
  assert.throws(()=>replyAnswer(c,-1,["qnx"]));
  assert.throws(()=>replyAnswer(c,20000,["delay"]));
});

test("a hypothetical limit is exact, local, inclusive and leaves the current check untouched",()=>{
  for(const [t,n] of [["1,300.949 us",1300949],["1.300949 ms",1300949],["1300949 ns",1300949],
      ["0.001 μs",1],["1 microsecond",1000],["60,000 milliseconds",60000000000],["2 ms",2000000]]){
    const q="What if the limit were "+t+"?";
    assert.equal(proposedLimit(q),n,q);
    const preview=replyQuestion(c,q).direct;
    assert.equal(preview.links[0].ns,n);
    assert.match(preview.title,n>=1300949?/Timing PASS/:/Timing FAIL/);
    assert.equal(c.check.summary.over_limit,1);
  }
  for(const t of ["1.3009489 ms","0.0001 us","1.4 ns","-5 us","1.2","1 s","0 ns","1e3 ns","3.4.5 ms","1,3 ms",
      "60000.001 ms","1 ms or 2 ms","2 ms instead of 1 ms","increase by 2 ms","packet age of 5 ms"]){
    const q="What if "+t+"?";
    assert.equal(proposedLimit(q),false,q);
    assert.equal(replyQuestion(c,q).direct.links.length,0);
  }
  for(const q of ["Why did 1 ms fail?", "How do I test this in CI?", "What happened to #4955?"])
    assert.equal(proposedLimit(q),null);
});

test("the public API accepts only text and an inspector id, and selects allowlisted topics only",()=>{
  const ask={tool:"reply",question:"Why was this reply late?"};
  const {body}=prepareDebug(ask);
  assert.equal(body.store,false);assert.deepEqual(JSON.parse(body.input),ask);
  assert.deepEqual(body.text.format.schema.properties.primary.enum,[...replyTopics,"unknown"]);
  for(const bad of [null,[],{},...[
      {trace:{}},{organ:"H"},{state:"normal"},{tool:"organ"},{model:"fake"},{question:" "},
      {question:"test@example.org"},{question:"a".repeat(301)},{question:"sk-"+"A".repeat(20)}
    ].map(v=>({...ask,...v}))])assert.equal(prepareDebug(bad),null);
  const data=(primary,secondary="none",extra={})=>({status:"completed",output:[
    {type:"message",role:"assistant",content:[{type:"output_text",text:JSON.stringify({primary,secondary,...extra})}]}]});
  const choose=msg=>answerDebug(msg,"gpt-test","reply");
  assert.deepEqual(choose(data("delay","display")).plan,["delay","display"]);
  assert.equal(answerDebug(data("delay","display"),"gpt-test"),null);
  assert.equal(choose(data("fault","guard")),null);
  for(const t of [...replyTopics,"unknown"])assert.ok(validReplyPlan(choose(data(t)).plan));
  for(const msg of [data("delay","delay"),data("unknown","display"),data("display","unknown"),data("delay","none",{ms:19})])
    assert.equal(choose(msg),null);
  for(const plan of [[],null,"delay",["unknown","display"],["display","display"],["qnx","ci","delay"],["invented"]]){
    assert.equal(validReplyPlan(plan),false);assert.throws(()=>replyAnswer(c,0,plan));
  }
});

test("run-qualified questions link to the requested log, including the faster answer",()=>{
  const first=explain("Was run 1 late?")[0];
  assert.match(first.title,/Run 1/);assert.match(first.body,/Only run 1 met 1 ms.*1.804 µs/);
  assert.equal(first.links[0].run,0);
  assert.match(explain("Which receiver handled run 1?")[0].body,new RegExp("receiver PID "+guard.runs[0].receiver));
  assert.match(explain("Was the second run late?")[0].body,/1300.949 µs/);
  assert.equal(replyQuestion(c,"What happened in run 3?").direct.title,"Check the run");
  assert.throws(()=>replyAnswer(c,1,["compare"],"",2));
  const comparison=replyAnswer(c,4954,["compare"],"",0)[0];
  assert.match(comparison.body,/Run 2 took 1299\.145 µs longer.*Only run 2 was late/);
});

test("on-time vs late display counts come from both actual recordings and link to exact messages",()=>{
  const a=explain("Were late replies also wrong?")[0];
  assert.deepEqual(a.buckets.map(b=>b.count),[39999,1,0,0]);
  assert.equal(a.buckets[1].first.pos,4954);assert.equal(a.buckets[1].first.run,1);
  assert.match(a.body,/late once with the correct display/);
  const s=make(trial,255,2500),b=explain("Were the wrong displays also late in run 2?",s)[0];
  assert.equal(b.buckets[3].count,1);assert.equal(b.buckets[2].count,77);
  assert.equal(b.buckets.reduce((a,t)=>a+t.count,0),20000);
  const ix=b.buckets[3].first;
  assert.equal(ix.run,1);assert.equal(trial.runs[1].run.rows[ix.pos].wrong,true);
  assert.ok(trial.runs[1].times[ix.pos].elapsed>2500);
});

test("spoken requests for a phase, a possible cause and a cross-count keep separate meanings",()=>{
  const [late]=explain("Which interval exceeded the limit for packet #4955 in run 2?");
  assert.match(late.body,/1299\.017 µs/);
  assert.deepEqual(replyLocalPlan("Does this prove that the QNX scheduler caused the delay?"),["limits","delay"]);
  for(const question of ["How many replies were correct but missed the deadline?",
    "Count the replies that were right but over the limit","How many incorrect replies were on time?"]){
    const [matrix]=explain(question);
    assert.deepEqual(matrix.buckets.map(c=>c.count),[39999,1,0,0],question);
  }
});
