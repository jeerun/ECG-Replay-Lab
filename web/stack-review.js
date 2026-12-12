import {anatomicalName,createSectionView} from "./section-view.js";
import {makeCaliperOverlay} from "./stack-caliper.js";
import {measureTransect} from "./caliper-geometry.js";

const offset = value => (value > 0 ? "+" : "") + value.toFixed(1) + " mm";
const sliceName = c => (c.time_ms === 0 ? "Rest" : "Contraction") + " · " + c.time_ms + " ms · " + offset(c.offset_mm);
function node(tag, value) {
  const item = document.createElement(tag);
  if (value != null) item.textContent = value;
  return item;
}

const coveredText = result => {
  if (result.status === "ok") return result.coveredMm.toFixed(2) + " mm";
  const reasons = {open:"open contour", missing:"surface absent", boundary:"line along contour", invalid:"invalid line or scale"};
  return "Unavailable (" + (reasons[result.status] || "incomplete geometry") + ")";
};

function addCaliperResults(info, line, results) {
  const [rest, contraction] = results;
  const block=node("div"); block.className="caliper-reading";
  const span=Number.isFinite(rest.distanceMm)?rest.distanceMm:contraction.distanceMm;
  block.append(node("h3","Manual atlas caliper"), node("p","A–B distance · " + (Number.isFinite(span)?span.toFixed(2)+" mm":"Unavailable")),
    node("p","Surface · " + anatomicalName(line.surface)));
  const table=node("table"), headers=node("tr"), values=node("tr");
  ["Rest · 0 ms","Contraction · 365 ms","Change"].forEach(title=>headers.append(node("th",title)));
  const delta=contraction.coveredMm-rest.coveredMm;
  const change=rest.status==="ok" && contraction.status==="ok" ? (delta>0?"+":"")+delta.toFixed(2)+" mm" : "Unavailable";
  [coveredText(rest),coveredText(contraction),change].forEach(text=>values.append(node("td",text)));
  table.append(node("caption","Length inside the selected closed contours"),headers,values);
  const coordinates=line.points.map(p=>p.map(v=>v.toFixed(6)).join(", "));
  block.append(table,node("small","Plane coordinates in atlas world units · A ("+coordinates[0]+") · B ("+coordinates[1]+")"));
  info.append(block);
}

function caliperDetailBounds(sections, line) {
  // The paired illustrations use one physical field of view around the line and named surface.
  const [a,b]=line.points;
  let minX=Math.min(a[0],b[0]), maxX=Math.max(a[0],b[0]);
  let minY=Math.min(a[1],b[1]), maxY=Math.max(a[1],b[1]);
  for(const section of sections)for(const path of section.paths){
    if(path.name!==line.surface)continue;
    for(let i=0;i<path.points.length;i+=2){
      const x=path.points[i],y=path.points[i+1];
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
    }
  }
  const pad=Math.max(maxX-minX,maxY-minY,.1)*.12;
  return {minX:minX-pad,maxX:maxX+pad,minY:minY-pad,maxY:maxY+pad};
}

