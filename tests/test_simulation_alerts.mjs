import {readFileSync} from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";

// Exercise the production event handlers without a browser or a live receiver.
function fixture(source) {
  const nodes = new Map();
  const get = key => {
    if (!nodes.has(key)) nodes.set(key, {
      dataset:{}, hidden:true, listeners:{}, attributes:{},
      addEventListener(name, handler) { this.listeners[name] = handler; },
      click() { this.listeners.click({preventDefault(){}}); },
      getAttribute(name) { return this.attributes[name]; },
      setAttribute(name, value) { this.attributes[name] = value; },
      querySelector: get, focus(){}, scrollIntoView(){}
    });
    return nodes.get(key);
  };
  const session = new Map();
  const context = vm.createContext({
    document:{...get("document"), getElementById:key => nodes.get(key) || null,
      querySelector:() => null},
    sessionStorage:{getItem:k=>session.get(k), setItem:(k,v)=>session.set(k,v)}
  });
  const code = readFileSync(new URL("../web/" + source,import.meta.url),"utf8");
  vm.runInContext(code.replace(/^export function /gm,"function "),context);
  return {get, context};
}

test("receiver alerts follow transitions and never turn an acknowledgement into recovery", () => {
  const {get,context} = fixture("telemetry.js");
  const observe = context.mountSignalAlert(get("signal"));
  const card = get(".signal-card");
  const snapshot = (state,time=10) => ({
    state,run_id:"test",timeout_ms:500,transitions:[{state,at_ms:time,trigger_seq:51}]
  });
  observe(snapshot("LIVE"));
  assert.equal(card.hidden,true);
  observe(snapshot("STALE DATA"));
  assert.equal(card.hidden,false);
  assert.equal(card.dataset.level,"warning");
  get("#signal-ack").click();
  observe(snapshot("STALE DATA"));
  assert.equal(card.dataset.acknowledged,"true");
  assert.equal(card.hidden,false);
  observe(snapshot("SIGNAL LOST",510));
  assert.equal(card.dataset.acknowledged,"false");
  assert.equal(card.dataset.level,"urgent");
  get("#signal-ack").click();
  const remount = context.mountSignalAlert(get("signal"));
  remount(snapshot("SIGNAL LOST",510));
  assert.equal(card.dataset.acknowledged,"true");
  remount(snapshot("LIVE",600));
  assert.equal(card.hidden,true);
  remount(snapshot("SIGNAL LOST",1200));
  assert.equal(card.dataset.acknowledged,"false");
});

function theatre(control = false) {
  const {get,context} = fixture("replay-dock.js");
  const bar = get("theatre-alert");
  for (const id of ["level","rule","inspect","ack","explain","announce"]) get("theatre-alert-" + id);
  get("theatre-range").valueAsNumber = 5840;
  get("theatre-play");
  get("native-heading");
  const points = [5820,5840,5860,5880,5900].map(ms => ({
    ms,budgetPass:true,relativePass:control || ms < 5840
  }));
  const selections = [];
  context.mountReplayAlerts({points,first:control?null:1,worst:control?null:3},
    index=>selections.push(points[index].ms), () => {});
  const move = ms => context.document.listeners["replay:cursor"]({detail:{ms}});
  return {bar,get,move,selections};
}

test("replay distinguishes a continuous warning from the peak and never alerts on control", () => {
  assert.equal(theatre(true).bar.hidden,true);
  const {get,bar,move,selections} = theatre();
  assert.equal(bar.dataset.level,"warning");
  get("theatre-alert-ack").click();
  move(5860);
  assert.equal(bar.dataset.acknowledged,"true");
  get("theatre-play").setAttribute("aria-pressed","true");
  move(5880);
  assert.equal(bar.dataset.level,"peak");
  assert.equal(bar.dataset.acknowledged,"false");
  move(5900);
  get("theatre-alert-inspect").click();
  assert.deepEqual(selections,[5880]);
  get("theatre-play").setAttribute("aria-pressed","false");
  move(5820);
  assert.equal(bar.dataset.level,"clear");
  assert.equal(get("theatre-alert-ack").hidden,true);
});
