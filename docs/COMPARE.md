# Compare delivery cadence across two runs

Open **Flight recorder → Compare runs**. Choose the passing QNX recording as subject A and the failing QNX recording as reference B. Both captures use ten samples per packet at 250 samples/s, so a new packet is due every 40 ms. The comparison works offline while the current host session continues collecting packets.

### Read the first live stage

Select stage 1. Each recording contains 125 live deliveries and therefore 124 within-stage intervals. The table below uses the difference between adjacent integer receiver arrival timestamps within each recording. P95 is the 118th smallest of the 124 gaps, using nearest rank.

| Stage 1 measurement | Passing QNX run | Failing QNX run |
| --- | ---: | ---: |
| Mean interval | 39.874 ms | 49.707 ms |
| P95 interval | 41.513 ms | 101.521 ms |
| Longest interval | 42.034 ms | 137.208 ms |
| First → second acquisition at longest interval | #44 → #45 | #109 → #110 |

The failing run's mean exceeded the 46 ms upper bound for this test. Its longest interval stayed within the separate 200 ms limit. Select **Inspect reference endpoint** to see acquisition 110 in packet review. Its receiver timestamp is 1,642,252,081,032 ns. Acquisition 109 arrived at 1,642,114,873,396 ns. Their difference is 137,207,636 ns. Return to the comparison to retain the selected stage and pair of recordings. [Passing receipt](../evidence/qnx-flight-recorder.json) · [Failing receipt](../evidence/qnx-instrumented-cadence-fail.json)

### Compare another stage or recording

The replay stage contains 149 intervals per run. Its means are 39.866 and 39.863 ms. The disconnect stage contains zero deliveries, so it has no within-stage interval or percentile. Recovery starts a new stage. Intervals crossing a stage boundary are excluded. A missing stage, mismatched input modes or an incomplete ledger can leave the signed difference unavailable.

Use **Import reference** with the independent repeat capture. Its first live stage passes with a 39.862 ms mean, a 41.069 ms P95 and a 41.574 ms longest interval between acquisitions 38 and 39. A scenario plan contains instructions and cannot supply measured arrival times. [Independent QNX repeat](../evidence/qnx-cadence-repeat.json)

**Export stage evidence** saves the selected stage as JSON, including both run IDs, interval summaries, recorded checks and exact timestamp pairs. The signed mean difference is B minus A. With the passing and failing examples selected in that order, stage 1 differs by +9.833 ms. The comparison aligns intervals by their ordinal within the stage. Absolute receiver timestamps are local to each recording. [Exported stage 1 comparison](../evidence/qnx-stage-1-comparison.json)

To check the exported report against the two original ledgers, run this from the project directory.

```powershell
py verify.py --comparison evidence/qnx-stage-1-comparison.json evidence/qnx-flight-recorder.json evidence/qnx-instrumented-cadence-fail.json
```

![Stage 1 comparison with interval traces, summary statistics, longest-gap endpoints and recorded cadence checks](../evidence/run-comparison.png)