function composeReport(study, entries, pages) {
  const doc = document.implementation.createHTMLDocument("Cardiac slice review");
  doc.documentElement.lang = "en";
  const meta = doc.createElement("meta"); meta.setAttribute("charset","utf-8"); doc.head.prepend(meta);
  const style = node("style", `*{box-sizing:border-box}body{margin:0 auto;max-width:900px;padding:36px 5%;font:15px/1.55 system-ui,sans-serif;color:#203739;background:#fafbf8}header{border-bottom:3px solid #327d70;margin-bottom:24px}header p,footer{color:#445d5e}h1{font:42px/1.12 Georgia,serif;margin:14px 0}h2{font:600 21px system-ui;margin:0 0 8px}article{display:grid;grid-template-columns:minmax(0,0.9fr) minmax(0,1.1fr);gap:20px;padding:18px 0;border-bottom:1px solid #a0b5af;break-inside:avoid}img{display:block;width:100%;height:auto}article p{margin:4px 0;white-space:pre-wrap;overflow-wrap:anywhere}.note{border-left:2px solid #83a89f;padding-left:9px}small{font-size:12px;overflow-wrap:anywhere}footer{padding-top:18px;overflow-wrap:anywhere}footer p{margin:3px 0}.caliper-reading{border-block:1px solid #abc0b6;padding:8px 0;margin:9px 0}.caliper-reading h3{font:600 14px system-ui;margin:0 0 5px}.caliper-reading table{border-collapse:collapse;font-size:12px;margin:7px 0;width:100%}.caliper-reading th,.caliper-reading td{padding:4px 6px;text-align:left;border:1px solid #b7c6be}.caliper-reading caption{text-align:left;font-weight:600;padding-bottom:4px}.image-pair{display:grid;grid-template-columns:1fr;gap:6px;align-self:start}figure{margin:0}figcaption{font-size:12px;color:#486066}code{font-size:11px}@media(max-width:540px){article{grid-template-columns:1fr}}@media print{@page{size:A4;margin:15mm}body{max-width:none;padding:0;background:white}article{grid-template-columns:0.9fr 1.1fr}a{color:inherit}}`);
  doc.head.append(style);
  const header = node("header");
  header.append(node("small","ECG REPLAY LAB  /  ATLAS WORKSHEET"), node("h1","Cardiac slice review"),
    node("p", "Short-axis sections · AV delay 90 ms · " + entries.length + " saved " + (entries.length===1?"slice":"slices")),
    node("p", "Modeled anatomy at two beat times. Surface totals and receiver timings come from the archived " + study.guest_system + " scan. Manual calipers use the calibrated atlas contours."));
  doc.body.append(header);
  entries.forEach(({c,n}, i) => {
    const card=node("article"), images=node("div"), info=node("div");
    images.className="image-pair";
    for(const frame of pages[i].frames) {
      const figure=node("figure"), image=node("img"), label=frame.time===0?"Rest · 0 ms":"Contraction · 365 ms";
      image.src=frame.src; image.alt="Calibrated short-axis section · "+label+" · "+offset(c.offset_mm);
      figure.append(image);
      if(n.caliper)figure.append(node("figcaption",label+" · caliper detail"));
      images.append(figure);
    }
    info.append(node("h2",sliceName(c)), node("p",c.intersected_surfaces+" intersected surfaces · "+c.segments.toLocaleString("en-US")+" line segments"),
      node("p","Summed surface contour length "+c.perimeter_mm.toFixed(1)+" mm"), node("p","QNX receiver compute "+(Number(c.worker_compute_ns)/1e6).toFixed(3)+" ms"));
    if(n.caliper)addCaliperResults(info,n.caliper,pages[i].results);
    const note=node("p",n.note||"No note entered.");note.className="note";
    info.append(note,node("small","Saved "+n.updated_at+" · Input SHA-256 "+c.input_sha256));
    card.append(images,info);doc.body.append(card);
  });
  const foot=node("footer"), credits=node("p");
  const heart=node("a","Heart"), vessels=node("a","Vasculature");
  heart.href="https://doi.org/10.48539/HBM449.SHRV.225";vessels.href="https://doi.org/10.48539/HBM322.KKFC.394";
  const license=node("a","CC BY 4.0");license.href="https://creativecommons.org/licenses/by/4.0/";
  credits.append("Reference atlas adapted from Kristen Browne and Heidi Schlehlein, HuBMAP / NLM Visible Human Dataset. ",heart," · ",vessels," · ",license);
  foot.append(credits,node("p","Summed lengths include each intersected surface. Training atlas with simulated motion."),
    node("code","Atlas SHA-256 "+study.atlas_sha256+" · QNX executable SHA-256 "+study.guest_elf_sha256));
  doc.body.append(foot);
  return "<!doctype html>\n"+doc.documentElement.outerHTML;
}

