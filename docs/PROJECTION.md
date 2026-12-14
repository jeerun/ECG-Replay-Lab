# When do two displays agree again?

[Compare the films](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&camera=film&compare=1) · [Show the difference](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&camera=film&compare=1&subtract=1) · [Open the native runs](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&camera=film&compare=1&test=projection)

A screen can look plausible while it holds an old frame. In recording A, the primary publisher exits after frame 252. When the pulse path receives frame 300, the timer path is still showing frame 252. The model clocks differ by 960 ms. Twenty milliseconds later, both backups have delivered frame 301.

[![Linked synthetic frontal projections, receipt history, QNX process IDs, raw transcript lines and signal traces](../evidence/qnx-projection.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&camera=film&compare=1&pixel=188008)

## Inspect a pixel

1. In **QNX monitor**, select **X-ray** and **Compare gap**. **Bones** toggles both skeletal groups. **Standard**, **Lung** and **Soft** change display contrast on both films. R and L follow the model's sides.
2. Open **QNX proof**. In the default comparison, the largest brightness difference is at x 104, y 367, counted from the top left starting at zero. The pulse display reads 62 and the polling display reads 156. Move the cursor on the line profile or export the whole row as CSV.
3. **Show pixel** marks that position in both views. Click or tap a new point, then use **1×** to magnify around it. Drag a magnified image to pan both views. With the canvas focused, use arrow keys for one pixel, Shift plus an arrow for ten, or Escape to clear the probe.
4. **Subtract** overlays pulse brightness minus poll brightness on a dim reference. Blue means a negative difference and orange means a positive one. Tint saturates at ±48 brightness levels. The numbers use the full 8-bit inputs. The overlay is a rendering difference with no medical interpretation.
5. Select **First match** to go to the first common sequence after both backups start. **Peak gap** returns to the largest difference in right lung volume. That timestamp is selected by the signal difference, independently of image brightness.

| Recorded time from epoch | Pulse | Poll | Different pixels out of 262,144 | Maximum absolute difference |
|---|---:|---:|---:|---:|
| 6.001180957 s | 300 | 252 | 100,261 | 94 |
| 6.021311374 s | 301 | 301 | 0 | 0 |

These counts use the default window with bones visible. A matching image does not establish that every intermediate frame arrived. The [continuity check](CONTINUITY.md) tests sequence loss, lateness and kernel timing separately.

## Run a visual regression check

Use Node 22 or later. No npm dependencies or target connection are needed. Choose new output directories. The first command deliberately exits 1 and the second exits 0.

```sh
node tools/check_projection.mjs --at peak --max-pixel-delta 0 --out film-gap
node tools/check_projection.mjs --at rejoin --max-pixel-delta 0 --out film-match
```

For a single-file report, build the trusted offline template once and add `--html`. The second command below returns 1 and saves a working failure report. Open `Film-gap.html` without a server. Select **Check first match** to rerun the same visual check on the recovered images, then **Compare peak gap** to return. The **JUnit** button uses the same rule as the CLI.

```sh
python tools/build_organ_offline.py
node tools/check_projection.mjs --at peak --max-pixel-delta 0 --html Film-gap.html
```

Each directory contains lossless images of the two 512 × 512 displays, the signed overlay, a row CSV, JSON with the source identities and receipt times, JUnit and SHA256SUMS. Pixel hashes cover the unannotated grayscale bytes in row order. The browser and CLI use [the same renderer](../web/projection.js). The tests compare browser and CLI profile bytes and check the PNG contents against fixed pixel digests.

Use `--recording A|B|K|T|K2|T2` and `--case early|late` to select a capture. Specify `--ns` instead of `--at` for a particular relative timestamp. For example, the following command exports the original probe row with bone suppression.

```sh
node tools/check_projection.mjs --ns 6001180957 --row 367 --no-bones --window standard --out film-soft
```

The row defaults to the largest absolute difference. For identical screens, the profile uses the probe from the volume gap when available. The optional `--max-pixel-delta` sets an inclusive limit from 0 through 255. Without it, the command verifies the recording and reports the differences. Exit 2 indicates a bad argument, an integrity failure or an output error.

## Separate the three jobs

**QNX message delivery** comes from the [publisher handoff](CONTINUITY.md). Each display holds the newest message received by the cursor time. The screen uses the two lung values in the payload. The sequence also selects the corresponding modeled left ventricular volume. The handoff probe sends four signal values per slot and never transmits an image.

**QNX projection** is a separate recorded batch job. A host cross-builds [projection.c](../native/projection.c) with qcc. Two invocations on a QNX 8.0.0 x86_64 VM project the same registered mesh. Each uses 974,130 unique input triangles, processed 5,213,986 times across the motion phases. Each output has 70 planes of 512 × 512 bytes. The collector hashes the executable and input on the guest before running, checks every layer record and compares all 18,350,080 output bytes with a host build. The [manifest](../evidence/qnx-projection.json) includes the three matching raw digests.

The sum of the ten measured layer times was 1.527016641 s, then 1.452495890 s. Each interval uses CLOCK_MONOTONIC from just after the layer header through mesh reads, projection and writes to the output stream. The last stream flush, network transfer and display work are outside the measurements. These are observations from that VM. They do not measure replay frame rate or establish a deadline guarantee.

**Host display** starts with the authenticated [plane pack](../web/projection.bin). Inside each layer the pack stores a first plane and successive byte differences modulo 256, compressed with gzip. The viewer checks both the pack and the reconstructed raw bytes. It interpolates the nearest projected phases per ray, blends the sides at the midline, maps the result to display contrast and applies fixed detail enhancement and grain. The same setting applies to both paths. Zoom, markers and text stay outside the pixel test.

## Rebuild the native result

Use the two pinned inputs in [the BodyParts3D credits](../web/BRAIN-CREDITS.txt), the bundled lung and thorax geometry, Python 3.11+ with NumPy, Node 22+ and a C11 compiler. The first command writes `build/projection-mesh.bin`. The second checks a local build against the recorded digest.

```sh
python tools/prepare_projection.py
python tools/capture_projection.py
```

For a new recording, use QNX SDP 8.0 and a known QNX x86_64 SSH alias with a verified host key, `openssl`, `dd` and at least 50 MiB free in `/tmp`.

```sh
python tools/capture_projection.py --qnx-ssh lab-guest --ssh-config path/to/ssh_config
```

The command writes `build/qnx-projection.json` and `build/projection.bin` after both invocations match. It leaves the bundled evidence untouched. Layer timing varies. A new gzip build may produce different packed bytes while the uncompressed planes match.

## Geometry and limitations

The [geometry exporter](../tools/prepare_projection.py) combines [BodyParts3D](../web/BRAIN-CREDITS.txt) and [HuBMAP reference lung](../web/LUNG-CREDITS.txt) surfaces. The native rasterizer samples four subpixels per pixel, integrates signed entry and exit depths, uses an outer envelope for open surfaces and includes an approximate cortical contribution for bone. The orthographic grid has a nominal pitch of 0.72 model mm. The overlay is aligned in this shared model space.

Four groups are static. Ribs, diaphragm and heart each have nine phases. Lobes, airways and pulmonary vessels each have thirteen phases. The two volume inputs cover 0 to 380 mL of change above the modeled equilibrium. The contraction driver uses the volume range in the selected simulation beat. The reference anatomy comes from different sources. Shape, motion, attenuation weights and image processing are illustrative. There is no patient image, physical scanner, calibrated radiography or diagnostic use.
