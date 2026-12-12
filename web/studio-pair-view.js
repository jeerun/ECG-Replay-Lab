const colors = {low:"#77d9bd", high:"#b4bcfb", delta:"#edc182", tick:"#a5baba", cursor:"#edf2da"};
const signed = value => (value > 0 ? "+" : "") + value.toFixed(2);
const titleCase = text => text.charAt(0).toUpperCase() + text.slice(1);
const clamp = (value,min,max) => Math.max(min,Math.min(max,value));

function pressureChart(canvas,onSeek) {
  const grid = document.createElement("canvas");
  const base = grid.getContext("2d"), pen = canvas.getContext("2d");
  const left=33, right=13;
  let beat, breakpoints=null, index=0, width=0, height=0, dpi=1, bounds;

  function x(time) { return left+time/beat.samples.at(-1).timeMs*(width-left-right); }
  function pressure(value) {
    return bounds.pBottom-(value-bounds.min)/(bounds.max-bounds.min)*(bounds.pBottom-bounds.pTop);
  }
  function gap(value) {
    return (bounds.dTop+bounds.dBottom)/2-value/bounds.extent*(bounds.dBottom-bounds.dTop)/2;
  }
  function line(context,ax,ay,bx,by) {
    context.beginPath();context.moveTo(ax,ay);context.lineTo(bx,by);context.stroke();
  }
  function trace(context,key,y) {
    context.beginPath();
    for (const [i,s] of beat.samples.entries()) {
      if (i===0) context.moveTo(x(s.timeMs),y(s[key]));
      else context.lineTo(x(s.timeMs),y(s[key]));
    }
  }
  function paint() {
    if (!beat || !width || !height || !bounds) return;
    const row = beat.samples[index];
    pen.setTransform(1,0,0,1,0,0);
    pen.drawImage(grid,0,0);
    pen.setTransform(dpi,0,0,dpi,0,0);
    const at=x(row.timeMs);
    pen.strokeStyle=colors.cursor;pen.lineWidth=1;pen.setLineDash([2,3]);
    line(pen,at,bounds.pTop,at,bounds.dBottom);pen.setLineDash([]);
    for (const [value,color] of [[pressure(row.lowMmhg),colors.low],[pressure(row.highMmhg),colors.high],[gap(row.deltaMmhg),colors.delta]]) {
      pen.beginPath();pen.arc(at,value,2.8,0,Math.PI*2);pen.fillStyle=color;pen.fill();
      pen.strokeStyle="#11242a";pen.stroke();
    }
  }
  function render() {
    if (!beat) return;
    width=canvas.clientWidth;height=canvas.clientHeight;
    if (!width || !height) return;
    dpi=Math.min(2,window.devicePixelRatio||1);
    canvas.width=grid.width=Math.round(width*dpi);canvas.height=grid.height=Math.round(height*dpi);
    base.setTransform(dpi,0,0,dpi,0,0);
    base.fillStyle="#0d1d24";base.fillRect(0,0,width,height);
    const minPressure=Math.min(...beat.samples.map(s=>Math.min(s.lowMmhg,s.highMmhg)));
    const maxPressure=Math.max(...beat.samples.map(s=>Math.max(s.lowMmhg,s.highMmhg)));
    const min=Math.floor(minPressure/5)*5, max=Math.max(min+5,Math.ceil(maxPressure/5)*5);
    const dBottom=height-16, pBottom=Math.floor((dBottom-18)*.62);
    bounds={min,max,pTop:16,pBottom,dTop:pBottom+17,dBottom,
      extent:Math.max(1,Math.ceil(Math.abs(beat.peak.deltaMmhg)))};
    const {pTop,dTop,extent}=bounds;
    const end=beat.samples.at(-1).timeMs;
    base.font="10px Consolas, monospace";base.textBaseline="middle";
    base.textAlign="right";base.fillStyle=colors.tick;
    for (const [tick,y] of [[max,pTop],[min,pBottom],["+ "+extent,dTop],["− "+extent,dBottom]]) {
      base.lineWidth=.7;base.strokeStyle="#34474e";line(base,left,y,width-right,y);
      base.fillText(String(tick),left-5,y);
    }
    for (let k=0;k<=4;k++) {
      const at=x(end*k/4);base.strokeStyle="#283e46";base.lineWidth=.65;
      line(base,at,pTop,at,pBottom);line(base,at,dTop,at,dBottom);
      base.fillStyle=colors.tick;base.textAlign=k===0?"left":k===4?"right":"center";
      base.fillText(String(end*k/4)+(k===4?" ms":""),at,height-6);
    }
    base.strokeStyle="#678084";base.lineWidth=.75;base.setLineDash([2,3]);
    line(base,left,gap(0),width-right,gap(0));base.setLineDash([]);
    if (dBottom-dTop>=37) {
      base.fillStyle=colors.tick;base.textAlign="right";base.fillText("0",left-5,gap(0));
    }
    base.textAlign="left";base.fillStyle="#c1d4d3";base.font="600 10px 'Segoe UI',sans-serif";
    base.fillText("Bed pressure · mmHg",left,7);
    base.fillText("Δ high − low · mmHg",left,pBottom+9);

    if (breakpoints) {
      const hits=breakpoints.hits.filter(hit=>hit.beat===beat.beat);
      if (hits.length) {
        base.fillStyle="#e6a6a0";base.textAlign="right";
        base.fillText("▧ interval   ▾ stop",width-right,pBottom+9);
      }
      for (const hit of hits) {
        const start=x(hit.startMs), endAt=x(hit.endMs), stop=x(hit.triggerMs);
        base.fillStyle="rgba(229,147,140,.18)";
        base.fillRect(start,dTop,Math.max(endAt-start,1),dBottom-dTop);
        base.lineWidth=1;base.strokeStyle="#b77e79";line(base,start,dTop,start,dBottom);
        base.strokeStyle="#deb0a8";base.setLineDash([1,3]);line(base,stop,dTop,stop,dBottom);base.setLineDash([]);
        base.fillStyle="#f2a59b";base.beginPath();base.moveTo(stop-3.5,dTop);
        base.lineTo(stop+3.5,dTop);base.lineTo(stop,dTop+5);base.closePath();base.fill();
      }
    }

    trace(base,"lowMmhg",pressure);
    for (let i=beat.samples.length-1;i>=0;i--) {
      const s=beat.samples[i];base.lineTo(x(s.timeMs),pressure(s.highMmhg));
    }
    base.closePath();base.fillStyle="rgba(133,191,200,.13)";base.fill();
    trace(base,"deltaMmhg",gap);base.lineTo(x(end),gap(0));base.lineTo(x(0),gap(0));
    base.closePath();base.fillStyle="rgba(237,193,130,.15)";base.fill();
    for (const [key,y,color,dash] of [["lowMmhg",pressure,colors.low,[]],["highMmhg",pressure,colors.high,[5,3]],["deltaMmhg",gap,colors.delta,[]]]) {
      trace(base,key,y);base.strokeStyle=color;base.lineWidth=1.65;base.setLineDash(dash);base.stroke();
    }
    base.setLineDash([]);
    const peakX=x(beat.peak.timeMs),peakY=gap(beat.peak.deltaMmhg);
    base.setLineDash([2,4]);base.lineWidth=1;base.strokeStyle="rgba(237,193,130,.62)";
    line(base,peakX,pTop,peakX,pBottom);line(base,peakX,dTop,peakX,dBottom);base.setLineDash([]);
    base.fillStyle=colors.delta;base.beginPath();
    base.moveTo(peakX,peakY-3.8);base.lineTo(peakX+3.8,peakY);base.lineTo(peakX,peakY+3.8);
    base.lineTo(peakX-3.8,peakY);base.closePath();base.fill();
    paint();
  }
  function inspect(event) {
    if (!beat || !width) return;
    const px=event.clientX-canvas.getBoundingClientRect().left-left;
    onSeek(Math.round(clamp(px/(width-left-right),0,1)*(beat.samples.length-1)));
  }
  canvas.onpointerdown=event=>{
    if (event.button!==0) return;
    canvas.focus({preventScroll:true});canvas.setPointerCapture(event.pointerId);inspect(event);
  };
  canvas.onpointermove=event=>{if (canvas.hasPointerCapture(event.pointerId)) inspect(event);};
  canvas.onkeydown=event=>{
    if (!beat) return;
    const last=beat.samples.length-1;
    const move={ArrowLeft:index-1,ArrowDown:index-1,ArrowRight:index+1,ArrowUp:index+1,Home:0,End:last};
    if (Object.hasOwn(move,event.key)) {event.preventDefault();onSeek(clamp(move[event.key],0,last));}
  };
  const observer=new ResizeObserver(render);observer.observe(canvas);
  return {
    setBreakpoints(value){if(breakpoints!==value){breakpoints=value;render();}},
    configure(value){beat=value;index=0;canvas.setAttribute("aria-valuemax",value.samples.at(-1).timeMs);render();},
    seek(i){index=i;paint();},
    dispose(){observer.disconnect();}
  };
}

