import {probes} from "./organ-sensor-data.js";

const icon=name=>`<svg aria-hidden="true"><use href="#${name}"/></svg>`;
const cam=(id,text)=>`<button data-scene="${id}">${text}</button>`;
const track=(p,k)=>`<div class="sn-track" data-track="${k}" style="--color:${p.color}">
  <button data-select="${k}" aria-label="Select ${p.name} probe">
    <b>${p.name}</b><small>${p.step} ms${p.lag?" · loop":""}</small>
    <span><strong>—</strong> ${p.units}</span>
  </button>
  <canvas id="sn-trace-${k}" tabindex="0" role="slider" aria-label="Seek ${p.name} trace" aria-valuemin="0" aria-valuemax="104996"></canvas>
</div>`;
const compare=(key,label)=>`<tr id="sn-diff-${key}"><th scope="row">${label}</th><td></td><td></td></tr>`;
export const sensorTemplate=`
  <div class="bd-title sn-title">
    <div><div class="sn-heading"><h1>Sensor lab</h1>
      <button id="sn-wrist" title="Replay two beats from three linked cameras"><svg aria-hidden="true" viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M9 4v16m6-16v16"/></svg>Wrist replay</button>
    </div><p id="sn-caption">QNX 8.0 replay · 6 synthetic channels · 105 s</p></div>
    <div class="bd-actions">
      <div class="sn-mode" role="group" aria-label="Packet stream">
        <button id="sn-faults">Fault injection</button><button id="sn-clean">Clean</button>
        <button id="sn-local" hidden>Local</button>
      </div>
      <button id="sn-tour" class="primary">${icon("play")}<span>Replay faults</span></button>
      <button id="sn-guard"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16"/></svg>Test a guard</button>
      <button id="sn-open"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 5h6l2 3h9v3M3 5v14h16l3-8H6l-3 8"/></svg>Open trace</button>
      <input id="sn-file" type="file" accept=".txt,text/plain" hidden>
      <button id="sn-save" title="Save 4K report" aria-label="Save 4K report">${icon("down")}<span>Save image</span></button>
      <button id="sn-proof">${icon("pulse")}QNX evidence</button>
    </div>
  </div>
  <p id="sn-notice" hidden role="status"></p>
  <div id="sn-mobile">
    <button id="sn-prior-event" class="icon" aria-label="Previous incident">${icon("step")}</button>
    <button id="sn-jump" aria-label="Jump between anatomy and packet inspector">
      <strong id="sn-short"></strong><span id="sn-short-ms"></span><b id="sn-destination">Inspect ↓</b>
    </button>
    <button id="sn-next-event" class="icon" aria-label="Next incident">${icon("step")}</button>
  </div>
  <div id="sn-lab">
    <section id="sn-world" aria-label="3D reference anatomy">
      <div class="sn-bar" role="group" aria-label="Camera">
        ${cam("figure","Full body")}${cam("both","Torso")}${cam("abdomen","Abdomen")}
        <select id="sn-camera" aria-label="Detail camera">
          <option value="" disabled selected>Detail</option>
          <option value="brain">Brain</option><option value="chest">Chest</option>
          <option value="wrist">Wrist</option><option value="ankle">Ankle</option>
        </select>
      </div>
      <div id="sn-field">
        <div id="sn-scene"></div>
        <div id="sn-reel"><span id="sn-reel-title">MODEL TIME</span><strong id="sn-clock"></strong></div>
        <div id="sn-loading">Loading reference anatomy…</div>
        <div id="sn-context" hidden></div>
        <div id="sn-onstage" hidden></div>
      </div>
      <div class="sn-stage-tools">
        <button id="sn-labels" aria-pressed="true">Pins</button>
        <button id="sn-ray" aria-pressed="true">X-ray</button>
        <button id="sn-flow" aria-pressed="true">Flow</button>
        <button id="sn-spin" aria-pressed="false">Orbit</button>
        <button id="sn-photo" class="icon" title="Save anatomy only" aria-label="Save anatomy only"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 6h4l2-3h4l2 3h4a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"/><circle cx="12" cy="13" r="4"/></svg></button>
        <button id="sn-focus" class="icon" title="Expand anatomy" aria-label="Expand anatomy">${icon("expand")}</button>
        <button id="sn-home" class="icon" title="Reset camera" aria-label="Reset camera">${icon("reset")}</button>
      </div>
    </section>
    <section id="sn-channels">
      <div class="sn-head">
        <h2>Signal traces</h2>
        <div class="sn-keys"><span>Observed</span><span>Expected</span></div>
        <select id="sn-span" aria-label="Trace window"><option value="840">840 ms</option><option value="2520" selected>2.52 s</option><option value="6600">6.6 s</option><option value="105000">105 s</option></select>
      </div>
      <div class="sn-stack">${probes.map(track).join("")}</div>
      <div class="sn-axis"><span id="sn-t0"></span><span id="sn-current"></span><span id="sn-t1"></span></div>
    </section>
    <aside id="sn-inspect">
      <div class="sn-head"><h2>Packet inspector</h2><span id="sn-status"></span></div>
      <div class="sn-readout">
        <div id="sn-alert" role="status" aria-atomic="true">
          <div><strong id="sn-title"></strong><span id="sn-at"></span></div>
          <p id="sn-why"></p>
        </div>
        <div class="sn-sel"><strong id="sn-selected"></strong><button id="sn-find">View probe ↗</button></div>
        <table id="sn-compare">
          <thead><tr><th>Field</th><th>Expected</th><th>Observed</th></tr></thead>
          <tbody>
            ${compare("route","Channel")}${compare("pid","Source PID")}${compare("seq","Sequence")}
            ${compare("row","Row")}${compare("q","Payload")}${compare("label","Display")}
          </tbody>
        </table>
        <div class="sn-fact"><span id="sn-check"></span><span class="sn-targets"><button id="sn-wire">Trace ↗</button><button id="sn-receipt">Source row ↗</button></span></div>
      </div>
      <div class="sn-proofline">
        <div><span id="sn-proof-name">QNX ↔ Host</span><strong id="sn-proof-score"></strong></div>
        <div><span>Failed checks</span><strong id="sn-failed"></strong></div>
        <div><span>Same display</span><strong id="sn-hidden"></strong></div>
      </div>
    </aside>
  </div>
  <section id="sn-console" aria-label="Replay controls">
    <div id="sn-events" aria-label="Incident breakpoints"></div>
    <div class="sn-transport">
      <button id="sn-play" aria-label="Play" title="Play or pause" class="icon">${icon("play")}</button>
      <select id="sn-speed" aria-label="Replay speed"><option value=".1">0.1×</option><option value=".5" selected>0.5×</option><option value="1">1×</option><option value="5">5×</option></select>
      <button id="sn-prev" class="icon" title="Back 4 ms" aria-label="Back 4 ms">${icon("step")}</button>
      <label><input id="sn-time" type="number" min="0" max="104996" step="4" aria-label="Model time in milliseconds"> ms</label>
      <button id="sn-next" class="icon" title="Advance 4 ms" aria-label="Advance 4 ms">${icon("step")}</button>
      <input id="sn-scrub" type="range" min="0" max="104996" step="4" aria-label="Model time">
      <label class="sn-pause"><input type="checkbox" id="sn-break" checked>Break on fault</label>
      <button id="sn-share">${icon("link")}<span>Copy link</span></button>
    </div>
  </section>
  <div class="sn-note"><span>Reference anatomy · Wrist and ankle replay delayed aortic samples for software tests. Synthetic data only.</span><a id="sn-body" href="/organ-lab?view=body">Open body replay →</a></div>

  <dialog id="sn-evidence" aria-labelledby="sn-proof-title">
    <div class="sn-head"><h2 id="sn-proof-title">QNX evidence</h2><button class="icon" id="sn-close" aria-label="Close evidence">${icon("close")}</button></div>
    <div class="sn-drawer">
      <div class="sn-summary">
        <div><strong>210,000</strong><span>IPC requests</span></div><div><strong>1,260,000</strong><span>Decisions verified</span></div><div><strong>8</strong><span>Recorded runs</span></div>
      </div>
      <p>QNX 8.0 x86-64 VM. A producer sends one six-channel packet bundle per 4 ms of model time. The monitor checks the sender PID and replies with six error masks. Your browser reconstructs all eight output streams and verifies their SHA-256 hashes.</p>
      <div class="sn-runs" id="sn-runs"></div>
      <details><summary>Six single-field mutation sweeps</summary><div id="sn-sweeps" class="sn-runs"></div></details>
      <p class="sn-fine">The loops run without real-time pacing. Guest elapsed times describe these captures only. Only the bundled inputs have QNX receipts.</p>
      <h3 id="sn-source-title">Selected packet</h3>
      <div id="sn-source"></div>
      <p class="sn-fine">Rows and sequences start at zero. The PID in the table identifies the source recording. The wrist and ankle probes delay the aortic sample by 48 and 112 ms and publish it every 12 and 28 ms respectively.</p>
      <details><summary>Inspect model time and source hashes</summary><pre id="sn-json"></pre></details>
      <div class="sn-files">
        <button id="sn-sample">Sample JSON</button><button id="sn-junit">JUnit</button>
        <button id="sn-packets">Packets TXT</button><button id="sn-code">C source</button>
        <button id="sn-raw">QNX receipt</button><button id="sn-diagnostics">Trace + SARIF</button>
      </div>
      <h3>Test a producer</h3>
      <p>Build the exported C file. Change <code>make_frame()</code> to try a different stream. Open the resulting trace here or grade it with the host CLI. Files stay in this browser.</p>
      <pre>cc -std=c11 -O2 sensor_guard.c -o guard
./guard --packets &gt; packets.txt
./guard --clean --packets &gt; clean.txt</pre>
      <p class="sn-fine">The packet file contains 26,250 lines of model time and six space-separated packets. Each packet stores channel, source PID, sequence, source row and value in 10⁻⁸ units, separated by colons. A dash means missing.</p>
      <div class="sn-files">
        <button id="sn-kit" class="primary">${icon("down")}Regression kit</button>
        <button id="sn-offline" hidden>Save offline replay</button>
        <button id="sn-workspace" hidden title="Bundled wrist example, Node.js checker and VS Code tasks">VS Code kit</button>
      </div>
      <div role="status" id="sn-result"></div>
    </div>
  </dialog>
`;
