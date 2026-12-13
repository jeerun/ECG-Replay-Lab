// Static markup only. Recorded values and user selections use DOM properties.
const wave=(id,title,unit,peer,detail)=>`
  <section class="bd-wave" data-vital="${id}">
    <div class="bd-row"><h2>${title}</h2><span id="bd-${id}-time" class="bd-stamp"></span></div>
    <div class="bd-row bd-read">
      <div><strong id="bd-${id}"></strong> <small>${unit}</small></div>
      <div class="bd-peer"><span>${peer}</span><b id="bd-${id}-peer"></b></div>
    </div>
    <canvas width="660" height="162" id="bd-${id}-plot" tabindex="0" role="slider" aria-label="Select ${title.toLowerCase()} sample"></canvas>
    <div class="bd-row bd-foot"><span id="bd-${id}-phase"></span>${detail}</div>
  </section>`;

export const bodyTemplate=`
  <div class="bd-title">
    <div><h1>Body replay</h1><p class="status ok">QNX 8.0 · Recorded signals · Synthetic</p></div>
    <div class="bd-actions">
      <button id="bd-play" class="primary"><svg><use href="#play"/></svg><span>Play</span></button>
      <select id="bd-speed" aria-label="Replay speed"><option value=".25">0.25×</option><option value=".5" selected>0.5×</option><option value="1">1×</option><option value="4">4×</option></select>
      <button id="bd-tour" title="Guided replay" aria-label="Guided replay"><svg><use href="#inspect"/></svg><span>Guided replay</span></button>
      <button id="bd-save" aria-label="Save 4K image with traces" title="Save 4K image with traces"><svg><use href="#down"/></svg><span>Save image</span></button>
      <button id="bd-proof"><svg><use href="#pulse"/></svg>QNX evidence</button>
    </div>
  </div>
  <div id="bd-guide" hidden role="status"></div>
  <div id="bd-work">
    <div class="bd-signals">
      ${wave("brain","Cerebral pressure","mmHg","Inflow",
        '<select id="bd-arm" aria-label="Cerebral compliance"><option value="low">0.08 mL/mmHg</option><option value="high">0.32 mL/mmHg</option></select>')}
      ${wave("heart","Aortic pressure","mmHg","Ventricle",
        '<button id="bd-peak">Aortic peak ↗</button>')}
      ${wave("lungs","Left lung volume","mL","Right lung",
        '<select id="bd-preset" aria-label="Left airway resistance"><option value="symmetric">Symmetric</option><option value="obstructed">4× resistance</option></select>')}
    </div>
    <section class="bd-world" id="bd-world" aria-label="Combined 3D anatomy">
      <div class="bd-bar" id="bd-cameras" role="group" aria-label="Anatomy camera">
        <button data-pose="body">Overview</button><button data-pose="chest">Chest</button>
        <button data-pose="heart">Heart</button><button data-pose="valve">Valve</button>
        <button data-pose="brain">Brain</button><button data-pose="section">Section</button>
      </div>
      <div class="bd-projection"><div id="bd-scene"></div>
        <div class="bd-live"><span id="bd-run">QNX REPLAY</span><b id="bd-current"></b></div>
        <div id="bd-ghost" hidden><i></i>QNX outline</div>
        <div id="bd-scene-state" role="status">Loading 3D references…</div>
      </div>
      <div id="bd-view-tools" class="bd-row">
        <button id="bd-pins" aria-pressed="true">Labels</button>
        <button id="bd-layer" title="Reveal internal structures">X-ray</button>
        <button id="bd-flow">Flow</button>
        <label id="bd-cut" hidden>Plane <input id="bd-depth" type="range" min="-45" max="50"><output id="bd-offset" for="bd-depth"></output></label>
        <button id="bd-orbit">Orbit</button>
        <button id="bd-photo" aria-label="Save 3D view as PNG" title="Save 3D view as PNG"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4h6l2 3h4v13H3V7h4Z"/><circle cx="12" cy="13" r="4"/></svg></button>
        <button id="bd-run-full" title="Play or pause" aria-label="Play or pause"><svg><use href="#play"/></svg></button>
        <button id="bd-focus" title="Expand anatomy" aria-label="Expand anatomy"><svg><use href="#expand"/></svg></button>
        <button id="bd-home" title="Reset the camera" aria-label="Reset the camera"><svg><use href="#reset"/></svg></button>
      </div>
    </section>
    <aside class="bd-side">
      <section class="bd-inside">
        <div class="bd-row bd-inset-header">
          <h2>Detail</h2>
          <div class="bd-bar" id="bd-lenses" role="group" aria-label="Detail camera">
            <button data-lens="valve">Valve</button><button data-lens="chest">Airway</button><button data-lens="section">Section</button>
          </div>
        </div>
        <div id="bd-lens"></div>
        <div class="bd-row bd-caption"><b id="bd-lens-label"></b><button id="bd-enlarge">Inspect ↗</button></div>
      </section>
      <section class="bd-sync">
        <div class="bd-row"><h2>Breath clock</h2><b id="bd-badge"></b></div>
        <div class="bd-diff">
          <div><span>Displayed</span><strong id="bd-shown"></strong></div>
          <div><span>QNX reference</span><strong id="bd-expected"></strong></div>
        </div>
        <canvas id="bd-shift" width="620" height="116" role="img" aria-label="Displayed and reference lung position during one breath"></canvas>
        <p id="bd-summary"></p>
        <div class="bd-row bd-policy">
          <button id="bd-fault">Lock to 6 beats</button>
          <button id="bd-worst">Max error</button>
        </div>
      </section>
    </aside>
  </div>
  <section class="bd-transport" aria-label="Common replay period">
    <div class="bd-movement">
      <button id="bd-prev" aria-label="Previous 4 ms"><svg><use href="#step"/></svg></button>
      <input id="bd-time" aria-label="Model time in milliseconds" type="number" min="0" max="104996" step="4" inputmode="numeric">
      <span>ms</span>
      <button id="bd-next" aria-label="Next 4 ms"><svg><use href="#step"/></svg></button>
    </div>
    <div class="bd-scale">
      <input type="range" aria-label="Replay cursor across 105 seconds" id="bd-slider" min="0" max="104996" step="4">
      <div><span>0 s</span><span>15</span><span>30</span><span>45</span><span>60</span><span>75</span><span>90</span><span>105 s</span></div>
    </div>
    <div class="bd-count"><span id="bd-beat"></span><span id="bd-breath"></span></div>
    <button id="bd-copy"><svg><use href="#link"/></svg>Copy link</button>
  </section>
  <div class="bd-bottom">
    <span>One cardiac cycle drives the brain. Ventilation replays separately. Motion and flow highlights are illustrative.</span>
    <button id="bd-offline" hidden>Save offline replay</button>
    <a id="bd-wrap" href="/organ-lab?test=order&amp;tab=wrap">Debug a frozen frame →</a>
  </div>
  <div role="status" id="bd-notice" hidden></div>
  <dialog id="bd-evidence" aria-labelledby="bd-evidence-title">
    <div class="bd-row bd-proof-heading"><h2 id="bd-evidence-title">QNX clock replay</h2><button id="bd-close" class="icon" aria-label="Close evidence"><svg><use href="#close"/></svg></button></div>
    <div class="bd-proof-body">
      <h3 id="bd-tick"></h3>
      <p id="bd-data"></p>
      <div id="bd-panel-rows"></div>
      <h3>Two producers, one collector</h3>
      <p>Two QNX processes send row indices at logical intervals of 4 and 20 ms. The collector keeps the last published lung sample between respiratory ticks. The browser looks up those indices in separate recordings.</p>
      <div id="bd-timings"></div>
      <p>The same pair of phases returns after 125 beats and 21 breaths. A beat lasts 840 ms. Six beats last 5,040 ms, so resetting a 5,000 ms breath every six beats selects the wrong row on 25,000 of 26,250 ticks.</p>
      <p>These are accelerated replay tests. Guest elapsed time measures the collection loop. This experiment does not measure IPC deadlines or validate a combined physiological model.</p>
      <pre id="bd-digest"></pre>
      <div class="bd-proof-actions">
        <button id="bd-sample">Selected sample</button><button id="bd-receipt">QNX receipt</button>
        <button id="bd-code">C source</button><button id="bd-package" class="primary">Save test kit</button>
      </div>
      <details><summary>Reproduce the clock error</summary>
        <pre>cc -std=c11 clock_replay.c -o clocks
./clocks --locked
./clocks
./clocks --dump &gt; frames.txt</pre>
        <p>Expect exit 1 for the six-beat rule, then 0 for timestamps. Use qcc -Vgcc_ntox86_64 for a QNX x86-64 guest. A standard host compiler uses a deterministic step counter.</p>
      </details>
    </div>
  </dialog>`;
