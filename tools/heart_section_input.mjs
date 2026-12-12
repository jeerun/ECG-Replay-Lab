// Regenerate reproducible inputs for the native QNX section worker.
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {resolve,join} from "node:path";
import {fileURLToPath} from "node:url";
import {createCardiacScene} from "../web/cardiac-scene.js";
import {createSectionSampler} from "../web/cardiac-section.js";
import {sampleBeat} from "../web/cardiac-model.js";
import {encodeSection, measuredContours} from "../web/section-input.js";

const root=fileURLToPath(new URL("../",import.meta.url));
const directory=resolve(process.argv[2] || join(root,"build","section-input"));
const assetBytes=await readFile(join(root,"web/heart-anatomy.json"));
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const asset=JSON.parse(assetBytes);
const heart=createCardiacScene(asset);
const sampler=createSectionSampler(heart.group,asset.parts,asset.millimetersPerUnit);
const cases=[];
await mkdir(directory,{recursive:true});
async function save(view,depth,time_ms,av_delay_ms) {
  heart.frame(sampleBeat(time_ms,av_delay_ms));
  const result=sampler.sample(view,depth);
  const id=cases.length+1;
  const file=String(id).padStart(3,"0")+".bin";
  const bytes=new Uint8Array(encodeSection(heart.group,asset.parts,result,id));
  await writeFile(join(directory,file),bytes);
  cases.push({id,view,depth,time_ms,av_delay_ms,file,input_sha256:hash(bytes),
    parts:measuredContours(result.paths,asset.parts)});
}
for (const view of ["four-chamber","short-axis"]) {
  for (const depth of [-25,0,25]) for(const time of [0,226,360]) await save(view,depth,time,90);
  await save(view,0,233,90);
  await save(view,0,330,160);
}
await writeFile(join(directory,"manifest.json"),JSON.stringify({schema:"ecg-section-input/v1",mesh_sha256:hash(assetBytes),cases},null,2)+"\n");
console.log("Prepared",cases.length,"section cases from",asset.parts.length,"matched anatomical surfaces each.");
