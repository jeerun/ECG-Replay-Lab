// Recreate the QNX clock ledger and grade an optional local compositor dump.
import {readFile,lstat} from "node:fs/promises";
import {decodeRecordings} from "../web/organ-data.js";
import {clockFile,readClockProof,bodyPosition,bodyParams,bodySample,gradeClocks,clocks} from "../web/organ-body-data.js";
import {clockJUnit,clockKit} from "../web/organ-body-tools.js";
import {argumentsFor,checkOutputs,digest,saveOutputs} from "./probe_files.mjs";

const usage=`Usage: node tools/check_clocks.mjs [--locked | --observed frames.txt]
       node tools/check_clocks.mjs --ms 101204 --kit clocks.zip

Verify both QNX producer runs. By default, grade timestamps across the
common 105 s period. With --locked, grade the six-beat reset instead.
With --observed, check every reference tick and grade the last column.

  --ms 0..104996          Inspect a 4 ms tick in a bundled replay
  --low                   Select the lower compliance recording
  --symmetric             Select the symmetric breath
  --sample sample.json    Selected recorded values and worker IDs
  --junit clocks.xml      Gate all 26,250 frames
  --kit clocks.zip        C source, samples, native receipt and both gates
  --html Body.html        Reopen this view using --template ECG-Organ-Replay.html

Use new output paths. Observed mode supports --junit only. Exit 0 for
a match, 1 for any differing sample index or 2 for invalid inputs or I/O.`;

async function main(args){
  if(args.length===1&&["--help","-h"].includes(args[0])){console.log(usage);return 0;}
  const switches=["--locked","--low","--symmetric"];
  const flags=args.filter(v=>switches.includes(v));
  if(new Set(flags).size!==flags.length)throw Error(usage);
  const opts=argumentsFor(args.filter(v=>!switches.includes(v)),
    ["--observed","--ms","--sample","--junit","--kit","--html","--template"],usage);
  const get=k=>opts.get("--"+k);
  const file=get("observed"),kit=get("kit"),sample=get("sample"),xml=get("junit"),html=get("html");
  const template=get("template"),locked=flags.includes("--locked");
  if(file&&(flags.length||get("ms")||kit||sample||html)||!!html!==!!template||
    kit&&!kit.endsWith(".zip")||sample&&!sample.endsWith(".json")||xml&&!xml.endsWith(".xml")||
    html&&!html.endsWith(".html"))throw Error(usage);
  await checkOutputs([kit,sample,xml,html]);
  const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");
  const code=await readFile(new URL("../native/clock_replay.c",import.meta.url),"utf8");
  const proof=await readClockProof(await read(clockFile),code,digest);
  let grade=proof.grade;
  if(file){
    const info=await lstat(file);
    if(!info.isFile()||info.size>786432)throw Error("Choose a regular output of clocks --dump.");
    grade=gradeClocks(await readFile(file,"utf8"));
  }
  const selected=new URLSearchParams();
  if(get("ms"))selected.set("ms",get("ms"));
  if(locked){selected.set("mode","locked");selected.set("lens","chest");}
  if(flags.includes("--low"))selected.set("arm","low");
  if(flags.includes("--symmetric"))selected.set("preset","symmetric");
  const state=bodyPosition(selected),data=await decodeRecordings(read,digest);
  let output;
  if(html){
    const source=await readFile(template,"utf8"),slot='data-offline-start=""';
    if(source.split(slot).length!==2||!source.includes('id="offline-pack"')||
      !source.includes('id="to-body"'))throw Error("Use a fresh template from tools/build_organ_offline.py.");
    output=source.replace(slot,'data-offline-start="'+encodeURIComponent(bodyParams(state).toString())+'"');
  }
  await saveOutputs([[sample,sample&&bodySample(data,state,proof)],[kit,kit&&await clockKit(data,state,proof,digest)],
    [xml,xml&&clockJUnit(grade,locked)],[html,output]]);
  for(const [i,run] of proof.runs.entries()){
    console.log("QNX 8.0 | run "+(i+1)+" | "+run.messages+" messages | "+run.elapsed.toFixed(3)+" ms guest time");
  }
  const count=locked?grade.lockedWrong:grade.wrong,first=locked?grade.firstLocked:grade.first;
  console.log((file?"Observed":locked?"Six beats":"Timestamps")+" | "+count+"/"+grade.total+" wrong frames"+
    (count?" | first at "+first+" ms":""));
  if(!file){
    const t=clocks(state.ms);
    console.log("At "+state.ms+" ms | pulse "+t.beat+" ms | lung "+(locked?t.locked:t.breath)+" ms | expected "+t.breath+" ms");
  }
  return Number(count>0);
}
try{process.exitCode=await main(process.argv.slice(2));}
catch(error){console.error(error.message);process.exitCode=2;}
