# Tolerance sweep

The workstation tests how a fixed tracer-input omission holds up as the simulated time of a cerebral readout varies. Pick a target, airway case, input side and gap budget. The host searches all 4,095 contiguous portions of the tagged breath at 26 tolerance settings from 0 to ±500 ms, in 20 ms steps. QNX independently reruns the selected input choices and reports their retained tracer amounts on the model clock. [Watch the sweep](tolerance-sweep.mp4) · [Workstation capture](../evidence/tolerance-sweep.png)

## Reproduce a change

1. Open **Tracer source map → Minimize input → Tolerance sweep**. At the default 2.58 s target and 0.10 U budget, select **Inspect change**. Increasing tolerance from ±80 to ±100 ms changes the minimum omission from 0–120 to 0–140 ms. At 2.48 s, QNX reports signed gaps of −0.10023913 and −0.06912541 U for the two choices.
2. Select **Open equal-duration case**. The target moves to 5.90 s, with a 0.03 U budget. Both omissions last 80 ms. The marker at ±400 ms shows where the best placement changes. **Inspect change** positions the anatomical replay at the shared comparison readout, 5.50 s.
3. On a connected guest, **Rerun change on QNX** starts one airway-model pair per nonempty omission. For the example, four fresh worker transcripts cover the earlier and later choices. Their process IDs appear next to the native readings. **Save change** bundles both pairs and the search settings. **Open change…** restores the comparison offline. [Recorded equal-duration comparison](../evidence/qnx-tolerance-change.json)

| Left-lung tracer omitted | QNX signed gap at 5.50 s | Largest absolute gap across 5.50–6.30 s | Time of maximum |
| --- | ---: | ---: | ---: |
| 20–100 ms | −0.01813970 U | 0.01813970 U | 5.50 s |
| 0–80 ms | −0.00100643 U | 0.01783149 U | 6.30 s |

Both options pass the 0.03 U budget. At the wider setting, moving the omission earlier lowers the maximum error across all 41 samples. Each table row compares both airway models with the same portion of left-lung input withheld.

## Inspect the paired anatomical replay

Choose **Paired cerebral replay** from the Dashboard's physiology simulations. Both 3D brains share a camera and replay clock. Drag either view to rotate both brains, choose **Cutaway** and adjust **Right cortex opacity** to expose the cerebral arteries, or use **Full screen** and **Auto orbit** for a projected demonstration. Vessel brightness follows the retained tracer in the whole cerebral compartment on a shared scale. The geometry comes from the registered BodyParts3D atlas. The workstation uses rendered anatomy plates on systems without WebGL. [Watch the linked cameras](paired-replay.mp4) · [Fullscreen capture](../evidence/paired-replay.png) · [Anatomy credits](../web/BRAIN-CREDITS.txt)

### Explore a registered anatomical section

The Dashboard opens a coronal cut at **+15 mm** in the equal-duration replay. Select **Full screen** and **Section** to show the cut surface and the matching 2D detail plate on each side. **Section plane** switches among coronal, axial and sagittal views. The offset slider and its ± buttons move the shared plane in atlas millimetres. **Sweep plane** moves both sections through the anatomy while the recorded QNX cursor stays at the selected readout. The address retains the plane and offset when you pause. [Watch the section sweep](paired-brain-section.mp4) · [Fullscreen section](../evidence/paired-brain-section.png)

At +15 mm the coronal plane intersects the registered arterial surface in 50 closed contours. One vessel can intersect a plane multiple times. The 2D plates mark orientation and a 20 mm scale. Tissue faces are filled from closed mesh contours. Open contours remain lines on the plates. Section shape comes from the anatomical atlas. Color in the artery layer follows the retained model tracer amount. Both sides use identical exposure scaling. Axial **+27 mm** and sagittal **−25 mm** give two more views of the same replay. The section controls and calibrated plates also work with the software atlas when WebGL is unavailable. [Registered mesh geometry](../web/brain-slice-geometry.js) · [Atlas attribution](../web/BRAIN-CREDITS.txt)

In the 5.90 s example, step from **5.82 to 5.84 s** on the shared clock. The new input has the smaller absolute gap at 5.82 s. The previous input has the smaller gap at 5.84 s. The bracket identifies consecutive recorded readouts. Per-point comparisons use the reported QNX decimal values, and tied samples remain visible. [Native transcripts](../evidence/qnx-tolerance-change.json)

Across the 41 required readouts, the new input gives the smaller gap at 17 and the previous input at 24. **Largest gain in band** takes the cursor to 5.50 s. **Largest loss in band** takes it to 6.16 s, where the new absolute gap exceeds the previous one by 0.01523804 U. The full 20 s CSV contains both signed gaps, their difference in magnitude, budget verdicts and a reversal marker for each sampled time.

