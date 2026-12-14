// One point per arrival. The plot follows the receiver, not the sender clock.
const number=n=>n>=1e6?n.toExponential(1):String(+n.toFixed(3));
function tick(x){
  const exp=10**Math.floor(Math.log10(x));
  return ([1,1.5,2,2.5,3,4,5,6,8,10].find(i=>i*exp>=x)||10)*exp;
}

export function mountChart(canvas,onSelect){
  const ctx=canvas.getContext("2d");
  let current,selected,left=0,dx=1,start=0,count=0;
  const stroke=(a,b,c,d,color,weight=1)=>{
    ctx.strokeStyle=color;ctx.lineWidth=weight;
    ctx.beginPath();ctx.moveTo(a,b);ctx.lineTo(c,d);ctx.stroke();
  };
  const dot=(x,y,r,color)=>{
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
  };
  function draw(){
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h||!current||!ctx)return;
    const ratio=Math.min(2,window.devicePixelRatio||1);
    if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){
      canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
    }
    ctx.setTransform(ratio,0,0,ratio,0,0);
    ctx.clearRect(0,0,w,h);
    const small=w<460,{rows,budget}=current;
    const windowSize=small?20:42;
    count=Math.min(windowSize,rows.length);
    start=Math.max(0,Math.min(rows.length-count,selected-Math.floor(count*.59)));
    const cells=rows.slice(start,start+count);
    const peak=Math.max(budget,...cells.map(r=>r.age));
    const unit=tick(peak*1.12/4),top=14,base=h-24,right=w-14;
    const max=unit*4;
    const y=n=>base-n/max*(base-top);
    const font=small?11:12;
    ctx.font=font+'px Consolas,monospace';
    left=Math.max(32,...Array.from({length:5},(_,i)=>ctx.measureText(number(i*unit/1000)).width+10));
    dx=(right-left)/Math.max(1,count-1);
    const x=i=>count===1?(left+right)/2:left+i*dx;
    const lim=y(budget);
    const shaded=ctx.createLinearGradient(0,top,0,lim);
    shaded.addColorStop(0,"#ff9c4310");shaded.addColorStop(1,"#ff9c4305");
    ctx.fillStyle=shaded;ctx.fillRect(left,top,right-left,lim-top);
    ctx.textAlign="right";ctx.textBaseline="middle";ctx.fillStyle="#9cb7c7";
    for(let i=0;i<=4;i++){
      const pos=y(i*unit);
      stroke(left,pos,right,pos,"#29404c");
      ctx.fillText(number(i*unit/1000),left-9,pos);
    }
    ctx.textAlign="center";
    const stride=Math.max(1,Math.ceil(count/(small?4:7)));
    for(let i=0;i<count;i+=stride){
      const pos=x(i);
      stroke(pos,top,pos,base,"#20343f88");
      const label=String(start+i+1);
      ctx.fillText(label,Math.min(pos,w-ctx.measureText(label).width/2-2),base+15);
    }
    ctx.setLineDash([5,4]);stroke(left,lim,right,lim,"#e9ba7cad",1.3);ctx.setLineDash([]);
    ctx.beginPath();ctx.moveTo(x(0),base);
    cells.forEach((r,i)=>ctx.lineTo(x(i),y(r.age)));
    ctx.lineTo(x(count-1),base);ctx.closePath();
    const fill=ctx.createLinearGradient(0,top,0,base);
    fill.addColorStop(0,"#55d8ff44");fill.addColorStop(1,"#4ec8dd0d");
    ctx.fillStyle=fill;ctx.fill();
    for(const [i,r] of cells.entries()){
      const color=r.flags||r.wrong?"#ffa968":"#56d6cb",xx=x(i),yy=y(r.age);
      if(i)stroke(x(i-1),y(cells[i-1].age),xx,yy,color,2);
      if(r.flags||r.wrong)stroke(xx,yy,xx,base,"#ff9c4466",3);
    }
    const sel=x(selected-start);
    stroke(sel,top,sel,base,"#c4eaff88");
    for(const [i,r] of cells.entries()){
      const xx=x(i),yy=y(r.age),active=i+start===selected;
      const color=r.flags||r.wrong?"#ffae73":"#68e2ce";
      if(active){dot(xx,yy,9,color+"36");dot(xx,yy,6,"#e6f9fc");dot(xx,yy,5,"#132b36");}
      dot(xx,yy,active?3.4:count<18?3:2.25,color);
    }
    if(current.rows[selected]){
      const r=current.rows[selected],label=number(r.age/1000)+" ms";
      ctx.font="600 "+font+"px Consolas,monospace";
      const width=ctx.measureText(label).width+15;
      const tx=Math.max(left,Math.min(right-width,sel-width/2)),yy=y(r.age);
      const ty=yy>top+24?yy-29:yy+12;
      ctx.fillStyle=r.flags||r.wrong?"#542f1d":"#153f45";
      ctx.fillRect(tx,ty,width,20);
      ctx.fillStyle=r.flags||r.wrong?"#ffc18f":"#a5f4e4";
      ctx.fillText(label,tx+width/2,ty+10);
    }
  }
  canvas.onclick=e=>{
    if(!count)return;
    const pos=e.clientX-canvas.getBoundingClientRect().left;
    onSelect(start+Math.max(0,Math.min(count-1,Math.round((pos-left)/dx))));
  };
  new ResizeObserver(draw).observe(canvas);
  return (run,index)=>{current=run;selected=index;if(run)draw();};
}
