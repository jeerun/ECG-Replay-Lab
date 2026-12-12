import {requireEvidence} from "./native-pair.js";
import {selectFrameBudget} from "./frame-budget-data.js";
import {schedulePaintUs} from "./paint-queue-data.js";

const targetSlot = 30;
const readOf = job => ({slot:job.slot, sourceMs:job.sourceMs, readNs:job.receiveNs, order:job.order});

// Use service boundaries from the production replay. At one nanosecond publish first,
// promote the existing waiter next, then consume same-time receipts in their recorded order.
function replayLane(run, cell, policy) {
  const {jobs, completed} = schedulePaintUs(run, cell.costUs, policy);
  const targetIndex = jobs.findIndex(job => job.slot === targetSlot);
  requireEvidence(targetIndex >= 0, "This receiver has no receipt for slot 30.");
  const tag = jobs[targetIndex], next = jobs[targetIndex + 1];
  requireEvidence(cell.finishNs === tag.finishNs && cell.replacedNs === tag.replacedNs && cell.bySlot === tag.bySlot,
    "The tagged job differs from its frame-budget row.");

  const actions = jobs.map(job => ({ns:job.receiveNs, phase:2, job}));
  for (const job of completed) {
    actions.push({ns:job.finishNs, phase:0, job});
    if (job.startNs !== job.receiveNs) actions.push({ns:job.startNs, phase:1, job});
  }
  actions.sort((a,b) => a.ns-b.ns || a.phase-b.phase || a.job.order-b.job.order);
  let active = null, held = null, atTag, atNext = null, promotionNs;
  const waiting = [], changes = [];
  const snapshot = () => ({activeSlot:active?.slot ?? null, pendingSlots:waiting.map(job=>job.slot), heldSlot:held?.slot ?? null});
  for (const {ns,phase,job} of actions) {
    if (phase === 0) {
      requireEvidence(active === job, "Presentation differs from the in-service job.");
      held = job;
      active = null;
    } else if (phase === 1) {
      requireEvidence(waiting.shift() === job && !active, "Promotion differs from the order of waiting jobs.");
      active = job;
    } else {
      const watched = job === tag || job === next;
      const before = watched ? snapshot() : null;
      if (job === tag) {
        // Without a newer arrival latest starts as soon as the active job finishes.
        // FIFO starts after all older waiters as well and subsequent reads cannot evict it.
        promotionNs = policy === "fifo" ? tag.startNs : active?.finishNs ?? ns;
      }
      if (!active) {
        requireEvidence(job.startNs === ns, "An idle renderer did not start the arriving job.");
        active = job;
      } else {
        if (policy === "latest" && waiting.length) {
          const displaced = waiting.pop();
          requireEvidence(displaced.replacedNs === ns && displaced.bySlot === job.slot, "Replacement differs from its recorded successor.");
        }
        waiting.push(job);
      }
      if (watched) {
        const boundary = {before, after:snapshot()};
        if (job === tag) atTag = boundary;
        else atNext = boundary;
      }
    }
    const state = snapshot();
    if (changes.at(-1)?.ns === ns) changes.at(-1).state = state;
    else changes.push({ns,state});
  }
  const lane = {costUs:cell.costUs, status:cell.status, startNs:tag.startNs, finishNs:tag.finishNs,
    replacedNs:tag.replacedNs, bySlot:tag.bySlot, promotionNs,
    marginNs:next ? next.receiveNs-promotionNs : null, atTag, atNext,
    presented:cell.presented, replaced:cell.replaced};
  return {lane, jobs, completed, tag, next, at:ns=>changes.findLast(change=>change.ns<=ns).state};
}

// GuestAudit is the result of verifyFrameBudgetTarget for this sweep. Additional per-job
// QNX IPC evidence can be verified separately without changing the portable report.
export function inspectQueueMicroscope(sweep, {runId, beat, policy, lowerUs, upperUs}, guestAudit) {
  const {clock,endNs} = sweep;
  requireEvidence(guestAudit && guestAudit.clockSha256 === clock.stdoutSha256 && guestAudit.cells === 640 &&
    /^[a-f0-9]{64}$/.test(guestAudit.stdoutSha256), "Verify the matching guest frame-budget audit before opening its queue.");
  requireEvidence(upperUs === lowerUs || upperUs === lowerUs+250, "Choose one sampled paint cost or two adjacent paint costs.");
  const selection = selectFrameBudget(sweep, {runId, beat, policy, minUs:lowerUs, maxUs:upperUs});
  const run = clock.runs.find(item=>item.id===runId);
  const lower = replayLane(run, selection.cells[0], policy);
  const upper = upperUs === lowerUs ? lower : replayLane(run, selection.cells[1], policy);
  const {tag,next} = lower;
  const instants = new Map();
  function mark(ns, side, kind, slot) {
    if (ns === null) return;
    if (!instants.has(ns)) instants.set(ns, []);
    instants.get(ns).push({side,kind,slot});
  }
  mark(tag.receiveNs, "both", "read", tag.slot);
  if (next) mark(next.receiveNs, "both", "read", next.slot);
  for (const [side,{lane}] of (lower === upper ? [["both",lower]] : [["lower",lower],["upper",upper]])) {
    mark(lane.startNs, side, "start", tag.slot);
    mark(lane.finishNs, side, "present", tag.slot);
    mark(lane.replacedNs, side, "replace", tag.slot);
    if (lane.startNs === null) mark(lane.promotionNs, side, "promotion", tag.slot);
  }
  // A grouped ledger still shows the causal order at ties. A direct start follows
  // the tag's own read; an earlier pending tag wins service before a simultaneous read.
  function phase(mark, ns) {
    if (mark.kind === "present") return 0;
    if (mark.kind === "promotion" || (mark.kind === "start" && ns !== tag.receiveNs)) return 1;
    if (mark.kind === "read") return mark.slot === tag.slot ? 2 : 4;
    return mark.kind === "start" ? 3 : 5;
  }
  const events = [...instants].sort(([a],[b])=>a-b).map(([ns,marks])=>({
    ns,marks:marks.sort((a,b)=>phase(a,ns)-phase(b,ns)),lower:lower.at(ns),upper:upper.at(ns)
  }));
  const windowStartNs = events[0].ns, windowEndNs = events.at(-1).ns;
  const receipts = lower.jobs.filter(job=>job.receiveNs>=windowStartNs && job.receiveNs<=windowEndNs).map(readOf);
  function reportLane({lane,completed}) {
    const intervals = completed.filter(job=>job.startNs<=windowEndNs && job.finishNs>=windowStartNs)
      .map(({slot,startNs,finishNs})=>({slot,startNs,finishNs}));
    return {...lane,intervals};
  }
  return {schema:"ecg-queue-microscope/v1", runId, beat, policy, lowerUs, upperUs,
    beatEndNs:endNs, runPid:run.pid, clockSha256:clock.stdoutSha256, auditSha256:guestAudit.stdoutSha256,
    cardiacSha256:clock.cardiacSha256, tag:readOf(tag), next:next ? readOf(next) : null,
    gapTimes:selection.gapTimes, windowStartNs, windowEndNs, receipts,
    lower:reportLane(lower), upper:reportLane(upper), events};
}
