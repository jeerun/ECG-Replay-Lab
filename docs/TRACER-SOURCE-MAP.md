# Tracer source map

In **Cerebral tracer transit** select **Trace source intervals**. The horizontal axis is entry time within the first 1.80 s inspiration. The vertical axis is readout time over the 20 s replay. Each cell reports how much tracer entering during one 20 ms interval remains in the cerebral vascular compartment at the selected readout. Click the map, move either slider or focus the map and use the arrow keys. [Watch the 17 s investigation](tracer-source-map.mp4) · [Workstation image](../evidence/tracer-source-map.png)

To search for the shortest contiguous group of entries that brings the paired cerebral readouts within a chosen budget, select **Minimize input**. The two views share the airway case, source side and readout time. [Minimum input window](MINIMUM-INPUT-WINDOW.md)

## Two inputs with opposite effects

Choose left-lung entry, the raised-resistance case and **Airway difference** at **2.58 s**. Airway difference is the selected case minus the other case. The full cerebral gap is −0.37157327 model units (U).

| Tagged entry | Symmetric input contribution | Raised-resistance input contribution | Difference at 2.58 s |
| --- | ---: | ---: | ---: |
| 0–20 ms | 0.07742188 U | 0.01914147 U | −0.05828041 U |
| 880–900 ms | 0.00220849 U | 0.00582695 U | +0.00361846 U |

**Strongest source here** selects the interval with the largest absolute difference. **Opposing source** finds the largest interval with the opposite sign to the net contribution of the selected entry side. At this readout, negative left-side contributions sum to −0.52255582 U. Positive contributions add back 0.15098255 U. The two sums account for the entire gap. Select **Right lung** to inspect an unchanged branch with a zero difference throughout the experiment.

**Play readout** keeps the chosen entry interval fixed while the cursor moves forward. The anatomical view follows that isolated portion of tracer. Brightness uses a scale for each compartment shared by both airway cases for that interval. Traces and numeric readouts express native model units. The heatmap’s color scale uses a square root to make small contributions visible. The row profile underneath the map is linear.

## What runs where

- The host reconstructs each of the 90 tagged input intervals on each lung branch using the original QNX ventilation waveform and transport equations. On fixed ventilation inputs the tracer dynamics are linear in tracer amount. The reconstructed intervals sum back to the original run at its published numeric precision. Each source interval includes the start time and excludes the end.
- A **QNX omission check** holds the recorded breath fixed and withholds only the virtual tracer entering on the selected side during the selected interval. A separate worker executes each airway case. It returns both the muted inventories and the full-minus-muted amounts for the lung, arterial and cerebral compartments at all 1,001 times. Both input stdout hashes, the QNX worker PID, the interpreter fingerprint and the omission model hash travel with each receipt.
- The two intervals in the table ship with recorded QNX checks. With a target connected, **Run omission on QNX** can verify any entry interval and side. **Lung mechanics** opens the respiratory sample at the start of the selected input. **Cerebral tracer transit** opens the full trace at the selected readout.

## Repeat a saved point

Open **QNX omission check** and choose **Export verification**. **Open verification…** validates the two original transcripts and restores the airway, entry interval, readout time and map mode. A point captured on a connected system can be reopened offline. [First-interval evidence](../evidence/qnx-origin.json) · [Opposing-interval evidence](../evidence/qnx-origin-opposing.json)

```shell
python app.py --verify-origin saved-point.json
python app.py --verify-origin evidence/qnx-origin-opposing.json --at-ms 2580
```

In the extracted Windows package, run `.\backend\ecg-backend.exe --verify-origin saved-point.json`. Invalid evidence or an off-grid time exits with code 2. The saved point describes a software test phantom. [QNX omission worker](../native/origin.awk) · [Host verifier](../origin_target.py) · [Full transport model](TRACER-TRANSIT.md)
