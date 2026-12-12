import {Vector2} from "./three.module.js";

const width=2480, height=1560, margin=72;
const paper="#e6ece4", ink="#173332", muted="#47635c", dark="#12292d", light="#d9e7de";
const sans='"Segoe UI", Arial, sans-serif', serif='Georgia, "Times New Roman", serif', mono='Consolas, monospace';

function write(ctx,value,x,y,size,color,font=sans,weight=400,align="left"){
  ctx.fillStyle=color;ctx.font=weight+" "+size+"px "+font;ctx.textAlign=align;ctx.textBaseline="alphabetic";
  ctx.fillText(value,x,y);
}
function rule(ctx,x1,x2,y,color,weight=1){
  ctx.strokeStyle=color;ctx.lineWidth=weight;ctx.beginPath();ctx.moveTo(x1,y);ctx.lineTo(x2,y);ctx.stroke();
}
function panel(ctx,x,y,w,h,title,note){
  ctx.fillStyle=dark;ctx.fillRect(x,y,w,h);
  write(ctx,title,x+25,y+40,28,light,sans,600);
  if(note)write(ctx,note,x+w-25,y+38,19,"#9fbfb6",mono,400,"right");
  rule(ctx,x,x+w,y+57,"#496660");
}

function drawLocator(ctx,model,x,y,w,h){
  const {renderer,camera,world}=model;
  if(!renderer || renderer.getContext().isContextLost())return false;
  const original=renderer.getSize(new Vector2());
  const originalDpr=renderer.getPixelRatio(), originalAspect=camera.aspect;
  try{
    renderer.setPixelRatio(1);renderer.setSize(w,h,false);
    camera.aspect=w/h;camera.updateProjectionMatrix();renderer.render(world,camera);
    const bg=ctx.createRadialGradient(x+w*.5,y+h*.45,0,x+w*.5,y+h*.5,Math.max(w,h)*.72);
    bg.addColorStop(0,"#294044");bg.addColorStop(1,"#0d2026");ctx.fillStyle=bg;ctx.fillRect(x,y,w,h);
    // The WebGL buffer is copied in the same task as the render.
    ctx.drawImage(renderer.domElement,x,y,w,h);
    return true;
  }finally{
    renderer.setPixelRatio(originalDpr);renderer.setSize(original.x,original.y,false);
    camera.aspect=originalAspect;camera.updateProjectionMatrix();renderer.render(world,camera);
  }
}
function depthText(section){
  const value=section.offset*section.mmPerWorldUnit;
  if(!section.depth)return "Central plane";
  if(Number.isFinite(value))return (value>0?"+":"")+value.toFixed(1)+" mm offset";
  return (section.depth>0?"+":"")+section.depth+"% travel";
}
function makePlate(model){
  const sheet=document.createElement("canvas");
  sheet.width=width;sheet.height=height;
  const ctx=sheet.getContext("2d");
  if(!ctx)throw new Error("Canvas is unavailable.");
  const {section}=model, short=section.view==="short-axis", sectionTitle=short?"Ventricular short-axis section":"Four-chamber section";
  const structures=new Set(section.paths.map(p=>p.name)).size;
  const whole=width-2*margin, right=width-margin;
  ctx.fillStyle=paper;ctx.fillRect(0,0,width,height);
  ctx.fillStyle="#4d8c7d";ctx.fillRect(margin,51,46,9);
  write(ctx,"ECG REPLAY LAB",margin+63,65,24,ink,sans,700);
  write(ctx,"/   CARDIAC ANATOMY",margin+269,65,22,muted,mono);
  write(ctx,sectionTitle,margin,162,81,ink,serif,400);
  write(ctx,depthText(section)+"   ·   "+structures+" intersected structures",margin,205,26,muted);
  const phaseX=right-720,beatX=right-276;
  ctx.fillStyle="#aeccc0";ctx.fillRect(phaseX-29,102,2,92);
  write(ctx,"ELECTRICAL PHASE",phaseX,119,19,muted,mono);
  write(ctx,model.phase,phaseX,173,34,ink,sans,550);
  ctx.fillStyle="#aeccc0";ctx.fillRect(beatX-29,102,2,92);
  write(ctx,"BEAT TIME",beatX,119,19,muted,mono);
  write(ctx,Math.round(model.time)+" ms",beatX,176,44,ink,mono,550);
  rule(ctx,margin,right,233,"#96b5a8",2);

  const top=259,panelH=767,barH=60,gap=18;
  const hasWebGL=model.renderer && !model.renderer.getContext().isContextLost();
  const locatorW=1024,sectionX=hasWebGL?margin+locatorW+gap:margin;
  const sectionW=right-sectionX, drawH=panelH-barH;
  if(hasWebGL){
    panel(ctx,margin,top,locatorW,panelH,"Anatomical locator","3D");
    drawLocator(ctx,model,margin,top+barH,locatorW,drawH);
  }
  panel(ctx,sectionX,top,sectionW,panelH,"Section anatomy",short?"SHORT AXIS":"LONG AXIS");
  ctx.drawImage(model.sectionImage(sectionW,drawH),sectionX,top+barH);
  const traceY=1048,traceHeader=63,traceH=198;
  panel(ctx,margin,traceY,whole,traceHeader+traceH,"Modeled ECG  /  "+model.lead,
    "AV delay "+model.av+" ms    ·    Cycle "+model.cycle+" ms");
  ctx.drawImage(model.traceImage(whole,traceH),margin,traceY+traceHeader);
  rule(ctx,margin,right,1348,"#96b5a8",2);
  write(ctx,"Anatomy",margin,1394,27,ink,sans,650);
  write(ctx,"Kristen Browne and Heidi Schlehlein · HuBMAP Human Reference Atlas",margin,1433,24,ink);
  write(ctx,"Female heart and blood vasculature v1.3 · NLM Visible Human Dataset · CC BY 4.0",margin,1468,22,muted);
  write(ctx,"doi:10.48539/HBM449.SHRV.225   ·   doi:10.48539/HBM322.KKFC.394",margin,1504,20,muted,mono);
  const methodX=margin+whole*.59;
  write(ctx,"Section method",methodX,1394,27,ink,sans,650);
  write(ctx,"Contours follow the posed atlas geometry at the time shown.",methodX,1433,23,ink);
  write(ctx,"Open contours retain their edges. Wall motion and ECG are simulated.",methodX,1468,22,muted);
  if(model.selection && model.selection!=="All structures")
    write(ctx,"Highlight · "+model.selection,methodX,1504,20,muted);
  return sheet;
}

export async function saveSectionImage(model){
  // Take the whole plate synchronously; a running beat cannot advance between panels.
  const sheet=makePlate(model);
  const blob=await new Promise(resolve=>sheet.toBlob(resolve,"image/png"));
  if(!blob)throw new Error("PNG encoding failed.");
  const url=URL.createObjectURL(blob),link=document.createElement("a");
  link.href=url;
  link.download="ECG-Replay-Lab-"+model.section.view+"-"+Math.round(model.time)+"ms.png";
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}