Run the following from the source checkout to reproduce the comparison and require the new choice to stay at least as good at every readout of the saved band. This example returns exit code 1 and writes the complete table. An invalid or inapplicable case returns 2.

```powershell
py app.py --verify-origin-window evidence/qnx-tolerance-change.json --compare-replays --comparison-csv paired.csv --require-no-worse-in-band
```

## Debug a failed CI check

Open **Dashboard → Replay CI inspector**. Each column in **Required band** is one native sample. The upper row checks that the new absolute gap stays within the saved budget. The lower row checks that it is at most the previous absolute gap at that sample. Both comparisons include equality.

Select **First failure**, then press Left and Right on the sample strip. At 5.82 s both checks pass. At 5.84 s the new gap has magnitude 0.00833487 U, below the 0.03 U budget and 0.00050045 U above the previous magnitude. The inspector highlights the retained cerebral amount in each of four QNX stdout rows at line 299. The active and peer amounts give each signed airway gap. **Worst failure** selects 6.16 s, where the increase reaches 0.01523804 U. [Watch the inspector](paired-ci-inspector.mp4) · [Inspect the screen](../evidence/paired-ci-inspector.png)

Select **Save case** to transfer the verified experiment, including its original transcripts. **Open case…** restores that file. The local address records the selected time and plane. For a fresh guest run, share the case file with the address to preserve its specific worker identities.

**Export JUnit** writes two named checks per readout. For the bundled example, the 41 budget checks pass and 24 of the 41 no-worse checks fail. From the source checkout, reproduce the report and use both checks as CI exit gates.

```powershell
py app.py --verify-origin-window evidence/qnx-tolerance-change.json --comparison-junit paired.junit.xml --require-native-pass --require-no-worse-in-band
```

The command writes the XML and returns exit code 1 for this regression. With only the report flag it writes the same XML and returns 0 for valid evidence. Invalid evidence returns 2. In the extracted Windows app, use `.\backend\ecg-backend.exe` and `.\examples\qnx-tolerance-change.json` in place of the Python entry point and recording. [Reference JUnit report](../evidence/paired-ci.junit.xml) · [Bundled case](../evidence/qnx-tolerance-change.json)

## Reopen a CI artifact

**Dashboard → Replay CI inspector** opens the bundled example through the same verification path as a file chosen with **Open case…**. The host verifies the native case, regenerates its JUnit XML and checks it against the included report. A successful import restores the named assertion, sample time and worker readings. You can switch the assertion at the same instant or select another sample, then choose **Save replay bundle**. Each archive contains `case.json`, `report.junit.xml` and a manifest with the selected check and SHA-256 digests. [Watch the handoff](ci-replay-bundle.mp4) · [Open the workstation capture](../evidence/ci-replay-bundle.png)

| Artifact | Selected assertion | Study and CI outcome |
| --- | --- | --- |
| [5.90 s study](../evidence/no-worse-5840.replay.zip) | `no_worse@5840ms` fails | ±400 ms around the target, 0.03 U budget. All 41 budget checks pass. The new input has a larger absolute error than the previous input at 24 samples. |
| [2.58 s study](../evidence/budget-2480.replay.zip) | `budget@2480ms` passes | ±100 ms around the target, 0.10 U budget. The new omission spans 0–140 ms. At the selected readout it reduces the absolute gap from 0.10023913 to 0.06912541 U. All 22 checks pass. |

Run these commands separately. The first writes the failing study's JUnit report and returns 1. The second returns 0.

```powershell
py app.py --verify-origin-window evidence/no-worse-5840.replay.zip --comparison-junit failed.junit.xml --require-native-pass --require-no-worse-in-band
py app.py --verify-origin-window evidence/budget-2480.replay.zip --comparison-junit passed.junit.xml --require-native-pass --require-no-worse-in-band
```

