// All projected surfaces originate in the offline anatomy plates. Color responds
// to the amount in each lumped compartment; vessel motion illustrates direction.
const BODY_W = 660, BODY_H = 1160;
const LUNG_W = 640, LUNG_H = 616;
const colors = {right:[107,231,207], left:[255,156,123], arterial:[255,196,106], brain:[206,174,255]};
const pending = new WeakMap();
const clamp = (n, lo=0, hi=1) => Math.min(hi, Math.max(lo, Number(n) || 0));
let atlas, loading;

function readImage(file) {
  return new Promise((resolve,reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(Error("Unable to open the transit anatomy plate."));
    image.src = new URL(file, import.meta.url).href;
  });
}

function tile(image, x, y, width, height, tint, strength=1) {
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  const g = canvas.getContext("2d");
  g.drawImage(image, x,y,width,height, 0,0,width,height);
  if (tint) {
    const data = g.getImageData(0,0,width,height), p=data.data;
    for (let i=0; i<p.length; i+=4) {
      if (!p[i+3]) continue;
      const luma = (.25*p[i]+.60*p[i+1]+.15*p[i+2])/210;
      for (let c=0;c<3;c++) p[i+c] += strength*(tint[c]*(.16+.92*luma)-p[i+c]);
    }
    g.putImageData(data,0,0);
  }
  return canvas;
}

function loadAtlas() {
  if (!loading) loading=Promise.all([readImage("transit-atlas.webp"),readImage("lung-atlas.webp")]).then(([body,lung])=>{
    const layer=(n,c)=>tile(body,n*BODY_W,0,BODY_W,BODY_H,c);
    const basal=(row,c)=>tile(body,4*BODY_W,row*580,BODY_W,580,c);
    function lungSide(i,color) {
      return {
        shell:tile(lung,i*LUNG_W,0,LUNG_W,LUNG_H,[142,157,165],.82),
        tracer:tile(lung,i*LUNG_W,0,LUNG_W,LUNG_H,color),
        bronchi:tile(lung,(i+2)*LUNG_W,0,LUNG_W,LUNG_H,[169,161,146],.42)
      };
    }
    atlas={skeleton:layer(0),heart:layer(1),outlet:layer(2,[180,141,111]),outletHot:layer(2,colors.arterial),
      intracranial:layer(3,[151,117,139]),intracranialHot:layer(3,colors.brain),
      basal:basal(0),basalVessels:basal(1,[178,130,143]),basalHot:basal(1,colors.brain),
      lungs:[lungSide(0,colors.right),lungSide(1,colors.left)],
      trachea:tile(lung,4*LUNG_W,0,LUNG_W,LUNG_H,[151,156,152],.7)};
    return atlas;
  });
  return loading;
}

function stamp(g,image,alpha=1) {
  if (alpha<=0) return;
  g.globalAlpha=alpha; g.drawImage(image,0,0); g.globalAlpha=1;
}

function lung(g,side,amount,volume) {
  const layers=atlas.lungs[side], fill=clamp(volume/350);
  // Attach the separate reference lung at its carina. The strain represents
  // volume above PEEP and stays small at the main bifurcation.
  g.save();
  g.translate(18,467); g.scale(.98,.98); g.translate(312,238);
  g.scale(.975+.087*fill,.97+.12*fill);g.translate(-312,-238);
  stamp(g,layers.shell,.76);
  stamp(g,layers.tracer,amount*.90);
  stamp(g,layers.bronchi,.59);
  g.restore();
}

