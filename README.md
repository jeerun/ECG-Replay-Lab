# <img alt="" width="44" height="44" align="left" src="web/app-icon.png"> ECG Replay Lab

[![Replay examples](https://github.com/jeerun/ECG-Replay-Lab/actions/workflows/replay-examples.yml/badge.svg?branch=main)](https://github.com/jeerun/ECG-Replay-Lab/actions/workflows/replay-examples.yml) **QNX 8.0** · Developer Tooling & Host Tools

**[Open the simulation](https://ecg-replay-judges.ember-hosted-preview.workers.dev/)** · **[Check a QNX build](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=limit)** · [Run a live test](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery) · [Use your own results](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=results) · [Take a tour](https://ecg-replay-lab.pages.dev/?tour=quick)

**Catch a stale reading before it ships.** ECG Replay Lab shows which packet a screen should display, tests how a receiver handles late data and turns the first failure into a repeatable C test. Try a fresh browser stream, replay seven synthetic signals from QNX 8 or bring your own packet log. The web tools need no account, installation or API key.

[![Heart and lungs beside seven waveforms at 1.976 seconds in the simulation workspace.](evidence/qnx-simulation.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/)

**[Ask AI about a pair of crossed signals](https://ecg-replay-judges.ember-hosted-preview.workers.dev/?view=simulation&camera=chest&channel=left&mode=faults&ms=2380&panel=assistant)**. At 2.380 s the lung inputs trade places. Their sum stays at 212.7 mL. Ask “Would a total alone catch the lung swap?” to compare four receiver tests against 840 pairs. Select **Test all four rules → Try all fields → Get C test** to run the same check on a host or QNX 8. [Follow the evidence](docs/LUNG-REPLAY.md) from the two input packets to the kernel messages. Local AI works offline.

Drag a waveform to pause all seven signals on the same 4 ms tick. Select **Heart close-up** and switch between **Surface** and **Inside**. The [heart view](https://ecg-replay-lab.pages.dev/?view=simulation&camera=chest&detail=1&layer=surface&ms=1976) keeps the model and packets at 1.976 s.

### Windows passed. The QNX build missed one update in 20,000.

In [Build check](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=limit), **See trigger** jumps to the out-of-order packet. The display correctly holds #19999. **Jump to error** shows what went wrong on the next arrival. A deliberate bug in the application's QNX branch left the screen paused. **Show C change** and **Show corrected build** reveal the fix and its result on both platforms.

[![Build check showing the host display at 20000, the QNX display at 19999 and the expected update on CSV line 20001.](evidence/qnx-build-check.png)](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=limit)

Windows and QNX 8.0 ran the same C test. The browser reconstructs the two synthetic CSVs and checks them against the [recorded hashes](evidence/qnx-receiver-limit.json). **Get C test** downloads the code and inputs. To run a fresh test, [connect your receiver or a QNX guest](docs/PACKET-TIMING.md#run-the-same-receiver-on-a-host-and-qnx).

**[Isolate the failure in three packets](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=isolate)**. Remove #19998 and watch both builds pass. Restore all three and switch to the corrected build. Every combination has saved Windows and QNX output. [Run the reducer on your own C code](docs/PACKET-TIMING.md#isolate-a-receiver-failure) to get a small regression test and a shareable offline report.

**[Test a fix on the full capture](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=validate)**. The trial passes all three packets on both systems. Windows also passes the full test. The QNX application skips 78 updates when its 8-bit counter wraps. Select **Next error**, then **Show corrected build** to compare the same packet. [Run both tests in CI](docs/PACKET-TIMING.md#test-a-fix-on-both-inputs) and check that the headers still match the tested code.

**[Trace one reply on QNX](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=validate&trace=1)**. The sender sent #256. The receiver echoed #256, but the trial code returned #255. Compare two native runs, inspect all 20,000 exchanges or [trace your own receiver](docs/PACKET-TIMING.md#follow-one-reply-across-qnx-processes). The timeline uses measured guest clocks.

**[Compare QNX reply times](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=validate&trace=1&timing=1)**. The trial missed update #256 in 1.451 µs. Select **Max** in the trial graph to find a correct update that took 869.415 µs. **Next error** moves both graphs together. [Export the intervals or share the exact arrival](docs/PACKET-TIMING.md#compare-qnx-reply-times).

### Can the right value arrive too late?

[**Check a 1 ms reply limit**](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=deadline) · [Ask about this packet](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=deadline&ask=1) · [Follow the 8-minute lab](docs/REPLY-LAB.md) · [Run it in CI](docs/PACKET-TIMING.md#check-an-inclusive-reply-limit)

The corrected receiver displayed every value correctly. One of 40,000 recorded QNX replies exceeded the example limit. Packet **#4955** took **1.804 µs** in run 1 and **1300.949 µs** in run 2. Select **View run 2 trace** to inspect the timestamps. Select **Show trial fix** to see a different failure. It met the time limit and missed 78 display updates per run.

[![Two recorded QNX runs show a correct display and a single late reply at packet 4955](evidence/qnx-reply-limit.png)](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=deadline)

```sh
node tools/check_fix.mjs --example guard --require-qnx --max-reply-us 1000 --junit reply.xml --reply-csv replies.csv
```

This command deliberately exits 1 and identifies CSV line 4956. The check measures recorded user-space time around `MsgSend`, including scheduling. The limit is a review setting. The data cannot establish a worst-case latency bound.

### Check files from your build

**[Try your own replay files](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=results)**. Choose **Get sample files**, unzip the archive and drop all three JSON files together. The browser checks both QNX runs locally. To test an input CSV and C headers too, [try the 513-packet rollover case](docs/PACKET-TIMING.md#distinguish-a-valid-zero-from-a-blank-display). [Run the same check in GitHub Actions](docs/PACKET-TIMING.md#require-complete-qnx-traces-in-github-actions) to catch incomplete, duplicate or mismatched logs.

**[Review your build](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=results)** with CTest or Python output. Select **Check program** to catch a passing report left over from another build. The browser compares the test executable’s SHA-256 with its receipt locally. [Run the same check in GitHub Actions](docs/PACKET-TIMING.md#check-builds-in-github-actions) and require results from both the host and QNX. No guest is needed to recheck saved results.

### Test your own receiver

| Goal | Start here |
| --- | --- |
| Reduce a failing test | [Get the standalone tools](https://ecg-replay-lab.pages.dev/downloads/receiver-ctest.zip). Extract, run `python tools/isolate_receiver.py --example --out isolated` and open `isolated/isolation.html`. [Host setup](docs/PACKET-TIMING.md#run-the-reduction-without-qnx) |
| Validate a replacement | Run `python tools/isolate_receiver.py --input packets.csv --receiver old.h --corrected new.h --out review`. Open `review/validation.html` or import `review/validation.json` into **My results**. |
| Check an existing test | [Build check → My results](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=results). Pair the JSON receipt with its CSV. Compare two CTest builds or [watch the counter wrap](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=check). |
| Create a delay now | [Run live test](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery) → **Inject delay**. Compare a screen that uses every arrival with the guarded result. |
| Catch a fault that passes on the host | [Host vs QNX](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=target) → **Show C change**. The same source takes a faulty target-only branch. **Try corrected build** checks the recorded fix. |
| See why a fix works | [QNX example](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=bug) → **Compare fix**. Both receivers get the same late packet. Only the screen that keeps #72 passes. |
| Catch a regression with an unchanged error count | [Compare builds](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=compare). The first version fails on line 4. A change fixes that line and misses #73 on line 5. Select **Try corrected build** or [use two files from your application](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=files). |
| Check an application | [Open file](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=file) → **Get C & JS recorders** or load a CSV. **Export test** offers a buildable C test, JUnit XML and an offline replay. |
| Test a library you already ship | [Download the CMake example](https://ecg-replay-lab.pages.dev/downloads/receiver-ctest.zip) · [Setup](docs/PACKET-TIMING.md#test-an-existing-cmake-library). Connect the screen once, then give CTest your CSVs. Run the same cases on a host or a configured QNX 8 guest. |
| Automate a release check | [Add the GitHub Action](docs/PACKET-TIMING.md#github-actions) or [run the CLI](docs/PACKET-TIMING.md#add-a-regression-check). The first failing CSV line is reported. |

[![A browser capture replayed on QNX. Packet 16 arrived after 20 and was held. The host and guest agree on all 20 decisions.](evidence/qnx-delivery-live.png)](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=bridge)

In this [browser-to-QNX run](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=bridge), the packet was **281.5 ms** old. The native check took **1.288 µs** for that request and reply. Select **View IPC** for the two processes and their decision. [Run on your guest](docs/PACKET-TIMING.md#run-on-a-qnx-guest) to measure a new exchange. The public site keeps uploaded files in the browser.

**[Get the starter kit](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=files)** and run `node test-receiver.mjs` after extraction. Replace one callback in C or JavaScript. The included CMake project runs the same test in CTest. [Use a capture from your application](docs/PACKET-TIMING.md#run-the-input-through-your-code) to generate a test with frozen expectations.

**Reduce to 2 packets** keeps #20 and the late #16, then proves that the failure still occurs from an empty receiver. [Save a C regression test](docs/PACKET-TIMING.md#isolate-the-first-failure) with those two rows and their original line numbers. The other 18 arrivals stay out of the small ZIP.

```sh
node tools/check_delivery.mjs --input examples/packet-timing/bug.csv --check display
node tools/check_delivery.mjs --input examples/packet-timing/safe.csv --check display
```

The first command exits 1 at CSV line 4. The second exits 0. The [input files](examples/packet-timing) contain packet IDs and timestamps only. [Read the data format and limitations](docs/PACKET-TIMING.md).

### Can a correct total hide swapped inputs?

[Open the crossed lung channels at 2.380 s](https://ecg-replay-lab.pages.dev/?view=simulation&mode=faults&channel=right&ms=2380&panel=trace). Both runs total 212.7 mL. **Compare clean** shows that each packet reached the opposite input in the fault run. **Replay IPC** opens the QNX messages behind the check.

[![The QNX monitor flagged the swapped lung IDs while the total stayed the same.](evidence/qnx-lung-swap.png)](https://ecg-replay-lab.pages.dev/?view=simulation&mode=faults&channel=right&ms=2380&panel=trace)

Choose **[Test a fix](https://ecg-replay-lab.pages.dev/?view=simulation&panel=lungs)** to compare four C rules. Checking only the rounded sum missed 14 of 27 bad pairs. Checking all five fields blocked all 27 and accepted all 813 valid pairs in this fixture. **Get C test** downloads the standalone source for the [Windows and QNX runs](evidence/qnx-lung-pairs.json). [Reproduce the comparison](docs/SIGNAL-LINKS.md#test-the-lung-receiver).

### Inspect a recorded wrist fault

[Replay the walkthrough](https://ecg-replay-lab.pages.dev/?tour=play) · [Jump to the wrist fault](https://ecg-replay-lab.pages.dev/?view=simulation&mode=faults&ms=6720&panel=trace)

Start the [five-step tour](https://ecg-replay-lab.pages.dev/?tour=quick) in the top right or go directly to the fault.

1. Select **Replay fault**. The replay stops at 6.720 s. The oxygen packet says 98% and points to the wrong wrist sample. The monitor holds the reading.
2. Choose **Replay IPC → Optical** to see the send, wait, receive and reply recorded by QNX. **Compare clean** checks the same tick against the control run.
3. Choose **Test a fix → Try latest ID**. Just 12 ms after a clean sample, the wrist ID changes while the oxygen packet is still valid. Compare four display rules, then open **See C change** for the two QNX builds.

The C monitor ran in a QNX 8.0 x86-64 VM. The host animates a reference model from saved data. All signals are synthetic and intended for software tests only.

[More tours](https://ecg-replay-lab.pages.dev/?tour=menu) · [Explore three organs](https://ecg-replay-lab.pages.dev/organ-lab?tour=organs) · [Debug a false alert](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=watchdog&panel=race&tour=race)

### How do you catch a fix that hides good data?

[Run the test in the browser](https://ecg-replay-lab.pages.dev/?view=simulation&panel=trial&rule=latest) · [See the C change on QNX](https://ecg-replay-lab.pages.dev/?view=simulation&panel=trial&rule=linked&compare=code) · [Run it locally or in CI](docs/SIGNAL-LINKS.md#test-a-wrist-fix)

[![A valid oxygen sample lasts seven wrist updates. The latest-ID rule hides it for 18 of 21 display ticks.](evidence/qnx-wrist-trial.png)](https://ecg-replay-lab.pages.dev/?view=simulation&panel=trial&rule=latest)

Across both recordings, comparing to the latest wrist ID hides valid readings on **3,294 ticks**. Remembering the ID at capture leaves **21 invalid ticks** visible. Checking its source at capture agrees with the QNX monitor on **all 4,158 scored ticks**.

Run `node tools/check_wrist_trial.mjs --rule sample` for the failing case and `node tools/check_wrist_trial.mjs --rule linked` after the fix. **Reproduce → Open run.txt** checks [your own build](docs/SIGNAL-LINKS.md#check-your-own-build). **Reproduce** also downloads both C programs, recorded QNX logs, JUnit XML or the exact test as an offline HTML file.

### Can the wrong process return the right frame number?

**[Trace a QNX fault in 9 seconds](https://ecg-replay-lab.pages.dev/organ-lab?view=continuity&walk=1)** · [Read the case at your own pace](https://ecg-replay-lab.pages.dev/organ-lab?view=continuity&guide=1) · [Pause at the rejection](https://ecg-replay-lab.pages.dev/organ-lab?view=continuity&fault=1) · [Reproduce it on the host](docs/ORGAN-INSPECTOR.md)

The test router sends one right lung request to the left worker. Both replies say **frame 300**. A sequence check alone would put **213.34 mL** on screen. The C application checks the endpoint, rejects the reply and retries on the right connection for **340.16 mL**.

[![Case guide showing the simulated lungs and the two replies to frame 300.](evidence/qnx-case-guide.png)](https://ecg-replay-lab.pages.dev/organ-lab?view=continuity&guide=1)

Select **Wrong reply** and **Retry** to switch between the two results. **Full trace** opens the [message timeline](evidence/qnx-motion.png) at that frame.

* **QNX 8** ran a router and four workers in an isolated VM. The capture contains 1,681 synchronous transactions. Choose **Step through C** to follow the request from the channel selection to the guard. Select **Retry** to compare the same event on the other connection.
* **The host** verifies the inputs, receipts and kernel events, then renders the synthetic motion. Select an organ in [Overview](https://ecg-replay-lab.pages.dev/organ-lab?view=continuity&inspect=H&camera=both) to inspect its process. **Debug Copilot** links questions to evidence and works offline.
* **Run the regression** with `node tools/check_motion.mjs --policy sequence` (expected exit 1) and `node tools/check_motion.mjs --policy route` (exit 0). [Export SARIF, JUnit or an offline replay](docs/ORGAN-INSPECTOR.md#run-the-checks).

### Can seven correct readings disagree?

**[Compare seven signals on one clock](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=sync&display=pairs)** · [See all traces](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=sync) · [Reproduce the test](docs/SIGNAL-LINKS.md)

At **6.720 s** the simulated oxygen value is 98%. Every packet passes its own check. Its wrist ID is one beat old. Select **#490** and **#560** to compare the publications. **QNX trace** opens the two sender processes and their original kernel events. **Follow a frozen sample** shows when a missed aortic update reaches the wrist, oxygen and ankle checks.

Run `node tools/check_signal_links.mjs --policy fields` to reproduce 294 invalid pairs reaching the display (exit 1). The linked guard releases zero on the same input (exit 0). The [recording](evidence/qnx-signal-links.json) covers 4,400 QNX transactions across fault and clean runs. All values are test signals, including the independent simulated SpO₂ channel.

### What does a display show when its publisher exits?

**[Replay a QNX handoff in 23 seconds](https://ecg-replay-lab.pages.dev/organ-lab?view=continuity&demo=1)** · [Step through C](https://ecg-replay-lab.pages.dev/organ-lab?view=continuity&panel=source) · [Inspect frame 279](https://ecg-replay-lab.pages.dev/organ-lab?view=continuity&recording=B&panel=timing&camera=chest) · [Reproduce the experiment](docs/CONTINUITY.md)

A publisher exits after frame 252. One supervisor watches the same QNX connection two ways. The disconnect pulse lets the app resume at **253**. The next one-second poll resumes at **301**. [Compare the valves](https://ecg-replay-lab.pages.dev/organ-lab?view=continuity&compare=1) to see a display holding a closed valve while the other shows it open. The timing comes from QNX 8 guests. The anatomy and signals are synthetic.

[![Stream failover in QNX monitor. Linked chest, heart and brain with pressure, ventilation and two measured recovery paths.](evidence/qnx-monitor.png)](https://ecg-replay-lab.pages.dev/organ-lab?view=continuity)

**[Check the two valve displays](https://ecg-replay-lab.pages.dev/organ-lab?view=continuity&camera=valve&compare=1&test=valve)**. The displays disagree on open versus closed for **239.944 ms** in recording A. Select **Compare in 3D** to inspect frames 268 and 252 at the same receipt time. [Test the boundary in CI](docs/ORGAN-INSPECTOR.md#compare-what-reached-the-screen).

**[See which pixels go stale](https://ecg-replay-lab.pages.dev/organ-lab?view=continuity&camera=film&compare=1&subtract=1)**. In a separate job, QNX projected 70 depth planes. Two QNX runs and a host build agree on every byte. At the largest right lung volume gap in recording A, the synthetic screens differ at 100,261 pixels. Choose **First match** to see the count fall to zero. [Run the visual check in CI](docs/PROJECTION.md).

**[Move a 60 Hz refresh by one nanosecond](https://ecg-replay-lab.pages.dev/organ-lab?view=continuity&camera=film&compare=1&test=scan&scan_limit=8&refresh_hz=60&max_hits=0)**. QNX logged two receipts 18.747 µs apart. At **On receipt**, tick 416 samples nine pixels over the brightness limit. Select **1 ns earlier** and the count drops to zero. The test still fails because it checks every clock offset. [Check the screen model in CI](docs/PROJECTION.md#test-a-refresh-clock).

**[Does a matching frame mean the displays stayed in sync?](https://ecg-replay-lab.pages.dev/organ-lab?view=continuity&camera=film&compare=1&test=scan&scan_limit=8&duration_ms=960)** Scan the full recording. At a brightness tolerance of 8, a 960 ms test fails by 129.356 µs. Choose **After match** and **Inspect pair** to examine a later difference between frames 346 and 347. [Reproduce the duration test](docs/PROJECTION.md#scan-the-full-recording).

**[Catch a blocked send in the QNX kernel](https://ecg-replay-lab.pages.dev/organ-lab?view=continuity&panel=kernel&camera=lungs)**. Of 539 data messages in the first instrumented run, one enters SEND before REPLY. Compare #300 with #299. Then [move the poll by 10 ms](https://ecg-replay-lab.pages.dev/organ-lab?view=continuity&panel=kernel&camera=lungs&test=timer). The same count hides a wait on a different publisher. Select **Check repeat** to inspect the next two captures. [Reproduce the kernel checks](docs/CONTINUITY.md#inspect-the-kernel-recordings).

**Would a zero-loss check catch a late frame?** Run `node tools/check_continuity.mjs --recording B` with Node 22+. Both pulse runs deliver 420 of 420. The 20 ms timing check still fails. Add `--max-delay-ms off` to test loss alone. A [standalone HTML report](docs/CONTINUITY.md#repeat-the-check-offline) opens directly at the delayed sample with its C source and raw timestamps.

**Can a busy display warn that it is stuck?** ECG Replay Lab follows a synthetic pressure sample from the heart to a virtual wrist display. Replay both QNX pulse receivers on the same request, choose a deadline and find the smallest set of requests that breaks it. The browser and Node.js check the same raw guest timestamps.

**[Watch a stale alert turn into a passing C test in 20 seconds](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=watchdog&panel=race&demo=1)** · [Try the failing order](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=watchdog&panel=race&order=16&step=4&guard=pending) · [Step back through C](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=watchdog&panel=race&order=16&step=4&guard=pending&debug=1&cpu=2&breaks=33)

[Play the 35-second guided run](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=watchdog&guide=1) · [Explore Signal flight](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=watchdog) · [Get the VS Code project](https://ecg-replay-lab.pages.dev/downloads/watchdog.zip) · [Reproduce it locally](docs/WATCHDOG.md)

[![Signal flight with a QNX pulse check at 36.316 ms, the held wrist packet 279, a separate receiver warning and eight measured deadlines.](evidence/signal-flight.png)](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=watchdog&lane=separate&deadline=36&ns=36315873&focus=wide)

### Reproduce a scheduling failure without a target

1. Try **Separate**. The shared handler misses all 16 stalls on guest A. A separate thread catches all 16 at 24 ms, with 29 unwanted alerts on the controls.
2. Select **Tune on A**, then **Test on B**. The first passing choice, 36 ms, passes all 128 requests across two QNX 8 VMs.
3. **Try repeat C**. The same binary on B's VM now passes 60 of 64. [Explain the sweep](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=watchdog&lane=separate&deadline=36&vm=C&hold=25&run=9&panel=proof) reduces all eight deadline failures to request 35. Switch to **Actual duration** to see why requests 2 and 35 conflict.
4. [Compare all 64 requests](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=watchdog&vm=C&lane=separate&deadline=36&run=9&hold=25&panel=proof&why=compare&pair=35). Four controls start warning in C. Select an orange cell and open either bar to see its pulse.
5. [Inspect the 8.705 µs gap](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=watchdog&vm=C&lane=separate&deadline=36&run=9&hold=25&panel=timing). Replay the interval between the logged check and close on C. Step across the check and open that exact offset in the 3D view. The recorded alert bit is the evidence for the warning.
6. In **Developer kit**, save the raw records, paired timings, Chrome trace events, diagnostics and JUnit. The [timer port check](docs/TIMER-PORT.md) also reproduces a real bug found while writing this probe.

All signals and display faults are synthetic. The timings are recorded user-space observations on QNX. No patient data, physical band or scheduling guarantee is involved.

### What if the display retries before the observer checks its pulse?

[Open order 16](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=watchdog&panel=race&order=16&step=4&guard=pending). The display asks for packet 280 twice. Pulse 41 reaches the observer in time, but it checks the pending flag after request 42 opens. **Pass in 1 swap** finds the closest schedule where that bug disappears. Choose order 16 again and use **Apply fix**. The ticket check removes nine stale alerts and preserves all nine required alerts across 22 controlled orders.

[![Order 16 with pulse 41 held across a retry, both request lanes, a failing C condition and all 22 results.](evidence/pulse-race.png)](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=watchdog&panel=race&demo=1)

[Debug C](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=watchdog&panel=race&order=16&step=4&guard=pending&debug=1&cpu=2&breaks=33) pauses on the recorded predicate. **Run** to the next check, then **Run back**. Save **VS Code kit** to carry this order, guest, step and breakpoint into the [offline debugger](docs/WATCHDOG.md#step-through-the-recording-in-vs-code).

The [reproduction guide](docs/WATCHDOG.md#reproduce-a-stale-pulse) covers the 1- and 2-vCPU QNX runs, C export, VS Code diagnostics and JUnit. This separate experiment forces event order. It makes no claim about the cause of the measured delay on C.

### Catch an old sample behind the same number

[Explore three organs](https://ecg-replay-lab.pages.dev/organ-lab?tour=organs). Stop at a valve event, compare both lung traces and move the plane through the brain. Then hold one heart sample for a single update. Both readings display **130.5**, but the timestamp is four milliseconds behind. **Restore & retest** checks that the displayed sample matches the record again. The model uses separate clocks for the cardiac pair and the lungs.

[![Heart cutaway, airway surfaces and cerebral vessels beside their QNX replay traces.](evidence/organ-replay.png)](https://ecg-replay-lab.pages.dev/organ-lab?tour=organs)

### Trace the previous packet

**Debug an embedded display when the number looks right.** A wrist probe shows **108.6**. So does the reference. The display has reused packet **210** instead of **280**. ECG Replay Lab links the visible signal to the packet, the recorded QNX worker and a C regression test you can run on a host or on QNX 8.

**[Replay two beats](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=wrist)** · [Open Sensor lab](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors) · [Download the VS Code kit](https://ecg-replay-lab.pages.dev/downloads/packet-debugger.zip) · [Reproduce it locally](docs/SENSOR-LAB.md) · [Explore Body replay](https://ecg-replay-lab.pages.dev/organ-lab?view=body) · [Try a C fix](https://ecg-replay-lab.pages.dev/organ-lab?test=order&tab=patch) · [Investigate a failed build](https://ecg-replay-lab.pages.dev/) · [Run the desktop app](#run-it)

[![Three synchronized cameras at 3,360 ms. Both wrist readings are 108.6, but the sequence is 840 ms behind.](evidence/wrist-replay.png)](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=wrist)

Switch to **Clean control**. Only the wrist sequence changes. Go back to **Fault injection**, open **Compare C tests**, and toggle the three highlighted lines. The fitted guard catches this incident but misses three independent mutations. Fix all three and the score changes from 5/8 to 8/8. [Check the same edit from a terminal](docs/SENSOR-LAB.md#replay-the-same-edit-in-ci).

**Why did a worse build report fewer errors?** Open **QNX IPC**. Remove one line in the target monitor and the number of flags drops from 535 to 325. All 210 stale wrist ticks went undetected. The clean control still passes. Choose **Inspect 230 changes** to follow any changed reply to its input packet, or [open the same two locations in VS Code](docs/PACKET-DEBUGGER.md#compare-two-qnx-monitor-builds). [Compare the two recorded binaries and check your own run](docs/SENSOR-LAB.md#compare-two-monitors-on-qnx).

Every switch combination links to a [recorded Windows and QNX 8 build](evidence/qnx-wrist.json). Both platforms agree on **28,560 verdicts** across 1,680 distinct C programs each. Download the sources, transcripts and JUnit results at any of 140 wrist publications. The browser verifies recorded results locally.

*Adapted anatomical references from the HuBMAP Human Reference Atlas and BodyParts3D, CC BY 4.0. [Heart and vessels](web/HEART-CREDITS.txt) · [Lungs](web/LUNG-CREDITS.txt) · [Brain and body](web/BRAIN-CREDITS.txt).*

### Find a packet that a screenshot test misses

1. In [Sensor lab](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors), select **210** in the wrist inspector. The trace opens at **line 841, column 133**. Follow the match back to **2,520 ms**. Return and select **Test this packet**. Comparing the displayed value alone misses **239 of 535** incorrect channel updates.
2. Choose **Fit this replay**. Sequence and payload catch all 535. Now check the independent mutation tests. The rule still accepts **472,500** packets with a changed channel, worker or row.
3. Choose **All fields**. All eight focused cases pass. **Save C test** exports one editable file. **Open C test** reads your changes back. [Try the same fix in an editor](docs/PACKET-DEBUGGER.md) with no extension or package installation.

The [native monitor](native/sensor_guard.c) exchanged **210,000 messages** with producers on QNX 8.0. The host checks all **1,260,000 channel verdicts** against [recorded results](evidence/qnx-sensors.json). The fault scenarios are scripted. All signals are synthetic, and the wrist and ankle are delayed software loopbacks. The browser replays recordings. No account, API key or connected target is needed.

```sh
node tools/check_sensors.mjs
node tools/check_sensors.mjs --faults --guard strict --unit packet.c --junit packet.xml
```

[Open the walkthrough and run on QNX](docs/SENSOR-LAB.md) · [Catch a clock drift](docs/ORGAN-REPLAY.md#two-clocks-one-display) · [Test the 255 to 0 rollover](docs/REPLY-ORDER.md#check-an-8-bit-rollover) · [Inspect individual organs](https://ecg-replay-lab.pages.dev/organ-lab)

## Six correct replies can still leave the wrong screen

[Replay order 36](https://ecg-replay-lab.pages.dev/organ-lab?test=order). Go back one reply. The heart, lungs and brain all show frame B. Step forward once. A late reply puts the lungs back on A. Left volume changes from **143.9 to 299.1 mL** while all three primary readings stay the same.

[![The last lung reply switches the middle panel to A. Heart and brain still show B.](evidence/reply-order.png)](https://ecg-replay-lab.pages.dev/organ-lab?test=order)

Select **Try frame + revision**. The same six replies now leave all three panels on B. A QNX 8 server and six clients ran **all 720 controlled reply orders twice**. Publishing every complete frame passes 360 orders. Checking the revision before publishing passes 720. These are synthetic, deliberately sequenced cases.

**[Test a fix in Patch lab](https://ecg-replay-lab.pages.dev/organ-lab?test=order&tab=patch).** The whole-frame renderer passes the first five replies of order 36. The sixth brings back A. Select **Apply guard** to see all 360 rollbacks disappear. **Save patch kit** exports the C source, a Git patch, the two recorded outputs and JUnit. [Rebuild and verify the patch](docs/REPLY-ORDER.md#test-a-c-change).

**[Same score, different bug](https://ecg-replay-lab.pages.dev/organ-lab?test=order&scenario=shift).** Two simulated builds each match 4,319 of 4,320 screens. Swap replies 4 and 5. One build fixes order 36 and breaks order 34. [Compare your own builds](docs/REPLY-ORDER.md#compare-two-builds) or save the two five-reply tests in one C file.

**What can a green build miss?** [Delay one update](https://ecg-replay-lab.pages.dev/organ-lab?test=order&scenario=hold). All 720 orders still pass the four display checks. Compare against the recorded C program on QNX and **one of 4,320 screens** differs. [Open Frame diff](https://ecg-replay-lab.pages.dev/organ-lab?test=order&scenario=hold&tab=diff). The host still shows **299.1 mL** on the left. The QNX C reference shows **143.9 mL**. Choose **Next reply** and the discrepancy disappears.

[![The host holds frame A at reply five. The QNX reference shows B. A five-reply C test stops before the display recovers.](evidence/frame-diff.png)](https://ecg-replay-lab.pages.dev/organ-lab?test=order&scenario=hold&tab=diff)

**Save C replay** extracts the first five callbacks in their original order. [Run this small test](docs/REPLY-ORDER.md#replay-the-first-difference) or inspect **QNX run & commands**. On QNX 8.0, the four-reply check exits 0, the delayed fifth reply exits 1 and the control exits 0. [Export a C11 or C++17 test](https://ecg-replay-lab.pages.dev/organ-lab?test=order&tab=host&driver=c&policy=versioned) or [run the same comparison in CI](docs/REPLY-ORDER.md#compare-with-c-on-qnx).

[Find the smallest change](https://ecg-replay-lab.pages.dev/organ-lab?test=order&tab=map) · [Inspect the six IPC calls](https://ecg-replay-lab.pages.dev/organ-lab?test=order&tab=timing) · [Test your renderer](docs/REPLY-ORDER.md#run-your-own-renderer) · [Record another run](docs/QNX-TARGET.md#control-the-order-of-six-replies)

## What changes when a QNX worker serves two signals?

[Open Key lab](https://ecg-replay-lab.pages.dev/organ-lab?test=keylab). A cache keyed by worker PID and time passes all 474,609 original pairs. When each replay worker serves all five signals, the same key returns **1,848 wrong samples**. At 540 ms the right lung still reads 299.1 mL. The wrong frame has 299.1 mL on the left where the requested signal has 143.9 mL.

[![Key lab shows the left volume mismatch and two QNX workers. A developer can change the key and export a Node test.](evidence/keylab.png)](https://ecg-replay-lab.pages.dev/organ-lab?test=keylab)

Select **Add Waveform**. Check **32 keys** for the six combinations that pass these recordings. **Save Node test** exports four focused tests. **Evidence → Full Node suite** lets you edit the key function and check every pair. Its failure links open the two recorded samples in 3D.

[Compare rows 0 and 128](https://ecg-replay-lab.pages.dev/organ-lab?test=keylab&run=1&capture=3daa2b630a3fe98a&pair=replay.1.257) · [Inspect QNX reply #1,253](https://ecg-replay-lab.pages.dev/organ-lab?test=keylab&tab=timing&call=1253) · [Run the CLI, inspect timing and verify the evidence](docs/ORGAN-REPLAY.md#key-lab)

## Which inputs does the cache confuse?

[Open the pair map](https://ecg-replay-lab.pages.dev/organ-lab?test=map). Every point is a pair of requests tested on QNX. Start on the highlighted orange point in **Brain**. At 344 ms two different workers both display **84.4 mmHg**. Choose **Replay pair** to see a separate QNX process reproduce the failure, then **Try sample identity**.

[![A QNX pair map highlights four brain transitions with identical rounded readings and times. The selected reply came from the wrong worker.](evidence/cache-map.png)](https://ecg-replay-lab.pages.dev/organ-lab?test=map)

The probe reset the cache between **474,609 ordered pairs** and tested three keys. Text alone gave 9,260 wrong bindings. Adding the timestamp left 506. Sample identity passed every pair in these five synthetic windows. [Check the map and export any pair as a regression test](docs/ORGAN-REPLAY.md#pair-map).

## Can two requests explain 10,000?

[Inspect the last call](https://ecg-replay-lab.pages.dev/organ-lab?test=reduce&inspect=10000). The host asks for the 4× lung run at 540 ms. It gets the right number, **299.1 mL**, from the **1×** run. Select **Writer #1** to follow the cache entry. The first 908 reads were correct. **Last read #10,000** is the one that failed. [Export its history](docs/ORGAN-REPLAY.md#follow-a-cache-entry) from the browser or CLI.

[![A QNX run reduced to the first and last requests. The same 299.1 mL label hides a different worker PID and waveform.](evidence/cache-reduction.png)](https://ecg-replay-lab.pages.dev/organ-lab?test=reduce&inspect=10000)

Try **First only**, **Second only** and **Both**. The two requests pass on their own. Together they fail. **Try sample identity** fixes the binding. **Save 209 bytes** gives you the two inputs without a recorded answer. Replay them from a checkout with Node.js 22+.

```sh
node tools/replay_cache.mjs --replay requests.json --key time --junit failing.xml
node tools/replay_cache.mjs --replay requests.json --key identity --junit fixed.xml
```

The first command exits 1 and the second exits 0. [Text only](https://ecg-replay-lab.pages.dev/organ-lab?test=reduce&case=stress&key=text&inspect=13&row=13&original=text) produces 909 incorrect bindings. Two distinct pairs reproduce all of them. [Verify the 30,000 QNX calls, export the cases and inspect the timing in Perfetto](docs/ORGAN-REPLAY.md#reduce-failure).

## Did the fix work?

[Compare builds](https://ecg-replay-lab.pages.dev/organ-lab?test=compare) shows three identical numbers and the same score of **2/3** before and after a simulated patch. Switch the heart from **Before** to **After**. Row 101 replaces row 100. Select **Inspect lungs**. The display now uses the wrong worker at 540 ms. Only the left volume reveals the difference in the plotted waveforms.

Choose **Save one request** on the lung failure. In a checkout with Node.js 22+, run the following command on the downloaded file. It exits 1 and names both worker PIDs. [Patch B](https://ecg-replay-lab.pages.dev/organ-lab?test=compare&patch=b&row=2&side=after) passes all three checks.

```sh
node tools/check_organ_replay.mjs --repro request.json
```

[Compare your own captures and produce JUnit or a portable report](docs/ORGAN-REPLAY.md#compare-builds) · [Inspect the browser checks](tools/check_trace_browser.py)

## Reproduce a failure on your laptop

| Experiment | What to change | What the build catches |
|---|---|---|
| [Priority lab](https://ecg-replay-lab.pages.dev/organ-lab?test=priority) | Select **Inherit**, then **Zoom to first reply**. Compare **8 ms load** with **No load**. | Under load the fixed server missed a 4 ms budget in 32 of 32 calls. With message priority inheritance the same reply arrived in time in all 32. Both policies passed without the competing thread. |
| [QNX recovery](https://ecg-replay-lab.pages.dev/organ-lab?test=recovery) | Choose **Mark missing**, then **Retry request**. Compare **Worker exit** with **Timeout**. | A stale reading survives all 60 missing replies when the display holds its last sample. The guard hides all 60 and every retry returns the requested row. |
| [One-bit test](https://ecg-replay-lab.pages.dev/organ-lab?test=bit) | Compare the changed constant with **Edit comment** and **Restore source**. | All 251 left volume readings change. A right-only check still passes. Both controls match every sample. |

**[Will the threshold hold up on a second capture?](https://ecg-replay-lab.pages.dev/organ-lab?test=priority&record=pair&budget=8145&focus=edge)** A budget of 8,145 µs separates every case in the first recording. One new call breaks the pattern. Choose **Inspect run 11** to see why, then **Budget sweep → Try shared edge** to test a margin of just 3 ns. [Reproduce the comparison in CI](docs/QNX-EXPERIMENTS.md#will-an-experiment-that-works-once-repeat).

The browser replays recorded QNX 8.0.0 runs with synthetic inputs. Export JUnit, inspect the original worker output or open the priority and recovery traces in Perfetto. [Run the checks, inspect the evidence or record new data on a QNX guest](docs/QNX-EXPERIMENTS.md).

## Test the host display

1. Choose **Inject stale frame**. The host requests the aortic peak at 404 ms and displays the preceding sample. **QNX evidence** links the discrepancy to the archived worker output.
2. Select **Restore & retest**, then **Scan all frames**. One-decimal comparison misses **272 of 1,130** one-sample holds in five recorded windows. Select an orange bar and choose **Replay this frame**.
3. Try [Circulation](https://ecg-replay-lab.pages.dev/organ-lab?view=circulation) and choose **Follow pulse**. The same aortic waveform drives two QNX workers. Their simulated pressure peaks follow the aortic peak by 92 and 232 ms.
4. [Inspect the valve opening](https://ecg-replay-lab.pages.dev/organ-lab?view=circulation&camera=valve&beat=256). The QNX solver logged the transition at **254.25 ms**. Select **Closed 252 ms** and **Open 256 ms** to compare the two recorded samples. [Check the exported curves in CI](docs/ORGAN-REPLAY.md#check-the-samples-around-a-valve-event).

**[What if the time and exact value both match?](https://ecg-replay-lab.pages.dev/organ-lab?test=routing)** Choose **Restore routing**. The right lung still reads 299.126057 mL at 540 ms. The source is now the requested QNX worker. **Play breath** compares both runs and **Save readout** exports a single binding for independent verification. [Reproduce all 251 swaps](docs/ORGAN-REPLAY.md#swap-the-worker-at-the-same-time)

### Which cache key would you ship?

[Try the trace inspector](https://ecg-replay-lab.pages.dev/organ-lab?test=trace). A host widget reuses its last sample when its cache key stays the same. **Text only** leaves three incorrect bindings under 48 apparently correct labels. **Text + time** fixes the two stale rows. The remaining failure changes the QNX process at the same moment. **Sample identity** verifies all 48 requests.

Choose **Next mismatch** and **Replay in lab** to reproduce the selected binding. Open your own readouts JSON locally, isolate one request, or send a teammate a self-contained HTML report. The [CI workflow](.github/workflows/replay-examples.yml) runs an independent [Python widget](tools/host_cache_example.py) and checks the browser's bindings and JUnit output offline. [Reproduce this experiment](docs/ORGAN-REPLAY.md#debug-a-host-cache)

**Take the 3D lab offline.** Select **Save offline lab** on the [judge site](https://ecg-replay-lab.pages.dev/organ-lab) and open the downloaded HTML in a recent desktop browser. It reopens the selected sample, test settings and fault. [Build the same file locally](docs/ORGAN-REPLAY.md#take-the-lab-offline)

Run the same fault campaign from the checkout with Node.js 22 or newer. The last command deliberately exits 1 on the old heart sample in the browser capture.

```sh
node tools/check_organ_replay.mjs --scan --junit scan.xml
node tools/check_organ_replay.mjs --routing --junit routing.xml
node tools/check_organ_replay.mjs --observed evidence/organ-readouts.json
```

[Connect your renderer and inspect the recordings](docs/ORGAN-REPLAY.md) · [Try the offline regression kit](https://github.com/jeerun/ECG-Replay-Lab/releases/download/replay-kit-v2/ECG-Replay-Lab-offline.zip) · [Watch the 58-second regression walkthrough](https://github.com/jeerun/ECG-Replay-Lab/releases/download/replay-kit-v2/walkthrough.mp4)

[![Two synchronized brain sections at 5,840 ms with the previous and new tracer measurements, QNX worker rows and a local explanation](evidence/replay-workbench.png)](https://ecg-replay-lab.pages.dev/)

## Try it in a minute

1. Open the [failing study](https://ecg-replay-lab.pages.dev/replay-studio) and select **Take a tour → Read the replay**. Choose the highlighted control or **Show me**. The first failed check is at 5,840 ms. Rotate one view or move the cut plane to inspect the same anatomy in both.
2. Under **Ask this replay**, choose **Local AI** and ask “Which QNX workers produced this sample?” Follow the citation to the four source rows. No key or account is required.
3. Open the [passing control](https://ecg-replay-lab.pages.dev/replay-studio/control). Its 22 checks pass. This is a separate study with a different input window and budget.

[**Explore the arteries in 3D**](https://ecg-replay-lab.pages.dev/?view=vessels&orbit=1) · **Orbit** turns both cameras together while the sample clock stays fixed. Click a copper branch to compare its atlas coordinates, then select **Coronal section** to move the plane through both brains. Copper identifies anatomy only. The recording contains no local blood flow measurements.

**Demo AI** can answer follow-up questions online. Ask “Where was the largest regression?” then “Which workers produced that sample?” The host inserts exact values and line numbers from the recording. [Model and billing details](cloudflare/README.md#how-the-assistant-uses-evidence)

The browser replays recorded QNX output. Anatomical models provide spatial context. The tracer values are aggregate measurements from a synthetic experiment. This project is for software testing and has no clinical use.

## Follow a warning

At **5,840 ms**, the replay warning marks the first failed comparison. Choose **QNX rows** to inspect the original process output or **Explain** to open a question for review before sending. At **6,160 ms**, the peak has its own alert. **Acknowledge** records that you saw the event and leaves the failed assertion intact. The passing study has no warning.

The local ECG Dashboard and 3D bench also follow native receiver transitions. Replaying a stale sequence raises a warning. Disconnecting the simulated source raises an urgent signal-loss alert after the configured timeout. Select **Live** to restore the feed. These alerts describe simulated telemetry and engineering checks only.

## Why the build failed

The test compares the absolute gap in retained cerebral tracer between two simulated airway settings. Every sample meets the fixed budget. A second rule catches a regression that the budget alone would miss.

| At 5,840 ms | Comparison | Verdict |
| --- | --- | --- |
| Budget | New gap 0.00833487 U ≤ limit 0.03000000 U | **PASS** |
| No worse | New gap 0.00833487 U > previous gap 0.00783442 U | **FAIL** |

[![Absolute tracer gap at 41 recorded samples. The first increase is 0.00050045 U at 5,840 ms. The largest is 0.01523804 U at 6,160 ms.](evidence/replay-comparison.svg)](evidence/paired-ci.junit.xml#L425-L448)

The shaded region covers the 24 failed comparisons. [Inspect the JUnit evidence](evidence/paired-ci.junit.xml#L425-L448) · [Read the chart generator](tools/plot_replay_checks.py) · [Compare the independent capture](evidence/qnx-repeat-comparison.json)

## Reproduce both examples

From the repository root, run one command with Python 3 (3.12 recommended). Use a fresh output directory for each saved run. On Windows, substitute `py` for `python3`. The checks use the standard library and the bundled recordings.

```sh
python3 tools/check_replay_examples.py --out-dir build/replay-examples
```

Open `regression/review.html` or `control/review.html` under the output directory. To rerun without saving files, omit `--out-dir`. The [automated check](.github/workflows/replay-examples.yml) succeeds only when the expected outcomes reproduce.

| Evidence | What a successful run verifies |
| --- | --- |
| [Regression](evidence/no-worse-5840.replay.zip) | Exactly 24 of 82 checks fail, at the expected sample times |
| [Independent repeat](evidence/qnx-repeat-candidate.json) | All 32,032 measured values match across four distinct worker receipts |
| [Control](evidence/budget-2480.replay.zip) | All 22 checks pass |

<details>
<summary>Run each CI job separately and inspect its exit code</summary>

Run each command independently. The regression exits with code 1. The control exits with code 0. Both write a self-contained HTML review, JUnit XML, a summary and the selected replay bundle.

```sh
python3 app.py --run-replay-ci evidence/no-worse-5840.replay.zip --compare-capture evidence/qnx-repeat-candidate.json --out-dir build/regression
python3 app.py --run-replay-ci evidence/budget-2480.replay.zip --out-dir build/control
```

The [manual workflow](https://github.com/jeerun/ECG-Replay-Lab/actions/workflows/replay-ci.yml) preserves each job’s exit code. Choose `passing-control` for a green run or `regression-with-repeat` to inspect the failed build. [CI and replay guide](docs/TOLERANCE-SWEEP.md#run-a-replay-ci-job)

</details>

## What runs on QNX

| Component | Responsibility |
| --- | --- |
| [QNX 8.0.0 target](docs/QNX-TARGET.md) | Native processes run the experiments and return measurements with process identities. The [ECG receiver](native/qnx.c) uses message passing and monotonic timer pulses to detect stale packets and silence. |
| [Key lab](tools/check_keylab.mjs) | Two QNX workers return 2,270 replies per run. The [native controller](native/keylab_target.c) checks the keys in memory. Python and JavaScript independently recompute the counts. |
| [Host verifier](replay_ci_job.py) | The host checks recorded output, rebuilds assertions, compares independent runs and exports a portable review. [Replay bundle format](paired_ci_bundle.py) |
| [Review interface](docs/WORKBENCH.md) | The graph, worker output and 3D views share a sample clock. Local AI answers from the report. Optional [hosted AI](cloudflare/README.md) explains the measurements. The verifier determines each verdict. |

[QNX IPC timing](docs/QNX-IPC-TIMING.md) · [Recorded target evidence](evidence/) · [10-minute replay lab](docs/CODELAB.md)

## Run it

For the full dashboard, install Python 3 and a C11 GCC or Clang compiler. Run the following from the repository root and open [the local dashboard](http://127.0.0.1:8765/).

```sh
python3 native/build.py host
python3 app.py
```

For live capture, the recorded configuration used an x86_64 QNX 8.0.0 guest on VirtualBox and QNX SDP 8.0 with `qcc -Vgcc_ntox86_64`. [Cross-build the native code](docs/NATIVE.md) and [install the guest programs](docs/QNX-TARGET.md) before connecting the host. The tracer comparison also uses AWK on the guest to run the [input window experiment](native/origin_window.awk).

| [Heart and brain](docs/STUDIO.md) | [Lung mechanics](docs/LUNG-MECHANICS.md) |
| --- | --- |
| [![Heart and brain linked by the circulation model](evidence/studio.png)](docs/STUDIO.md) | [![Lung volumes and flow curves in the desktop workbench](evidence/lung-mechanics.png)](docs/LUNG-MECHANICS.md) |
| Follow a pulse through the model and inspect the QNX timing. | Compare filling curves and follow the signal into the tracer study. |

[Full experiment guide](docs/WORKBENCH.md) · [Windows desktop](docs/DESKTOP.md) · [Verify and extend](docs/WORKBENCH.md#verify-and-extend) · [Deployment](cloudflare/README.md)

## License and data

The project code uses the [MIT License](LICENSE). Bundled software, anatomical models, reference recordings and datasets retain their own terms and credits.

[Three.js](web/THREE-LICENSE.txt) · [Heart](web/HEART-CREDITS.txt) · [Brain](web/BRAIN-CREDITS.txt) · [Lung](web/LUNG-CREDITS.txt) · [MRI](web/CINE-CREDITS.txt) · [EEG](web/BCI-CREDITS.txt) · [Transport](web/TRANSIT-CREDITS.txt)
