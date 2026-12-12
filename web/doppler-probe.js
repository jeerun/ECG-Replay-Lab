import {createPumpHeart} from "./pump-heart.js";

const radians=Math.PI/180;
const ink={beam:"#8fe4ef",flow:"#ffd79a",label:"#e5f2ee"};

// Both the volume renderer and its fallback supply a gate, a forward-flow tangent
// and an orthogonal axis in the anatomical section. Rotate before projection.
function drawProbe(ctx,width,height,pose,project,angle){
  const {gate,axis,side,length}=pose;
  const a=angle*radians,cos=Math.cos(a),sin=Math.sin(a);
  const beam=axis.clone().multiplyScalar(cos).addScaledVector(side,sin);
  const cross=side.clone().multiplyScalar(cos).addScaledVector(axis,-sin);
  const point=(along,across=0)=>project(gate.clone().addScaledVector(beam,along*length).addScaledVector(cross,across*length));
  const onFlow=along=>project(gate.clone().addScaledVector(axis,along*length));
  const anchor=point(0),receiver=point(.75);
  function path(points){
    ctx.beginPath();
    for(let i=0;i<points.length;i++)i?ctx.lineTo(...points[i]):ctx.moveTo(...points[i]);
  }
  function trace(points,color,weight=1,dash=[]){
    path(points);ctx.lineWidth=weight;ctx.strokeStyle=color;ctx.setLineDash(dash);ctx.stroke();ctx.setLineDash([]);
  }
  function fill(points,color){
    path(points);ctx.closePath();ctx.fillStyle=color;ctx.fill();
  }
  ctx.save();ctx.lineCap="round";ctx.lineJoin="round";
  // An annotated beam guide; this view does not synthesize ultrasound B-mode.
  fill([point(-.22,-.050),point(0,-.026),point(.75,-.069),point(.75,.069),point(0,.026),point(-.22,.050)],
       "rgba(85,218,236,.16)");
  trace([point(-.22,-.050),point(0,-.026),point(.75,-.069)],"rgba(140,228,242,.53)",1);
  trace([point(-.22,.050),point(0,.026),point(.75,.069)],"rgba(140,228,242,.53)",1);
  trace([point(-.22),receiver],ink.beam,1.25,[6,3]);
  trace([onFlow(-.30),anchor,onFlow(.37)],ink.flow,1.8);
  const tip=onFlow(.37);
  const flowEdge=offset=>project(gate.clone().addScaledVector(axis,.29*length).addScaledVector(side,offset*length));
  fill([tip,flowEdge(.025),flowEdge(-.025)],ink.flow);
  // The two perpendicular acquisition markers straddle the gate centre.
  for(const d of [-.034,.034]){
    trace([point(d,-.08),point(d,.08)],"#0b343b",4);
    trace([point(d,-.08),point(d,.08)],ink.beam,2);
  }
  const face=[point(.75,-.072),point(.75,.072),point(.79,.064),point(.79,-.064)];
  fill(face,"#335964");trace([...face,face[0]],ink.beam,1.5);
  ctx.font='600 10px "Segoe UI",sans-serif';ctx.textAlign="center";ctx.textBaseline="middle";
  const rx=point(.84);
  ctx.fillStyle="#122a30";ctx.fillRect(rx[0]-9,rx[1]-7,18,14);
  ctx.fillStyle=ink.beam;ctx.fillText("Rx",...rx);
  if(angle>=5){
    const arc=[];
    for(let i=0;i<=16;i++){
      const t=a*i/16;
      arc.push(project(gate.clone().addScaledVector(axis,.22*length*Math.cos(t)).addScaledVector(side,.22*length*Math.sin(t))));
    }
    trace(arc,ink.label,1.2);
  }
  // A short leader keeps the sample location readable at narrow viewport sizes.
  const right=anchor[0] < width*.50,sign=right?1:-1;
  const end=Math.max(12,Math.min(width-12,anchor[0]+sign*Math.min(112,width*.27)));
  const y=Math.min(height-43,Math.max(38,anchor[1]+24));
  ctx.textAlign=right?"right":"left";ctx.textBaseline="bottom";
  ctx.font='600 11px "Segoe UI",sans-serif';
  const name="LVOT gate",tw=ctx.measureText(name).width;
  const inside=end-sign*(tw+5);
  trace([anchor,[anchor[0]+sign*11,y],[inside,y]],"rgba(202,245,244,.82)",.9);
  ctx.fillStyle="rgba(12,31,35,.91)";ctx.fillRect(right?end-tw-3:end-2,y-11,tw+5,14);
  ctx.fillStyle=ink.label;ctx.fillText(name,end,y+2);
  ctx.restore();
}

export function createDopplerProbe(host){
  host.classList.add("doppler-probe");
  let capture=null,reference=null,disposed=false,timeMs=0;
  const instrument={draw(ctx,w,h,pose,project){
    if(capture)drawProbe(ctx,w,h,pose,project,capture.angle_deg);
  }};
  const heart=createPumpHeart(host,instrument);
  const angleRead=document.createElement("output");angleRead.className="dp-probe-angle";
  angleRead.setAttribute("aria-label","Beam-to-flow angle");angleRead.textContent="—";
  const errorRead=document.createElement("span");errorRead.className="dp-probe-error";errorRead.hidden=true;
  const key=document.createElement("span");key.className="dp-probe-key";
  for(const [label,kind] of [["Beam / Rx","beam"],["Flow axis","flow"]]){
    const swatch=document.createElement("i");swatch.dataset.kind=kind;
    const item=document.createElement("span");item.append(swatch,label);key.append(item);
  }
  host.append(angleRead,key,errorRead);
  function apply(){
    const matched=Boolean(capture && reference && capture.source_waveform_sha256===reference.receipt.waveform_sha256);
    if(capture && reference){
      errorRead.textContent=matched?"":"Matching anatomical reference beat unavailable.";
      errorRead.hidden=matched;
    }
    heart.setCase(matched?reference:null);heart.seek(timeMs);
  }
  fetch("/api/pump/archive",{cache:"no-store"}).then(async response=>{
    if(!response.ok)throw Error("Pump recording unavailable.");
    const archive=await response.json();
    reference=archive.cases?.find(c=>c.backend==="qnx" && c.mode==="recorded" && c.resistance_pct===100);
    if(!reference || reference.period_ms!==840)throw Error("Reference beat unavailable.");
    if(!disposed)apply();
  }).catch(()=>{
    if(disposed)return;
    errorRead.textContent="Anatomical reference beat unavailable.";errorRead.hidden=false;
  });
  return {setCase(next){
    capture=next && Number.isInteger(next.angle_deg)?next:null;
    const angle=capture?.angle_deg;
    angleRead.textContent=capture?"θ "+angle+"°":"—";host.dataset.probeAngle=capture?String(angle):"";
    apply();
  },seek(ms){timeMs=ms;heart.seek(ms);},reset(){heart.reset();},
  dispose(){disposed=true;heart.dispose();}};
}
