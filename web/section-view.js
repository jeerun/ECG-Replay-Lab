// Draw cut intersections from the same posed surface meshes as the 3D viewport.
const chambers = {
  "right-atrium": ["RA", "#527e8b", "#a5d6da"],
  "right-ventricle": ["RV", "#49737f", "#99cfd1"],
  "left-atrium": ["LA", "#976b70", "#eab6ae"],
  "left-ventricle": ["LV", "#a76d67", "#f2baab"]
};
const special = {
  septum: ["#886554", "#dfb38e"],
  valve: ["#b4a07b", "#f5d99c"],
  muscle: ["#9d746b", "#dca896"],
  artery: ["#935c54", "#d7957e"],
  vein: ["#466c80", "#94b9cc"]
};

function colors({name, region}) {
  if (chambers[region]) return chambers[region].slice(1);
  if (region === "valve") return special.valve;
  if (name.toLowerCase().includes("septum")) return special.septum;
  if (/pulmonary.*vein/i.test(name)) return special.artery;
  if (region === "vessel") return /vein|cava|sinus|pulmonary trunk|pulmonary artery/i.test(name) ? special.vein : special.artery;
  return special.muscle;
}
export function sectionEdgeColor(name, region) {
  return colors({name, region})[1];
}
function order(piece) {
  if (chambers[piece.region]) return 0;
  if (piece.region === "vessel") return 1;
  return piece.region === "valve" ? 3 : 2;
}
export function anatomicalName(name) {
  const chamberLabels={"heart left ventricle":"Left ventricle","heart right ventricle":"Right ventricle","right cardiac atrium":"Right atrium","left cardiac atrium":"Left atrium"};
  return chamberLabels[name] || (name.length ? name[0].toUpperCase()+name.slice(1) : name);
}

function annotate(ctx,shapes,w,h,selected) {
  const sides=[[],[]];
  for(const shape of shapes){
    const isChamber=Boolean(chambers[shape.region]),chosen=shape.name===selected;
    const valve=/^(mitral valve|tricuspid valve)$/i.test(shape.name);
    if(!chosen && !isChamber && !valve && !(shape.name==="interventricular septum" && shapes.filter(s=>chambers[s.region]).length<4))continue;
    const side=isChamber ? Number(shape.region.startsWith("left")) :
      /mitral|septum/i.test(shape.name) ? 1 : valve ? 0 : Number(shape.focus[0]>w/2);
    const regionCenter=shape.focus;
    const label=(w<390 && isChamber) ? chambers[shape.region][0] : anatomicalName(shape.name);
    sides[side].push({shape,side,label,labelY:regionCenter[1],chosen});
  }
  for(const [side,marks] of sides.entries()){
    const dy=w<360 ? 15 : 19, lo=23, hi=h-28;
    const xText=side ? w-10 : 10;
    ctx.font=(w<390 ? "10px" : "11px")+' "Segoe UI",Arial,sans-serif';
    marks.sort((a,b)=>a.labelY-b.labelY);
    for(let i=0;i<marks.length;i++)marks[i].labelY=Math.max(lo+i*dy,marks[i].labelY,i?marks[i-1].labelY+dy:lo);
    for(let i=marks.length-1;i>=0;i--)marks[i].labelY=Math.min(hi-(marks.length-i-1)*dy,marks[i].labelY,i<marks.length-1?marks[i+1].labelY-dy:hi);
    for(const m of marks){
      const {shape}=m;
      let label=m.label;
      if(ctx.measureText(label).width>w*.3 && !chambers[shape.region]) {
        if(/papillary/i.test(label))label="Papillary muscle";
        else if(/^interventricular/i.test(label))label="Septum";
      }
      const tw=ctx.measureText(label).width;
      const start=side?xText-tw-4:xText+tw+4;
      let best=null,score=Infinity;
      for(const p of shape.anchors){
        const d=Math.abs(start-p[0])*.4+Math.abs(m.labelY-p[1]);
        if(d<score){score=d;best=p;}
      }
      if(!best)continue;
      const [px,py]=best;
      const elbow=px+(start-px)*.65;
      ctx.strokeStyle=m.chosen?"#f4dc9a":"#96afa3b8";ctx.lineWidth=.8;ctx.beginPath();ctx.moveTo(start,m.labelY);
      ctx.lineTo(elbow,m.labelY);ctx.lineTo(px,py);ctx.stroke();
      ctx.fillStyle=m.chosen?"#ffe09f":"#c6d7c8";ctx.beginPath();ctx.arc(px,py,1.75,0,2*Math.PI);ctx.fill();
      ctx.textAlign=side?"right":"left";ctx.textBaseline="middle";ctx.fillStyle="#102328e8";ctx.fillRect(side?xText-tw-2:xText-2,m.labelY-7,tw+4,14);
      ctx.fillStyle=m.chosen?"#ffdfa2":"#dbe6dd";ctx.fillText(label,xText,m.labelY);
    }
  }
}

