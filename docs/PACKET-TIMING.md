# Test packet delivery in your application

[Run a live browser test](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery) · [Compare two screens](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=bug) · [Open your data](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=file)

A monitor shows the latest value it receives. When packet 71 arrives after 72, should the screen go back to 71? A firmware team can test delivery and a UI team can test what the receiver did about it. Only sequence numbers and timestamps are needed.

## Try it in under a minute

1. In the simulation, select **Run live test → Inject delay**. The browser sends generated messages over a local `MessageChannel`, delays one and measures the actual arrival times. The capture stops when that message returns.
2. Read **If unchecked** and **With guard**. The first assumes a receiver that displays every arrival. The second keeps the last accepted number. Neither is a measurement of a physical display.
3. Raise **Time limit** from 100 to 500 ms. A packet can be under the new limit and still out of order. Select points on the graph, move the slider or use the arrow buttons.
4. Choose **QNX example → Compare fix**. Both input streams have the same late packet. One screen went back to 71. The second kept 72. Switch between **Transport** and **Display** to see why one check still fails.
5. Select **View IPC** to inspect the sender, monitor, decision and native request time. **IPC timing → Browser to QNX** opens the result of a separate browser capture sent to a QNX guest.

The [3D anatomy and wrist study](SIGNAL-LINKS.md#test-a-wrist-fix) use recorded synthetic signals. The live test creates fresh local messages. QNX examples in the public viewer are saved runs. On a configured local installation, **Run on QNX** executes a new native test.

## Capture your own stream

Choose **Open file → Get C & JS recorders**. The ZIP includes the standalone C11 test, a C recorder example, a JavaScript module, a Node example and a failing trace. No account, npm package or API key is needed. Keep application measurements and personal identifiers out of these files.

Log one row per arrival in receive order. Use one sequence space, one clock and one reset epoch. The optional fourth column is the number the application left on the screen after processing this arrival. Use `-` for a blank. An asynchronously painted display needs an application-level observation point that associates the displayed number with that arrival.

```csv
sequence,sent_us,received_us,displayed_sequence
70,0,2000,70
72,24000,39000,72
71,12000,172000,71
73,180000,185000,73
```

[Bug CSV](../examples/packet-timing/bug.csv) · [Fixed CSV](../examples/packet-timing/safe.csv) · [Browser capture](../examples/packet-timing/browser.csv) · [Matching QNX result](../examples/packet-timing/qnx-result.txt)

- Three columns are enough to check delivery. Add `displayed_sequence` to check the receiver. The browser selects **Display** for four columns. Use `--check display` explicitly on the command line. The default CLI check for CSV is **Transport**.
- Timestamps are unsigned integer microseconds up to `9007199254740991`. Use a common monotonic clock. Never subtract unsynchronized device and host timestamps. Receipt must be at or after send. Ties keep file order.
- Sequence and displayed numbers are unsigned 32-bit integers. Plain ASCII decimal with no leading zeroes, padding or extra columns. Use LF or CRLF. Each file holds 1 to 20,000 arrivals, up to 3 MiB.
- The public viewer parses files in the tab. The local native buttons send numeric metadata to the configured host or guest only when clicked. A downloaded kit, log or offline replay contains those numbers and times. Keep it in an appropriate location.

### JavaScript

Run `node record.mjs > observed.csv` in the extracted kit to write the four-row example. For a fresh measurement, pass a stamp along with a message in your own application. Keep both calls to the clock in the same time domain.

```js
import {createPacketRecorder} from "./packet-recorder.mjs";

const trace = createPacketRecorder({display: true});
const stamp = trace.mark(71);                // Record at send
// Deliver the message and its stamp through the system under test.
const arrived = trace.now();                 // Capture immediately on arrival
const shown = receiver.handle(stamp.seq);    // Application returns the displayed ID or null
trace.add(stamp.seq, stamp.sent, arrived, shown);
// After the run, save trace.csv() as observed.csv.
```

Use `createPacketRecorder()` and omit the fourth argument to measure transport alone. `trace.size` reports how many arrivals are saved. The recorder rejects overflow. Create a new recorder when the stream resets.

### C11

Build the recorder example with `cc -std=c11 -O2 record.c -o record`. Run `./record > observed.csv`. For an instrumented test build, define `ECG_DELIVERY_LIBRARY` before including `delivery.c`. Collect structs in a bounded buffer and flush it outside the timing-critical path.

```c
#define ECG_DELIVERY_LIBRARY
#include "delivery.c"

static struct delivery_record rows[1024];
static size_t used;

int observe(uint32_t id, uint64_t sent_us, uint64_t received_us,
            int visible, uint32_t on_screen) {
    if (used == sizeof rows / sizeof rows[0]) return -1;
    rows[used++] = (struct delivery_record){id, sent_us, received_us, visible, on_screen};
    return 0;
}

int save(FILE *out) {
    return delivery_write_csv(out, rows, used, 1);
}
```

Use one owner for the buffer. Set `visible` to 0 for a blank screen. The final `1` includes the observation column. Change it to 0 for delivery alone. To reuse the policy in a software test, zero a `struct delivery_state` per stream and call `delivery_step(&state, id, sent_us, received_us, budget_us)` after validating timestamps. Its return value is a bit mask. Keep the observed UI value independent of this reference check.

## Replay locally

In the extracted kit, run the commands separately. A deliberately faulty test exits 1 and still produces a complete result. The ZIP's **START HERE.txt** contains the command for the exact settings you selected.

```sh
cc -std=c11 -O2 delivery.c -o delivery
./delivery --budget-us 100000 --check display < observed.csv > result.txt
echo $?
```

Open the CSV in the viewer and choose **Export test → Check result.txt**. The viewer compares every input, decision and summary with the selected run. **Open file** also accepts a native log by itself. It verifies consistency, but an imported log is not proof of who ran the executable. The bundled QNX recordings and C source have pinned SHA-256 hashes.

To use the local workbench from a source checkout, run `python native/build.py host`, then `python app.py`. Open [the local timing view](http://127.0.0.1:8765/anatomy?view=simulation&panel=delivery). Select **Inject delay → Run on host C**. The Windows desktop package includes that executable. For fresh native timestamps, choose **QNX example → IPC timing → New host timing**.

## Run on a QNX guest

Use an isolated QNX 8.0.0 x86-64 test guest with a trusted SSH configuration, a pinned host key, noninteractive authentication and the utilities used by [the transfer helper](../tools/guest_probe.py). The target needs a writable, executable temporary directory and OpenSSL. The host needs a C11 compiler and QNX SDP 8.0 to cross-build. Set up the SDP environment first. Replace `lab-guest` with a known SSH alias.

```sh
python native/build.py host
python native/build.py delivery-qnx
python app.py --delivery-ssh lab-guest
```

Use `--ssh-config path/to/config` for a separate config. The existing `--qnx-ssh` workbench also uses its guest when the delivery executable is built. With `--delivery-ssh` only the packet test uses the guest. No permanent installation of the monitor on the guest is needed for this mode.

In [the local timing view](http://127.0.0.1:8765/anatomy?view=simulation&panel=delivery), select **Inject delay → Run on QNX**. Compare the returned result with the selected point. **View IPC** shows the native reply for that arrival. To measure a new delay inside the guest itself, select **QNX example → IPC timing → New QNX timing**. The SSH destination and executable are chosen on the host. The browser supplies only the check, limit and numeric rows. No remote test endpoint is offered by the public site.

[![Local browser test on a QNX guest showing matching decisions, one late packet and the native request time.](../evidence/qnx-delivery-live.png)](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=bridge)

With Node.js 22.12+ on the host, the following commands reproduce a run without opening a browser. The first example deliberately fails, the second passes. Use a new output filename on each run.

```sh
python tools/capture_delivery.py --qnx-ssh lab-guest --out timing.txt
python tools/capture_delivery.py --qnx-ssh lab-guest --input examples/packet-timing/safe.csv --check display --out receipt.txt
node tools/check_delivery.mjs --input examples/packet-timing/safe.csv --result receipt.txt
```

For manual deployment, compile `delivery.c` from the kit with `qcc -Vgcc_ntox86_64 -std=c11 -O2 delivery.c -o delivery`. Copy the executable and CSV to the guest. Run the command in the kit. `./delivery --demo` makes eight fresh arrivals with intentional delays, a repeated packet and a reversed pair.

## Interpret the result

The monitor receives only the sequence and two times. It compares with the last accepted arrival. A rejected packet leaves the reference state unchanged. The first rejected arrival leaves the display blank. A sample exactly at the time limit passes the age check. The limit is adjustable from 0.001 to 60,000 ms. It is a software-test setting.

| Bit | Meaning |
| --- | --- |
| 1 | The packet age exceeds the inclusive limit. |
| 2 | The packet repeats the last accepted number. |
| 4 | The sequence moved backwards, including an ambiguous jump of exactly half the 32-bit range. |
| 8 | The sequence moved forward but send time went backwards. |

Age can combine with another reason. A packet with two reasons counts as one hold. Forward gaps are allowed, including a valid wrap from `4294967295` to `0`. This check cannot infer lost packets, missing final samples, a frozen display between arrivals, correct sensor values or timing guarantees from a single run. The p95 is the nearest-rank age across all arrivals. The plot shows a moving window, and the result covers the entire CSV.

The [QNX implementation](../native/delivery.c) uses a sender and a separate monitor. The sender calls [MsgSend](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgsend.html). The monitor calls [MsgReceive](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgreceive.html), checks the packet and replies. The sender measures the call with `CLOCK_MONOTONIC`. Every event line ends with that round trip in nanoseconds. A host-only build uses an in-process call and records zero for IPC.

In the [browser-to-QNX run](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=bridge), #16 reached the browser **281.5 ms** after send. By then #20 had arrived. QNX replayed those timestamps and replied in **1.288 µs** for that row. The two intervals measure different operations. The reply time excludes transport to the guest and the injected browser delay. The measurement belongs to one test VM.

[![The selected QNX event with separate arrival and round-trip measurements.](../evidence/qnx-delivery-ipc.png)](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=bridge)

## Add a regression check

Use Node.js 22.12 or later in the repository. No package installation is needed. Build the viewer once for HTML exports. The optional browser report opens on the first failing arrival and works offline.

```sh
python tools/build_organ_offline.py
node tools/check_delivery.mjs --input examples/packet-timing/bug.csv --check display --junit bug.xml --html bug.html --kit bug.zip
node tools/check_delivery.mjs --input examples/packet-timing/safe.csv --check display --json safe.json
node tools/check_delivery.mjs --input examples/packet-timing/browser.csv --result examples/packet-timing/qnx-result.txt
```

Use `--input -` to read stdin, `--input result.txt` for a native result, or `--example bug|safe|demo|bridge` for a bundled run. `--result` checks a separate native receipt against the full CSV and the effective settings. Selecting a different budget when replaying a standalone log computes a new host result. Existing output files are preserved.

| Exit | Meaning |
| --- | --- |
| 0 | The selected check passed. |
| 1 | Valid test, failed check. Transport fails on any held packet. Display fails only when an observed number differs from the expected number. |
| 2 | Bad data or settings, mismatched receipt, unavailable target or output error. |

### GitHub Actions

After checkout and Node setup, run the [composite action](../action.yml) in your own workflow. Use an audited full commit SHA when referencing this tool from another repository, as recommended in [GitHub’s secure use guide](https://docs.github.com/en/actions/reference/security/secure-use).

```yaml
- name: Verify the screen after each arrival
  id: packets
  uses: jeerun/ECG-Replay-Lab@7a0eeb0071a8c7e5f3faa1bf738a475cadcdf978
  with:
    trace: tests/receiver.csv
    check: display
    budget-ms: '100'
- name: Read the result
  if: always() && steps.packets.outputs.reports != ''
  env:
    REPORTS: ${{ steps.packets.outputs.reports }}
  run: cat "$REPORTS/result.json"
```

The example pins the first release of this check. Replace `tests/receiver.csv` with the relative path to the file generated by your application test.

The [project workflow](../.github/workflows/replay-examples.yml) uses `uses: ./` to test this checkout. Paths are relative to the consuming workspace. The optional `result` accepts a log from `delivery.c`. The action returns `verdict`, `line` and `reports`, writes `junit.xml` and `result.json` in a temporary folder, and annotates the first failure. Invalid input exits 2. Only `kit: 'true'` writes a reproduction ZIP with the full trace. Reports and workflow logs can still contain packet metadata. The action has no upload step and requires no API key.

These experiments test software behavior with synthetic inputs. They do not validate a medical device or make clinical decisions.
