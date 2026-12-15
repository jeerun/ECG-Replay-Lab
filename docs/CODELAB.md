# Catch a replay on QNX

For a receiver timing exercise, [time a QNX 8 message and test it in CI](REPLY-LAB.md). You can complete the browser and command-line sections with the included recordings.

Two displays receive the same synthetic ECG. One keeps showing 72 BPM when the source starts repeating old packets. Can you identify the first repeat from the receiver's records? Can you prove that the monitor detects silence while its client is idle?

Allow 10 minutes and start PowerShell 7 in the project directory. The first two exercises use the recorded QNX run included in the repository. To repeat the target experiments, you also need Python 3, OpenSSH and a reachable QNX 8 guest with `/tmp/ecg-qnx` installed. The commands below use the lab's SSH alias and config file. Substitute your own alias and config path for another guest. [Target setup](NATIVE.md)

## 1. Predict what the receiver will see

The preset sends new data for 5 s, repeats the preceding 3 s of data for 6 s, disconnects for 2 s and resumes acquisition for 4 s. Write down the expected states and decide which transition can occur without an incoming packet. Then compare the runner's predictions with the monitor's observations.

```powershell
$run = Get-Content -Raw evidence/qnx-preset.json | ConvertFrom-Json
$run.expectations | Format-Table stage,state,at_ms
$run.transitions | Format-Table state,at_ms,trigger_seq
```

`expectations.at_ms` is the runner's nominal schedule. `transitions.at_ms` comes from the guest's monotonic clock and is relative to reset. The recorded order is LIVE, STALE DATA, SIGNAL LOST, LIVE. SIGNAL LOST has an empty `trigger_seq`. With a 40 ms packet period, the final replay packet is due at 10,960 ms. A 500 ms silence timeout predicts loss at 11,460 ms.

## 2. Identify the packet that fooled the basic display

```powershell
$seq = $run.examples.replay.seq
$run.ledger_columns -join ' | '
foreach ($row in $run.ledger) { if ($row[2] -eq $seq) { $row -join ' | ' } }
$run.cadence | Where-Object stage -eq 1 | Format-Table intervals,mean_ms,max_ms
```

Find acquisition 51. It appears once during LIVE and twice during REPLAY. Each row has a later `arrival_ns`, and all three share the same sample digest. The first repeat arrives after acquisition 125 has already been accepted. Inspect `$run.examples.replay.high_water` and the 149 delivery intervals in the replay stage. The signal still arrives roughly every 40 ms. This experiment depends on the source preserving acquisition identity during replay.

```powershell
$loss = $run.metric_samples.loss_ms[0]
($loss.to_ns - $loss.from_ns) / 1e6
$run.clock_resolution_ns / 1e6
```

The first number measures milliseconds from the **last received packet** to the loss transition. Subtract the configured 500 ms to find the timer's wake-up delay. The second number is the reported guest clock resolution in milliseconds. This run has one observation for each transition. Replay and recovery intervals smaller than the reported resolution should be described as **below 1 ms resolution**.

## 3. Observe a loss before the next poll

For this step, build with `py native/build.py qnx` and install that same `build/ecg-qnx` binary on the guest as `/tmp/ecg-qnx`. Keep the local copy so the probe can compare its digest with the target. Follow the [QNX build and transfer instructions](NATIVE.md). If you only have the recording, use the saved probe below.

```powershell
py native/check_transport.py --qnx-ssh ecg-bench --ssh-config build/target/ssh_config
```

The probe sends a duplicate, stays silent for 800 ms, then queries the receiver. Inspect `receiver_last_arrival_ns`, `receiver_loss_transition_ns` and `receiver_next_query_ns` in ascending order. A positive `loss_before_poll_ms` shows how long the transition was already recorded when the client returned. You can also inspect a [saved probe result](native-checks.json).

