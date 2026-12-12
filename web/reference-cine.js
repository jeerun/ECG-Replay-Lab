// The published recordings have independent presentation clocks.
const recordings = {
  four: {
    title: "Four-chamber cine", file: "/cine-four.mp4", frames: 50, step: 0.14,
    description: "A four-chamber view across the atria and ventricles.",
    detail: "50 published frames", credit: "Doregan, 2018",
    source: "https://commons.wikimedia.org/wiki/File:4-CH_cine_normal.gif",
    license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/"
  },
  short: {
    title: "Short-axis cine", file: "/cine-short.mp4", frames: 300, step: 1/47,
    description: "A transverse view of the ventricles from a real-time cardiac MRI study.",
    detail: "1.5 mm in-plane · 8 mm slice", credit: "Shuo Zhang, Martin Uecker, Dirk Voit, Klaus-Dietmar Merboldt & Jens Frahm, 2010",
    source: "https://commons.wikimedia.org/wiki/File:Real-time_MRI_of_a_human_heart_(short-axis_view).ogv",
    license: "CC BY 2.0", licenseUrl: "https://creativecommons.org/licenses/by/2.0/"
  }
};

const opener = document.getElementById("open-cine");
if (opener) setupReference(opener);

function setupReference(opener) {
  const dialog = document.createElement("dialog");
  dialog.id = "cine-dialog";
  dialog.setAttribute("aria-labelledby", "cine-title");
  dialog.innerHTML = `
    <header><div><span class="cine-overline">Recorded cardiac MRI</span><h2 id="cine-title">Reference MRI</h2></div>
      <button type="button" id="cine-close" autofocus>Close</button></header>
    <div class="cine-body"><div class="cine-screen"><video id="cine-video" muted playsinline loop preload="metadata" aria-label="Recorded cardiac MRI"></video>
      <span id="cine-load" role="status"></span></div>
      <div class="cine-inspector">
        <div class="cine-switch" role="group" aria-label="MRI view"><button type="button" id="cine-four">Four chamber</button><button type="button" id="cine-short">Short axis</button></div>
        <h3 id="cine-name"></h3><p id="cine-description"></p><p id="cine-detail"></p>
        <div class="cine-citation"><span class="cine-overline">Recording credit</span><p id="cine-credit"></p>
          <a id="cine-source" target="_blank" rel="noopener">Original media ↗</a> · <a id="cine-license" target="_blank" rel="noopener"></a></div>
        <p class="cine-note">Independent recording. The atlas and simulated ECG stay at their current beat while you review the scan.</p>
      </div></div>
    <div class="cine-controls"><div class="cine-position"><label for="cine-seek">Media frame</label><output id="cine-frame" for="cine-seek"></output></div>
      <input id="cine-seek" aria-label="MRI media frame" type="range" min="0" step="1" value="0">
      <div class="cine-transport"><button id="cine-play" type="button">Play MRI</button>
      <button type="button" id="cine-previous" aria-label="Previous MRI frame">−1 frame</button><button type="button" id="cine-next" aria-label="Next MRI frame">+1 frame</button>
      <label for="cine-speed">Speed</label><select id="cine-speed"><option value="0.25">¼×</option><option value="0.5">½×</option><option value="1" selected>1×</option></select></div></div>`;
  document.body.append(dialog);
  const el = id => dialog.querySelector("#cine-" + id);
  const video = el("video");
  let study = recordings.four;
  let request, localUrl, resumeBeat = false, frameCallback;
  const btn = document.getElementById("beat-play");

  function reflectFrame(presentationTime = video.currentTime) {
    const index = Math.min(study.frames - 1, Math.max(0, Math.floor(presentationTime / study.step + 0.001)));
    el("seek").value = String(index);
    el("frame").value = (index+1) + " / " + study.frames;
  }

  function syncFrames() {
    if (!video.requestVideoFrameCallback || video.paused || !dialog.open) return;
    frameCallback = video.requestVideoFrameCallback((_, meta) => {
      reflectFrame(meta.mediaTime);
      syncFrames();
    });
  }

  function stopSync() {
    if (frameCallback !== undefined) video.cancelVideoFrameCallback(frameCallback);
    frameCallback = undefined;
  }

  function unload() {
    request?.abort();
    stopSync();
    video.pause();
    video.removeAttribute("src");
    video.load();
    if (localUrl) URL.revokeObjectURL(localUrl);
    localUrl = undefined;
  }

  function setEnabled(enabled) {
    for (const id of ["play","previous","next","seek","speed"]) el(id).disabled = !enabled;
  }

  function status(message) {
    el("load").hidden = !message;
    el("load").textContent = message;
  }

  async function select(key) {
    unload();
    request = new AbortController();
    const signal = request.signal;
    study = recordings[key];
    for (const id of Object.keys(recordings)) el(id).setAttribute("aria-pressed", String(key === id));
    el("name").textContent = study.title;
    el("description").textContent = study.description;
    el("detail").textContent = study.detail;
    el("credit").textContent = study.credit;
    el("source").href = study.source;
    el("license").textContent = study.license;
    el("license").href = study.licenseUrl;
    video.setAttribute("aria-label", study.title + ", published recording");
    el("seek").max = String(study.frames - 1);
    reflectFrame(0);
    setEnabled(false);
    status("Opening recording…");
    try {
      // Load the small offline asset as a seekable Blob on both Python HTTP and WebView2.
      const response = await fetch(study.file, {signal});
      if (!response.ok) throw new Error("Recording unavailable");
      const media = await response.blob();
      if (signal.aborted) return;
      localUrl = URL.createObjectURL(media);
      video.src = localUrl;
      video.load();
    } catch (error) {
      if (!signal.aborted) status("The recording could not be opened.");
    }
  }

  function seek(index) {
    video.pause();
    const target = Math.min(study.frames-1, Math.max(0,index));
    // Seek inside the frame, away from fractional timebase rounding at its boundary.
    video.currentTime = (target+0.35) * study.step;
    reflectFrame(video.currentTime);
  }

  opener.addEventListener("click", () => {
    if (dialog.open) return;
    resumeBeat = btn?.getAttribute("aria-pressed") === "true";
    if (resumeBeat) btn.click();
    dialog.showModal();
    select(new URLSearchParams(location.search).get("plane") === "short" ? "short" : "four");
  });
  dialog.addEventListener("close", () => {
    unload();
    if (resumeBeat && btn?.getAttribute("aria-pressed") === "false") btn.click();
    resumeBeat = false;
    opener.focus({preventScroll:true});
  });
  dialog.addEventListener("keydown", event => event.stopPropagation());
  el("close").addEventListener("click", () => dialog.close());
  for (const key of Object.keys(recordings)) el(key).addEventListener("click", () => select(key));
  el("play").addEventListener("click", () => {
    if (video.paused) video.play().catch(() => { if (dialog.open) status("Playback unavailable. Select a frame to inspect it."); });
    else video.pause();
  });
  el("seek").addEventListener("input", () => seek(Number(el("seek").value)));
  el("previous").addEventListener("click", () => seek(Number(el("seek").value)-1));
  el("next").addEventListener("click", () => seek(Number(el("seek").value)+1));
  el("speed").addEventListener("change", () => {video.playbackRate = Number(el("speed").value);});
  video.addEventListener("loadeddata", () => {
    if (!dialog.open || !localUrl || video.currentSrc !== localUrl) return;
    setEnabled(true);
    status("");
    video.playbackRate = Number(el("speed").value);
    reflectFrame();
  });
  video.addEventListener("error", () => {
    if (!dialog.open || !localUrl) return;
    setEnabled(false);
    status("This browser could not decode the recording.");
  });
  video.addEventListener("play", () => {el("play").textContent="Pause MRI";stopSync();syncFrames();});
  video.addEventListener("pause", () => {el("play").textContent="Play MRI";stopSync();});
  video.addEventListener("seeked", () => reflectFrame());
  video.addEventListener("timeupdate", () => {if (video.paused || !video.requestVideoFrameCallback) reflectFrame();});
}
