# Review a cardiac slice stack

Open **Slice stack** from the Dashboard. The left view reconstructs nine parallel cuts through the HuBMAP ventricular atlas. Drag to orbit, change plane spacing or select a numbered plane. **Scan through** visits each plane in order. Pause, inspect a structure and resume at the same plane. The selected section on the right retains its calibrated atlas ruler. The stack's adjustable display spacing and illustrated cut-edge shading are presentation controls. [Full-screen capture](../evidence/slice-stack.png) · [21-second film](slice-stack.mp4)

## Compare and annotate

1. Select the central plane at **Rest · 0 ms**. Its archived sum of cut contour lengths is about 1,060 mm across the intersected atlas surfaces. **Contraction · 365 ms** selects the same plane in the modeled contracted pose, where the sum is about 937 mm. Both use a 90 ms modeled AV delay. These are sums of separate anatomical contours, including overlapping surfaces.
2. Click a point in **Contour length by depth** or focus the plot and use an arrow key. Both phase traces use the same physical depth axis. **Open this plane in Inside heart** takes the chosen time and plane into the existing linked 3D and 2D viewer. **Dashboard** returns to the acquisition that was already running.
3. Open **Review worksheet**, optionally enter an observation and choose **Pin slice**. Edit a pinned item with **Save note**. Click a saved item to reopen its pose. Changes to different slices save independently. A second window editing the same note must reconcile it with the newer revision first.
4. Choose **Export printable review** to save a standalone HTML document with an image for each pinned section. It includes the calibrated ruler, timestamps, input fingerprints, guest build fingerprint and recorded native measurements. Open it offline and print with the browser's normal print command. [Two-section example](slice-review-example.html)

The app stores pinned items in `slice-review.sqlite3` under its local run library. A web server launched with `--library-dir` uses that directory instead. Each note is keyed to the exact section input. The example worksheet was saved in an isolated demonstration session. [Local review implementation](../stack_notes.py)

## Measure along a line in both poses

Choose **Measure** below the selected section. The paired images share the same short-axis plane, camera framing and millimetre scale. **Place A and B** accepts two points on either image. Drag a handle to refine it or use arrow keys on a focused image to move the selected handle in 1 mm steps. Shift uses 5 mm steps. On small screens **Enlarge images** expands the two views.

A–B is the distance between the two user-selected points. Amber intervals mark the parts of the line lying inside the named surface's closed section contours. Holes are excluded by the even-odd rule. The tool reports unavailable results for open contours, absent surfaces and lines that run along a boundary. At the central plane the example line is 74.05 mm long. Its covered lengths are 25.95 mm at rest and 22.06 mm during modeled contraction. The endpoints stay at fixed plane coordinates while the contours move. These lengths describe this atlas section.

**Use measurement → Open worksheet** attaches the line to the selected pose. Pin or save the note to keep it between sessions. The printable review includes both annotated images, the named surface, the A–B distance and the change calculated from the unrounded values. [An exported example](caliper-review-example.html) · [Measurement film](caliper-workflow.mp4)

**Verify line on QNX** asks the connected guest to reconstruct intersections directly from the original quantized triangle coordinates for both poses. It receives only the triangles that straddle the selected plane and the endpoints. The workstation compares the guest's number of boundary crossings and its covered length in each pose with the browser's contour-based calculation. A match requires identical counts and no more than 0.02 mm difference per phase. **Save live receipt** exports the line, both calculations, target timestamps and binary/input fingerprints. The default offline app can inspect the recorded audit from the same panel. In the 24 archived phase comparisons the largest length difference was 0.00008135 mm. This checks agreement between the two algorithms on these fixtures. [Saved QNX results](../evidence/qnx-caliper-checks.json) · [Native triangle calculation](../native/caliper.c)

A separate check with a keyboard-adjusted line on the interventricular septum at +4.87 mm used the same line in the browser and the distributed Windows app. The QNX worker examined 260 candidate triangles at rest and 276 during contraction. It reported 22.72 mm and 19.09 mm of covered line and two crossings in each pose. [Downloaded live receipt](../evidence/qnx-caliper-live.json)

Reproduce the archived input selection and audit from the project root. The first command rebuilds the original stack inputs when needed.

```powershell
node tools/stack_input.mjs
py tools/caliper_inputs.py --verify
node tools/caliper_reference.mjs build/caliper-reference.json
py tools/caliper_audit.py verify --references build/caliper-reference.json
```

## Reproduce the QNX capture

Each case encodes 90,971 posed atlas vertices and 178,914 indexed triangles. The two phases each use nine evenly spaced offsets, approximately −19.5 through +19.5 mm. One QNX process sent each surface to a separate receiver for triangle-plane intersection using synchronous kernel messages. The receiver reported segment count, summed length, bounds and guest monotonic timestamps. The capture contains 774 surface transactions and 23,531 intersection segments across the two poses. [Native worker](../native/section_target.c) · [Full host and guest transcripts](../evidence/qnx-slice-stack-transcript.json.gz)

The offline verifier reconstructs the display archive from those transcripts and checks all surface geometry against a separate native host calculation. With Node.js installed, the second and third commands also reconstruct and check each hashed input from the posed reference meshes.

```powershell
py tools/stack_proof.py verify
node tools/stack_input.mjs
py tools/stack_proof.py verify --inputs build/stack-input
```

For an independent target run, follow the [QNX target setup](QNX-TARGET.md) and use the command below. The new capture is written under `build/stack-capture`.

```powershell
py tools/stack_proof.py capture --qnx-ssh ecg-bench --ssh-config build/target/ssh_config
```

With a connected guest, **Recheck on QNX** sends the selected pose to the installed geometry worker. The workstation compares the fresh result with the archive using the exact input and guest executable fingerprints, triangle count and per-surface segment counts and contour lengths. The displayed compute interval sums time in the QNX receiver. SSH transfer, browser rendering and model motion have separate clocks. The worksheet exports the recorded measurements so the same case remains reproducible offline. This simulation uses a reference atlas with modeled motion for engineering and training. [Archived measurements](../evidence/qnx-slice-stack.json) · [Atlas attribution](../web/HEART-CREDITS.txt)

The distributed Windows app also rechecked the contraction pose at +9.74 mm on the connected guest. Both builds returned the same 1,171 segments across the 43 surface replies. Receiver geometry took 1.954 ms in this run. [Windows-to-QNX result](../evidence/qnx-slice-stack-live.json)
