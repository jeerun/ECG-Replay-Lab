# Time a QNX 8 message and test it in CI

A display test passed on Windows. It also passed a three-packet replay on QNX. Would you merge the change?

In this lab, you will follow a message between two QNX processes, locate a missed update and turn two recordings into a repeatable check. At the end you will have a CSV for investigation and a JUnit report for continuous integration (CI).

| Path | What you need | What you will do |
| --- | --- | --- |
| [Browser](#1-find-a-fast-wrong-reply) · 3 min | A browser, no account | Decide which replies are wrong and which are late. |
| [Local replay](#3-turn-the-recording-into-a-test) · 5 min | Node.js 22.12+ and a [checkout](https://github.com/jeerun/ECG-Replay-Lab) | Reproduce both decisions offline. No package installation. |
| [New capture](#5-record-your-own-receiver-on-qnx) · optional | QNX SDP 8.0, a test target and a host compiler | Instrument your own C receiver and repeat the experiment. |

The packet data is synthetic. The included message logs were recorded on an x86-64 QNX 8.0 guest. The 1 ms threshold is an example you can change. Keep it separate from the age of a simulated sample.

## 1. Find a fast wrong reply

[Open the trial receiver](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=validate). Compare the four results. The reduced check replays a small input that triggered an earlier bug. The full check replays 20,000 packets from the beginning.

1. Find the first mismatch on **Full · QNX**. Select **Trace QNX**. Follow the sequence number across the four columns.
2. Select **Next error** twice. Write down the three arrival numbers. What state could repeat at this interval?
3. Open [the trial receiver](../examples/packet-timing/slot-zero.h#L11-L21). Predict the result when `slot` starts at 255 and the receiver accepts the next packet.

<details>
<summary>Check your prediction</summary>

The first three misses are #256, #512 and #768. On the first one, the client sent #256 and the receiver got #256. The application returned #255 in 1.451 µs. The receiver increments an 8-bit unsigned counter and skips publication when it wraps to zero. That dropped 78 updates in 20,000 arrivals. The Windows path bypasses this deliberately faulty branch.

The application needs to publish each accepted sequence, including the one at slot zero. A test that exercises only three arrivals from an empty receiver never reaches the first wrap.

</details>

## 2. Locate a late correct reply

[Open the corrected receiver with a 1 ms limit](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=deadline). Both plots follow the same input. Each dot represents a **complete synchronous request**. Select **Ask about this** → **Local AI** → **Were late replies also wrong?** The browser counts both runs. Select the **1** in the **Correct / Late** cell to open the matching message. **View run 2 trace** also goes straight there.

[![Two QNX runs. Packet 4955 has the right display in both runs and exceeds one millisecond only in the second.](../evidence/qnx-reply-limit.png)](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=deadline)

Read the [client](../native/receiver_ipc.c#L43-L57) and [receiver](../native/receiver_ipc.c#L81-L99). They share a [monotonic clock](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/c/clock_gettime.html) on one guest. The client waits in [MsgSend](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgsend.html). The receiver takes the receive ID from [MsgReceive](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgreceive.html) and uses it in [MsgReply](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgreply.html) to answer that client.

```text
Client       t0 •── MsgSend ───── waits for reply ──────• t3
                  ╲                                    ╱
Receiver           MsgReceive ──• t1 ── work ──• t2 ── MsgReply
```

**Which interval would you investigate first?** Add the three intervals for packet #4955. All values below are integer nanoseconds. One millisecond is 1,000,000 ns.

| Interval | Run 1 | Run 2 |
| --- | ---: | ---: |
| t1 − t0 · before send to just after receive | 788 | 1,299,017 |
| t2 − t1 · between receiver timestamps | 33 | 121 |
| t3 − t2 · before reply to just after return | 983 | 1,811 |

<details>
<summary>Show the calculation and its limits</summary>

Run 1 took 1,804 ns. Run 2 took 1,300,949 ns. By t1, elapsed time exceeded the example limit by 299,017 ns. The final excess was 300,949 ns. Both replies returned #4955.

Investigate the path up to t1 first. A user-space interval includes scheduling and instrumentation. These four timestamps cannot identify the cause, isolate kernel execution time or prove a worst-case bound. To test a scheduling hypothesis, collect a kernel trace of a new run and correlate the client and receiver threads.

</details>

## 3. Turn the recording into a test

Run each command separately from the repository root in a fresh checkout. The tool writes **new files only**. Use fresh paths when repeating an export. Each line below is one command on Windows, macOS or Linux.

```sh
node tools/check_fix.mjs --example guard --require-qnx
node tools/check_fix.mjs --example trial --require-qnx --max-reply-us 1000
node tools/check_fix.mjs --example guard --require-qnx --max-reply-us 1000 --junit reply.xml --reply-csv replies.csv --report review.json
```

| Command | Display | Time | Expected exit |
| --- | --- | --- | ---: |
| Corrected build, display check | Pass | No limit | 0 |
| Trial build, 1 ms | Fail | Pass | 1 |
| Corrected build, 1 ms | Pass | Fail | 1 |

Open `reply.xml` and find the failing test case. Use its CSV line number to locate the matching record in `replies.csv`. The first line contains column names. To print that row without a spreadsheet, run

```sh
node -e "const s = require('node:fs').readFileSync('replies.csv','utf8').split(/\r?\n/); const row = s[4955].split(','); s[0].split(',').forEach((key,i) => console.log(key,row[i]))"
```

Look for `display_pass true` and `run_2_over_ns 300949`. The arrival number and the packet ID happen to agree here. In a reordered stream, locate the arrival by `csv_line`.

**Boundary challenge.** Predict the exits if the limit equals the slowest recorded reply and if you lower it by one nanosecond.

```sh
node tools/check_fix.mjs --example guard --require-qnx --max-reply-us 1300.949
node tools/check_fix.mjs --example guard --require-qnx --max-reply-us 1300.948
```

<details>
<summary>Check the boundary</summary>

Expect 0, then 1. Equality passes. The verifier converts the threshold to integer nanoseconds before comparing. Choose a real budget from your application requirements before running a new test.

</details>

## 4. Hand off the same case

Give a teammate the full test and two recorded runs. These commands extract the original records from the bundled examples. They do not start a guest.

```sh
node tools/check_fix.mjs --example guard --require-qnx --capture validation.json
node tools/check_receiver_ipc.mjs --example guard --capture trace.json
node tools/check_receiver_ipc.mjs --example guard --repeat --capture trace-repeat.json
```

[Open **My results**](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=results) and select all three JSON files together. Choose **Reply limit**, then **Late · 1** to find the same failure. The browser checks these files locally. For the equivalent offline check, run

```sh
node tools/check_fix.mjs --input validation.json --trace trace.json --repeat-trace trace-repeat.json --require-qnx --max-reply-us 1000
```

**Try to break the check.** Supply `trace.json` for both runs. Predict whether your CI job will accept the evidence.

```sh
node tools/check_fix.mjs --input validation.json --trace trace.json --repeat-trace trace.json --require-qnx --max-reply-us 1000
```

The first check returns 1 for the late reply. The duplicate returns 2 for invalid evidence. A repeat needs distinct log contents for the same reported executable and input. The verifier checks the relationships between files. Keep your own trusted build and capture records for provenance.

## 5. Record your own receiver on QNX

Use a [configured QNX 8.0 guest](PACKET-TIMING.md#run-on-a-qnx-guest) and [the receiver interface](PACKET-TIMING.md#test-your-c-function-from-a-checkout). You need Python 3, a host C compiler, QNX `qcc` and SSH. Use only trusted C code on an isolated development target.

Start with the supplied failure and the built-in guard. Replace `lab` with your SSH alias and use new output paths. On Windows, you can use `py -3` in place of `python`. If you use a separate SSH configuration, pass `--ssh-config path/to/config` to both commands that connect to the guest.

```sh
python examples/packet-timing/make_limit.py packets.csv
python tools/isolate_receiver.py --input packets.csv --receiver examples/packet-timing/stuck-on-target.h --compare-guard --qnx-ssh lab --out tested
python tools/trace_receiver.py --input packets.csv --qnx-ssh lab --repeat --out traced
node tools/check_fix.mjs --input tested/validation.json --packets packets.csv --trace traced/trace.json --repeat-trace traced/trace-repeat.json --require-qnx --max-reply-us 1000 --junit timing.xml --reply-csv timings.csv
```

Check `tested/isolation.html`. The original receiver fails at input line 20001. Three arrivals are enough to reproduce that failure. The guard should pass the reduced and full display checks. The trace command builds one QNX executable and runs it twice. The last command checks both recordings. Its timing verdict can change on a fresh run.

**Compare the replay to your new capture.** On a fresh boot of our one-vCPU QNX guest, both runs passed the 1 ms check. The maximum round trips were 953.278 µs and 745.727 µs. The recorded QNX executable and input hashes matched the example in step 4. Rechecking a saved log reproduces the original verdict even if the next run behaves differently.

**Use your own code.** Replace the original header with one that reproduces a display failure. Replace `--compare-guard` with `--corrected new.h`, add `--receiver new.h` when tracing and add `--candidate new.h` to the final check. Keep the input and age policy the same across commands. Use the [build-check action](PACKET-TIMING.md#require-complete-qnx-traces-in-github-actions) to enforce your chosen limit and retain reports even on a failed job.

## 6. Compare the saved failure with a fresh capture

If you used the supplied guard in step 5, keep the three files from step 4 in your working directory. Run this command once from the repository root.

```sh
node tools/compare_replies.mjs --input validation.json --before . --after traced --max-reply-us 1000 --html comparison.html --report comparison.json --csv arrivals.csv
```

The command reads `trace.json` and `trace-repeat.json` from both directories. It verifies four different log digests, matches each run to the full validation and requires the same reported QNX executable in both captures. A changed receiver or different input requires its own validation. Use [Compare two builds](PACKET-TIMING.md#compare-two-builds) for that experiment.

Open `comparison.html` offline. Select **Late before only**, **Late in both captures** or **Late after only**. A greyed-out option has no matching arrival. Choose a graph peak to see the slowest recorded reply in that column. Use the arrival field for an exact input row, including when sequence IDs wrap.

The headline counts individual replies. The filter counts **arrival positions**. A single arrival late in all four runs contributes four late replies and one match in **Late in both captures**. Preview another limit and reset it. Only the command-line limit controls the saved verdict.

The example should exit 1 because the first capture already failed. A later pass cannot erase it. Exit 0 requires every display check and all four timing runs to pass. Exit 2 means the evidence or setup needs attention. The HTML contains packet IDs, displayed sequences, hashes and relative timings. Keep reports for private inputs within your team.

**Finish the lab** by writing down the two test outcomes, the first failing input line, the interval to investigate and one conclusion the timestamps cannot support. A teammate should be able to reproduce your verdict offline with the files from step 4.
