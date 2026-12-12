import {requireEvidence} from "./native-pair.js";
import {traceUs} from "./receiver-clock-data.js";

// The probe can run on a different boot from the pulse capture. Use a time origin
// from this transaction only and keep simulated job times out of the trace clock.
export function queueIpcTrace(report, proof, verified) {
  const costs = [...new Set([report.lowerUs, report.upperUs])];
  requireEvidence(verified && proof && verified.stdoutSha256 === proof.stdout_sha256 &&
    report.clockSha256 === proof.clock_sha256 && verified.clockSha256 === report.clockSha256 &&
    proof.run === report.runId && proof.policy === report.policy &&
    proof.lower_us === report.lowerUs && proof.upper_us === report.upperUs &&
    verified.callerPid === proof.caller_pid && verified.workerPid === proof.worker_pid &&
    verified.calls.length === costs.length && verified.calls.every((call, i) => call.costUs === costs[i]),
    "Choose a verified native IPC receipt for this clock and paint-cost pair.");

  const {callerPid, workerPid, calls} = verified;
  const origin = BigInt(calls[0].sentNs);
  const traceEvents = [
    {ph:"M", name:"process_name", pid:callerPid, tid:1, args:{name:"QNX queue probe · coordinator"}},
    {ph:"M", name:"process_name", pid:workerPid, tid:1, args:{name:"QNX queue probe · replay worker"}}
  ];
  function span(pid, name, start, end, args) {
    traceEvents.push({ph:"X", cat:"qnx.queue.ipc", name, pid, tid:1, ts:traceUs(start-origin),
      dur:traceUs(end-start), args});
  }
  function stamp(pid, name, ns, costUs) {
    traceEvents.push({ph:"i", s:"t", cat:"qnx.queue.stamp", name, pid, tid:1,
      ts:traceUs(ns-origin), args:{monotonic_ns:String(ns), paint_cost_us:costUs}});
  }
  for (const call of calls) {
    const sent = BigInt(call.sentNs), received = BigInt(call.receivedNs);
    const replying = BigInt(call.repliedNs), returned = BigInt(call.returnedNs);
    const lane = call.costUs === report.lowerUs ? report.lower : report.upper;
    span(callerPid, "MsgSend round trip", sent, returned, {
      paint_cost_us:call.costUs, worker_pid:workerPid, send_to_receive_ns:String(received-sent),
      worker_interval_ns:String(replying-received), reply_to_return_ns:String(returned-replying)
    });
    span(workerPid, "Replay 64 recorded reads", received, replying, {
      paint_cost_us:call.costUs, caller_pid:callerPid, modeled_tag_start_ns:lane.startNs,
      modeled_tag_replaced_ns:lane.replacedNs, modeled_tag_present_ns:lane.finishNs
    });
    stamp(callerPid, "Before MsgSend", sent, call.costUs);
    stamp(workerPid, "After MsgReceive", received, call.costUs);
    stamp(workerPid, "Before MsgReply", replying, call.costUs);
    stamp(callerPid, "After MsgSend returns", returned, call.costUs);
  }
  return {displayTimeUnit:"ns", traceEvents, otherData:{
    source:"ECG Replay Lab · Queue microscope", time_origin:"First coordinator send", origin_ns:String(origin),
    guest_system:proof.guest_system, queue_probe_stdout_sha256:verified.stdoutSha256,
    guest_elf_sha256:proof.guest_elf_sha256, receiver_stdout_sha256:report.clockSha256,
    run:report.runId, policy:report.policy
  }};
}