function direction(axis) {
  const terms = axis.map((value,i)=>({weight: Math.abs(value), label: (value<0?["R","I","P"]:["L","S","A"])[i]}));
  terms.sort((a,b)=>b.weight-a.weight);
  return terms[0].label+(terms[1].weight>.52?terms[1].label:"");
}

function sectionProjection(bounds,w,h) {
  if(!bounds || !w || !h)return null;
  const {minX,maxX,minY,maxY}=bounds;
  const marginX=w<310?18:26, marginY=19;
  const scale=Math.min((w-2*marginX)/(maxX-minX),(h-2*marginY)/(maxY-minY));
  if(!Number.isFinite(scale) || scale<=0)return null;
  const midX=(minX+maxX)/2, midY=(minY+maxY)/2;
  return {scale,w,h, x:u=>w/2+(u-midX)*scale, y:v=>h/2-(v-midY)*scale,
    point:(x,y)=>[midX+(x-w/2)/scale,midY-(y-h/2)/scale]};
}

export function createSectionView(canvas, list, clock, onPick, {picking=true}={}) {
  const ctx = canvas.getContext("2d");
  let current=null, selected="", labelEnabled=true, namesKey="", hitShapes=[], stamp=0;
  let names=[], overlay=null;
  function choose(name) {
    selected=name;
    list.value=selected;
    onPick(selected);
    paint();
  }
  function buildList() {
    names=[...new Set(current.paths.map(p=>p.name))].sort((a,b)=>a.localeCompare(b));
    const key=names.join("|");
    if (key===namesKey) return;
    namesKey=key;
    list.replaceChildren(new Option("All structures",""));
    for (const name of names) list.add(new Option(anatomicalName(name),name));
    if (!names.includes(selected)) { selected=""; onPick(""); }
    list.value=selected;
  }
  function paint(){draw(canvas,canvas.clientWidth,canvas.clientHeight,Math.min(2,window.devicePixelRatio || 1));}
  function draw(target,w,h,dpr) {
    const ctx=target.getContext("2d");
    if(!ctx || !current || !w || !h)return;
    if(target.width!==Math.round(w*dpr) || target.height!==Math.round(h*dpr)) {
      target.width=Math.round(w*dpr);target.height=Math.round(h*dpr);
    }
    ctx.setTransform(dpr,0,0,dpr,0,0);
    const bg=ctx.createRadialGradient(w*.5,h*.48,0,w*.5,h*.48,Math.max(w,h)*.62);
    bg.addColorStop(0,"#213132");bg.addColorStop(1,"#0b1c21");
    ctx.fillStyle=bg;ctx.fillRect(0,0,w,h);
    const projection=sectionProjection(current.bounds,w,h);
    if(!projection)return;
    const {x,y,scale}=projection;
    // Margin marks are anatomical orientation, independent of the orbit camera.
    ctx.strokeStyle="#3d5356";ctx.lineWidth=1;
    ctx.font="10px Consolas,monospace";ctx.fillStyle="#9bb1ad";ctx.textBaseline="middle";
    const dirLabel=(axis,px,py,align)=>{ctx.textAlign=align;ctx.fillText(direction(axis),px,py);};
    const {right,up}=current.frame;
    dirLabel(right,w-7,15,"right");dirLabel(right.map(n=>-n),7,15,"left");
    dirLabel(up,w*.5,10,"center");dirLabel(up.map(n=>-n),w*.5,h-8,"center");
    const byName=new Map();
    for(const path of current.paths) {
      if(path.points.length<4) continue;
      let piece=byName.get(path.name);
      if(!piece) {
        piece={name:path.name,region:path.region,fill:new Path2D(),outline:new Path2D(),anchors:[],focus:[0,0],focusLength:0};
        byName.set(path.name,piece);
      }
      const sub=new Path2D(),points=path.points;
      let minx=Infinity, maxx=-Infinity, miny=Infinity, maxy=-Infinity;
      for(let i=0;i<points.length;i+=2) {
        const px=x(points[i]), py=y(points[i+1]);
        if(!i)sub.moveTo(px,py);else sub.lineTo(px,py);
        minx=Math.min(minx,px);maxx=Math.max(maxx,px);miny=Math.min(miny,py);maxy=Math.max(maxy,py);
      }
      if(points.length>piece.focusLength){
        piece.focusLength=points.length;piece.focus=[(minx+maxx)/2,(miny+maxy)/2];
        piece.anchors=[];
        const hop=Math.max(1,Math.floor(points.length/120))*2;
        for(let i=0;i<points.length;i+=hop)piece.anchors.push([x(points[i]),y(points[i+1])]);
      }
      if(path.closed) {
        sub.closePath();piece.fill.addPath(sub);
      }
      piece.outline.addPath(sub);
    }
    const shapes=[...byName.values()].sort((a,b)=>order(a)-order(b));
    if(target===canvas)hitShapes=shapes;
    for(const piece of shapes) {
      const [fill,edge]=colors(piece);
      const wash=ctx.createLinearGradient(0,h*.10,w*.65,h);
      wash.addColorStop(0,edge);wash.addColorStop(.55,fill);wash.addColorStop(1,fill);
      ctx.globalAlpha=selected && selected!==piece.name ? .49 : .9;
      ctx.fillStyle=wash;ctx.fill(piece.fill,"evenodd");ctx.globalAlpha=1;
      if(chambers[piece.region] || piece.name==="interventricular septum"){
        ctx.save();ctx.clip(piece.fill,"evenodd");ctx.strokeStyle="#e6d4ba24";ctx.lineWidth=.5;ctx.beginPath();
        for(let k=-h;k<w;k+=5){ctx.moveTo(k,h);ctx.lineTo(k+h,0);}ctx.stroke();ctx.restore();
      }
      ctx.strokeStyle=selected===piece.name?"#fff0bc":edge;
      ctx.lineWidth=selected===piece.name?2.3:piece.region==="vessel" ? .9 : 1.25;
      ctx.lineJoin="round";ctx.stroke(piece.outline);
    }
    if(labelEnabled)annotate(ctx,shapes,w,h,selected);
    const mm=current.mmPerWorldUnit;
    if(Number.isFinite(mm) && mm>0) {
      const mmLen=[30,20,10,5].find(n=>n*scale/mm<w*.22) || 5, len=mmLen*scale/mm;
      const px=12,py=h-12;ctx.strokeStyle="#c0d2cb";ctx.lineWidth=1;ctx.beginPath();
      ctx.moveTo(px,py-4);ctx.lineTo(px,py);ctx.lineTo(px+len,py);ctx.lineTo(px+len,py-4);ctx.stroke();
      ctx.textAlign="left";ctx.textBaseline="bottom";ctx.fillStyle="#b6c8c3";ctx.font="10px Consolas,monospace";
      ctx.fillText(mmLen+" mm",px,py-4);
    }
    if(overlay){ctx.save();overlay(ctx,projection);ctx.restore();}
    if(target===canvas){canvas.dataset.surfaces=String(byName.size);canvas.dataset.timeMs=String(stamp);}
  }
  list.addEventListener("change",()=>choose(list.value));
  canvas.addEventListener("click",e=>{
    if(!ctx || !picking)return;
    const r=canvas.getBoundingClientRect(),px=(e.clientX-r.left)*canvas.width/r.width,py=(e.clientY-r.top)*canvas.height/r.height;
    const found=[...hitShapes].reverse().find(shape=>ctx.isPointInPath(shape.fill,px,py,"evenodd") || ctx.isPointInStroke(shape.outline,px,py));
    choose(found?.name===selected?"":found?.name || "");
  });
  new ResizeObserver(paint).observe(canvas);
  return {
    show(section,time,labels){
      if(!section)return;
      labelEnabled=labels;current=section;stamp=Math.round(time);
      clock.textContent=stamp+" ms";buildList();paint();
    },
    labels(show){labelEnabled=show;paint();},
    highlight(name){if(selected!==(name||""))choose(name||"");},
    setOverlay(renderer){overlay=renderer;paint();},
    pointFromClient(clientX,clientY){
      const box=canvas.getBoundingClientRect(),w=canvas.clientWidth,h=canvas.clientHeight;
      const projection=sectionProjection(current?.bounds,w,h);
      if(!projection || !box.width || !box.height)return null;
      const u=(clientX-box.left)*w/box.width, v=(clientY-box.top)*h/box.height;
      return projection.point(u,v);
    },
    selectedName(){return selected;},
    image(width,height){
      const sheet=document.createElement("canvas");
      draw(sheet,width/2,height/2,2);
      return sheet;
    }
  };
}
