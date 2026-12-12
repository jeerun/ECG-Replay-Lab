const tabKey="ecgReplayLab.benchRounds.v1";

export function forgetRoundsMemo() {
  try {sessionStorage.removeItem(tabKey);} catch { /* This browser can disable storage. */ }
}

export function readRoundsMemo() {
  try {return JSON.parse(sessionStorage.getItem(tabKey));}
  catch {forgetRoundsMemo();return null;}
}

export function rememberRounds(proof,position) {
  try {sessionStorage.setItem(tabKey,JSON.stringify({position,proof}));}
  catch {forgetRoundsMemo();}
}

export function matchesRound(proof,digest) {
  return typeof digest==="string" && /^[0-9a-f]{64}$/.test(digest) &&
    proof?.freshness?.receipt?.transcript_sha256===digest;
}

export function pressureReviewUrl(capture,slot) {
  return "/freshness?"+new URLSearchParams({rounds:capture.receipt.transcript_sha256,slot});
}
