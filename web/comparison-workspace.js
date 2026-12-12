import {compareReplays,comparisonCsv} from "./replay-comparison.js";
import {createComparisonView} from "./comparison-view.js";
import {createPairedBrain} from "./paired-brain.js";

const units=100_000_000;
const peer=preset=>preset==="symmetric"?"obstructed":"symmetric";

// Both panels use the retained pools printed by their own QNX worker.
// The browser checks the complete stdout against its receipt before storing it.
function nativeRows(lines) {
  return lines.map(line=>{
    const [time_ms,left_u,right_u,arterial_u,brain_u]=line.split(" ",5).map(Number);
    return {time_ms,left_u,right_u,arterial_u,brain_u};
  });
}

export function createPairedReplay(host,{model,baselineTicks,sampleMs,lookup,normalize,download,live,onPreview,onPlay,onExample,onRun,sectionOptions,
    createGateInspector,gateInitiallyOpen,onGatePreview,onGateClose,onJunit,onSaveGateCase,onOpenGateCase,onSaveBundle,onSaveJob,onAskJob,repeatActions}) {
  const section=document.createElement("section");
  section.id="paired-replay";
  section.tabIndex=-1;
  section.setAttribute("aria-label","Paired anatomical replay");
  host.querySelector("#tolerance-sweep").after(section);
  const parsed=new WeakMap();
  let cached, latest, inViewport=false;
  function transcript(entry,preset) {
    const item=entry ? entry.proof.cases.find(c=>c.preset===preset) : model.cases.get(preset);
    if (!parsed.has(item)) {
      // Verified WINDOW1 has six header lines; the original TRANSIT1 baseline has five.
      const headerCount=entry ? 6 : 5;
      const lines=item.stdout.slice(0,-1).split("\n").slice(headerCount);
      parsed.set(item,{baseline:!entry,pid:item.receipt.worker_pid,firstLine:headerCount+1,
        lines,samples:entry ? nativeRows(lines) : item.samples});
    }
    return parsed.get(item);
  }
  function data(s,step) {
    if (!step) return null;
    const entry=window=>window.start===window.end ? null : lookup(s.side,window.start,window.end);
    const a=entry(step.previous), b=entry(step.next);
    if (a===undefined || b===undefined) return null;
    if (cached?.a===a && cached.b===b && cached.s===s && cached.radius===step.rowIndex) return cached;
    function gaps(record) {
      const left=record ? record.mutedTicks[s.preset] : baselineTicks.get(s.preset);
      const right=record ? record.mutedTicks[peer(s.preset)] : baselineTicks.get(peer(s.preset));
      return Float64Array.from(left,(v,i)=>v-right[i]);
    }
    const comparison=compareReplays(gaps(a),gaps(b),{target:s.index,marginSamples:step.rowIndex,
      sampleMs,budgetTicks:Math.round(s.budget*units)});
    const meta={side:s.side,preset:s.preset,previousStartMs:step.previous.start*sampleMs,
      previousEndMs:step.previous.end*sampleMs,nextStartMs:step.next.start*sampleMs,nextEndMs:step.next.end*sampleMs};
    const previous=transcript(a,s.preset), next=transcript(b,s.preset);
    const sources=[
      ["previous",s.preset,previous],["previous",peer(s.preset),transcript(a,peer(s.preset))],
      ["next",s.preset,next],["next",peer(s.preset),transcript(b,peer(s.preset))]
    ];
    const sourcesAt=index=>sources.map(([input,preset,source])=>({input,preset,baseline:source.baseline,
      pid:source.pid,line:source.firstLine+index,raw:source.lines[index]}));
    cached={s,a,b,radius:step.rowIndex,comparison,meta,sourcesAt,previousRows:previous.samples,nextRows:next.samples};
    return cached;
  }
  function exportCsv() {
    if (!latest?.comparison || latest.busy) return;
    const name="qnx-paired-replay-"+cached.s.side+"-"+cached.s.index*sampleMs+"ms-pm"+cached.radius*sampleMs+"ms.csv";
    download(name,"text/csv;charset=utf-8",comparisonCsv(cached.comparison,cached.meta));
  }
  const view=createComparisonView(section,{onPreview,onPlay,createGateInspector,gateInitiallyOpen,onGatePreview,onGateClose,
    onJunit,onSaveGateCase,onOpenGateCase,onSaveBundle,onSaveJob,onAskJob,repeatActions,onCsv:exportCsv,onExample,onRun:()=>{
    if (latest?.step) onRun(latest.step.rowIndex);
  }});
  const brain=createPairedBrain(section,sectionOptions);
  function draw() {
    if (!latest) return;
    view.render(latest);
    if (!latest.active || !latest.comparison) brain.update(null);
    else if (!inViewport) brain.suspend();
    else brain.update({previous:normalize(latest.previousRow).brain,next:normalize(latest.nextRow).brain});
  }
  const observer=new IntersectionObserver(entries=>{
    inViewport=entries[0].isIntersecting;
    draw();
  },{rootMargin:"100px"});
  observer.observe(section);
  return {
    render(selection,step,previewIndex,playing,busy) {
      const result=data(selection,step);
      const changed=latest?.comparison!==result?.comparison || latest?.busy!==busy || latest?.playing!==playing ||
        latest?.step?.rowIndex!==step?.rowIndex || latest?.step?.previousKind!==step?.previousKind || latest?.step?.nextKind!==step?.nextKind;
      latest={comparison:result?.comparison ?? null,step,previewIndex,playing,busy,active:true,live,
        canOpenExample:true,exampleAvailable:true,canRun:Boolean(step)&&live,normalize,side:selection.side,preset:selection.preset,sampleMs,
        sourcesAt:result?.sourcesAt,previousRow:result?.previousRows[previewIndex],nextRow:result?.nextRows[previewIndex]};
      if (inViewport || changed) draw();
    },
    openInspector:view.openInspector,
    showBundle(result) {
      view.render(latest);
      view.showBundle(result);
    },
    showRepeat(report,label,reveal) {
      view.render(latest);
      view.showRepeat(report,label,reveal);
    },
    startRepeatExample:()=>view.startRepeatExample(),
    bundleError:view.bundleError,
    leave(){ if (latest) latest.active=false; brain.update(null); }
  };
}
