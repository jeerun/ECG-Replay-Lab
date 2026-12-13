# ECG Replay Lab · QNX display watchdog

A display can freeze and its watchdog can stay silent. Can the code that handles a request also check its timer in time?

[Follow one packet](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=watchdog) · [Open the counterexample](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=watchdog&vm=C&deadline=36&lane=separate&run=9&hold=25&panel=proof) · [Editor download](https://ecg-replay-judges.ember-hosted-preview.workers.dev/downloads/watchdog.zip)

## Follow the signal in 35 seconds

[Play the guided run](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=watchdog&guide=1). Use the arrows to move between six chapters. The camera follows the simulated link. On the guest clock the replay pauses briefly on the exact pulse check, including one that occurs only a few microseconds before close. The host verdict always uses the recorded nanoseconds.

While the full surfaces load, a rotating preview draws 304,048 points from eight tissue layers. The WebGL and software paths use the same 3 mm slices. The moving light and organ motion are illustrative. Only guest recordings feed watchdog results. On wide screens, the entry graphs show all 64 receive-to-close times for each recording on one linear scale. Each column and peak comes from the verified capture. To regenerate the scan, run `python tools/prepare_signal_scan.py` using the included [heart](../web/HEART-CREDITS.txt), [lung](../web/LUNG-CREDITS.txt), [brain and body](../web/BRAIN-CREDITS.txt) models.

The hosted build delta-encodes the five static meshes with `tools/pack_surfaces.py`. It checks SHA-256 before decompression and again against the original asset after decoding. A failed compact download falls back to the verified original. The portable and desktop apps read original assets directly.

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