To publish an artifact from a CI job, select a check by its exact JUnit name. Omitting `--ci-check` on a case JSON selects its first failed check, or its first budget check when all pass. Opening a valid bundle without gate flags prints the selection and returns 0. A bundle that fails verification returns 2. In the extracted Windows app, use `.\backend\ecg-backend.exe` and the bundles under `.\examples\`.

```powershell
py app.py --verify-origin-window evidence/qnx-tolerance-change.json --ci-bundle review.zip --ci-check no_worse@5840ms
```

## Compare independent QNX captures

From **Replay CI inspector**, open **Compare captures → Compare recorded rerun**. Each of the four rows identifies an omission and an airway model. The host compares the retained and omitted tracer amounts in the left lung, right lung, artery and brain. Four worker streams × 1,001 sample times × eight quantities gives 32,032 comparisons at the precision printed by the guest. The report includes both process IDs, the complete stdout digests and the digests of the measurement rows. [Recorded comparison](qnx-repeat-comparison.mp4) · [Workstation screenshot](../evidence/qnx-repeat-comparison.png) · [Download the reference report](../evidence/qnx-repeat-comparison.json)

The recorded rerun used a separately booted x86_64 guest built with QNX SDP 8.0. Its four output receipts differ from the reference and all measured values match. The comparison checks that the experiment, time grid, upstream inputs, interpreter and worker source agree before comparing the recorded values. The guest PID is included for inspection. Distinct receipts are counted by the hashes of the full stdout transcripts. If a comparison uses the original transit baseline for an empty omission, the report identifies that shared baseline and counts only the rerun omission workers.

**Open rerun…** accepts a candidate case JSON or replay ZIP. A connected **Rerun both inputs on QNX** compares the new measurements to the currently verified reference. The report shows the first different sample, field and transcript line when two valid captures differ. A malformed or incompatible capture produces a verification error.

```powershell
py app.py --verify-origin-window evidence/no-worse-5840.replay.zip --compare-capture evidence/qnx-repeat-candidate.json --repeat-json repeat.json --require-independent-repeat
```

The command returns 0 for the bundled independent repeat. Use the same reference ZIP as both inputs to see all values match with zero distinct receipts and exit code 1. The original study still has 24 failing no-worse assertions. The repeat gate asks whether another execution reproduced those measurements. Invalid or incompatible input returns 2. In the extracted Windows folder, substitute `.\backend\ecg-backend.exe` and the two files under `.\examples\`. [Measured second run](../evidence/qnx-repeat-candidate.json) · [Host comparator](../replay_repeat.py)

## Replay in CI

From the source checkout, verify the bundled four-worker recording and write the table.

```powershell
py app.py --verify-origin-window evidence/qnx-tolerance-change.json --tolerance-sweep --sweep-csv sweep.csv
```

From the extracted Windows app folder, run the packaged verifier on the same case.

```powershell
.\backend\ecg-backend.exe --verify-origin-window .\backend\_internal\evidence\qnx-tolerance-change.json --tolerance-sweep --sweep-csv sweep.csv
```

The CSV contains one row per tolerance. Each row identifies the winning input interval, the worst signed gap, its readout time and the number of passing candidates. On a change row it also records the previous and new gaps at the same readout. Native fields carry the measured values when the verifier has the corresponding transcripts. The browser and CLI produce identical tables for matching evidence sets.

The host ranks passing inputs by duration, then by the largest absolute gap anywhere in the required band, then by earliest start. An empty input omission can win if the unchanged baseline already meets the budget. A band crossing the recording edge is unavailable. A change case binds both sets of QNX transcripts to their input windows. The verifier reconstructs the two adjacent optima before accepting an imported file. [Host search](../web/origin-window.js) · [Independent verifier](../window_target.py) · [Single-band investigation](MINIMUM-INPUT-WINDOW.md)

## Run a replay CI job

Open **CI job report** on the Dashboard to inspect the recorded regression. Select **Open in 3D replay** to inspect the same sample on both brains, or **Save offline report** to take the graph and its replay to another workstation. In **Replay CI inspector**, **Save CI report** exports the current study. Use it while viewing a completed **Compare captures** result to include that rerun. The standalone HTML opens directly from disk. Select a sample on the track, step with the arrow keys or jump to the largest excess. The download inside the report always opens the job's first failed check, or the first budget check in an all-pass study. [Standalone report](../evidence/replay-ci-job.html)

Run the same job from the source checkout with Python 3. Use a new or empty output directory for each run.

```powershell
py app.py --run-replay-ci evidence/no-worse-5840.replay.zip --compare-capture evidence/qnx-repeat-candidate.json --out-dir build/job-regression
py app.py --run-replay-ci evidence/budget-2480.replay.zip --out-dir build/job-control
```

| Input | Policy assertions | Independent repeat | Exit |
| --- | --- | --- | --- |
| Recorded regression with rerun | 24 of 82 fail | All 32,032 values match across four distinct worker receipts | 1 |
| Passing control | All 22 pass | Omitted | 0 |
| Passing control compared with itself | All 22 pass | Worker receipts reused | 1 |

Each verified job writes `review.html`, `selected.replay.zip`, `junit.xml` and `summary.md`. Supplying a comparable second capture also writes `repeat.json`. JUnit describes the sample assertions. The job exit status includes the additional independent-repeat gate when requested. Invalid inputs, incomparable captures and output errors return 2. The host can run these checks offline against the saved guest output.

On a GitHub repository with the workflow on its default branch, open **Actions → QNX replay CI → Run workflow** and choose one of the three studies. The finished job includes a Markdown summary and a downloadable artifact even when a verified gate fails. Extract the artifact and open `review.html`. [Workflow definition](../.github/workflows/replay-ci.yml)

## Ask this replay

Choose **Ask this replay** on the Dashboard to question the archived run. From **Replay CI inspector**, move to a readout and choose **Ask this replay** to use the current study. Open it from a completed **Compare captures** view to include that independent run. **Back to inspector** returns to the original cursor. The saved HTML also includes the question tool.

At 5,840 ms, ask “Why did this sample fail despite being within budget?” Follow the evidence to compare a new gap of 0.00833487 U with the absolute budget of 0.03000000 U and the previous gap of 0.00783442 U. Ask about the worst regression to find 6,160 ms, or about repeatability to inspect the separate capture result.

A compact classifier and explicit phrase matching identify requests about the selected sample, first or largest regression, capture repeatability, source rows, job totals and simulation limits. For short follow-ups the browser can recall the last unambiguous sample reference. The report derives its answers from the checked integers, JUnit results and QNX receipts. Unrecognized questions prompt a narrower query. In the browser, the model compares words and character sequences with labeled English examples. It uses TF-IDF weights and abstains when the two strongest interpretations are too close. The offline HTML carries the model and evidence together. [See the question and cited worker output](../evidence/replay-question.png) · [Inspect the classifier](../web/replay-question-model.js) · [Open the example locally](../evidence/replay-ci-job.html#ask-replay)

### Choose where questions run

The replay interface, guided tours and replies from Local AI and API AI use English only. The HTML report and copies printed to PDF also use English.

**Local AI** starts when a reviewer opens the question panel. The report embeds an English intent classifier and the verified sample grid. A judge can open the HTML on a separate laptop, disconnect it from the network and ask about the first failure. The browser runs the classifier and builds the answer on that laptop. This mode needs no installation, downloads or API key.

**API AI** is available in the running web or Windows app, including the inspector for imported cases. Select it in **Ask this replay**. A host operator can set `OPENAI_API_KEY` in the application process environment before launching the app. When the host has no configured key, a reviewer can enter an OpenAI API key in the password field for the current page. The application never adds the key or conversation to saved reports. Choose **New chat** to start over. Clearing the entered key or switching to **Local AI** clears the API conversation. A configured host key remains available to that running host.

Press **Ask** to send the current question, up to four prior exchanges, cursor time, verified assertion data, relevant worker identifiers, measurement columns and repeat summary through the local backend to OpenAI. For a custom study the backend first verifies the original documents. The host builds the displayed figures from the verified rows. The model selects the relevant evidence and provides a brief explanation. The app uses the Responses API with `store=false` and checks every returned citation against the recorded sample times. A citation opens the recorded measurement for review. Treat the explanation as model output and use the linked rows to check it. API access requires connectivity, an API key with model access and separate API billing. [Model and supported features](https://developers.openai.com/api/docs/models/gpt-5.4-mini) · [API billing](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform)

For a two-turn demo, ask “Which check failed first?” and then “How much worse was the largest regression?” Use the linked graph or anatomy view to compare the answer with the recorded samples. **Stop** stops waiting for the response. A request already sent to the provider may still complete. An API error leaves the typed question available for a retry or a manual switch to **Local AI**.

## Cerebral replay studio

Open **Cerebral replay studio** on the Dashboard. **Take a tour → Read the replay** steps through the input comparison, timeline, QNX worker rows and test result. Finishing or closing the guide restores the sample you started from. The guide uses recorded evidence and works without a key.

Drag the small chart below the two views or focus it and use the arrow keys to move one sample at a time. Orange ticks mark failed checks. The panel beside the brain views explains the current result and links the first failure to the worst one. On narrow screens, **Ask this replay** opens the panel. Choose a citation to inspect the evidence, then **Back to 3D** to keep that sample. [See the workbench](../evidence/replay-workbench.png)

The two viewports share an anatomical plane and camera. Move the plane in millimetres, compare the previous and new input, or play the verified band. The retained tracer amount beneath each brain comes from column 5 of its selected-airway QNX worker row. The two traces share a scale. The atlas provides anatomical context for the aggregate tracer measurement. Click a visible surface, or focus a viewport and press Enter to probe its center. A marker appears at the same registered position in both views. Its readout identifies the surface and its X, Y and Z coordinates in atlas millimetres.

Select **Ask this replay** and ask “Which sample had the worst regression?” Follow **View anatomy at 6160 ms** to move both brain views and the report graph to the largest regression in the recorded case. Follow either worker reference to inspect the original row. Choose **Open passing control** to repeat the investigation with the 22 passing assertions from the second study. The downloadable HTML includes the interactive graph and question tool. The source and Windows app also include the atlas for the studio. [Watch the studio replay](replay-theatre.mp4) · [Studio screenshot](../evidence/replay-theatre.png) · [Anatomy attribution](../web/BRAIN-CREDITS.txt)
