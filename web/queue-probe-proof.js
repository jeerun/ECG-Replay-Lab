import {requireEvidence, sameKeys} from "./native-pair.js";
import {FRAME_COSTS_US} from "./frame-budget-data.js";
import {schedulePaintUs} from "./paint-queue-data.js";

const elfSha = "5cd083e01df859c1c2c7b4ead6a777ebfc3feb191f19934d442b333ce4750f94";
const sourceSha = "37a4cf4b459b4ccb1a22182f9ea112f20148375dd5dc0417bfa5fc1863355765";

export const queueProbeIdentity = Object.freeze({elfSha,sourceSha});

function snapshot(jobs, i, order, policy) {
  const {slot,receiveNs} = jobs[i], previous = jobs.slice(0,i);
  const active = previous.find(j => j.startNs !== null && j.startNs <= receiveNs && receiveNs < j.finishNs);
  // Equal timestamps preserve receipt order. A waiter displaced by this or a later
  // read at the same tick is still pending immediately before this read.
  const pending = previous.filter(j => (j.startNs !== null && j.startNs > receiveNs) ||
    (j.replacedNs !== null && (j.replacedNs > receiveNs ||
    (j.replacedNs === receiveNs && order.get(j.bySlot) >= i)))).map(j => j.slot);
  const after = active ? (policy === "latest" ? [slot] : [...pending,slot]) : [];
  return ["S",slot,active?.slot ?? -1,pending.join(",") || "-",active?.slot ?? slot,after.join(",") || "-"].join(" ");
}

export function queueProbeRows(run,costUs,policy) {
  const {jobs} = schedulePaintUs(run,costUs,policy);
  const i = jobs.findIndex(j => j.slot === 30), order = new Map(jobs.map((j,k) => [j.slot,k]));
  requireEvidence(i >= 0 && jobs.length === 64, "Missing tagged receipt in the native probe clock.");
  const rows = [snapshot(jobs,i,order,policy)];
  if (i+1 < jobs.length) rows.push(snapshot(jobs,i+1,order,policy));
  for (const j of jobs) rows.push(["J",j.slot,j.startNs ?? -1,j.finishNs ?? -1,j.replacedNs ?? -1,j.bySlot ?? -1].join(" "));
  return rows;
}

export async function verifyQueueProbe(clock, proof, {runId,policy,lowerUs,upperUs}) {
  const shape = {schema:0,guest_system:0,source_sha256:0,guest_elf_sha256:0,clock_sha256:0,run:0,policy:0,
    lower_us:0,upper_us:0,caller_pid:0,worker_pid:0,stdout:0,stdout_sha256:0};
  const run = clock.runs.find(r => r.id === runId);
  requireEvidence(run && ["fifo","latest"].includes(policy) && FRAME_COSTS_US.includes(lowerUs) &&
    FRAME_COSTS_US.includes(upperUs) && (upperUs === lowerUs || upperUs === lowerUs + 250),
    "Choose a recorded run, queue policy and adjacent paint costs for the native probe.");
  requireEvidence(sameKeys(proof,shape) && proof.schema === "ecg-queue-probe-target/v1" &&
    proof.guest_system === clock.guestSystem && proof.clock_sha256 === clock.stdoutSha256 &&
    proof.source_sha256 === sourceSha && proof.guest_elf_sha256 === elfSha &&
    proof.run === runId && proof.policy === policy && proof.lower_us === lowerUs && proof.upper_us === upperUs,
    "The native queue receipt belongs to a different clock, executable or selection.");
  requireEvidence([proof.caller_pid,proof.worker_pid].every(pid => Number.isInteger(pid) && pid > 0 && pid <= 2147483647) &&
    proof.caller_pid !== proof.worker_pid && typeof proof.stdout === "string" && proof.stdout.length <= 65536,
    "Invalid QNX caller, worker or probe transcript.");
  const lines = proof.stdout.split("\n");
  let index = 0, last = 0n, jobCount = 0;
  const match = expected => requireEvidence(lines[index++] === expected,
    "The native probe snapshots or jobs differ from the recorded clock replay.");
  for (const header of ["QUEUEPROBE1","SYSTEM "+clock.guestSystem,"SOURCE "+sourceSha,"ELF "+elfSha,
    "CLOCK "+clock.stdoutSha256,["SELECT",runId,policy,lowerUs,upperUs].join(" "),
    ["IPC",proof.caller_pid,proof.worker_pid].join(" ")]) match(header);
  const calls = [];
  for (const costUs of new Set([lowerUs,upperUs])) {
    const fields = (lines[index++] ?? "").split(" ");
    requireEvidence(fields.length === 6 && fields[0] === "CALL" && fields[1] === String(costUs) &&
      fields.slice(2).every(v => /^[1-9][0-9]{0,19}$/.test(v)), "Invalid native IPC call.");
    const [sent,received,replying,returned] = fields.slice(2).map(BigInt);
    requireEvidence(last <= sent && sent <= received && received <= replying && replying <= returned &&
      returned > sent && returned <= 18446744073709551615n, "Native IPC clocks are out of order.");
    last = returned;
    calls.push({costUs,sentNs:fields[2],receivedNs:fields[3],repliedNs:fields[4],returnedNs:fields[5]});
    for (const row of queueProbeRows(run,costUs,policy)) match(row);
    match("ENDCALL");
    jobCount += run.receipts.length;
  }
  match("END");
  match("");
  requireEvidence(index === lines.length, "The native probe has trailing output.");
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(proof.stdout));
  const digest = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,"0")).join("");
  requireEvidence(digest === proof.stdout_sha256, "The native queue receipt digest differs.");
  return {callerPid:proof.caller_pid,workerPid:proof.worker_pid,calls,jobs:jobCount,stdoutSha256:digest,clockSha256:clock.stdoutSha256};
}