function movingMarks(g,points,signal,ms,spacing,offset) {
  if(signal<.018) return;
  const lengths=[],total=points.reduce((sum,p,i)=>{
    if(i===0)return 0;
    const next=Math.hypot(p[0]-points[i-1][0],p[1]-points[i-1][1]);
    lengths.push(next);return sum+next;
  },0);
  g.fillStyle="rgba(255,240,196,"+(.44+.53*signal)+")";
  // Repeat the same orientation cue at the same native cursor on every replay.
  for(let d=(ms*.075+offset)%spacing;d<total;d+=spacing) {
    let a=d,i=0;
    while(i<lengths.length-1 && a>=lengths[i]) a-=lengths[i++];
    const p=points[i], q=points[i+1], t=a/lengths[i];
    const x=p[0]+(q[0]-p[0])*t, y=p[1]+(q[1]-p[1])*t;
    g.beginPath();g.arc(x,y,1.7+2.5*signal,0,2*Math.PI);g.fill();
  }
}
const rightCarotid=[[343,674],[327,653],[310,636],[306,608],[298,553],[287,514],[274,469],[262,424],[266,405],[276,386]];
const leftCarotid=[[359,683],[356,665],[358,646],[361,620],[364,557],[373,525],[387,473],[401,424],[398,411],[387,390]];

function anterior(g,s) {
  stamp(g,atlas.skeleton);
  lung(g,0,s.right,s.rightMl);lung(g,1,s.left,s.leftMl);
  g.save();g.translate(18,467);g.scale(.98,.98);stamp(g,atlas.trachea,.75);g.restore();
  stamp(g,atlas.heart,.94);
  stamp(g,atlas.outlet,.90);
  stamp(g,atlas.outletHot,s.arterial);
  stamp(g,atlas.intracranial,.80);
  stamp(g,atlas.intracranialHot,s.brain);
  movingMarks(g,rightCarotid,s.arterial,s.timeMs,91,0);
  movingMarks(g,leftCarotid,s.arterial,s.timeMs,91,18);
}

function fit(g,sx,sy,sw,sh,x,y,w,h,render) {
  const scale=Math.min(w/sw,h/sh);
  const tx=x+(w-sw*scale)/2-sx*scale, ty=y+(h-sh*scale)/2-sy*scale;
  g.save();
  g.beginPath();g.rect(x,y,w,h);g.clip();
  g.translate(tx,ty);g.scale(scale,scale);render();g.restore();
  return (px,py)=>[tx+px*scale,ty+py*scale];
}

function background(g,w,h) {
  const gradient=g.createRadialGradient(w*.44,h*.53,0,w*.44,h*.53,Math.max(w,h)*.7);
  gradient.addColorStop(0,"#152630");gradient.addColorStop(.7,"#0b1920");gradient.addColorStop(1,"#071218");
  g.fillStyle=gradient;g.fillRect(0,0,w,h);
  g.strokeStyle="rgba(114,164,175,.065)";
  g.lineWidth=1;g.beginPath();
  for(let x=24.5;x<w;x+=36){g.moveTo(x,0);g.lineTo(x,h);}
  for(let y=20.5;y<h;y+=36){g.moveTo(0,y);g.lineTo(w,y);}
  g.stroke();
}

function caption(g,text,x,y,color="#b2c4c9") {
  g.font="11px Consolas, monospace";g.fillStyle=color;g.fillText(text,x,y);
}

function basalImage(g,s) {
  stamp(g,atlas.basal,.71);
  stamp(g,atlas.basalVessels,.95);
  stamp(g,atlas.basalHot,s.brain);
}

function edge(g,x,y,w,h) {
  const leg=9;
  g.strokeStyle="#4a626c"; g.lineWidth=1;
  for(const [a,b,horiz,vert] of [[x,y,1,1],[x+w,y,-1,1],[x,y+h,1,-1],[x+w,y+h,-1,-1]]){
    g.beginPath();g.moveTo(a+leg*horiz,b);g.lineTo(a,b);g.lineTo(a,b+leg*vert);g.stroke();
  }
}

function link(g,from,to) {
  g.strokeStyle="#52656b";g.lineWidth=1;
  g.beginPath();g.moveTo(from[0],from[1]);g.lineTo(from[0]+8,from[1]);
  g.lineTo(to[0]-12,to[1]);g.lineTo(to[0],to[1]);g.stroke();
  g.fillStyle="#bccbc9";g.beginPath();g.arc(from[0],from[1],1.8,0,2*Math.PI);g.fill();
}