export function createStackReview(el,{openPose,getSection,onCaliperChange=()=>{}}) {
  el.classList.add("slice-review");
  el.innerHTML=`<details><summary>Review worksheet <span data-count>0 saved</span></summary>
    <div class="sheet-body"><div class="sheet-editor"><label for="slice-note">Note for <strong data-current>selected slice</strong></label>
      <textarea id="slice-note" rows="2" maxlength="800" placeholder="Add an observation (optional)"></textarea>
      <p data-caliper-summary hidden></p><button type="button" data-save>Pin slice</button></div><div class="sheet-list"><ul></ul>
      <button type="button" data-export disabled>Export printable review</button></div>
    <output aria-live="polite"></output></div></details>`;
  const $=q=>el.querySelector(q), input=$("textarea"), list=$("ul"), status=$("output");
  const save=$("[data-save]"), download=$("[data-export]");
  let current=null, study=null, notes=[], busy=false, ready=false, chart;
  const drafts=new Map(), lineDrafts=new Map(), baseRevisions=new Map(), pendingRemove=new Set();
  const entry=key=>notes.find(n=>n.input_sha256===key);
  const entries=()=> (study?.cases||[]).map(c=>({c,n:entry(c.input_sha256)})).filter(it=>it.n);
  const lineFor=key=>lineDrafts.has(key)?lineDrafts.get(key):(entry(key)?.caliper??null);
  function beginEdit(key){
    if(!baseRevisions.has(key))baseRevisions.set(key,entry(key)?.revision??null);
  }
  function restoreLine(){onCaliperChange(structuredClone(lineFor(current?.input_sha256)));}
  function update() {
    const key=current?.input_sha256;
    $("[data-current]").textContent=current?sliceName(current):"selected slice";
    input.disabled=!key||!ready;input.value=drafts.get(key)??entry(key)?.note??"";
    const line=lineFor(key), summary=$("[data-caliper-summary]");
    summary.hidden=!line;
    if(line && current){
      const [a,b]=line.points, length=Math.hypot(a[0]-b[0],a[1]-b[1])*current.mm_per_world_unit;
      summary.textContent="A–B "+length.toFixed(2)+" mm · "+anatomicalName(line.surface);
    }
    save.textContent=entry(key)?"Save changes":"Pin slice";
    save.disabled=!ready||!current||busy;
    const saved=entries();
    $("[data-count]").textContent=saved.length+" saved";
    download.disabled=!saved.length||busy||!ready;
    list.replaceChildren();
    if (!saved.length) list.append(node("li",ready?"No slices pinned yet.":"Opening local worksheet…"));
    for(const {c,n} of saved) {
      const row=node("li"), select=node("button",sliceName(c)), clear=node("button",pendingRemove.has(c.input_sha256)?"Confirm removal":"Remove");
      select.type=clear.type="button";select.className="select-pin";clear.className="remove-pin";
      select.addEventListener("click",()=>openPose(c.time_ms,c.depth));
      clear.disabled=busy;clear.setAttribute("aria-label",clear.textContent+" · "+sliceName(c));
      clear.addEventListener("click",()=>{
        if(pendingRemove.has(c.input_sha256)) mutate("remove",c);
        else {pendingRemove.clear();pendingRemove.add(c.input_sha256);update();}
      });
      row.append(select,clear);
      if(n.note) row.append(node("span",n.note));
      if(n.caliper){
        const [a,b]=n.caliper.points, length=Math.hypot(a[0]-b[0],a[1]-b[1])*c.mm_per_world_unit;
        row.append(node("span","A–B "+length.toFixed(2)+" mm · "+anatomicalName(n.caliper.surface)));
      }
      list.append(row);
    }
  }
  async function readNotes() {
    const r=await fetch("/api/sections/notes",{cache:"no-store"});
    if(!r.ok) throw new Error("Local worksheet could not be opened.");
    notes=(await r.json()).notes;ready=true;
  }
  async function mutate(action,c) {
    if(busy||!ready||!c)return;
    const key=c.input_sha256, note=drafts.get(key)??entry(key)?.note??"", caliper=lineFor(key);
    busy=true;update();
    try {
      const r=await fetch("/api/sections/notes",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({action,input_sha256:key,note,caliper,revision:baseRevisions.has(key)?baseRevisions.get(key):(entry(key)?.revision??null)})});
      const result=await r.json();
      if(!r.ok) {
        if(r.status===409){
          await readNotes();baseRevisions.set(key,entry(key)?.revision??null);
          if(current?.input_sha256===key)restoreLine();
        }
        throw new Error(result.error||"Could not save the review.");
      }
      notes=result.notes;
      if(drafts.get(key)===note || action==="remove")drafts.delete(key);
      if(lineDrafts.get(key)===caliper || action==="remove")lineDrafts.delete(key);
      if(lineDrafts.has(key)||drafts.has(key))baseRevisions.set(key,entry(key)?.revision??null);
      else baseRevisions.delete(key);
      if(current?.input_sha256===key)restoreLine();
      pendingRemove.delete(key);status.textContent=action==="remove"?"Removed from this worksheet.":"Saved on this device.";
    } catch(e) {status.textContent=e.message;}
    finally {busy=false;update();}
  }
  input.addEventListener("input",()=>{if(current){beginEdit(current.input_sha256);drafts.set(current.input_sha256,input.value);}status.textContent="Unsaved note.";});
  save.addEventListener("click",()=>mutate("save",current));
  download.addEventListener("click",async()=>{
    const selection=entries();if(!selection.length||busy)return;busy=true;update();
    try {
      chart??=createSectionView(node("canvas"),node("select"),node("output"),()=>{});
      const pages=[];
      for(const {c,n} of selection) {
        const page={frames:[],results:[]};
        const times=n.caliper?[0,365]:[c.time_ms];
        const sections=await Promise.all(times.map(time=>getSection(time,c.depth)));
        if(sections.some(section=>!section))throw new Error("The anatomy for a pinned slice could not be loaded.");
        const bounds=n.caliper?caliperDetailBounds(sections,n.caliper):null;
        for(const [i,time] of times.entries()){
          const section=sections[i];
          chart.show(bounds?{...section,bounds}:section,time,!n.caliper);
          chart.highlight(n.caliper?.surface||"");
          chart.setOverlay(makeCaliperOverlay(n.caliper,section));
          page.frames.push({time,src:chart.image(840,530).toDataURL("image/png")});
          if(n.caliper)page.results.push(measureTransect(section,n.caliper.surface,n.caliper.points));
        }
        pages.push(page);
      }
      const html=composeReport(study,selection,pages);
      const url=URL.createObjectURL(new Blob([html],{type:"text/html;charset=utf-8"}));
      const link=node("a");link.href=url;link.download="cardiac-slice-review.html";link.click();
      setTimeout(()=>URL.revokeObjectURL(url),15000);status.textContent="Report prepared with "+selection.length+" saved slices.";
    }catch(e){status.textContent=e.message;}
    finally{busy=false;update();}
  });
  readNotes().then(restoreLine).catch(e=>{status.textContent=e.message;}).finally(update);
  return {setPose(next){
    const changed=current?.input_sha256!==next.archive?.input_sha256 || study!==next.study;
    current=next.archive;study=next.study;
    if(changed){pendingRemove.clear();status.textContent="";restoreLine();update();}
  },setCaliper(line){
    if(!current)return;
    beginEdit(current.input_sha256);lineDrafts.set(current.input_sha256,structuredClone(line));
    status.textContent="Caliper changed. Pin the slice or save changes to keep it.";update();
  }};
}
