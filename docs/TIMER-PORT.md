# When a successful timer call turns the watchdog off

While building the wrist watchdog, the receiver waited indefinitely for a pulse. The code compiled with warnings treated as errors. Both timers had been set successfully. A small C program isolates the problem without waiting for any pulse.

## Follow the two fields

The [example](../native/timer_layout.c) intends to arm one two-second timer. `timer_settime` reads the first expiry from `it_value` and the repeat period from `it_interval`. A zero first expiry disarms the timer. See the [QNX API](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/t/timer_settime.html) and the [Linux API](https://man7.org/linux/man-pages/man2/timer_settime.2.html).

In the measured QNX 8 x86-64 build, `it_value` starts at byte 0 and `it_interval` at byte 16. The Linux x86-64 build expects the reverse order. The positional initializer `{{0, 0}, delay}` puts the delay in the second member. A zero return code from `timer_settime` is valid in either case.

## Check the source on a host

Run from the checkout root with Node.js 22 or later. Use a fresh output name. The first check exits 1, even when it writes a suggested fix. Review the diff and run the second command separately.

```sh
node tools/check_timer.mjs --file native/timer_layout.c --diagnostics --sarif timer.sarif --from linux --fixed named.c
node tools/check_timer.mjs --file named.c
```

The original source is unchanged. `--from linux` describes the **intended source layout**. Use `--from qnx` if the programmer intended the first member to be the first expiry. The checker inserts the two field names without moving the expressions. Check that the chosen names reflect the intended behavior.

This small source check covers direct braced `struct itimerspec` declarations and compound literals. It skips comments and quoted text. A named initializer or a recognizable all-zero initializer passes. A positional pair requires review even if its two expressions happen to be identical. The checker only offers edits for whole braced fields or simple identifiers declared as `struct timespec`. It does not preprocess, resolve scopes, expand aliases or check C types. It can inspect inactive source branches. Review macro-dependent and more complex code by hand. An unsupported file, invalid arguments or an output conflict exits 2.

## Confirm on two systems

Use either command on the indicated host. Both compile the repository sample and its checked rewrite. The SSH version needs a host with QNX SDP 8 configured, a verified SSH alias and the [guest setup](QNX-TARGET.md). No app data or user-provided C file is accepted by the capture script.

```sh
python3 tools/capture_timer.py --linux --out linux.json
python tools/capture_timer.py --qnx-ssh TARGET_ALIAS --out guest.json
```

The [guest receipt](../evidence/qnx-timer-layout.json) and the [Linux receipt](../evidence/qnx-timer-linux.json) from [this CI run](https://github.com/jeerun/ECG-Replay-Lab/actions/runs/49134189364) record the same two input hashes. Each `TIMER1` row lists the system, sizes of `timespec` and `itimerspec` in bytes, offsets of `it_value` and `it_interval`, assigned value and interval in nanoseconds, return code, and remaining nanoseconds from `timer_gettime`. The remaining time can vary. The program uses `SIGEV_NONE`, checks immediately and deletes the timer. It exits 1 if disarmed and 0 if armed. This check covers setup. The [watchdog experiment](WATCHDOG.md) measures when both receivers check a pending request.
