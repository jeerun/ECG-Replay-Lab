// Start a preview before the hosted organ panel finishes loading. A direct
// camera link inherits the canvas, while guided runs cut straight to the tour.
// Neither path starts a replay clock or decides a test result here.
import {startScan} from "./signal-scan.js";

let arrival;

function prepare(){
  const params=new URLSearchParams(location.search);
  if(params.get("view")!=="sensors"||params.get("replay")!=="watchdog"||params.has("panel"))return;
  const cover=document.createElement("div");
  cover.id="wd-arrival";
  cover.innerHTML=`<div class="wd-volume" aria-hidden="true"></div>
    <div class="wd-opening" role="status">
      <span>ECG Replay Lab</span><strong>Signal flight</strong>
      <p>Checking QNX recordings…</p>
    </div>
    <a href="/replay-studio">Open studio ↗</a>`;
  document.body.append(cover);
  const volume=cover.firstElementChild;
  const stop=startScan(volume);
  // On a slow connection give the user the controls after twelve seconds.
  // A verified run can keep showing the scan in the smaller viewport.
  const deadline=setTimeout(()=>arrival?.release(),12000);
  window.addEventListener("pagehide",cancelArrival,{once:true});
  arrival={cover,release:cancelArrival,transfer(target,immediate=true){
    clearTimeout(deadline);
    window.removeEventListener("pagehide",cancelArrival);
    if(target)target.append(volume);
    else stop(immediate);
    arrival=null;
    if(immediate)cover.remove();
    else{
      cover.inert=true;
      cover.classList.add("wd-depart");
      setTimeout(()=>cover.remove(),400);
    }
    return stop;
  }};
}

// One column per verified request in capture order, on a common linear
// scale. Values are guest elapsed times relative to MsgReceive.
export function arrivalStats(guests){
  const requests=guests.flatMap(g=>g.cases);
  const pulses=requests.reduce((count,r)=>count+r.pulses.reduce((n,p)=>n+Number(!!p.shared)+Number(!!p.separate),0),0);
  const peak=Math.max(...requests.map(r=>r.closed));
  const plots=guests.map(g=>{
    const top=Math.max(...g.cases.map(r=>r.closed));
    const d=g.cases.map((r,i)=>`M${1+i*4} 24V${(24-23*r.closed/peak).toFixed(2)}`).join("");
    return {id:g.id,peak:(top/1e6).toFixed(2),d};
  });
  return {requests:requests.length,pulses,plots};
}

export function enterFlight(screen){
  if(arrival)screen.append(arrival.cover);
}

export function flightScan(target,study){
  if(!arrival)return startScan(target);
  if(!study)return arrival.transfer(target);
  const current=arrival,{cover}=current;
  const {requests,pulses,plots}=arrivalStats([...study.guests,study.repeat]);
  cover.querySelector(".wd-opening span").textContent="QNX 8.0 · Captures verified";
  cover.querySelector(".wd-opening p").textContent=`${requests} requests · ${pulses.toLocaleString("en-US")} timer pulses`;
  const graph=document.createElement("div");
  graph.className="wd-entry-plot";
  graph.innerHTML=`<div>Receive to close<i>Peak</i></div>`;
  for(const {id,peak,d} of plots){
    const row=document.createElement("div");
    row.innerHTML=`<b></b><svg aria-hidden="true" viewBox="0 0 256 25" preserveAspectRatio="none"><path d="${d}"/></svg><i>${peak} ms</i>`;
    row.firstElementChild.textContent=id;
    graph.append(row);
  }
  cover.querySelector(".wd-opening").append(graph);
  cover.querySelector("a").insertAdjacentHTML("afterend",'<span class="wd-preparing">Loading 3D scene…</span>');
  let inline;
  current.release=()=>{inline=current.transfer(target);};
  return immediate=>{
    if(inline)inline(immediate);
    else if(current===arrival)current.transfer(null,!!immediate);
  };
}

export function cancelArrival(){
  arrival?.transfer(null);
}

if(typeof document!=="undefined"&&document.querySelector("script[data-flight-entry]"))prepare();
