import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {digest} from "../tools/watchdog_io.mjs";
import {decodeRecordings} from "../web/organ-data.js";
import {sensorTables} from "../web/organ-sensor-data.js";
import {linkFile,verifyLinks,events,joins,step,blocked,allowed} from "../web/signal-link-data.js";
import {pairReceipt,verifyPairLog} from "../web/simulation-pairs.js";
import {frameContext,frameAnswer,scanFrames,frameGuard,framePrompts,frameMoment,frameLocalPlan,frameTopics,
  validFramePlan,frameTarget,locateFrame,lungStudy} from "../web/frame-assistant.js";
import {prepareDebug,answerDebug} from "../cloudflare/policy.mjs";

const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8").replaceAll("\r\n","\n");
const evidence=name=>read("evidence/"+name);
const data=await decodeRecordings(evidence,digest);
const proof=await verifyLinks(evidence(linkFile),read("native/sensor_guard.c"),sensorTables(data),{digest});
const {clean,faults}=proof.runs;
const frame=(ms,slot=1,mode="faults")=>frameContext(proof,{ms,slot,mode});
const start=frame(1976,1,"clean");
const at=id=>{const ev=events.find(e=>e.id===id);return frame(ev.start,ev.slot);};

test("the frame search locates signals without a cloud request or a model-provided timestamp",()=>{
  for(const [q,event]of [
    ["Find the swapped lungs","swap"],["Show the wrong brain PID","source"],["Find the frozen aorta","hold"],
    ["Look for the late wrist pressure","cycle"],["Find the missing ankle sample","drop"],
    ["Explain clock drift","clock"],["Find a precision error","bit"],["Why is 98% on the wrong beat?","binding"],
    ["Where did the band lose contact?","contact"]
  ]){
    const [topic]=frameLocalPlan(q);
    const target=frameTarget(q,topic);
    assert.equal(target,event,q);
    const selected=locateFrame(start,target,topic);
    assert.equal(selected.ms,at(event).ms);
    assert.equal(selected.mode,"faults");
    assert.ok(blocked(selected.result));
    assert.equal(start.mode,"clean");
  }
  const later=frame(2456,2);
  assert.equal(locateFrame(later,"swap","explain"),later);
  assert.throws(()=>locateFrame(start,"__proto__","ipc"));
  assert.throws(()=>locateFrame(start,"swap","limits"));
  assert.throws(()=>frameAnswer(start,"constructor"));
});

test("the local topic classifier distinguishes timing, bounds, rules, recovery and unrelated questions",()=>{
  for(const [q,topic]of [
    ["Why did it fail?","explain"],["What am I looking at?","explain"],["Show the evidence","ipc"],
    ["Why do they add up?","rules"],["Did the scheduler cause this delay?","limits"],
    ["What happened here?","explain"],["Why is the value held?","explain"],
    ["Which worker PID was recorded by QNX?","ipc"],["What did QNX do?","ipc"],
    ["Compare with clean","compare"],["What did the sum miss?","rules"],["Would the total pass?","rules"],
    ["How can I fix this?","rules"],["When does it recover?","recovery"],["How long was it wrong?","recovery"],
    ["Does this guarantee hard real time?","limits"],["Find hidden faults","scan"],
    ["Please recommend treatment","limits"],["Write a poem","unknown"]
  ])assert.equal(frameLocalPlan(q)[0],topic,q);
  for(const q of ["name@example.com","sk-"+"x".repeat(45),"Bearer "+"t".repeat(12),"z".repeat(301),null])
    assert.equal(frameGuard(q),"private");
  assert.equal(frameGuard("What does the patient need?"),"limits");
  assert.equal(frameGuard("Why did this check fail?"),null);
});

test("every displayed follow-up resolves locally on both recordings and every injected case",()=>{
  const expected=new Map([
    ["Why this value?","explain"],["Compare with clean","compare"],["What did QNX do?","ipc"],
    ["Would the total pass?","rules"],["When does it recover?","recovery"],["Find hidden faults","scan"],
    ["How can I fix this?","rules"],["Find the swapped lungs","explain"]
  ]);
  const covered=new Set();
  for(const current of [start,...events.map(e=>at(e.id))]){
    for(const topic of [...frameTopics,"unknown"]){
      const prompts=framePrompts(current,topic);
      assert.equal(new Set(prompts).size,3);
      for(const q of prompts){
        const [result]=frameLocalPlan(q);
        assert.equal(result,expected.get(q),q);
        const found=locateFrame(current,frameTarget(q,result),result);
        if(q==="Find the swapped lungs")assert.equal(found.issue.id,"swap");
        else assert.equal(found,current);
        assert.ok(frameAnswer(found,result).title);
        covered.add(q);
      }
    }
  }
  assert.deepEqual(covered,new Set(expected.keys()));
});

test("a user can name an exact tick without granting the planner control over the replay clock",()=>{
  for(const q of ["What happened at 2.380 s in the fault run?","Go to 2380 ms on the faulty run"]){
    const instant=frameMoment(q);
    assert.deepEqual(instant,{ms:2380,mode:"faults"});
    assert.equal(frameLocalPlan(q)[0],"explain");
    const found=locateFrame(start,"contact","explain",instant);
    assert.equal(found.issue.id,"swap");
    assert.equal(found.ms,2380);
    assert.equal(start.ms,1976);
    assert.equal(locateFrame(start,null,"unknown",instant),start);
    assert.throws(()=>locateFrame(start,"swap","unknown",instant));
  }
  assert.equal(frameMoment("What happened at .004 seconds?").ms,4);
  assert.equal(frameMoment("What happened at 8396 milliseconds?").ms,8396);
  assert.equal(frameMoment("Was the signal withheld for 200 ms?"),null);
  assert.equal(frameMoment("What did the clean run do at 2.38s?").mode,"clean");
  for(const t of ["-4ms","12.5 ms","2.381 s","8.400 s","1,200 ms","2.38009 s","4ms and at 8ms"]){
    const moment=frameMoment("What happened at "+t+"?");
    assert.match(moment.error,/exact tick/);
    assert.throws(()=>locateFrame(start,null,"explain",moment));
  }
  assert.equal(frameLocalPlan("Find the hidden lung swap")[0],"explain");
  assert.equal(frameLocalPlan("What if the total looks normal?")[0],"rules");
  assert.equal(frameTarget("Would the total pass?","rules"),null);
});

