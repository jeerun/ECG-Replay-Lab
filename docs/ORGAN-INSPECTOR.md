# From a wrong lung to a QNX message

[Run the nine-second case](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&walk=1) or [pause on the rejected reply](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&fault=1). These are synthetic inputs for testing display software. The host replays recorded QNX activity. The anatomy, motion and flow shading are illustrative and have no clinical calibration.

## Start with the case guide

[Open the paused guide](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&guide=1). Start with **Wrong reply**, then select **Retry**. The two bars compare the model’s volume change at frame 300. Select either bar to put that reply on the 3D model. The time under **What QNX did** is the kernel interval for the selected message.

**Pause** and **Continue** control the nine-second replay. The left and right arrow keys move between the three steps. **Full trace** opens the technical view on the same frame. Choose **Case guide** to return.

## Follow the request

1. Select **Step through C → Endpoint**. In this capture, channel 1 exists in two different processes. Compare **Rejected** and **Retry**. The connection ID and server PID both change.
2. Select **Receive** and open the trace line below the C excerpt. The receive ID and destination PID join the send to the receive. **Check** shows the condition the application used. The C lines are related call sites. Only the kernel events carry trace offsets.
3. Close the dialog and switch **Sequence only** to **Check & retry**. The host shows what the weaker policy would have displayed and what the recorded application actually accepted. **Base detail** intersects the same three fitted right lung lobes for both replies.
4. In **Overview**, select a surface or its label to inspect a different worker. Open the small cycle plot to scrub delivered samples and export their provenance. Use **Signal monitor** for the publisher exit and standby comparison.

### What ran where

The [C program](../native/motion.c) ran on a one-CPU QNX 8.0.0 x86pc guest. It launched four worker processes. Each created its own channel. A router used [ConnectServerInfo](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/c/connectserverinfo.html) and [MsgSend](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgsend.html). A worker read the frame with [MsgReceive](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgreceive.html) and returned its own identity and fixed-point motion controls with [MsgReply](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgreply.html).

The test deliberately sends one right lung request over the left connection at frame 300. QNX delivers to the selected connection. The application compares the requested role, connection, server identity and echoed fields with the registry before accepting a pose. A single retry brings the count to **420 × 4 + 1 = 1,681** transactions.

| Frame 300 in the bundled capture | First reply | Retry |
| --- | ---: | ---: |
| Router PID | 933913 | 933913 |
| Worker PID / channel | 938012 / 1 | 938013 / 1 |
| Connection ID | 1073741827 | 1073741828 |
| Volume change | 213.34 mL | 340.16 mL |
| Application round trip | 1.976 µs | 2.906 µs |
| Kernel send to reply | 0.927 µs | 1.726 µs |
| Application line | 1211 | 1212 |
| Traceprinter lines | 16556–16560 | 16564–16568 |
| Recorded decision | Reject | Accept |

The application interval includes the time around the syscall. The kernel span uses the difference between the send and reply trace cycles divided by the recorded clock frequency. A RUNNING marker records a transition. It does not measure uninterrupted CPU service.

The [host verifier](../web/motion-data.js) rebuilds the input table and controls, validates the source and receipt digests, and checks the process identities, decisions, message order, waits, receives and replies. [The capture](../evidence/qnx-motion.json) contains an allowlisted excerpt, original trace line numbers and hashes for the trace and its decoded listing. The full system trace stays out of the distribution. A valid local import establishes internal consistency only.

## Run the checks

Use Node.js 22 or later from the checkout. Output paths must be new. The first command intentionally exits 1. Run each line separately.

```sh
node tools/check_motion.mjs --policy sequence --junit fault.xml --sarif fault.sarif
node tools/check_motion.mjs --policy route --json route.json --csv ipc.csv --trace motion.trace.json
```

Exit 0 means the selected policy passes. Exit 1 means a valid recording failed the check. Exit 2 means an argument, input or output was invalid. The [SARIF](https://docs.oasis-open.org/sarif/sarif/v2.1.0/os/sarif-v2.1.0-os.html) result points at the frame-only comparison and includes a code flow for the test fault. The passing policy produces no finding. The Perfetto-compatible export uses kernel cycles and retains both replies.

To make a portable failure, build the offline template first. Open the resulting HTML directly. The second command exits 1 after saving the report.

```sh
python tools/build_organ_offline.py
node tools/check_motion.mjs --policy sequence --html Wrong-worker.html
```

**Verify & export** uses the same reporting functions. Select **Open a local motion capture** to check a fresh batch in the browser. A saved report pins that recording and the chosen policy. Local imports disable sharing a public link to the private batch.

## Compare what reached the screen

[Open Valve check](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&compare=1&camera=valve&test=valve). The [display experiment](CONTINUITY.md) and the motion batch are independent recordings. The host matches verified inputs and frame indices. It never subtracts timestamps across the two runs. The 50 Hz model clock is independent of batch execution speed.

The host splits the handoff window at each display receipt and holds the most recently delivered frame on each path. It compares the synthetic aortic open state throughout each half-open interval. The diagram projects 126 free-edge points and the corresponding hinge points from the same three leaflet surfaces used in 3D. The percentage compares the enclosed areas in the plane of the ring.

In recording A the pulse path shows frames 265–276 while polling holds 252. The displayed valve states differ during 12 of 49 intervals, totaling **239,943,952 ns**. At 5,361,273,782 ns after the run epoch the displays show frame 268 (398.94 mL/s, 42.34% projected opening) and 252 (0 mL/s, closed). Timing is computed from receipt intervals before rounding. In the late-exit control neither path displays an opening during the handoff.

```sh
node tools/check_valve_delivery.mjs --budget-us 239943 --junit below.xml
node tools/check_valve_delivery.mjs --budget-us 239944 --csv intervals.csv --json valve.json
node tools/check_valve_delivery.mjs --case late --budget-us 0
```

The expected exit codes are 1, 0 and 0. Select a chart interval and choose **Compare in 3D** to position both displays at the same QNX time. The arrows on the replay transport step through actual receipts.

## Collect another batch

Use a configured QNX SDP 8 host with `qcc`, `traceprinter`, Node.js and SSH access to a dedicated, idle, one-CPU QNX 8.0.0 x86pc test VM with an instrumented kernel. The collector starts system-wide tracing. Use an isolated guest where you can run `tracelogger` and no other trace session is active. Replace `ISOLATED_VM` with your own SSH alias. Optionally pass `--ssh-config`.

```sh
python tools/capture_motion.py --qnx-ssh ISOLATED_VM --out motion.json
node tools/check_motion.mjs --input motion.json --policy route
node tools/check_valve_delivery.mjs --motion motion.json --recording A --budget-us 239944
```

The [collector](../tools/capture_motion.py) builds the probe, recreates its fixed inputs, filters the trace and verifies the new batch before writing. PIDs, connection IDs and timings can change across runs.

## Debug Copilot

Ask **What failed at frame 300?** or **Did polling miss a valve opening?** Local AI is a small on-device text classifier. It selects predefined evidence queries and abstains when the match is weak. The optional [hosted modes](../cloudflare/README.md#debug-copilot-in-the-organ-inspector) use a constrained topic selector. In every mode the host computes values from the loaded recordings and opens the associated lines. An unrelated or clinical question cannot trigger an action on the target.
