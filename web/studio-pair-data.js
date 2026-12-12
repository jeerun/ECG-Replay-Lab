import {checkPressureLink} from "./circulation-data.js";
import {requireEvidence} from "./native-pair.js";

// The native cerebral receiver publishes bed pressure to eight decimal places.
const pressureScale = 100000000;
function bedPressureUnits(value) {
  const units = Math.round(value * pressureScale);
  requireEvidence(Number.isSafeInteger(units) && units / pressureScale === value,
    "Invalid native bed pressure in the compliance comparison.");
  return units;
}

function largestGap(first, next) {
  // Rows arrive in beat and sample order. Keep the first sample on a tie.
  return Math.abs(next.deltaMmhg) > Math.abs(first.deltaMmhg) ? next : first;
}

// One pass per selected study, after the Studio acquisition layer has verified the receipts.
export function compareStudioPair(study) {
  const {heart, low, high} = study;
  requireEvidence(low.compliance_milli === 80 && high.compliance_milli === 320,
    "Comparison needs the 0.08 and 0.32 mL/mmHg cerebral arms in order.");
  checkPressureLink(heart, low);
  checkPressureLink(heart, high);
  const stepMs = low.receipt.cerebral_step_ms;
  requireEvidence(Number.isInteger(stepMs) && stepMs > 0 && stepMs === high.receipt.cerebral_step_ms &&
    heart.beats.length === 13 && heart.period_ms > 0 && heart.period_ms % stepMs === 0,
    "Comparison needs both native clocks and the complete 13-beat protocol.");
  const beats = heart.beats.map((driver, i) => {
    const beat = i + 1;
    requireEvidence(driver.index === i && driver.samples.length === 1 + heart.period_ms / stepMs,
      "Incomplete native pressure grid on beat " + beat + ".");
    const samples = driver.samples.map((row, index) => {
      requireEvidence(row.time_ms === index * stepMs && Number.isFinite(row.ao_mmhg),
        "Invalid native inlet or sample clock on beat " + beat + ".");
      const lowMmhg = low.beats[i].samples[index].bed_mmhg;
      const highMmhg = high.beats[i].samples[index].bed_mmhg;
      const difference = bedPressureUnits(highMmhg) - bedPressureUnits(lowMmhg);
      requireEvidence(Number.isSafeInteger(difference), "Pressure difference exceeds the native precision.");
      return {beat, index, timeMs:row.time_ms, inletMmhg:row.ao_mmhg, lowMmhg, highMmhg,
        deltaMmhg:difference / pressureScale};
    });
    return {beat, phase:driver.phase, resistancePct:driver.resistance_pct, samples, peak:samples.reduce(largestGap)};
  });
  return {beats, peak:beats.map(b => b.peak).reduce(largestGap),
    receipts:{heart:heart.receipt, low:low.receipt, high:high.receipt}};
}

