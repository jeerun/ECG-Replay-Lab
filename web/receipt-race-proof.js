import {requireEvidence, sameKeys} from "./native-pair.js";
import {queueProbeIdentity, queueProbeRows} from "./queue-probe-proof.js";

async function sha256(text) {
  const hash = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,"0")).join("");
}

// The verified timer clock supplies the measured bytes. The race report supplies
// the selected model settings. Each trial records exactly what the worker read.
export async function verifyReceiptRace(clock, proof, report) {
  const shape = {schema:0,guest_system:0,source_sha256:0,guest_elf_sha256:0,clock_sha256:0,
    run:0,policy:0,cost_us:0,at_ns:0,stdout:0,stdout_sha256:0};
  requireEvidence(report.challenger && report.bounds && Number.isSafeInteger(report.atNs) &&
    report.atNs >= report.bounds.minNs && report.atNs <= report.bounds.maxNs &&
    sameKeys(proof,shape) && proof.schema === "ecg-receipt-race-target/v1" &&
    proof.guest_system === clock.guestSystem && proof.source_sha256 === queueProbeIdentity.sourceSha &&
    proof.guest_elf_sha256 === queueProbeIdentity.elfSha && proof.clock_sha256 === clock.stdoutSha256 &&
    report.clockSha256 === clock.stdoutSha256 && proof.run === report.runId && proof.policy === report.policy &&
    proof.cost_us === report.costUs && proof.at_ns === report.atNs,
    "Choose a native receipt for this clock, worker, run and selected race time.");
  requireEvidence(typeof proof.stdout === "string" && proof.stdout.length <= 96*1024,
    "Invalid native receipt-race transcript.");
  const run = clock.runs.find(entry=>entry.id===report.runId);
  const tagIndex = run?.receipts.findIndex(row=>row.slot===30);
  const next = run?.receipts[tagIndex+1];
  requireEvidence(tagIndex >= 0 && next && next.slot === report.challenger.slot &&
    BigInt(next.receiveNs)-BigInt(run.originNs)===BigInt(report.challenger.readNs),
    "The selected challenger differs from the next measured read.");

  const times = new Set([report.challenger.readNs,report.atNs]);
  for (const time of [report.promotionNs-1,report.promotionNs,report.promotionNs+1]) {
    if (time>=report.bounds.minNs && time<=report.bounds.maxNs) times.add(time);
  }
  const lines = proof.stdout.split("\n");
  let index = 0;
  const match = row => requireEvidence(lines[index++]===row,
    "The native trial input, queue state or job result differs from this race.");
  for (const line of ["RECEIPTRACE1","SYSTEM "+clock.guestSystem,"SOURCE "+queueProbeIdentity.sourceSha,
    "ELF "+queueProbeIdentity.elfSha,"CLOCK "+clock.stdoutSha256,
    ["SELECT",report.runId,report.policy,report.costUs,report.atNs].join(" ")]) match(line);

  const calls = [];
  let lastReturn = 0n;
  for (const atNs of [...times].sort((a,b)=>a-b)) {
    const receipts = run.receipts.slice();
    receipts[tagIndex+1] = {...next,receiveNs:String(BigInt(run.originNs)+BigInt(atNs))};
    const input = run.originNs+"\n"+receipts.map(r=>r.slot+" "+r.receiveNs+"\n").join("");
    const inputSha256 = await sha256(input);
    match("TRIAL "+atNs+" "+inputSha256);
    const ipc = /^IPC ([1-9]\d{0,9}) ([1-9]\d{0,9})$/.exec(lines[index++]);
    requireEvidence(ipc && ipc[1]!==ipc[2] && Number(ipc[1])<=2147483647 && Number(ipc[2])<=2147483647,
      "Expected two separate QNX processes.");
    const fields = (lines[index++]??"").split(" ");
    requireEvidence(fields.length===6 && fields[0]==="CALL" && fields[1]===String(report.costUs) &&
      fields.slice(2).every(value=>/^[1-9]\d{0,19}$/.test(value)), "Missing QNX transaction timestamps.");
    const [sent,received,replying,returned] = fields.slice(2).map(BigInt);
    requireEvidence(lastReturn<=sent && sent<=received && received<=replying && replying<=returned &&
      returned>sent && returned<(1n<<64n), "QNX receipt-race timestamps are out of order.");
    lastReturn=returned;
    for (const row of queueProbeRows({...run,receipts},report.costUs,report.policy)) match(row);
    match("ENDCALL");
    match("END");
    calls.push({atNs,inputSha256,callerPid:Number(ipc[1]),workerPid:Number(ipc[2]),
      sentNs:fields[2],receivedNs:fields[3],repliedNs:fields[4],returnedNs:fields[5]});
  }
  match("ENDRACE");
  match("");
  requireEvidence(index===lines.length && await sha256(proof.stdout)===proof.stdout_sha256,
    "The native receipt-race transcript has extra data or a different fingerprint.");
  return {clockSha256:clock.stdoutSha256,stdoutSha256:proof.stdout_sha256,calls,jobs:calls.length*run.receipts.length};
}
