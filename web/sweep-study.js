import {frontierCsv} from "./origin-window.js";

const units=100_000_000;
const schema="ecg-tracer-change/v1";

// Only a changed search input invalidates the sweep. Moving the anatomy cursor,
// choosing a tolerance or receiving a new proof reuses all 26 decisions.
export function createSweepStudy({search,sampleMs,lookup,baselineTicks,baselinePids}) {
  let cached;
  function profile(s) {
    if (!cached || cached.index!==s.index || cached.side!==s.side || cached.preset!==s.preset || cached.budget!==s.budget) {
      cached={...s,frontier:search.frontier(s.preset,s.side,s.index,s.budget)};
    }
    return cached.frontier;
  }
  function reading(s,window,index) {
    const {start,end}=window;
    const other=s.preset==="symmetric" ? "obstructed" : "symmetric";
    if (start===end) {
      const ticks=baselineTicks.get(s.preset)[index]-baselineTicks.get(other)[index];
      return {value:ticks/units,kind:"baseline",pids:baselinePids,proof:null};
    }
    const entry=lookup(s.side,start,end);
    if (!entry) return {value:null,kind:null,pids:[],proof:null};
    const ticks=entry.mutedTicks[s.preset][index]-entry.mutedTicks[other][index];
    return {value:ticks/units,kind:entry.proofKind,pids:entry.proof.cases.map(c=>c.receipt.worker_pid),proof:entry.proof};
  }
  function state(s) {
    const frontier=profile(s);
    const changes=frontier.transitions;
    const base=changes.findLast(t=>t.rowIndex*sampleMs<=s.marginMs) ?? changes[0];
    if (!base) return {frontier,step:null};
    const a=reading(s,base.previous,base.witnessIndex), b=reading(s,base.next,base.witnessIndex);
    return {frontier,step:{...base,nativePrevious:a.value,nativeNext:b.value,
      previousKind:a.kind,nextKind:b.kind,previousPids:a.pids,nextPids:b.pids}};
  }
  function toDocument(s) {
    const {step}=state(s);
    if (!step) return null;
    const a=reading(s,step.previous,step.witnessIndex), b=reading(s,step.next,step.witnessIndex);
    if (a.value===null || b.value===null) return null;
    return {schema,view:{preset:s.preset,at_ms:s.index*sampleMs,budget_ticks:Math.round(s.budget*units),margin_ms:step.rowIndex*sampleMs},
      side:s.side,previous:a.proof,next:b.proof};
  }
  function restore(doc) {
    const {view,side}=doc;
    const selection={preset:view.preset,side,index:view.at_ms/sampleMs,budget:view.budget_ticks/units,marginMs:view.margin_ms};
    const change=profile(selection).transitions.find(t=>t.rowIndex*sampleMs===view.margin_ms);
    if (!change) throw Error("The saved tolerance has no change between these sampled settings.");
    for (const name of ["previous","next"]) {
      const {start,end}=change[name], proof=doc[name];
      const matches=start===end ? proof===null : proof?.side===side && proof.start_index===start && proof.end_index===end;
      if (!matches) throw Error("The saved QNX comparisons do not match the adjacent optimal inputs.");
    }
    return {selection,index:change.witnessIndex};
  }
  function csv(s) {
    return frontierCsv(profile(s),{sampleMs,target:s.index,side:s.side,preset:s.preset,budgetTicks:Math.round(s.budget*units)},
      (window,i)=>reading(s,window,i).value);
  }
  return {profile,state,toDocument,restore,csv};
}
