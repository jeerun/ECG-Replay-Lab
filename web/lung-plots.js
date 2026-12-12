const aqua = "#72ded5", coral = "#fc9a78";
const margins = {left:44, right:16, top:13, bottom:25};
function plotSurface(canvas, xMax, yMin, yMax, xTicks, yTicks, xUnit) {
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const w = Math.round(width * dpr), h = Math.round(height * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const g = canvas.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = "#0d1b21";
  g.fillRect(0,0,width,height);
  const x = value => margins.left + value / xMax * (width - margins.left - margins.right);
  const y = value => height - margins.bottom - (value - yMin) / (yMax - yMin) * (height - margins.top - margins.bottom);
  function line(x1,y1,x2,y2,stroke) {
    g.strokeStyle = stroke; g.lineWidth = 1;
    g.beginPath(); g.moveTo(x1,y1); g.lineTo(x2,y2); g.stroke();
  }
  g.font = "11px Consolas, monospace";
  g.fillStyle = "#a9bbbf";
  for (const tick of yTicks) {
    line(x(0),y(tick),x(xMax),y(tick),tick === 0 ? "#3f555d" : "#23353d");
    g.textAlign = "right";
    g.fillText(String(tick),x(0)-7,y(tick)+3);
  }
  for (const tick of xTicks) {
    line(x(tick),margins.top,x(tick),height-margins.bottom,"#23353d");
    g.textAlign = tick === xMax ? "right" : "center";
    g.fillText(tick === xMax ? tick + " " + xUnit : String(tick),x(tick),height-8);
  }
  return {g,x,y,line};
}
function path(g, samples, xx, yy, shade, dashed) {
  g.beginPath();
  for (const [i,sample] of samples.entries()) {
    if (i === 0) g.moveTo(xx(sample),yy(sample));
    else g.lineTo(xx(sample),yy(sample));
  }
  g.strokeStyle = shade;
  g.lineWidth = dashed ? 1.8 : 2.6;
  g.setLineDash(dashed ? [5,3] : []);
  g.stroke();
  g.setLineDash([]);
}
function dot(g,x,y,color) {
  g.beginPath();
  g.arc(x,y,4,0,2*Math.PI);
  g.fillStyle = color; g.fill(); g.strokeStyle = "#0d1b21"; g.lineWidth = 1; g.stroke();
}
export function timeIndex(canvas, offsetX, count) {
  const fraction = (offsetX - margins.left) / (canvas.clientWidth - margins.left - margins.right);
  return Math.round(Math.max(0,Math.min(1,fraction)) * (count-1));
}
export function drawBreathPlots(volume, loop, run, index) {
  const s = run.samples[index];
  const a = plotSurface(volume, 5, 0, 370, [0,1,2,3,4,5], [0,100,200,300], "s");
  a.g.fillStyle = "rgba(104,177,168,.065)";
  a.g.fillRect(a.x(0),margins.top,a.x(1.8)-a.x(0),a.y(0)-margins.top);
  a.line(a.x(1.8),margins.top,a.x(1.8),a.y(0),"#48615f");
  a.g.fillStyle = "#9ab7b0"; a.g.textAlign = "left"; a.g.fillText("INSP.",a.x(0)+6,margins.top+10);
  const b = plotSurface(loop, 360, -1.32, 1.32, [0,100,200,300,360], [-1,0,1], "mL");
  b.g.fillStyle = "#a9bbbf"; b.g.textAlign = "left"; b.g.fillText("L/s", 5, margins.top + 3);
  for (const [side, shade] of [["right",aqua],["left",coral]]) {
    const value = side + "_ml", rate = side + "_ml_s";
    path(a.g,run.samples,p=>a.x(p.time_ms/1000),p=>a.y(p[value]),shade,side==="left");
    path(b.g,run.samples,p=>b.x(p[value]),p=>b.y(p[rate]/1000),shade,side==="left");
  }
  a.line(a.x(s.time_ms/1000),margins.top,a.x(s.time_ms/1000),a.y(0),"#dbe7e6");
  for (const [side,shade] of [["right",aqua],["left",coral]]) {
    dot(a.g,a.x(s.time_ms/1000),a.y(s[side+"_ml"]),shade);
    dot(b.g,b.x(s[side+"_ml"]),b.y(s[side+"_ml_s"]/1000),shade);
  }
}