export function createPairPanel(host,{onSeek,onBeat,onPeak,onInspect,onSave,onOpen}) {
  host.classList.add("pair-panel");
  host.innerHTML=`
    <header class="pair-heading"><h3>Paired response</h3>
      <div class="pair-files"><button type="button" id="pair-open" title="Open a saved evidence point">Open point</button>
      <button type="button" id="pair-save" title="Save the current paired evidence point">Save point</button></div>
    </header>
    <div class="pair-readings" aria-label="Cerebral bed pressure in millimetres of mercury">
      <button type="button" id="pair-low-receipt" class="pair-reading pair-low" title="Inspect the low-compliance QNX receipt" aria-label="Inspect QNX receipt for low compliance, 0.08 mL/mmHg">
        <span class="pair-key">0.08 <small>mL/mmHg</small> <span aria-hidden="true">↗</span></span><output id="pair-low-value">—</output></button>
      <button type="button" id="pair-high-receipt" class="pair-reading pair-high" title="Inspect the high-compliance QNX receipt" aria-label="Inspect QNX receipt for high compliance, 0.32 mL/mmHg">
        <span class="pair-key">0.32 <small>mL/mmHg</small> <span aria-hidden="true">↗</span></span><output id="pair-high-value">—</output></button>
      <div class="pair-reading pair-delta"><span class="pair-key">Δ high − low</span><output id="pair-delta-value">—</output></div>
    </div>
    <div class="pair-plot"><canvas id="pair-chart" role="slider" tabindex="0" aria-label="Paired pressure sample in milliseconds" aria-valuemin="0" aria-valuemax="840" aria-valuenow="0"></canvas></div>
    <div id="bp-tools" hidden></div>
    <button type="button" id="pair-peak" class="pair-peak" title="Jump to the sample with the largest absolute pressure difference on this beat">
      <span>Beat peak |Δ|</span><strong id="pair-peak-value">—</strong><span class="pair-jump">Jump ↦</span>
    </button>
    <section class="pair-protocol" aria-label="Protocol peak differences">
      <div class="pair-strip-caption"><h4>Peak |Δ| by beat</h4><button type="button" id="pair-global"></button><span id="pair-phase"></span></div>
      <div class="pair-strip" role="group" aria-label="Jump to a beat’s largest pressure difference"></div>
    </section>`;
  const find=id=>host.querySelector("#pair-"+id);
  const chart=find("chart"),plot=pressureChart(chart,onSeek);
  const low=find("low-value"),high=find("high-value"),delta=find("delta-value");
  const strip=host.querySelector(".pair-strip");
  find("peak").onclick=onPeak;find("open").onclick=onOpen;find("save").onclick=onSave;
  find("low-receipt").onclick=()=>onInspect("low");find("high-receipt").onclick=()=>onInspect("high");
  let current, buttons=[];
  function configure(pair,beat) {
    current=pair.beats[beat-1];
    plot.configure(current);
    const peak=current.peak, global=Math.abs(pair.peak.deltaMmhg);
    find("peak-value").textContent=Math.abs(peak.deltaMmhg).toFixed(2)+" mmHg · "+peak.timeMs+" ms";
    const maximum=find("global");
    maximum.textContent="Max · beat "+pair.peak.beat;
    maximum.title="Jump to the protocol maximum, "+global.toFixed(2)+" mmHg at "+pair.peak.timeMs+" ms";
    maximum.onclick=()=>onBeat(pair.peak.beat);
    find("phase").textContent="Beat "+beat+" · "+titleCase(current.phase)+" · "+current.resistancePct+"%";
    if (buttons.length!==pair.beats.length) {
      buttons=pair.beats.map(entry=>{
        const button=document.createElement("button");button.type="button";button.dataset.pairBeat=entry.beat;
        const bar=document.createElement("i");bar.setAttribute("aria-hidden","true");
        button.append(bar,document.createTextNode(String(entry.beat)));
        button.onclick=()=>onBeat(entry.beat);
        return button;
      });
      strip.replaceChildren(...buttons);
    }
    for (const [i,entry] of pair.beats.entries()) {
      const button=buttons[i], magnitude=Math.abs(entry.peak.deltaMmhg);
      const ratio=global?magnitude/global:0;
      button.style.setProperty("--response-height",ratio*100+"%");
      button.setAttribute("aria-pressed",String(entry.beat===beat));
      button.dataset.maximum=String(entry.beat===pair.peak.beat);
      const label="Beat "+entry.beat+" · "+entry.phase+" · peak |Δ| "+magnitude.toFixed(2)+" mmHg at "+entry.peak.timeMs+" ms";
      button.title=label;button.setAttribute("aria-label",label);
    }
  }
  function seek(index) {
    if (!current) return;
    const s=current.samples[index];if (!s) return;
    low.textContent=s.lowMmhg.toFixed(2);high.textContent=s.highMmhg.toFixed(2);delta.textContent=signed(s.deltaMmhg);
    chart.setAttribute("aria-valuenow",s.timeMs);
    chart.setAttribute("aria-valuetext",s.timeMs+" ms, high minus low "+signed(s.deltaMmhg)+" mmHg");
    plot.seek(index);
  }
  return {configure,seek,setBreakpoints:plot.setBreakpoints,dispose:plot.dispose};
}

