import {channels,events} from "./signal-link-data.js";
import {views,order,channelNames} from "./simulation-data.js";

const shapes={
  chat:'<path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/><path d="M6 11h3l1.4-3 2.5 6 1.4-3H17"/>',
  play:'<path d="M6 4v16l14-8Z" fill="currentColor"/>',
  pause:'<path d="M8 5v14m8-14v14" stroke-width="4"/>',
  back:'<path d="M6 6v12m12-12-8 6 8 6Z"/>',
  next:'<path d="M18 6v12M6 6l8 6-8 6Z"/>',
  down:'<path d="m6 9 6 6 6-6"/>',
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  tour:'<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4z"/>',
  reset:'<path d="M3 5v6h6M3 11a9 9 0 1 1 2 7"/>',
  fit:'<path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6"/>',
  unfit:'<path d="M10 4v6H4m16 0h-6V4m0 16v-6h6M4 14h6v6"/>',
  layers:'<path d="m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  pulse:'<path d="M2 12h5l3-8 4 16 3-8h5"/>',
  trace:'<path d="M7 5h14M7 12h11M7 19h14"/><circle cx="3" cy="5" r=".75"/><circle cx="3" cy="12" r=".75"/><circle cx="3" cy="19" r=".75"/>',
  fault:'<path d="M3 4v6h6M3 10a9 9 0 1 1 1.6 7M12 7v6m0 4h.01"/>',
  right:'<path d="m10 6 6 6-6 6"/>',
  arrow:'<path d="M4 12h16m-7-7 7 7-7 7"/>',
  close:'<path d="m6 6 12 12M6 18 18 6"/>',
  build:'<path d="M14 3H5v18h14v-8M9 8h2m-2 4h2m-2 4h5M14 7l2.5 2.5L22 4"/>',
  chip:'<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 2v3m6-3v3m7 4h-3m3 6h-3m-4 7v-3m-6 3v-3m-7-4h3M2 9h3M9 9h6v6H9Z"/>',
  orbit:'<circle cx="12" cy="12" r="6"/><path d="M4 9c-5 3.5-1 7 8 7s13-3.5 8-7"/>',
  person:'<circle cx="12" cy="4" r="2"/><path d="m4 8 8 1 8-1m-6 1v5l2 7m-6-12v5l-2 7"/>',
  tick:'<path d="m4 12 5 5 11-11"/>',
  link:'<path d="m9 15 6-6m-5-2 2-2c5-5 12 2 7 7l-2 2m-3 3-2 2c-5 5-12-2-7-7l2-2"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.5"/>'
};
export const icon=k=>`<svg aria-hidden="true" viewBox="0 0 24 24">${shapes[k]}</svg>`;
export const colors=["#ffc478","#ff9183","#55dfc2","#78c7ff","#ceabff","#badf88","#66dfe9"];
const small=(id,k,title)=>`<button class="sm-icon" id="sm-${id}" title="${title}" aria-label="${title}">${icon(k)}</button>`;
const website="https://ecg-replay-lab.pages.dev";
export function shell({offline,hosted}){
  const organ=offline?"#":"/organ-lab?";
  const studio=offline?website+"/replay-studio":"/replay-studio";
  const outer=offline?'target="_blank" rel="noreferrer noopener"':"";
  const checkLink=(offline?"#":"?")+"view=simulation&amp;panel=delivery&amp;case=limit";
  const alignment=organ+"view=sensors&amp;replay=sync&amp;display=pairs";
  const credits=hosted?
    '<a href="/brain-credits" target="_blank" rel="noopener">Model credits ↗ <span>Atlas sources and licenses</span></a>':
    '<div class="sm-sources">Model credits<div id="sm-sources"></div></div>';
  return `
  <div class="sm-head">
    <a class="sm-brand" id="sm-home" aria-label="ECG Replay Lab simulation home"><img id="sm-logo" width="34" height="34" alt=""><span>ECG Replay <b>Lab</b></span></a>
    <nav class="sm-nav" aria-label="Workspaces">
      <span aria-current="page" class="sm-active">Simulation</span>
      <a href="${alignment}">Signal alignment</a>
      <a href="${organ}view=continuity">QNX monitor</a>
      <a href="${checkLink}" id="sm-check-entry" aria-haspopup="dialog" title="Compare Windows with 20,000 QNX display decisions or check your own results">${icon("build")}Build check</a>
      <button id="sm-tools" aria-controls="sm-menu" aria-expanded="false" aria-label="All tools">${icon("grid")}<span>All tools</span>${icon("down")}</button>
      <div class="sm-menu" id="sm-menu" hidden>
        <a href="${alignment}">Signal alignment <span>Compare seven inputs</span></a>
        <a href="${organ}view=continuity">QNX monitor <span>Inspect messages and timing</span></a>
        <a id="sm-check-menu" href="${checkLink}" aria-haspopup="dialog">Build check <span>Review QNX or CTest results</span></a>
        <a id="sm-reply-entry" href="${offline?"#":"?"}view=simulation&amp;panel=delivery&amp;case=deadline" aria-haspopup="dialog">Reply limit <span>Find the one reply over 1 ms</span></a>
        <a id="sm-compare-entry" href="${offline?"#":"?"}view=simulation&amp;panel=delivery&amp;case=compare" aria-haspopup="dialog">Compare builds <span>Find a new display error</span></a>
        <a id="sm-file-entry" href="${offline?"#":"?"}view=simulation&amp;panel=delivery&amp;case=file" aria-haspopup="dialog">Test a CSV <span>Open your packet timings</span></a>
        <a id="sm-pair-entry" href="${offline?"#":"?"}view=simulation&amp;panel=lungs" aria-haspopup="dialog">Lung test <span>Compare four receiver rules</span></a>
        <a id="sm-rule-entry" href="${offline?"#":"?"}view=simulation&amp;panel=trial" aria-haspopup="dialog">Wrist test <span>Compare four C rules on QNX</span></a>
        <a href="${organ}view=body">Body replay <span>Follow the heart and lung clocks</span></a>
        <a href="${organ}view=sensors">Sensor lab <span>Check each source</span></a>
        <a href="${organ}beat=404">Organ replay <span>Explore individual models</span></a>
        <a href="${organ}view=sensors&amp;replay=watchdog&amp;panel=race&amp;demo=1">Pulse race <span>Replay a late response</span></a>
        <a href="${studio}" ${outer}>Regression studio ${offline?"↗":""}<span>Compare builds and ask AI</span></a>
        <a href="${studio}?tour=menu" ${outer}>More tours ${offline?"↗":""}<span>Guides for the other tools</span></a>
        ${hosted?'<button id="sm-offline">Save offline replay <span>Keep this view and recording</span></button>':offline?"":'<a href="/">Dashboard <span>Local controls</span></a>'}
        <a href="${studio}?intro=1" ${outer}>Watch intro ${offline?"↗":""}</a>
        <a href="https://github.com/jeerun/ECG-Replay-Lab" target="_blank" rel="noopener noreferrer">GitHub ↗ <span>Source and test instructions</span></a>
        ${credits}
      </div>
    </nav>
    <button id="sm-tour" class="sm-tour" aria-controls="sm-guide" aria-keyshortcuts="?" aria-expanded="false" title="Take a tour (?)">${icon("tour")}<span>Take a tour</span></button>
  </div>
  <div class="sm-guide" id="sm-guide" role="region" aria-label="Guided tour" hidden>
    <span class="sm-guide-n" id="sm-guide-n"></span>
    <div aria-live="polite" aria-atomic="true"><b id="sm-guide-title"></b><p id="sm-guide-text"></p></div>
    <button id="sm-auto" aria-pressed="false" title="Play the tour automatically">${icon("play")}<span>Auto-play</span></button>
    <button id="sm-guide-back">Back</button>
    <button id="sm-guide-next" class="sm-primary">Next</button>
    ${small("exit","close","Exit tour")}
  </div>
  <div class="sm-main" role="main">
    <section class="sm-image" aria-label="Interactive model">
      <div class="sm-cameras" role="group" aria-label="Camera">
        ${["chest","brain","wrist","vessel"].map(k=>`<button data-cam="${k}" aria-label="${views[k].title}">${k==="chest"?'<span class="sm-long">Heart &amp; lungs</span><span class="sm-short">Chest</span>':views[k].title}</button>`).join("")}
        <button data-cam="figure" title="Full body" aria-label="Full body">${icon("person")}<span>Body</span></button>
        ${small("expand","fit","Expand model")}
      </div>
      <div id="sm-stage" class="sm-stage">
        <div id="sm-scene"></div><div id="sm-vessel" hidden></div>
        <div id="sm-loading" class="sm-loading" role="status"><span id="sm-loading-text">Loading reference anatomy…</span></div>
        ${[1,2,3].map(k=>`<button class="sm-pin" id="sm-pin-${k}" data-side="${k===3?"left":"right"}" style="--ink:${colors[k]}" hidden><i></i>${k===1?"Heart":channelNames[k]}</button>`).join("")}
        <div class="sm-camtools">
          <button id="sm-valve" hidden>Aortic valve</button>
          <button id="sm-detail" hidden>${icon("layers")}<span></span></button>
          ${small("reset","reset","Reset camera")}
        </div>
        <div id="sm-layers" role="group" aria-label="Tissue layer" hidden>
          <button id="sm-surface" title="Show the outer surface">Surface</button>
          <button id="sm-inside" title="Reveal the structures inside">Inside</button>
        </div>
        <label id="sm-depth" hidden>Slice <input type="range" aria-label="Coronal slice depth" id="sm-cut" min="-55" max="55" step="1" value="3"><output id="sm-offset" for="sm-cut">3 mm</output></label>
        <div id="sm-flux" hidden><div><b>Aortic flow</b><span id="sm-rate"></span></div><canvas id="sm-flow" aria-label="Model flow during one 840 millisecond beat"></canvas></div>
        <span id="sm-drag">${icon("orbit")} Drag to rotate</span>
        <span id="sm-render"></span>
      </div>
      <div class="sm-caption">
        <div><h1 id="sm-title">Heart &amp; lungs</h1><span id="sm-readout"></span></div>
        <p id="sm-hint">Select a signal to follow its source.</p>
      </div>
    </section>
    <section class="sm-monitor" aria-label="Signal monitor and QNX trace">
      <div class="sm-panels">
        <button id="sm-signals" aria-pressed="true" aria-controls="sm-rows">${icon("pulse")}Signals</button>
        <button id="sm-trace" aria-pressed="false" aria-controls="sm-proof">${icon("trace")}QNX trace</button>
        <button id="sm-ask" aria-pressed="false" aria-controls="sm-assistant" title="Pause and ask about a signal or find a fault">${icon("chat")}Ask AI</button>
        <span id="sm-links"></span>
      </div>
      <section id="sm-assistant" aria-label="Ask about this frame" hidden></section>
      <div id="sm-rows">
        ${order.map(k=>`<button class="sm-signal" data-channel="${k}" style="--ink:${colors[k]}">
          <span class="sm-label">${channelNames[k]}<small id="sm-type-${k}"></small></span>
          <canvas id="sm-plot-${k}" width="1" height="1" aria-hidden="true"></canvas>
          <span class="sm-digit"><b id="sm-value-${k}">—</b><small>${channels[k].units}</small></span>
          ${icon("right")}</button>`).join("")}
        <div class="sm-scale" id="sm-scale">
          <span id="sm-strip">4.2 s window</span><span>Drag to seek</span><span>4 ms per tick</span>
          <span id="sm-probe" hidden></span>
        </div>
      </div>
      <div id="sm-proof" hidden>
        <div class="sm-proof-head"><span>Recorded on QNX 8.0</span><strong id="sm-trace-time"></strong></div>
        <h2 id="sm-finding"></h2><p id="sm-explain"></p>
        <div id="sm-tags"></div>
        <div id="sm-routes" role="img" hidden>
          <span class="sm-source" style="--ink:${colors[2]}">Left <b id="sm-left-in"></b></span>
          <span class="sm-source" style="--ink:${colors[3]}">Right <b id="sm-right-in"></b></span>
          <svg viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">
            <g class="sm-linked">
              <path d="M1 15H99" stroke="${colors[2]}"/><path d="M1 45H99" stroke="${colors[3]}"/>
            </g>
            <g class="sm-crossed">
              <path d="M1 45C50 45 50 15 99 15" stroke="${colors[3]}"/>
              <path d="M1 15C50 15 50 45 99 45" class="sm-gap"/>
              <path d="M1 15C50 15 50 45 99 45" stroke="${colors[2]}"/>
            </g>
          </svg>
          <span class="sm-port" style="--ink:${colors[2]}">Left input</span>
          <span class="sm-port" style="--ink:${colors[3]}">Right input</span>
        </div>
        <div class="sm-evidence">
          <div class="sm-ipc-entry"><b>Kernel events</b><button id="sm-messages" aria-haspopup="dialog" title="Step through eight recorded QNX events">${icon("tour")}Replay IPC</button></div>
          <div class="sm-fields"><p></p><p>Send</p><p>Receive</p><p>Reply</p><p>Span</p></div>
          ${["Sensors","Optical"].map((n,i)=>`<div class="sm-ipc" id="sm-ipc-${i}"><b>${n}</b><span></span><span></span><span></span><strong></strong></div>`).join("")}
        </div>
        <div class="sm-proof-ref"><p class="sm-muted" id="sm-pids"></p><a id="sm-inspect">Inspect trace ${icon("arrow")}</a></div>
        <div class="sm-actions">
          <button id="sm-compare">Compare clean</button>
          <button class="sm-primary" id="sm-pair" aria-haspopup="dialog" hidden>Test a fix ${icon("arrow")}</button>
          <button class="sm-primary" id="sm-next-case" hidden>Next fault ${icon("arrow")}</button>
          <button class="sm-primary" id="sm-fix" aria-haspopup="dialog" title="Test four wrist display rules against QNX">Test a fix ${icon("arrow")}</button>
        </div>
        <div class="sm-cases"><label for="sm-case">Jump to fault</label><select id="sm-case">
          <option value="">Select an event</option>
          ${events.map(e=>`<option value="${e.id}">${(e.start/1000).toFixed(3)} s · ${e.title}</option>`).join("")}
        </select></div>
      </div>
    </section>
    <section class="sm-controls" aria-label="Playback and investigation">
      <div class="sm-transport">
        ${small("toggle","play","Play replay")}${small("prev","back","Back 4 milliseconds")}${small("next","next","Forward 4 milliseconds")}
        <select aria-label="Replay speed" id="sm-speed"><option value=".1">0.1×</option><option value=".25">0.25×</option><option value=".5" selected>0.5×</option><option value="1">1×</option><option value="2">2×</option></select>
        <span id="sm-time">0.000 s</span>
        <input id="sm-timebar" aria-label="Model time in milliseconds" type="range" min="0" max="8396" value="0" step="4">
        <span class="sm-duration">8.4 s</span>
        ${small("copy","link","Copy this frame link")}
      </div>
      <div class="sm-investigate">
        <button id="sm-fault">${icon("fault")}<span>Replay fault</span></button>
        <button id="sm-check" aria-haspopup="dialog">${icon("build")}Build check</button>
        <button id="sm-evidence">QNX trace ${icon("arrow")}</button>
        <button class="sm-primary" id="sm-live" aria-haspopup="dialog">${icon("pulse")}<span>Run live test</span></button>
      </div>
    </section>
    <div class="sm-context">
      <div class="sm-qnx">${icon("chip")}<b>QNX 8.0</b><span id="sm-profile">Verifying replay…</span><span id="sm-context"></span></div>
      <span class="sm-note">Synthetic signals · For software testing only</span>
    </div>
  </div>
  <dialog id="sm-bench" aria-labelledby="lp-title"></dialog>
  <dialog id="sm-trial" aria-labelledby="wt-title"></dialog>
  <dialog id="sm-delivery" aria-labelledby="dv-title"></dialog>
  <span id="sm-notice" role="status" aria-live="polite"></span>`;
}
