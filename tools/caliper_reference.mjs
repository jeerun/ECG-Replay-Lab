// Regenerate world-plane caliper inputs and browser reference results for a QNX comparison.
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {dirname,resolve} from "node:path";
import {createCardiacScene} from "../web/cardiac-scene.js";
import {createSectionSampler} from "../web/cardiac-section.js";
import {sampleBeat} from "../web/cardiac-model.js";
import {measureTransect,exampleTransect} from "../web/caliper-geometry.js";

const out=resolve(process.argv[2] || "build/caliper-reference.json");
const asset=await readFile(new URL("../web/heart-anatomy.json",import.meta.url));
const atlas=JSON.parse(asset), heart=createCardiacScene(atlas);
const sampler=createSectionSampler(heart.group,atlas.parts,atlas.millimetersPerUnit);
const depths=[-48,-36,-24,-12,0,12,24,36,48], phaseTimes=[0,365];
const surface="heart left ventricle", avDelay=90;
const poses=phaseTimes.map(time=>{
  heart.frame(sampleBeat(time,avDelay));
  return new Map(depths.map(depth=>[depth,sampler.sample("short-axis",depth)]));
});
const cases=[];
function add(id,depth,points){
  const [rest,contraction]=poses.map(group=>group.get(depth));
  const restResult=measureTransect(rest,surface,points);
  const contractionResult=measureTransect(contraction,surface,points);
  if(restResult.status!=="ok" || contractionResult.status!=="ok"){
    throw new Error("Expected two complete contours for "+id);
  }
  cases.push({id,depth,surface,points,mmPerWorldUnit:rest.mmPerWorldUnit,restResult,contractionResult});
}
for(const depth of depths){
  add("example-"+depth,depth,exampleTransect(poses[0].get(depth),surface));
}
const [a,b]=exampleTransect(poses[0].get(0),surface);
const at=t=>[a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])];
add("oblique",0,[[a[0],a[1]-.125],[b[0],b[1]+.125]]);
add("entirely-inside",0,[at(.12),at(.16)]);
add("entirely-outside",0,[at(.36),at(.62)]);
const report={schema:"ecg-replay-lab/caliper-reference/v1",
  atlas_sha256:createHash("sha256").update(asset).digest("hex"), view:"short-axis",
  phaseTimesMs:phaseTimes,avDelayMs:avDelay,cases};
await mkdir(dirname(out),{recursive:true});
await writeFile(out,JSON.stringify(report,null,2)+"\n");
console.log(`Wrote ${cases.length} paired caliper inputs to ${out}`);

