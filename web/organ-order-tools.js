// Portable artifacts only include recorded rows and the built-in renderers.
// An observations file contains visible revisions, never a renderer program.
import {policies,rules,screenSchema,ticket} from "./organ-order.js";

export function orderJUnit(study,report,reference=null){
  if(reference && reference.report.hash!==study.hash)throw Error("Choose a reference from the same capture.");
  const differences=report.results.map((r,i)=>reference?
    r.frames.findIndex((s,j)=>s!==reference.report.results[i].frames[j]):-1);
  const failures=report.results.filter((r,i)=>!r.pass||differences[i]>=0).length;
  const meta=reference?'<property name="reference_policy" value="'+reference.row.policy+'"/>'+
    '<property name="reference_frames_sha256" value="'+reference.row.frames_sha256+'"/>':"";
  const lines=['<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuite name="QNX reply orders" tests="720" failures="'+failures+'" errors="0">',
    '  <properties><property name="guest_stdout_sha256" value="'+study.hash+'"/>'+
    '<property name="policy" value="'+report.policy+'"/>'+meta+'</properties>'];
  for(const [i,t] of study.trials.entries()){
    const r=report.results[i];
    const issues=Object.entries(r.flags).filter(([,step])=>step).map(([k,step])=>rules[k]+" at step "+step);
    const at=differences[i];
    if(at>=0)issues.push("QNX difference at step "+(at+1)+" (host "+r.frames[at]+
      ", reference "+reference.report.results[i].frames[at]+")");
    lines.push('  <testcase classname="qnx.order.'+report.policy+'" name="Order '+t.n+'">'+
      (!issues.length?'':'<failure type="frame" message="'+issues.join(", ")+'"/>')+
      '<system-out>'+[...t.order].map(ticket).join(" ")+" | "+r.frames.join(" ")+'</system-out></testcase>');
  }
  return [...lines,"</testsuite>",""].join("\n");
}

export function orderCSV(study,report){
  const lines=["order,step,policy,signal,revision,source_pid,row,time_ms,display,client_pid,sent_ns,received_ns,release_ns,returned_ns,observed_ns,screen,mixed,backward,stale,early"];
  for(const [i,t] of study.trials.entries()){
    const item=report.results[i];
    for(const [j,c] of t.calls.entries()){
      const {signal,shown,text}=study.rows[c.slot];
      lines.push([t.n,j+1,report.policy,signal,c.slot<3?"A":"B",shown.pid,shown.index,shown.time_ms,text,
        c.client,c.sent,c.received,c.release,c.returned,c.observed,item.frames[j],
        ...Object.keys(rules).map(key=>Number(item.steps[j].includes(key)))].join(","));
    }
  }
  return lines.join("\n")+"\n";
}

// The client span covers the actual data MsgSend. The server span ends
// at receipt of the echo, before its acknowledgement. Never charge this
// control exchange to the sample's return time.
export function orderTrace(study){
  const traceEvents=[],zero=study.trials[0].start;
  const track=(pid,name)=>traceEvents.push({ph:"M",name:"process_name",pid,tid:0,args:{name}});
  track(study.server,"Reply sequencer");
  study.clients.forEach((pid,i)=>track(pid,ticket(i)));
  const span=(pid,name,start,end,args)=>traceEvents.push({ph:"X",name,cat:"qnx.order",pid,tid:0,
    ts:Number(start-zero)/1000,dur:Number(end-start)/1000,args});
  for(const t of study.trials){
    for(const [k,c] of t.calls.entries()){
      const args={trial:t.n,step:k+1,slot:c.slot,client:c.client,server:study.server,channel:study.channel,signal:study.rows[c.slot].signal,
        revision:c.slot<3?"A":"B",rcvid:c.rcvid,echo_rcvid:c.echo,hold_ns:Number(c.release-c.received),
        accepted:t.accepted.indexOf(String(c.slot))+1,total_ns:Number(c.returned-c.sent),echo_ns:Number(c.observed-c.returned)};
      span(c.client,"MsgSend",c.sent,c.returned,args);
      span(study.server,"Release to echo",c.release,c.observed,args);
    }
  }
  return JSON.stringify({traceEvents})+"\n";
}

const renderers={
  arrival:`  const screen = ["A", "A", "A"];
  return function deliver(sample) {
    screen[sample.panel] = sample.revision;
    return screen.join("");
  };`,
  panel:`  const screen = ["A", "A", "A"];
  return function deliver(sample) {
    if (sample.revision === "B") screen[sample.panel] = "B";
    return screen.join("");
  };`,
  batch:`  let screen = "AAA";
  const pending = { A: new Set(), B: new Set() };
  return function deliver({ panel, revision }) {
    pending[revision].add(panel);
    if (pending[revision].size === 3) screen = revision.repeat(3);
    return screen;
  };`,
  versioned:`  let screen = "AAA";
  const pending = { A: new Set(), B: new Set() };
  return function deliver({ panel, revision }) {
    pending[revision].add(panel);
    if (pending[revision].size === 3 && revision > screen[0]) screen = revision.repeat(3);
    return screen;
  };`
};

