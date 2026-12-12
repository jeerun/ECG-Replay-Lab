import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import vm from "node:vm";
import "../web/replay-question-model.js";

const script = readFileSync(new URL("../web/replay-question-view.js", import.meta.url), "utf8");

// The report embeds the question view as a plain script. Exercise the same
// form submission and citation handlers without a browser or network.
function review({control = false, budget = 3000000} = {}) {
  const node = () => ({
    dataset:{}, children:[], listeners:{},
    querySelectorAll:() => [],
    addEventListener(type, handler) { this.listeners[type] = handler; },
    replaceChildren(...nodes) { this.children = nodes; },
    focus() {}, scrollIntoView() {}
  });
  const nodes = new Map();
  const byId = id => {
    if (!nodes.has(id)) nodes.set(id, node());
    return nodes.get(id);
  };
  const context = vm.createContext({
    document:{getElementById:byId, createElement:node, documentElement:{dataset:{}}},
    ReplayQuestionModel:globalThis.ReplayQuestionModel,
    mountReplayApiChat:() => ({active:() => false})
  });
  vm.runInContext(script, context);
  const points = [[1000, 850000, 800000], [1020, 783442, 833487], [1040, 5096, 1528900]]
    .map(([ms, previous, value], i) => {
      const next = control ? previous : value;
      return {ms, previous, new:next, budgetPass:next <= budget, relativePass:next <= previous,
        sources:[{worker:"Recorded worker", pid:100 + i, line:300 + i}]};
    });
  const model = {points, limit:budget, repeat:null, first:control ? null : budget < 800000 ? 0 : 1,
    worst:control ? null : 2};
  let index = 0;
  const inspect = next => { index = next; };
  context.mountReplayQuestions({model, cursor:() => index, inspect, units:n => (n / 1e8).toFixed(8)});
  function ask(text) {
    byId("replay-question").value = text;
    byId("ask-form").listeners.submit({preventDefault() {}});
    const answer = byId("ask-answer");
    assert.equal(answer.lang, "en");
    return {intent:answer.dataset.intent, text:answer.children.map(p => p.textContent).join(" "),
      links:byId("ask-citations").children};
  }
  return {ask, inspect, cursor:() => index, byId};
}

test("time, new gap and signed change are distinct, citations select the referenced sample", () => {
  const {ask, cursor} = review();
  const first = ask("When was the first failing sample?");
  assert.match(first.text, /1020 ms.*0\.00833487 U, up 0\.00050045 U from 0\.00783442 U/);
  assert.match(first.text, /Budget PASS.*No worse FAIL/);
  const worst = ask("And the worst one?");
  assert.match(worst.text, /1040 ms.*0\.01528900 U, up 0\.01523804 U/);
  assert.equal(cursor(), 0);
  for (const link of worst.links) assert.equal(link.dataset.ms,1040);
  worst.links.find(link => link.dataset.cite === "sample").listeners.click();
  assert.equal(cursor(), 2);
  const lower = review({budget:700000}).ask("When did the first check fail?");
  assert.match(lower.text, /down 0\.00050000 U.*Budget FAIL by 0\.00100000 U.*No worse PASS/);
});

test("follow-ups respect explicit time, last cited point, current graph and mode change", () => {
  const {ask, inspect, byId} = review();
  ask("Find the worst failure");
  assert.match(ask("Which workers produced that reading?").text, /1040 ms.*PID 102, line 302/);
  assert.match(ask("And at 1.02 seconds?").text, /1020 ms.*PID 101/);
  inspect(2);
  assert.match(ask("Why did that fail?").text, /1040 ms/);
  byId("ask-api").listeners.click();
  assert.equal(ask("Why?").intent, "unsupported");
});

test("no interpolation, invented failures or unsupported follow-ups", () => {
  const {ask} = review({control:true});
  const all = ask("Where is the largest regression?");
  assert.match(all.text, /All 6 sample assertions passed/);
  assert.equal(all.links[0].dataset.cite, "summary");
  ask("Explain this sample");
  const missing = ask("How about 1021 ms?");
  assert.match(missing.text, /no recorded readout at 1021 ms.*20 ms intervals/);
  assert.equal(missing.links.length, 0);
  assert.equal(ask("Why?").intent,"unsupported");
  assert.match(ask("Explain the sample at 1000 ms and 1020 ms").text, /one recorded time/);
});

test("limitations and definitions ground the interpretation in the recorded data", () => {
  const {ask} = review();
  const scope = ask("What are the limitations of this simulation?");
  assert.match(scope.text, /recorded QNX.*no live target or patient feed.*without measurements for individual brain regions/);
  assert.deepEqual(scope.links.map(l => l.dataset.cite), ["source","summary"]);
  assert.match(ask("How much faster is this on QNX than on Linux?").text, /no Linux timing/);
  assert.match(ask("What does the delta mean?").text, /new gap minus the previous gap/);
});
