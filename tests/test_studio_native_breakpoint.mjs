import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {recordedStudy} from "../web/circulation-data.js";
import {scanBreakpoints} from "../web/studio-breakpoint-data.js";
import {compareStudioPair} from "../web/studio-pair-data.js";
import {verifyNativeBreakpoint} from "../web/studio-native-breakpoint.js";

const read=name=>JSON.parse(readFileSync(new URL("../evidence/"+name+".json",import.meta.url)));
const archive=read("qnx-breakpoint-worker"),waves={brain:read("qnx-cerebral"),heart:read("qnx-loadstep")};
const makePair=load=>compareStudioPair(recordedStudy(waves,load));
const check=(pair,proof,scan=scanBreakpoints(pair,proof.rule))=>verifyNativeBreakpoint(pair,proof.step_pct,scan,proof,archive);

test("all archived worker replies verify their own raw transcript, paired inputs, clocks and signed native windows",async()=>{
  for(const proof of archive.cases){
    const pair=makePair(proof.step_pct),result=await check(pair,proof);
    assert.equal(result.firstMismatch,null);
    assert.equal(result.mismatches,0);assert.equal(result.matched,true);
    assert.equal(result.sampleCount,2743);assert.equal(result.hitCount,proof.hits.length);
  }
});
test("comparison identifies the first divergent field and counts missing or extra windows",async()=>{
  const proof=archive.cases[0],pair=makePair(proof.step_pct),scan=scanBreakpoints(pair,proof.rule);
  scan.hits[0]={...scan.hits[0],triggerMs:scan.hits[0].triggerMs+4};scan.hits.pop();
  const result=await check(pair,proof,scan);
  assert.equal(result.matched,false);assert.equal(result.mismatches,2);assert.match(result.firstMismatch,/Stop 1.+triggerMs/);
});
test("verification rejects stale, retimed, rehashed or source-mismatched attachments",async()=>{
  const ref=archive.cases[0],pair=makePair(ref.step_pct);
  const invalid=async(mutate,pattern)=>{
    const proof=structuredClone(ref);mutate(proof);await assert.rejects(check(pair,proof),pattern);
  };
  await invalid(p=>p.mode="live",/earlier guest transaction/);
  await invalid(p=>p.receipt.reply_ns="18446744073709551616",/clock/);
  await invalid(p=>p.receipt.compute_ns++,/intervals/);
  await invalid(p=>p.hits[0].peakDeltaMmhg+=1,/raw QNX reply/);
  await invalid(p=>p.stdout_sha256="1".repeat(64),/SHA-256/);
  await invalid(p=>p.waveforms.high="f".repeat(64),/waveform fingerprints/);
  await invalid(p=>p.receipt.guest_elf_sha256="f".repeat(64),/binary/);
  const reordered=structuredClone(pair);reordered.beats[0].samples.reverse();
  await assert.rejects(check(reordered,ref,scanBreakpoints(pair,ref.rule)),/Paired pressure fingerprint differs/);
  const changed=structuredClone(ref);
  changed.stdout=changed.stdout.replace(/ (\d+) (\d+) /," 1 2 ");
  changed.stdout_sha256=Buffer.from(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(changed.stdout))).toString("hex");
  await assert.rejects(check(pair,changed),/header/);
});
