# Find a swapped pair in a QNX replay

**Time** 4 minutes · **Tools** A browser and, optionally, a C11 compiler

A display can show the expected total while both inputs have the wrong identity. This exercise uses two recordings of synthetic signals in a QNX 8 guest. The fault is injected in the test application. The results test software behavior.

## 1. Hold the time fixed

[Open the crossed inputs at 2.380 s](https://ecg-replay-judges.ember-hosted-preview.workers.dev/?view=simulation&camera=chest&channel=left&mode=faults&ms=2380&panel=assistant). The two channels carry changes of 168.7 and 44.0 mL. The left input receives the right channel ID and vice versa. Their combined value stays at 212.7 mL. The reference monitor withholds both values.

In **Ask AI**, ask “When does it recover?” The monitor rejects this link on 50 consecutive 4 ms display ticks. It accepts the next pair at 2.580 s. A pair arrives every 20 ms, so those 50 ticks represent ten bad pairs. Select **See recovery** to inspect the boundary.

## 2. Check the message

Return to [the same frame](https://ecg-replay-judges.ember-hosted-preview.workers.dev/?view=simulation&camera=chest&channel=left&mode=faults&ms=2380&panel=assistant&check=ipc). **Replay IPC** follows the sensors publisher (PID 2154522) to the server (PID 2150425). The instrumented kernel recorded send, receive and reply at trace lines 7192, 7195 and 7196. The event span is 0.928 µs. The 2.380 s position belongs to the synthetic playback clock. It cannot be used to time the kernel.

The [C monitor](../native/signal_links.c) and its [packet checks](../native/sensor_guard.c), together with the [host validator](../web/signal-link-data.js), check signal identity. The kernel provides message passing and the [recorded events](../evidence/qnx-signal-links.json).

## 3. Try to beat the total

[Compare the checks](https://ecg-replay-judges.ember-hosted-preview.workers.dev/?view=simulation&camera=chest&channel=left&mode=faults&ms=2380&panel=assistant&check=rules) or ask “Would a total alone catch the lung swap?” Select **Test all four rules**. Predict which test will perform better before opening it.

| Receiver check | Bad pairs missed out of 27 | Good pairs withheld out of 813 |
| --- | ---: | ---: |
| Rounded total | 14 | 0 |
| Channel IDs | 17 | 0 |
| IDs and source rows | 4 | 0 |
| All fields | 0 | 0 |

Why does the second check lose? It detects the ten swaps but lets thirteen stale rows and four precision errors pass. Inspect **Precision loss** at 6.080 s. The rounded display conceals a one-bit change. Matching all fields uses a known replay fixture as the reference.

The web assistant selects a check. [The browser](../web/simulation-pairs.js) recomputes it from both runs and compares it with [the native C output](../evidence/qnx-lung-pairs.json). Use Local AI to keep questions on your computer. The same tests also work directly from the controls.

## 4. Run it on a host

Select **Get C test**, save `lung-pairs.c` in an empty directory and run each command separately.

```sh
cc -std=c11 -O2 lung-pairs.c -o lung-pairs
./lung-pairs total
./lung-pairs exact
```

The total check returns 1. Look for `missed=14` and `first_ms=2380`. The exact check returns 0. Try `./lung-pairs all` for the full table. In that mode the exit status follows the exact rule. To test your own logic, change `accept_pair` and rerun the same fixture.

## 5. Repeat on QNX 8

In an activated QNX SDP 8 shell, cross-compile for the x86-64 guest.

```sh
qcc -Vgcc_ntox86_64 -std=c11 -O2 lung-pairs.c -o lung-pairs-qnx
```

Copy the executable to your QNX target and run `./lung-pairs-qnx all` there. Compare all four rows. The [capture utility](../tools/capture_pair_rules.py) automates the host and guest runs with a configured local SSH alias. The published file includes hashes of the source, executable and replay.

Next, [find a correct reply that misses a deadline and report it in CI](REPLY-LAB.md).