Follow `SIGEV_PULSE_INIT` to `timer_create(CLOCK_MONOTONIC, …)` in the native adapter. The timer sends a pulse every 10 ms. `MsgReceive` returns zero for a pulse and the matching pulse code calls `monitor_tick`. The monitor compares its clock with the last arrival and records the loss. The subsequent query retrieves the event. [QNX receive loop](../native/qnx.c) · [Freshness policy](../native/monitor.c)

## 4. Make a prediction and change one duration

Shorten the disconnect to 240 ms. Will you still see SIGNAL LOST? Run the modified plan with the same monitor and timeout.

```powershell
$plan = Get-Content -Raw scenarios/replay-loss-recovery.json | ConvertFrom-Json
$plan.steps[2].duration_ms = 240
$plan | ConvertTo-Json -Depth 6 | Set-Content -Encoding utf8NoBOM build/tutorial-short-gap.json
py app.py --qnx-ssh ecg-bench --ssh-config build/target/ssh_config --run build/tutorial-short-gap.json --evidence build/tutorial-short-gap-evidence.json
$result = Get-Content -Raw build/tutorial-short-gap-evidence.json | ConvertFrom-Json
$result.verdict
$result.transitions.state -join ' -> '
$null -eq $result.metrics.loss_ms
```

The target exercise produced `PASS`, `LIVE -> STALE DATA -> LIVE` and `True`. At nominal cadence the gap from the last replay packet to the next fresh packet is 280 ms, below the timeout. The missing loss measurement appears as JSON `null`. Compare both runs to explain which fault is visible immediately on delivery and which requires the clock to advance.

## Optional exercise — test a display without a connected guest

Open [Organ replay](https://ecg-replay-lab.pages.dev/organ-lab). Choose **Inject stale frame** for the heart. Write down the one-decimal readout before and after **Restore & retest**. Use **Scan all frames** to find how often a comparison of rounded values misses a one-row hold across all five windows. Follow the [instrumentation exercise](ORGAN-REPLAY.md#instrument-a-different-host) to run the same check in your build. Explain how a software presentation error differs from the replayed source packets in the first experiment.

## Challenge — detect the wrong process when time and value agree

Open [Swap workers](https://ecg-replay-lab.pages.dev/organ-lab?test=routing). Save the readout, restore routing and save again under a different name. Predict which two fields differ. Run the commands in the [worker exercise](ORGAN-REPLAY.md#swap-the-worker-at-the-same-time) with Node.js 22 or newer. Verify that the first observation fails even when its timestamp, index, number and text all agree. Explain why checking the left volume alone would test a different display binding.

## Challenge — choose the cache key

[Open the 48-request cache example](https://ecg-replay-lab.pages.dev/organ-lab?test=trace). Watch the three orange marks. Predict how many will remain if the widget includes sample time in its cache key. Select **Text + time** and open **QNX source rows & CLI**. Which field would distinguish the two rows if the PID were reused on a later run?

Switch to **Sample identity** and confirm all 48 matches. [Run the Python widget and Node checker](ORGAN-REPLAY.md#from-a-failed-job-to-a-portable-report) to share an offline failure with a teammate. As a final check, explain how the same visible text can coexist with three different failures and why a single report cannot establish a physical monitor's refresh time.

## Extra exercise · A correct reply that arrives late

Open [Priority lab](https://ecg-replay-lab.pages.dev/organ-lab?test=priority). At the 4 ms mark the fixed server has yet to deliver a value. Select **Inherit**. Why can the second call return the same pressure earlier? Try **No load** before inspecting the thread priorities. Select **8 ms load** again, then **Zoom to first reply** and **Play both**. Open the guest record and compare the sender, server and background thread priorities.

From the checkout, use Node.js 22 or later. The first command should exit 1. The next two should exit 0 on the bundled capture.

```powershell
node tools/check_priority.mjs --policy fixed --load busy --budget-us 4000
node tools/check_priority.mjs --policy inherit --load busy --budget-us 4000
node tools/check_priority.mjs --policy fixed --load idle --budget-us 4000
```

[Check the timing markers and reproduce the four conditions on a guest](QNX-EXPERIMENTS.md#can-the-same-reply-arrive-too-late).
