// One deterministic, uncompressed ZIP for the browser and command line.
// Only generated files with fixed ASCII names enter this writer.
import {requireEvidence as check} from "./native-pair.js";
import {sha256} from "./organ-data.js";
import {orderCTest} from "./organ-order-c.js";
import {caseSource} from "./organ-order-case.js";
import {observations,reportFor} from "./organ-order.js";
import {orderJUnit} from "./organ-order-tools.js";
import {buildDelta,revisionPatch,swapSource} from "./organ-order-patch.js";

const crcTable=Uint32Array.from({length:256},(_,n)=>{
  for(let j=0;j<8;j++)n=(n>>>1)^((n&1)?0xedb88320:0);
  return n;
});

export function archive(files){
  const encode=new TextEncoder();
  const entries=Object.entries(files).map(([key,source])=>{
    const name=encode.encode(key),data=source instanceof Uint8Array?source:encode.encode(source);
    let crc=0xffffffff;
    for(const octet of data)crc=(crc>>>8)^crcTable[(crc^octet)&255];
    return {name,data,crc:~crc};
  });
  const bytes=new Uint8Array(entries.reduce((n,e)=>n+76+2*e.name.length+e.data.length,22));
  const view=new DataView(bytes.buffer);
  let pos=0;
  const u16=n=>{view.setUint16(pos,n,true);pos+=2;};
  const u32=n=>{view.setUint32(pos,n,true);pos+=4;};
  const add=s=>{bytes.set(s,pos);pos+=s.length;};
  function header(e){
    u16(20);u16(0);u16(0);u16(0);u16(33); // DOS epoch, no dynamic timestamps
    u32(e.crc);u32(e.data.length);u32(e.data.length);
    u16(e.name.length);u16(0);
  }
  for(const e of entries){
    e.offset=pos;
    u32(0x04034b50);header(e);add(e.name);add(e.data);
  }
  const start=pos;
  for(const e of entries){
    u32(0x02014b50);u16(20);header(e);
    u16(0);u16(0);u16(0);u32(0);u32(e.offset);add(e.name);
  }
  const size=pos-start;
  u32(0x06054b50);u16(0);u16(0);u16(entries.length);u16(entries.length);u32(size);u32(start);u16(0);
  check(pos===bytes.length,"Incomplete patch archive.");
  return bytes;
}

function instructions(run,n,first,local){
  const title=local?"Compare two renderer recordings":"Reject a complete but older frame";
  const length=first||6;
  const focus=first?"The first difference is at reply "+first+". Expect exit 1.":
    "All six screens match the reference here. Expect exit 0.";
  return `ECG Replay Lab   /   ${title}
Recorded synthetic inputs from QNX 8.0.0 x86pc, run ${run}
720 orders, six callbacks per order. A is the initial frame. B is newer.
Each screen records heart, lungs and brain, in that order.

1. Replay order ${n} through reply ${length}
   cc -std=c11 frame-repro.c -o replay
${first>1?"   ./replay --until "+(first-1)+"\n":""}   ./replay
   ./replay --reference

   ${focus}
   The reference control exits 0.
   ${local?"The replay uses the first build's observations. No imported code runs.":"This short case tests the original renderer before the change."}

${local?`2. Inspect the comparison
   before.json and after.json contain the two local builds.
   reference.json contains the recorded QNX C screens.
   The files contain observations only. For the second build, compile
   after-repro.c as above. It stops at the first difference in that build.
`:`2. Test the whole-frame renderer before the change
   cc -std=c11 renderer.c -o before
   ./before --save actual-before.json

   Expect exit 1 and 360 orders passing. The newest frame can arrive first.

3. Apply the revision guard in this extracted directory
   git -c core.autocrlf=false apply --no-index --check revision.patch
   git -c core.autocrlf=false apply --no-index revision.patch
   cc -std=c11 renderer.c -o after
   ./after --save actual-after.json

   Expect exit 0 and 720 orders passing. The patch changes one condition
   and the adapter name. The resulting source matches fixed.c byte for byte.
   Without Git, compile fixed.c directly. Use new output names for each run.
   C++17 is also supported with c++ -std=c++17 -x c++ in place of cc -std=c11.
   before.json and after.json contain recorded QNX C output. The latter
   is the versioned reference. See qnx.json for source and ELF hashes.
`}
changes.json lists every callback where either build differs from the
recorded QNX reference. before.xml and after.xml check all 720 orders.
SHA256SUMS covers the other files in this archive before any edits.

From an ECG Replay Lab checkout, pass the two JSON paths to the host tool.
   node tools/compare_frames.mjs --before before.json --after after.json
Exit 0 means the second build matches every screen. Exit 1 means differences
remain. Exit 2 means invalid data or a file error.

The renderer replays a recorded delivery sequence. These checks measure
display behavior. They do not reproduce kernel scheduling or patient data.
`;
}

// References have already passed readReferences. Recheck generated file
// hashes at the download boundary, including when running from a report.
export async function patchKit(study,references,n,pair=null,digest=sha256){
  const {batch,versioned}=references;
  const before=pair?.before??reportFor(study,"batch"),after=pair?.after??reportFor(study,"versioned");
  const delta=await buildDelta(study,before,after,versioned,digest);
  const first=before.results[n-1].frames.findIndex((s,j)=>s!==versioned.report.results[n-1].frames[j])+1;
  const files={
    "README.txt":instructions(study.capture+1,n,first,!!pair),
    "frame-repro.c":caseSource(study,before,versioned,n),
    "before.json":observations(study,before),"after.json":observations(study,after),
    "changes.json":delta,"before.xml":orderJUnit(study,before,versioned),"after.xml":orderJUnit(study,after,versioned)
  };
  if(pair){
    files["reference.json"]=observations(study,versioned.report);
    files["after-repro.c"]=caseSource(study,after,versioned,n);
    const source=swapSource(study,pair,versioned);
    if(source){
      files["swap-repro.c"]=source;
      const {fixed,regressed,left,right,step}=JSON.parse(delta).adjacent;
      files["README.txt"]+=`
One adjacent swap
   Orders ${fixed} and ${regressed} exchange replies ${left} and ${right}.
   cc -std=c11 swap-repro.c -o swap
   ./swap --until ${step-1}
   ./swap --before
   ./swap --after
   ./swap --reference

   Both prefixes match through reply ${step-1}. Before differs on order ${fixed}.
   After differs on order ${regressed}. The C reference matches both. The
   expected exit codes in command order are 0, 1, 1 and 0. The two fixture
   replays use observations only. Edit deliver() to test your own renderer.
`;
    }
  }else{
    files["renderer.c"]=orderCTest(study,"batch");
    files["revision.patch"]=revisionPatch(study);
    files["fixed.c"]=orderCTest(study,"versioned");
    check(await digest(files["renderer.c"])===batch.row.source_sha256 &&
      await digest(files["fixed.c"])===versioned.row.source_sha256 &&
      await digest(files["before.json"])===batch.row.frames_sha256 &&
      await digest(files["after.json"])===versioned.row.frames_sha256,"Generated files differ from the QNX recordings.");
  }
  const rows=(pair?[versioned]:[batch,versioned]).map(({row})=>row);
  files["qnx.json"]=JSON.stringify({schema:"ecg-patch-evidence/v1",system:"QNX 8.0.0 x86pc",runs:rows})+"\n";
  const lines=await Promise.all(Object.entries(files).map(async ([file,s])=>await digest(s)+"  "+file));
  files.SHA256SUMS=lines.join("\n")+"\n";
  return archive(files);
}