function overview(g,s,w,h) {
  const detailed=w>=440, bodyWidth=detailed?w*.55:w*.65, insetX=detailed?w*.60:w*.66;
  const p=fit(g,5,5,650,1150,1,8,bodyWidth-2,h-21,()=>anterior(g,s));
  const iw=w-insetX-12, ih=Math.min(h*.43,iw*1.05);
  const top=Math.max(26,h*.075);
  edge(g,insetX,top,iw,ih);
  fit(g,8,0,644,580,insetX+3,top+4,iw-6,ih-8,()=>basalImage(g,s));
  link(g,p(440,162),[insetX,top+ih*.38]);
  caption(g,"Cerebral bed",insetX,top+ih+15);
  if(detailed) caption(g,"Inferior oblique",insetX,top+ih+30,"#80969f");
  const lowerY=Math.max(top+ih+(detailed?55:37),h*.615);
  const lowerH=Math.min(h-lowerY-27,iw*.63);
  if(lowerH>44) {
    edge(g,insetX,lowerY,iw,lowerH);
    fit(g,220,642,325,312,insetX+2,lowerY+2,iw-4,lowerH-4,()=>anterior(g,s));
    link(g,p(417,782),[insetX,lowerY+lowerH*.50]);
    caption(g,"Left heart",insetX,lowerY+lowerH+15);
  }
  const [rx,ry]=p(5,650),[lx]=p(620,650);
  caption(g,"R",Math.max(6,rx),ry,"#91b2b7");caption(g,"L",lx,ry,"#91b2b7");
}

function focused(g,s,w,h) {
  const brain=s.focus==="brain", wide=w>=460;
  const sceneWidth=wide?w*.74:w-12;
  if(brain) fit(g,10,0,640,580,6,12,sceneWidth-10,h-33,()=>basalImage(g,s));
  else fit(g,12,475,635,675,3,12,sceneWidth-7,h-31,()=>anterior(g,s));
  caption(g,brain?"Inferior oblique":"Anterior",12,h-9);
  if(wide) {
    const x=w*.77, y=h*.23, sw=w-x-10, sh=Math.min(h*.50,sw*1.8);
    edge(g,x,y,sw,sh);
    const p=fit(g,0,0,660,1160,x,y+3,sw,sh-6,()=>anterior(g,s));
    const box=brain?[176,15,300,350]:[40,535,590,555];
    const [a,b]=p(box[0],box[1]),[c,d]=p(box[0]+box[2],box[1]+box[3]);
    g.strokeStyle=brain?"#b29fc3":"#9fb5b1";g.lineWidth=1;g.strokeRect(a,b,c-a,d-b);
    caption(g,"Locator",x,y+sh+14);
  }
}

export function drawTransit(canvas,sample) {
  if(!canvas || !sample) return;
  if(!atlas) {
    if(pending.has(canvas)){pending.set(canvas,sample);return;}
    pending.set(canvas,sample);
    loadAtlas().then(()=>{
      const s=pending.get(canvas);pending.delete(canvas);drawTransit(canvas,s);
    }).catch(()=>{canvas.dataset.atlas="unavailable";});
    return;
  }
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(w<=0 || h<=0) return;
  const dpr=Math.min(window.devicePixelRatio||1,2);
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
  }
  const g=canvas.getContext("2d");
  g.setTransform(dpr,0,0,dpr,0,0);background(g,w,h);
  const s={...sample,left:clamp(sample.left),right:clamp(sample.right),arterial:clamp(sample.arterial),brain:clamp(sample.brain)};
  if(s.focus==="lung" || s.focus==="brain") focused(g,s,w,h);
  else overview(g,s,w,h);
  canvas.dataset.atlas="ready";
}

