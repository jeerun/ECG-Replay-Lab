// Reproduce the nine registered short-axis slices at both displayed beat times.
import {createHash} from "node:crypto";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createCardiacScene} from "../web/cardiac-scene.js";
import {createSectionSampler} from "../web/cardiac-section.js";
import {sampleBeat} from "../web/cardiac-model.js";
import {encodeSection, measuredContours} from "../web/section-input.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const directory = resolve(process.argv[2] || join(root, "build", "stack-input"));
const assetBytes = await readFile(join(root, "web", "heart-anatomy.json"));
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const atlas = JSON.parse(assetBytes);
const heart = createCardiacScene(atlas);
const sampler = createSectionSampler(heart.group, atlas.parts, atlas.millimetersPerUnit);
const cases = [];
await mkdir(directory, {recursive: true});
for (const time_ms of [0, 365]) {
  heart.frame(sampleBeat(time_ms, 90));
  for (const depth of [-48,-36,-24,-12,0,12,24,36,48]) {
    const id = cases.length + 1;
    const section = sampler.sample("short-axis", depth);
    const bytes = new Uint8Array(encodeSection(heart.group, atlas.parts, section, id));
    const file = String(id).padStart(3, "0") + ".bin";
    await writeFile(join(directory, file), bytes);
    cases.push({id, view:"short-axis", depth, time_ms, av_delay_ms:90, file,
      input_sha256:digest(bytes), mm_per_world_unit:section.mmPerWorldUnit,
      offset_mm:section.offset * section.mmPerWorldUnit, parts:measuredContours(section.paths, atlas.parts)});
  }
}
await writeFile(join(directory, "manifest.json"), JSON.stringify({schema:"ecg-section-input/v1",
  mesh_sha256:digest(assetBytes), cases}) + "\n");
console.log("Prepared", cases.length, "registered short-axis sections.");