export function orderSamples(study){
  return study.rows.map(({signal,shown,text},i)=>({panel:i%3,revision:i<3?"A":"B",signal,
    time_ms:shown.time_ms,index:shown.index,sourcePid:shown.pid,waveform:shown.waveform,
    value:shown.value,text,clientPid:study.clients[i]}));
}

export function orderTest(study,policy){
  if(!policies.includes(policy))throw Error("Choose a built-in starting policy.");
  const fixture=orderSamples(study);
  const blocks=[];
  for(let i=0;i<720;i+=24)blocks.push(study.trials.slice(i,i+24).map(t=>t.order).join(" "));
  return `// ECG Replay Lab · 720 controlled QNX reply orders · synthetic samples
// Run with Node.js 22 or later. No installs or network.
// node --test renderer.test.mjs
// node renderer.test.mjs --save frames.json
// node renderer.test.mjs --focus stale 36 35
// Focus runs only one or two orders. Choose any, mixed, backward, stale or early.
// Open frames.json in Organ replay to inspect your renderer.
// Each trial starts with a complete A frame. Deliver returns the three
// visible revisions after EVERY callback in heart, lungs, brain order.
// Change only createRenderer to exercise your code. B is newer than A.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import test from "node:test";

function createRenderer() {
${renderers[policy]}
}

const capture = ${JSON.stringify(study.hash)};
const samples = [
  ${fixture.map(x=>"Object.freeze("+JSON.stringify(x)+")").join(",\n  ")}
];
const orders = [
  ${blocks.map(s=>JSON.stringify(s)).join(",\n  ")}
].join(" ").split(" ");
assert.equal(orders.length, 720);
assert.equal(new Set(orders).size, 720);
const args = process.argv.slice(2);
const focus = args[0] === "--focus";
const check = focus ? args[1] : "any";
const selected = focus ? args.slice(2).map(Number) : orders.map((_, i) => i+1);
if (focus) {
  assert.ok(["any", "mixed", "backward", "stale", "early"].includes(check),
    "Choose any, mixed, backward, stale or early.");
  assert.ok(selected.length >= 1 && selected.length <= 2 && new Set(selected).size === selected.length &&
    selected.every((n, i) => Number.isInteger(n) && n >= 1 && n <= 720 && String(n) === args[i+2]),
    "Choose one or two distinct order numbers from 1 through 720.");
} else if (args.length) {
  assert.ok(args.length === 2 && args[0] === "--save" && args[1].endsWith(".json"),
    "Expected --save followed by a new .json file.");
}
const trials = selected.map(n => {
  const word = orders[n-1];
  assert.equal([...word].sort().join(""), "012345");
  const deliver = createRenderer();
  const input = [...word].map(i => samples[Number(i)]);
  const frames = input.map(sample => {
    const frame = deliver(sample);
    assert.equal(typeof frame, "string", "Expected a string with three visible revisions.");
    assert.match(frame, /^[AB]{3}$/);
    return frame;
  });
  const order = input.map(s => ["heart", "lungs", "brain"][s.panel] + ":" + s.revision);
  if (focus) {
    console.log("Order " + n + " | visible revisions after each reply");
    order.forEach((id, j) => console.log((j+1) + "  " + id.padEnd(9) + "  " + frames[j]));
  }
  return { order, frames };
});
if (args[0] === "--save") {
  const report = { schema: "${screenSchema}", capture_sha256: capture, trials };
  writeFileSync(args[1], JSON.stringify(report) + "\\n", { flag: "wx" });
}

function verify(rule, name, violation) {
  if (check !== "any" && check !== rule) return;
  test(name, () => {
    let count = 0, example;
    for (const [i, trial] of trials.entries()) {
      const at = trial.frames.findIndex((s, j, all) => violation(s, j, all, orders[selected[i]-1]));
      if (at < 0) continue;
      count++;
      example ??= "Order " + selected[i] + " step " + (at+1) + " | " + trial.order.join(" ") +
        " | " + trial.frames.join(" ");
    }
    if (count) assert.fail(count + "/" + trials.length + " orders failed. " + example +
      "\\nRun with --save frames.json and open it in Organ replay.");
  });
}
verify("mixed", "No mixed frame", s => new Set(s).size !== 1);
verify("backward", "No panel goes backwards", (s, j, all) => j > 0 &&
  [...s].some((rev, p) => rev === "A" && all[j-1][p] === "B"));
verify("stale", "Latest complete frame at the end", (s, j) => j === 5 && s !== "BBB");
verify("early", "No data from a future reply", (s, j, all, order) =>
  [...s].some((rev, p) => rev === "B" && order.indexOf(String(p+3)) > j));
`;
}
