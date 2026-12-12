import {requireEvidence,sameKeys} from "./native-pair.js";
import {evidenceChecksum} from "./studio-pair-point.js";
import {openBreakpointReport} from "./studio-breakpoint-report.js";
import {compareStudioPair} from "./studio-pair-data.js";
import {verifyNativeBreakpoint} from "./studio-native-breakpoint.js";

export const nativeCheckSchema="ecg-native-breakpoint-check/v1";

export function nativeCheckFile(report,proof){
  const body={schema:nativeCheckSchema,report,proof};
  return {...body,crc32:evidenceChecksum(body)};
}

// A guest receipt belongs to the selected load, both published pressure streams
// and the applied rule. The saved cursor can be anywhere in that acquisition.
export async function openNativeCheck(data,file,archive){
  requireEvidence(sameKeys(file,{schema:0,report:0,proof:0,crc32:0}) && file.schema===nativeCheckSchema,
    "Choose an ECG Replay Lab native breakpoint proof.");
  const body={schema:file.schema,report:file.report,proof:file.proof};
  requireEvidence(file.crc32===evidenceChecksum(body),"The native proof file checksum differs from its contents.");
  const {point,result}=openBreakpointReport(data,file.report);
  const pair=compareStudioPair(point.study);
  const check=await verifyNativeBreakpoint(pair,point.study.heart.step_pct,result,file.proof,archive);
  return {point,result,proof:file.proof,check};
}