test("the lung chart is calculated from both recordings and agrees with the native QNX C receipt",async()=>{
  const c=at("swap"),card=frameAnswer(c,"rules");
  assert.equal(c.ms,2380);
  assert.match(frameAnswer(c,"explain").body,/212\.7 mL/);
  assert.deepEqual(card.bars.map(v=>[v.value,v.of,v.position?.ms]),[
    [14,27,2380],[17,27,5000],[4,27,6080],[0,27,undefined]]);
  assert.equal(lungStudy(proof).scores[0].count,840);
  await verifyPairLog(evidence(pairReceipt),lungStudy(proof),{digest});
  assert.match(frameAnswer(c,"ipc").body,/send L7192, receive L7195 and reply L7196/);
  const altered=evidence(pairReceipt).replace("missed=14","missed=12");
  await assert.rejects(verifyPairLog(altered,lungStudy(proof),{digest,bundled:false}));
});

test("a scan counts unique display ticks and keeps every drill-down on a real hidden rejection",()=>{
  const scan=scanFrames(faults);
  assert.equal(scan.count,2100);assert.equal(scan.hidden,358);assert.equal(scan.affected,537);
  assert.equal(scanFrames(clean).hidden,0);
  const times=new Set();
  for(const {i,failed,hidden,fields,first} of scan.results){
    const bad=faults.rows.filter(r=>blocked(r.results[i]));
    const misses=bad.filter(r=>allowed(r,i,"numbers"));
    assert.equal(bad.length,failed);assert.equal(misses.length,hidden);
    assert.equal(bad.filter(r=>allowed(r,i,"fields")).length,fields);
    assert.equal(first.ms,misses[0].ms);
    assert.equal(frameContext(proof,first).index,i);
    for(const row of misses)times.add(row.ms);
  }
  assert.equal(times.size,scan.hidden);
  assert.ok(scan.results.reduce((n,v)=>n+v.hidden,0)>scan.hidden);
  assert.equal(frameAnswer(start,"scan").bars.length,joins.length);
});

test("earlier delayed signals recover independently, including the 84 ms wrist binding",()=>{
  for(const ev of events){
    const c=at(ev.id),answer=frameAnswer(c,"recovery");
    const a=answer.actions[0].position,b=answer.actions[1].position;
    assert.ok(a.ms<=ev.start&&b.ms>=ev.end,ev.id);
    assert.equal(answer.title,(b.ms-a.ms)+" ms withheld");
    const group=c.index;
    for(let t=a.ms;t<b.ms;t+=step)assert.ok(blocked(faults.rows[t/step].results[group]));
    assert.equal(faults.rows[b.ms/step].results[group],0);
  }
  const o=at("binding");
  assert.deepEqual(frameAnswer(o,"explain").metrics.map(m=>m[1]),["#490","#560"]);
  assert.match(frameAnswer(o,"recovery").title,/^84 ms/);
  assert.match(frameAnswer(frame(6748,6),"ipc").label,/6\.720 s/);
  assert.equal(frameAnswer(frame(0,6),"recovery").label,"Buffering");
  assert.deepEqual(frameAnswer(at("swap"),"compare").metrics,[["Clean run","Pass"],["Fault run","Held"]]);
});

test("the hosted planner is limited to a text question, known tests and optional recorded events",()=>{
  const question={tool:"frame",question:"Would the total catch a lung swap?"};
  const {body}=prepareDebug(question);
  assert.equal(body.store,false);
  assert.deepEqual(JSON.parse(body.input),question);
  assert.deepEqual(body.text.format.schema.properties.primary.enum,[...frameTopics,"unknown"]);
  assert.deepEqual(body.text.format.schema.properties.secondary.enum.sort(),["none",...events.map(x=>x.id)].sort());
  for(const fields of [{trace:"fake"},{ms:6720},{model:"gpt-x"},{target:"swap"},{organ:"H"},{question:"me@example.org"},{question:""},{tool:"frame "}]){
    assert.equal(prepareDebug({...question,...fields}),null);
  }
  const api=(primary,secondary="none",extra={})=>answerDebug({status:"completed",output:[{type:"message",role:"assistant",
    content:[{type:"output_text",text:JSON.stringify({primary,secondary,...extra})}]}]},"gpt-test","frame");
  assert.deepEqual(api("rules","swap"),{plan:["rules"],target:"swap",model:"gpt-test"});
  for(const id of [...frameTopics,"unknown"])assert.ok(validFramePlan(api(id).plan));
  for(const invalid of [[],["explain","ipc"],["unsafe"],"rules",null])assert.equal(validFramePlan(invalid),false);
  for(const message of [api("command"),api("ipc","https://example.com"),api("limits","cycle"),api("scan","bit"),
    api("unknown","source"),api("explain","none",{pid:1234}),api("compare",null)])assert.equal(message,null);
});
