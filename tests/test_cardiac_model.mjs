import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile} from "node:fs/promises";
const src = await readFile(new URL("../web/cardiac-model.js", import.meta.url));
const {sampleBeat, potentialAt, leadVoltage, electrodePair, alternateDipole, orthogonalPair, CYCLE_MS} =
  await import("data:text/javascript;base64," + src.toString("base64"));

const near = (a,b) => assert.ok(Math.abs(a-b)<1e-10, a+" vs "+b);
test("the same beat and conduction delay drive every signal", () => {
  assert.deepEqual(sampleBeat(47),sampleBeat(47+CYCLE_MS));
  assert.deepEqual(sampleBeat(47,40).dipole,sampleBeat(47,200).dipole);
  for (let t=0;t<340;t++) assert.deepEqual(sampleBeat(140+t,40).dipole,sampleBeat(300+t,200).dipole);
  for (const [t,phase] of [[0,"Rest"],[20,"Atrial activation"],[100,"AV delay"],[190,"Ventricular activation"],
          [280,"Plateau"],[365,"Ventricular recovery"],[530,"Rest"]]) assert.equal(sampleBeat(t).phase,phase);
  near(sampleBeat(235).ventricularProgress,.5);
});
test("electrodes lie on the modeled anterior contact path and reversing inputs negates the trace",()=>{
  for(let degrees=0;degrees<=180;degrees++) {
    const pair=electrodePair(degrees), swapped=electrodePair(degrees,true);
    for (const [x,y,z] of [pair.positive,pair.negative]) near(x*x+(y/1.2)**2+(z/.5)**2,1);
    const p=sampleBeat(234).dipole;
    near(leadVoltage(p,pair),-leadVoltage(p,swapped));
  }
  near(leadVoltage([1,0,0],electrodePair(90)),0);
  near(potentialAt([0,0,0],[7,3,1]),0);
});
test("different sources produce identical primary leads and a separable orthogonal witness",()=>{
  for(let deg=0;deg<=180;deg++) {
    const pair=electrodePair(deg);
    const swapped=electrodePair(deg,true);
    const w=orthogonalPair(pair);
    const fields=[pair,w].map(l=>[leadVoltage([1,0,0],l),leadVoltage([0,1,0],l)]);
    near(fields[0][0]*fields[1][0]+fields[0][1]*fields[1][1],0);
    for(let t=0;t<CYCLE_MS;t+=4) {
      const a=sampleBeat(t).dipole, b=alternateDipole(a,pair);
      near(leadVoltage(a,pair),leadVoltage(b,pair));
      alternateDipole(a,swapped).forEach((v,i)=>near(v,b[i]));
      if(Math.hypot(...a)>.01) assert.ok(Math.abs(leadVoltage(b,w)-leadVoltage(a,w))>.002);
    }
  }
});
test("anatomy has all chambers, valid triangles and a normalized vertical span",async()=>{
  const {parts}=JSON.parse(await readFile(new URL("../web/heart-anatomy.json",import.meta.url)));
  const regions=new Set(parts.map(p=>p.region));
  for(const r of ["right-atrium","left-atrium","right-ventricle","left-ventricle","valve","vessel"]) assert.ok(regions.has(r));
  let minY=Infinity,maxY=-Infinity;
  for(const p of parts){
    assert.ok(p.positions.length%3===0 && p.indices.length%3===0 && p.positions.every(Number.isFinite));
    assert.ok(p.indices.every(i=>Number.isInteger(i)&&i>=0&&i<p.positions.length/3));
    for(let i=1;i<p.positions.length;i+=3){minY=Math.min(minY,p.positions[i]);maxY=Math.max(maxY,p.positions[i]);}
  }
  near(maxY-minY,2.2);
});
