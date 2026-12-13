# ECG Replay Lab · QNX display watchdog

A display can freeze and its watchdog can stay silent. Can the code that handles a request also check its timer in time?

[Follow one packet](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=watchdog) · [Open the counterexample](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=watchdog&vm=C&deadline=36&lane=separate&run=9&hold=25&panel=proof) · [Editor download](https://ecg-replay-judges.ember-hosted-preview.workers.dev/downloads/watchdog.zip)

## Follow the signal in 35 seconds

[Play the guided run](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=watchdog&guide=1). Use the arrows to move between six chapters. The camera follows the simulated link. On the guest clock the replay pauses briefly on the exact pulse check, including one that occurs only a few microseconds before close. The host verdict always uses the recorded nanoseconds.

While the full surfaces load, a rotating preview draws 304,048 points from eight tissue layers. The WebGL and software paths use the same 3 mm slices. The moving light and organ motion are illustrative. Only guest recordings feed watchdog results. On wide screens, the entry graphs show all 64 receive-to-close times for each recording on one linear scale. Each column and peak comes from the verified capture. To regenerate the scan, run `python tools/prepare_signal_scan.py` using the included [heart](../web/HEART-CREDITS.txt), [lung](../web/LUNG-CREDITS.txt), [brain and body](../web/BRAIN-CREDITS.txt) models.

The hosted build delta-encodes the five static meshes with `tools/pack_surfaces.py`. It checks SHA-256 before decompression and again against the original asset after decoding. A failed compact download falls back to the verified original. The portable and desktop apps read original assets directly.

## Reproduce a stale pulse

[Debug a false alert](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=watchdog&panel=race&tour=race) walks through the case on the actual replay controls. **Inside** reveals the bones, muscles and vessels below the virtual display. Switch to **Wrist** for the outer surface or **Body** to locate the device. The close-up uses the [same coordinate frame](../web/BRAIN-CREDITS.txt) for the hand and interior structures. The display shows a simulated packet ID. No wrist measurements were taken.

Use the highlighted button or **Show me**. **Back** revisits a step. **Exit** restores the previous case and breakpoints. **Finish** keeps the fixed check open in **Debug C**. For a disconnected walkthrough, open the [portable lab](https://ecg-replay-judges.ember-hosted-preview.workers.dev/downloads/organ-replay.html) from disk and select **Tour** next to **Signal integrity**. At the end choose **Try Debug C**. Neither route requires a running guest, a login or an API key.

[Watch the 20-second fix](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=watchdog&panel=race&demo=1) or [start at the failing check](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=watchdog&panel=race&order=16&step=4&guard=pending). Both requests ask for the same synthetic packet, 280. If the observer sees only a pending flag, the first pulse can wrongly trigger a warning for the second request. The two tickets distinguish the requests even though their replies carry the same value.

1. In **Pulse race**, order 16 stops at step 4. The observer holds pulse 41. The handler has already closed 41 and opened 42. The pending flag is true.
2. Choose **Pass in 1 swap**. Order 19 checks pulse 41 just before 42 opens. Every intermediate order in a suggested path is legal. The search tries adjacent swaps breadth first.
3. Select order 16 again. Choose **Apply fix**. At the same step the old pulse stays quiet. Move forward twice to see the valid warning from pulse 42.
4. Use **Evidence** to check the selected program, exit code, raw rows and SHA-256 values. **Save C test** exports the standalone source for the current order and condition. Change `should_warn` locally, compile and run it with `--all`. **Load run** reads the resulting text without executing any code.

| Alert condition | Orders passed | Extra alerts | Required alerts kept |
| --- | ---: | ---: | ---: |
| `pending` | 13 / 22 | 9 | 9 / 9 |
| `pulse == active` | 4 / 22 | 22 | 9 / 9 |
| `pending && pulse == active` | 22 / 22 | 0 | 9 / 9 |
| `1` | 1 / 22 | 35 | 9 / 9 |

**Reproduce this locally.** Use Node.js 22 or later from the project or extracted VS Code workspace. Run the commands individually with fresh output names. The first three checks intentionally exit 1. The compiler should succeed.

```sh
node tools/check_race.mjs --guard pending --order 16 --emit pending.c --expected qnx.txt --diagnostics --junit before.xml
cc -std=c11 -O2 pending.c -o race
./race --all > run.txt
node tools/check_race.mjs --input run.txt --json local.json
node tools/check_race.mjs --guard both --order 16 --emit fixed.c --junit after.xml
cc -std=c11 -O2 fixed.c -o race
./race --all > fixed.txt
node tools/check_race.mjs --input fixed.txt
```

The Node command grades all 22 orders. `--order` selects the detailed output and the default case in exported C. Running `./race` alone grades just that one case. Exit 2 means the input, experiment or output failed. In VS Code, run **Reproduce stale pulse alerts**, **Verify both pulse checks** or **Check active pulse race run**. Each ECG221 diagnostic points to a check in the full recording or the local file. A local run can change only the tested decision at each check and the corresponding failure count. It is always marked unverified. Local text stays out of shared links.

**What ran on QNX.** The display thread sends two synchronous requests. The handler receives each request, opens its state and injects an expiry with [MsgSendPulse](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgsendpulse.html). A separate observer takes each pulse using [MsgReceive](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgreceive.html) and checks the state under a mutex. The handler uses a third channel to order these actions. [MsgReply](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgreply.html) acknowledges display requests and observer commands. The pulses themselves receive no reply. The portable C build reproduces the same decisions with a two-entry queue.

Ticket 41 starts open with its pulse queued. The handler closes 41, opens 42 and closes 42 (`COF`). The observer takes 41, checks it, takes 42 and checks it (`DKNT`). Of 35 merges preserving each sequence, 22 also put open 42 before take 42. A correct alert requires `K` before `C` or `T` before `F` for its respective ticket. This independent position check supplies the expected answer. The counts describe only this two-request model. The animation clock is illustrative. The original timed experiment drains its pulses before retrying, so this test cannot explain request 35 in recording C.

**Evidence.** The build list covers one complete suite and 88 focused exports. For each, the capture tool checks the host output, QNX 8.0 x86-64 output with one and two vCPUs, executable identity and exit code. The three complete suites are stored as text. Focused outputs are reconstructed and verified against individual capture hashes. `--expected` defaults to the one-vCPU capture. Add `--cpu 2` for the other guest. Capture adds the SYSTEM and ELF lines before the program's RACE1 header. Each STEP lists action, active ticket, pending bit, pulse, pending-only check, ticket-only check, combined check, expected bit and tested bit.

With a QNX SDP environment, cross-compile an export using `qcc -Vgcc_ntox86_64 -std=c11 -O2 fixed.c -o race`. Run that executable on a compatible target. To collect new records in the full repository, configure two verified SSH aliases for disposable QNX guests with one and two vCPUs and run `python tools/capture_pulse_race.py --one ALIAS1 --two ALIAS2 --out build/new-race`. Choose a fresh directory. The included records remain unchanged.

## Step through the recording in VS Code

[Open Debug C on line 33](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=watchdog&panel=race&order=16&step=4&guard=pending&debug=1&cpu=2&breaks=33). At step 4 the old pulse is 41, the active ticket is 42 and the pending flag is 1. The red markers stop on both invocations of the same line. **Run** stops again at step 6. **Run back** returns to step 4. Toggle **Breakpoint** or click the active line number to change the stop. An incorrect decision also stops a run. **Timeline** returns to all 22 orders.

1. Choose **VS Code kit** in Debug C. Extract the ZIP and open its folder. The folder carries the selected order, step, guard, guest and line stops plus a second configuration for comparison. The general editor download also includes both launch configurations for order 16.
2. Review the local package and install `ECG-Pulse.vsix` with **Extensions → … → Install from VSIX…**. The optional extension is unsigned. The [source](https://github.com/jeerun/ECG-Replay-Lab/tree/main/tools/pulse-debug) and `python tools/build_pulse_debugger.py` produce the same package locally.
3. In **Run and Debug**, press **F5**. Expand **Watchdog**, **Replay event** and **QNX evidence**. Use **Step Back**, **Step Over**, **Continue** and **Reverse Continue** to navigate. The Debug Console accepts individual names such as `active`, `pulse` and `row`. **Copy 3D Replay Link** returns the current position as a web link.
4. Stop the session and choose the second configuration to compare the same event. Test edits by compiling the exported C separately. The debugger always opens its own verified, read-only source.

The web and [VS Code debugger](https://code.visualstudio.com/api/extension-guides/debugger-extension) use the same four anchors in the focused C test. They map a completed opening to pulse injection, a close to reply, a take to receive and a check to the return statement in `should_warn`. One logical [Debug Adapter Protocol](https://microsoft.github.io/debug-adapter-protocol/specification/) thread visits the eight recorded states. Instruction addresses, hardware stack frames and execution times are outside this replay. The adapter needs no QNX installation, standalone Node runtime or external service. Opening a copied web link uses the public website.

## Inspect one pulse at two time scales

[Open request 35 on C](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=watchdog&vm=C&lane=separate&deadline=36&run=9&hold=25&panel=timing). **Pulse timing** compares all three recordings relative to their own MsgReceive timestamps. The lower plot magnifies the logged interval between the selected receiver's pending check and close. **Replay gap** takes four seconds. Select either timestamp, move the cursor by 1 ns, then choose **Open 3D frame**. **Source rows** opens the two corresponding raw records.

For C at 36 ms the separate receiver logs a check at +106.342180 ms and a close at +106.350885 ms. Their difference is 8,705 ns, below the 1 ms resolution reported by `clock_getres`. The 1 ns cursor is a replay control. The alarm bit on PULSE line 313 records what the thread observed. The graph does not establish physical clock accuracy, interrupt latency or a cause for the delay.

## Reproduce the failure in under a minute

Use Node.js 22 or later. From the repository or the extracted `ECG-Watchdog` folder, run the following commands individually. The first two should fail. Each replays the same recorded requests.

```sh
node tools/check_watchdog.mjs --capture A --lane shared --deadline 24 --diagnostics
node tools/check_watchdog.mjs --capture A --lane separate --deadline 24
node tools/check_watchdog.mjs --auto --junit pair.xml
node tools/check_watchdog.mjs --auto --capture C --proof witness.json --compare-b diff.json --trace c.trace.json --sarif c.sarif
```

The third command chooses a deadline on A and checks it on B. The last command **should fail**. The selected policy misses its target on a new recording. Keep `witness.json` and open `c.trace.json` with a Chrome trace-event viewer such as Perfetto. Times are relative to the first send on this guest. Open the repository or the extracted folder in VS Code and use **Tasks → Run Task** for the same workflow. A diagnostic opens the precise `PULSE` line. No package installation, guest, token or wearable is needed.

| Recording | Receiver | Deadline | Stalls warned on time | Unwanted alerts | Total passing |
| --- | --- | ---: | ---: | ---: | ---: |
| A, two vCPUs | Handler | 24 ms | 0 / 16 | 0 / 48 | 48 / 64 |
| A | Separate thread | 24 ms | 16 / 16 | 29 / 48 | 35 / 64 |
| A | Separate thread | 36 ms | 16 / 16 | 0 / 48 | 64 / 64 |
| B, one vCPU | Separate thread | 36 ms | 16 / 16 | 0 / 48 | 64 / 64 |
| C, repeat of B's VM | Separate thread | 36 ms | 16 / 16 | 4 / 48 | 60 / 64 |

## What the QNX guest actually did

1. A display process obtains synthetic packet 279. Its next `MsgSend` asks for packet 280. This is a clean pair of samples from the virtual wrist at model times 3,348 and 3,360 ms. The LED number is a **packet ID**. The illustrated 48 ms link offset between the synthetic aortic stream and the wrist is separate from guest runtime.
2. A server thread receives the second request, opens a pending flag and arms two sets of eight `CLOCK_MONOTONIC` timers. Corresponding timers share an absolute target measured from `MsgReceive`. The first target is 12 ms, and the last is 96 ms. The two sets deliver QNX pulses to different channels. Arming order alternates across runs.
3. The handler deliberately waits until a requested time, closes the pending flag under a mutex and calls `MsgReply`. Its shared receiver can only drain its channel after replying. A separate receiver thread can check its channel during the wait. Each observer records when `MsgReceive` returns and when the thread checks the pending flag. A pulse requires no reply.
4. The client records its own return time. Packet 280 becomes visible then. A client may resume before the server records its post-reply timestamp. The host keeps those two timestamps distinct.

The same executable ran on two QNX 8.0.0 x86pc guests. There are three complete transcripts, 192 requests under test, 192 priming exchanges and 3,072 recorded pulse deliveries. Both receivers operate together in this instrumented probe. The observations are user-space timestamps. Timer targets are not evidence of the instant the kernel delivered an interrupt.

## Why repeat C matters

The workload contract requires a quiet response for holds of 4, 24 and 25 ms and an alert at least 12 ms before close for a requested 84 ms stall. Four workloads rotate through 16 runs. On A, 36 ms is the earliest passing choice among the eight candidates. It gives at least 46.159499 ms of warning on A and 47.424234 ms on B.

On C, request 35 on line 310 of `evidence/watchdog-c.txt` requested 25 ms, yet the handler stayed pending for 106.350885 ms. **Every measured deadline raises an alert** for that control. No choice in this menu satisfies the workload contract on C.

Switch **Explain sweep** to **Actual duration** for a second question. Demand an early alert whenever the observed pending time reaches 84 ms and silence otherwise. Request 35 needs the 12 ms timer. Request 2 must stay quiet, but 12 ms alerts on that request. Those two rows suffice to rule out every candidate. This alternative rule leaves the main test unchanged.

For each request the host sets one bit per rejected deadline. It keeps a shortest list of requests for each union of rejections. A full eight-bit mask proves the listed requests exclude all candidates. The algorithm uses at most 256 masks per request and preserves capture order for ties. It makes no claim about untested deadlines, other systems or the cause of the overshoot.

## Compare the same request across runs

[Compare all 64](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=watchdog&vm=C&lane=separate&deadline=36&hold=25&run=9&panel=proof&why=compare&pair=35) matches each run number and requested hold to guest B. The order rotates across runs. Each bar starts at its own `MsgReceive`. Its end marks the close of the pending interval. The ring marks the selected pulse check. Select a bar to replay that check, then open **Guest evidence** to inspect the source lines.

At 36 ms the separate receiver changes from quiet to alert on four controls, requests 31, 32, 35 and 38. On request 35 the pending interval grows from 25.675126 to 106.350885 ms. This is a measured difference of 80.675759 ms. The two guest clocks have independent origins. These records cannot establish the cause of the delay.

**Save comparison** writes the same 64 pairs as `--compare-b diff.json`. The report includes elapsed times in integer nanoseconds, the case and pulse lines and both verdicts. **Actual duration** changes the alternative proof only. The comparison always uses the original workload contract. In VS Code the **Challenge on repeat C** task prints the four changes and links directly to the new failures.

## Capture another guest

With QNX SDP 8 configured on the host, compile `native/watchdog.c` and copy the resulting binary to a QNX 8 x86-64 guest. Run the second command there, then copy `run.txt` back to the host.

```sh
qcc -Vgcc_ntox86_64 -std=c11 -Wall -Wextra -Werror -O2 native/watchdog.c -o watchdog
./watchdog > run.txt
```

The [full repository](https://github.com/jeerun/ECG-Replay-Lab) also provides `python tools/capture_watchdog.py --qnx-ssh TARGET_ALIAS --out run.txt`. This uses a verified SSH alias and adds system and executable identity lines. Use `--ssh-config PATH` for a dedicated SSH config.

```sh
node tools/check_watchdog.mjs --auto --input run.txt --sweep --json local.json --proof local-proof.json --compare-b local-diff.json
```

The local file does not influence deadline selection. Open it under **Guest evidence** to replay in the browser. Imported data is unverified, stays in memory and is omitted from shared links. A text transcript by itself cannot authenticate a machine.

## Inspect the evidence

The probe prints one `WATCH1` line with server and client PIDs, handler and observer TIDs, channel IDs and clock resolution in ns. Each `CASE` holds the trial, run, requested hold in ms, two triples of sequence, source row and fixed-point payload at scale 10⁻⁸, followed by seven absolute monotonic timestamps in ns. In order these are sent, received, armed, closed, before reply, after reply and client return. Each `PULSE` contains a budget in ms and its absolute deadline in ns, then the wake time, check time and alarm bit for the shared and separate receivers.

Use `--capture A`, `B`, `C` or `both`. The default pair is A and B. `--diagnostics` and `--sarif` locate misses (ECG211), late warnings (ECG212) and unwanted warnings (ECG213). `--junit` exports every request. `--trace` and `--proof` require one recording. Output names must be new. Exit 0 means pass, 1 means a contract failure, and 2 means an input or output error.

### Check a timer port

Run these checks separately. The first should flag ECG201 and create a suggestion. Choose the intended source layout before applying any rewrite.

```sh
node tools/check_timer.mjs --file native/timer_layout.c --from linux --fixed named.c --diagnostics
node tools/check_timer.mjs --file named.c
```

The [timer port note](https://github.com/jeerun/ECG-Replay-Lab/blob/main/docs/TIMER-PORT.md) explains the two recorded field layouts and limits of the source checker. See [Timer check](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=watchdog&panel=timer) for an interactive comparison.

This experiment tests software with synthetic input. It has no patient connection, clinical alarm function or guaranteed scheduling bound.
