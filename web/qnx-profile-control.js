import {analyzeProfile, compactProfileRun, restoreProfileRun} from "./qnx-profile-data.js";

const target = 12;
const storageKey = "ecgReplayLab.timingProfile.v1";

export function bindTimingProfile({archives, currentStep, connected, busy, exclusive, acquire, readExample, inspect}) {
  let profile = null, pending = null, stopping = false, ready = false;
  let generation = 0, message = "";

  function emit(type, detail) {
    document.dispatchEvent(new CustomEvent("circulation:profile-" + type, {detail}));
  }
  function notify() {
    emit("status", {ready, available:ready && connected(), busy:busy(), capturing:pending !== null,
      stopping, count:(pending ?? profile)?.runs.length ?? 0, target, step:currentStep(), message});
  }
  function say(text) { message = text; notify(); }
  function publish(value) {
    const analysis = analyzeProfile(value, archives());
    profile = value;
    emit("update", {profile, analysis});
  }
  function run(operation) {
    if (!ready || busy()) { say("Wait for the current operation to finish."); return; }
    exclusive(operation, error => say(error.message));
  }
  function open(read) {
    run(async () => {
      const token = generation;
      const value = await read();
      if (token !== generation) return;
      publish(value);
      say("Opened " + value.runs.length + " verified runs.");
    });
  }
  document.addEventListener("circulation:profile-open", () => open(readExample));
  document.addEventListener("circulation:profile-import", e => open(() => e.detail));
  document.addEventListener("circulation:profile-start", () => {
    if (!connected()) { say("Connect a QNX guest to collect a new profile."); return; }
    run(async () => {
      const token = generation;
      const step = currentStep();
      pending = {schema:"ecg-qnx-timing-profile/v1", step_pct:step, target_runs:target, runs:[]};
      stopping = false;
      try {
        while (pending.runs.length < target && !stopping) {
          const number = pending.runs.length + 1;
          const study = await acquire(step, arm => {
            if (token !== generation) throw Error("Capture interrupted by navigation.");
            const names = {heart:"cardiac solver", low:"low-compliance cerebral solver", high:"high-compliance cerebral solver"};
            say((stopping ? "Stopping after run " : "Run ") + number + " of " + target + " · " + names[arm]);
          });
          if (token !== generation) return;
          const next = {...pending, runs:[...pending.runs, compactProfileRun(study)]};
          publish(next);
          pending = next;
          notify();
        }
        say("Saved " + pending.runs.length + " complete runs" + (stopping ? " · stopped after the current run." : "."));
      } catch (error) {
        if (token === generation) throw Error("Capture stopped. " + pending.runs.length + " complete runs in this batch. " + error.message);
      } finally {
        pending = null;
        stopping = false;
        notify();
      }
    });
  });
  document.addEventListener("circulation:profile-stop", () => {
    if (!pending) return;
    stopping = true;
    say("Stopping after the current three requests finish.");
  });
  document.addEventListener("circulation:profile-inspect", e => {
    run(() => {
      const {run, arm} = e.detail;
      if (!profile || !["heart","low","high"].includes(arm)) throw Error("Choose a recorded call.");
      const study = restoreProfileRun(profile, run, archives());
      if (arm !== "heart") study.position = {...study.position, compliance_milli:study[arm].compliance_milli};
      inspect(study, run, arm);
      say("Opened run " + run + " in QNX IPC timing.");
    });
  });
  window.addEventListener("pagehide", () => {
    generation++;
    if (pending) { stopping = true; message = "Capture ended when you left the workstation."; }
    try {
      if (profile) sessionStorage.setItem(storageKey, JSON.stringify(profile));
      else sessionStorage.removeItem(storageKey);
    } catch { /* The current profile remains downloadable when storage is unavailable. */ }
  });
  function initialize() {
    ready = true;
    let memo;
    try { memo = sessionStorage.getItem(storageKey); } catch { /* Run without tab storage. */ }
    if (memo) {
      try {
        publish(JSON.parse(memo));
        say("Restored " + profile.runs.length + " verified runs from this tab.");
      } catch {
        try { sessionStorage.removeItem(storageKey); } catch { /* Storage can be disabled. */ }
        say("The previous profile could not be reopened. Open a recording or collect a new batch.");
      }
      return;
    }
    notify();
    if (location.hash === "#qnx-profile") open(readExample);
  }
  return {notify, initialize};
}
