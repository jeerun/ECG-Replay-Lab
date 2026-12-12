# EEG communication switch replay

The optional **EEG communication switch** opens from the heart–brain workstation. It runs on its own recorded EEG clock. A trial replays C3 and C4 scalp voltages, then shows the QNX decoder's left/right motor-imagery prediction. **Reveal task cue** discloses what the participant was instructed to imagine and whether the prediction matched. The demo assigns the two outputs to Yes and No to illustrate a communication board. These recorded trials have no yes/no questions or answers. [Watch the EEG replay](eeg-switch.mp4) · [EEG capture](../evidence/qnx-bci-study.json)

## Developer use

Separate target execution from model performance. Here an independently reproduced native result can still be the wrong prediction. Calibration uses every cued trial from runs 04 and 08 of participant S001. Run 12 is held out. Its 15 test rows carry no task labels into the native classifier. Each trial contributes 3 s of C3/C4 voltage at 160 Hz starting 0.5 s after the cue. The classifier uses mu and beta bandpower with diagonal variance scaling learned from the 30 calibration examples. Its signed decision score is uncalibrated.

The QNX worker matched **7 / 15 cues (46.7%)**. It matched **2 / 7 left cues** and **5 / 8 right cues**. Always choosing right on this particular test run would match **8 / 15**. Neither the held-out labels nor a favorable subset of trials was used to tune this result. This is a replay fixture for developers. It provides no estimate of performance for an individual assistive-device user.

```powershell
py tools/bci_audit.py verify
py tools/prepare_bci.py --download
py tools/bci_audit.py verify --edf-dir build/bci-source
```

The offline audit checks the captured native output. The final command also verifies the extracted samples and cues against the hash-pinned original EDF files. The numerical input has two scalp channels. The anatomical head and its vascular model use a separate atlas and clock. [Data attribution](../web/BCI-CREDITS.txt) · [PhysioNet recording protocol](https://physionet.org/content/eegmmidb/1.0.0/) · [Research on EEG-based cursor control](https://pubmed.ncbi.nlm.nih.gov/15585584/)
