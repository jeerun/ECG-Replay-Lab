// Render a 3840 x 2160 figure from the actual two atlas projections and
// exactly the same samples and scales as the interactive display.
import {channelsForBody,trace} from "./organ-body-plots.js";

const cameras={body:"Overview",chest:"Chest",heart:"Heart",valve:"Aortic valve",brain:"Brain",section:"Coronal section"};
const white="#eaf4f8",dim="#a4bdcc",teal="#76e2c9",warm="#ffac76";
const seconds=n=>(n/1000).toFixed(3)+" s";
const png=canvas=>new Promise((resolve,reject)=>canvas.toBlob(
  blob=>blob?resolve(blob):reject(Error("PNG export failed.")),"image/png"));

function imageBox(ctx,image,x,y,w,h){
  const scale=Math.min(w/image.width,h/image.height);
  const iw=image.width*scale,ih=image.height*scale;
  ctx.drawImage(image,x+(w-iw)/2,y+(h-ih)/2,iw,ih);
}
function atmosphere(ctx,x,y,w,h){
  ctx.save();ctx.translate(x+w/2,y+h/2);ctx.scale(w,h);
  const g=ctx.createRadialGradient(0,0,0,0,0,.63);
  g.addColorStop(0,"#1a3440");g.addColorStop(.63,"#0d202d");g.addColorStop(1,"#091923");
  ctx.fillStyle=g;ctx.fillRect(-.5,-.5,1,1);ctx.restore();
}

export function anatomyImage(scene){
  const picture=scene.snapshot(3200,1);
  const canvas=document.createElement("canvas");
  canvas.width=3200;canvas.height=3200;
  const ctx=canvas.getContext("2d");
  atmosphere(ctx,0,0,3200,3200);
  imageBox(ctx,picture,0,0,3200,3200);
  return png(canvas);
}

export function bodyImage(data,state,f,scene,lens){
  const body=scene.snapshot(1810,904/847),detail=lens.snapshot(980,430/346);
  const canvas=document.createElement("canvas");
  canvas.width=3840;canvas.height=2160;
  const ctx=canvas.getContext("2d");
  ctx.scale(2,2);ctx.fillStyle="#06131d";ctx.fillRect(0,0,1920,1080);
  const text=(x,y,value,size=18,color=white,weight=500,align="left",mono=false)=>{
    ctx.font=weight+" "+size+"px "+(mono?'Consolas,"SFMono-Regular",monospace':'"Segoe UI",system-ui,sans-serif');
    ctx.fillStyle=color;ctx.textAlign=align;ctx.fillText(value,x,y);
  };
  function rule(x,y,a,b,color="#2b4857",width=1){
    ctx.lineWidth=width;ctx.strokeStyle=color;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(a,b);ctx.stroke();
  }
  text(52,63,"ECG Replay Lab",27,white,680);
  rule(281,40,281,69,"#4f7381");
  text(305,63,"Body replay",26,teal,570);
  text(1870,62,"QNX 8.0    /    "+seconds(f.ms)+"    /    "+(state.mode==="locked"?"6-beat reset":"Timestamps"),22,dim,540,"right",true);
  rule(50,99,1870,99);rule(50,986,1870,986);
  atmosphere(ctx,494,119,904,847);
  imageBox(ctx,body,494,119,904,847);
  text(516,155,cameras[state.camera],17,dim,620);
  const tickColor="#4b7281";
  for(let i=0;i<=48;i++){
    const y=183+i*15;
    rule(514,y,514+(i%4?4:11),y,tickColor);
    rule(1378,y,1378-(i%4?4:11),y,tickColor);
  }
  const specs=channelsForBody(data,state);
  for(const [j,id] of ["brain","heart","lungs"].entries()){
    const y=129+j*285,spec=specs[id],row=id==="lungs"?f.lung:f[id];
    const value=spec.values[row.time_ms/spec.dt].toFixed(2);
    text(51,y+29,spec.name,22,white,620);
    text(451,y+29,row.time_ms+" ms",18,dim,500,"right",true);
    text(49,y+89,value,45,spec.color,650,"left",true);
    text(451,y+86,spec.units,20,dim,480,"right");
    ctx.save();ctx.translate(47,y+110);trace(ctx,408,95,spec,row.time_ms/spec.dt);ctx.restore();
    const peer=id==="lungs"?"Right lung  "+row.right_ml.toFixed(2)+" mL":id==="heart"?
      "Ventricle  "+row.lv_mmhg.toFixed(2)+" mmHg":"Inflow  "+row.inflow_ml_s.toFixed(2)+" mL/s";
    text(51,y+240,peer,17,id==="lungs"?"#94bffe":dim,540,"left",true);
    if(j<2)rule(51,y+267,451,y+267);
  }
  text(1441,158,cameras[state.lens],22,white,620);
  text(1869,158,"Detail",18,dim,500,"right");
  atmosphere(ctx,1440,181,430,346);
  imageBox(ctx,detail,1440,181,430,346);
  const label=state.lens==="valve"?(f.heart.aortic_open?"Open":"Closed")+"  /  "+f.heart.aortic_ml_s.toFixed(1)+" mL/s":
    state.lens==="chest"&&f.expected.time_ms!==f.lung.time_ms?"QNX left  /  "+f.expected.left_ml.toFixed(1)+" mL":
    state.lens==="chest"?"Left flow  /  "+f.lung.left_ml_s.toFixed(1)+" mL/s":"Coronal plane  /  "+state.depth+" mm";
  text(1441,558,label,18,dim,500,"left",true);
  rule(1441,595,1870,595);
  const correct=f.lung.time_ms===f.expected.time_ms;
  text(1441,644,"Breath clock",23,white,640);
  text(1869,644,correct?"In sync":"Wrong row",18,correct?teal:warm,600,"right");
  for(const [j,[name,v]] of [["Displayed",f.lung.time_ms],["Reference",f.expected.time_ms]].entries()){
    const y=705+j*77,ink=!j&&!correct?warm:teal;
    text(1441,y,name,18,dim,540);
    text(1868,y,v+" ms",21,ink,620,"right",true);
    rule(1441,y+20,1869,y+20,"#264453",5);
    rule(1441,y+20,1441+v/5000*428,y+20,ink,5);
  }
  rule(1441,854,1870,854);
  text(1441,895,"Left airway",18,dim);text(1868,895,state.preset==="symmetric"?"Symmetric":"4× resistance",19,white,600,"right");
  text(1441,939,"Brain compliance",18,dim);text(1868,939,(state.arm==="low"?"0.08":"0.32")+" mL/mmHg",19,white,600,"right");
  text(51,1032,"Recorded QNX samples   /   Heart and brain 4 ms   /   Separate breath 20 ms",18,dim);
  text(1870,1032,"Synthetic replay   ·   Illustrative anatomy   ·   No clinical use",17,dim,500,"right");
  return png(canvas);
}
