// Shared evidence envelope for the two QNX heart IPC probes. Check original
// bytes and clock formats before deriving a duration or a display verdict.
import {requireEvidence as check,matchesValue,sameKeys} from "./native-pair.js";

export const modelSources={
  "loadstep_model.c":"b4a6c4d2188fa95342c725ff9f0cb38198a8039e69d2b5e64fbadbd08482bf86",
  "loadstep.h":"d042d156bafe23247505297a11fa71b4dd76490dfd00b3c3953e131ce5547afe",
  "pump_model.h":"d9239310d6c273820742d9c4e6298bae98259de26a8c71f94a3827a317735ec0",
  "pump_model.c":"e37263514706234ec7b3edb08cf8eb397dbd751efb03a63d1d0e0e12ca4f13b0"
};
export const maxProbeBytes=256*1024;
export const pidOK=s=>/^[1-9]\d{0,9}$/.test(s) && Number(s)<2**31;
export const clockOK=s=>/^[1-9]\d{0,18}$/.test(s) && BigInt(s)<2n**63n;

export async function openProbe(raw,heart,bundled,digest,{kind,archiveHash,sources}){
  check(typeof raw==="string" && raw.length<=maxProbeBytes,"Choose a recording up to 256 KiB.");
  const text=raw.replace(/\r\n/g,"\n");
  if(bundled)check(await digest(text)===archiveHash,`The bundled QNX ${kind} recording changed.`);
  const input=JSON.parse(text);
  check(sameKeys(input,{schema:0,source_sha256:0,cross_built_elf_sha256:0,guest_elf_sha256:0,runs:0}) &&
    input.schema===`ecg-qnx-${kind}/v1` && matchesValue(input.source_sha256,sources) &&
    typeof input.guest_elf_sha256==="string" && /^[0-9a-f]{64}$/.test(input.guest_elf_sha256) &&
    input.guest_elf_sha256===input.cross_built_elf_sha256 && Array.isArray(input.runs) &&
    input.runs.length>=1 && input.runs.length<=60 && text===JSON.stringify(input,null,2)+"\n",
    `Use the original ${kind} JSON from the QNX probe.`);
  const samples=heart.beats[7].samples;
  check(heart.step_pct===145 && samples[100].time_ms===400 && samples[101].time_ms===404,
    "The reference heartbeat changed.");
  return {text,elf:input.guest_elf_sha256,records:input.runs,samples};
}

export async function probeLines(record,elf,count,digest){
  check(sameKeys(record,{stdout:0,stdout_sha256:0}) && typeof record.stdout==="string" &&
    record.stdout.length<=4096 && await digest(record.stdout)===record.stdout_sha256,"Guest stdout digest differs.");
  const lines=record.stdout.split("\n");
  check(lines.length===count+1 && lines[count]==="" && lines[0]==="SYSTEM QNX 8.0.0 x86pc" && lines[1]==="ELF "+elf,
    "Incomplete probe run, guest or binary mismatch.");
  return lines;
}
