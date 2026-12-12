function setupTheatre() {
  const section = document.getElementById("replay-theatre");
  if (!section) return;
  const id = name => document.getElementById("theatre-" + name);
  const model = JSON.parse(document.getElementById("review-data").textContent);
  const {points} = model;
  if (!points.length) return;

  function nativeReadout(point, choice) {
    const row = point.sources.find(source => source.role === "Selected airway" && source.worker.split(" · ")[0] === choice);
    if (!row) return null;
    const fields = row.raw.trim().split(/\s+/);
    return {amount:fields[4], pid:row.pid, line:row.line, path:row.path};
  }

  const streams = [
    {name:"previous", choice:"Previous"},
    {name:"next", choice:"New"}
  ].map(({name, choice}) => {
    const trend = id(name + "-trend");
    return {
      values:points.map(point => nativeReadout(point, choice)),
      trend, curve:trend.querySelector("path"), marker:trend.querySelector("circle"),
      output:id(name + "-value"), source:id(name + "-source")
    };
  });

  const allValues = streams.flatMap(stream => stream.values.filter(Boolean).map(row => Number(row.amount)));
  const low = Math.min(...allValues);
  const high = Math.max(...allValues);
  const trendX = index => points.length === 1 ? 66 : 3 + 126 * index / (points.length - 1);
  const trendY = value => high === low ? 17 : 30 - 26 * (value - low) / (high - low);
  for (const stream of streams) {
    if (stream.values.some(row => !row || !Number.isFinite(Number(row.amount)))) {
      stream.trend.style.display = "none";
      continue;
    }
    stream.curve.setAttribute("d",stream.values.map((row,index) =>
      `${index === 0 ? "M" : "L"}${trendX(index).toFixed(2)},${trendY(Number(row.amount)).toFixed(2)}`).join(" "));
  }

  let selected = 0, timer = null, requestingMs = null, brains = null;
  const play = id("play"), range = id("range");
  const stepMs = points.length > 1 ? points[1].ms - points[0].ms : null;
  const firstMs = points[0].ms, lastMs = points[points.length - 1].ms;
  const protocol = document.querySelector("main>.title p")?.textContent || "";
  id("protocol").textContent = protocol.trim().split(/\s*\/\s*/).map(part => part.replace(/^New capture on /,"")).join(" · ");
  const omissions = document.querySelectorAll(".intervals b");
  ["previous","next"].forEach((name,index) => {
    const omission = omissions[index]?.textContent.trim() || "";
    id(name + "-omission").textContent = omission.startsWith("[") ? "Omit " + omission : omission;
  });
  range.min = firstMs;
  range.max = lastMs;
  range.step = stepMs || 1;
  range.disabled = play.disabled = points.length < 2;
  id("start").textContent = firstMs + " ms";
  id("end").textContent = lastMs + " ms";
  id("rate").textContent = stepMs ? `${stepMs} ms per sample` : "Single sample";
  if (stepMs) play.title = `Play at ${stepMs / 200}× recorded speed`;
  id("first").disabled = model.first === null;
  id("first").title = model.first === null ? "All sample assertions passed" : "Go to the first failed sample assertion";

  function setPlaying(active) {
    play.textContent = active ? "Pause" : "Play";
    play.setAttribute("aria-pressed", String(active));
  }
  function pause() {
    if (timer !== null) window.clearInterval(timer);
    timer = null;
    setPlaying(false);
  }
  function seek(index) {
    if (!points[index]) return;
    requestingMs = points[index].ms;
    try {
      document.dispatchEvent(new CustomEvent("replay:seek",{detail:{ms:requestingMs}}));
    } finally {
      requestingMs = null;
    }
  }
  function render(ms) {
    const index = points.findIndex(point => point.ms === ms);
    if (index < 0) return;
    selected = index;
    range.value = ms;
    range.setAttribute("aria-valuetext",`${ms} milliseconds`);
    id("time").textContent = `${ms} ms`;
    const point = points[index];
    for (const [key,passed] of [["budget",point.budgetPass],["no-worse",point.relativePass]]) {
      id(key).textContent = passed ? "PASS" : "FAIL";
      id(key).dataset.pass = String(passed);
    }
    const delta = point.new - point.previous;
    const magnitude = (Math.abs(delta) / 100000000).toFixed(8);
    id("delta").textContent = `${delta > 0 ? "+" : delta < 0 ? "−" : ""}${magnitude} U vs previous absolute gap`;
    id("back").disabled = index === 0;
    id("forward").disabled = index === points.length - 1;
    if (timer !== null && index === points.length - 1) pause();
    for (const stream of streams) {
      const row = stream.values[index];
      stream.output.textContent = row?.amount || "—";
      stream.source.hidden = !row;
      if (!row) continue;
      stream.source.textContent = `PID ${row.pid} · line ${row.line}`;
      stream.source.title = `${row.path}:${row.line}`;
      stream.marker.setAttribute("cx",trendX(index).toFixed(2));
      stream.marker.setAttribute("cy",trendY(Number(row.amount)).toFixed(2));
    }
    if (brains) brains.update({ms,previous:Number(streams[0].values[index]?.amount),newValue:Number(streams[1].values[index]?.amount)});
  }
  document.addEventListener("replay:cursor",event => {
    const ms = event.detail?.ms;
    if (ms !== requestingMs) pause();
    render(ms);
  });
  range.addEventListener("input",() => {
    pause();
    seek(points.findIndex(point => point.ms === Number(range.value)));
  });
  id("back").addEventListener("click",() => { pause(); seek(selected - 1); });
  id("forward").addEventListener("click",() => { pause(); seek(selected + 1); });
  id("first").addEventListener("click",() => { pause(); seek(model.first); });
  play.addEventListener("click",() => {
    if (timer !== null) { pause(); return; }
    if (selected === points.length - 1) seek(0);
    timer = window.setInterval(() => seek(selected + 1),200);
    setPlaying(true);
  });
  section.querySelectorAll("a").forEach(link => link.addEventListener("click",pause));
  document.getElementById("ask-replay")?.addEventListener("focusin",pause);
  document.addEventListener("visibilitychange",() => { if (document.hidden) pause(); });
  window.addEventListener("pagehide",pause);
  render(Number(document.getElementById("review-track").getAttribute("aria-valuenow")));

  const surface = id("surface"), cut = id("section"), depth = id("depth"), reset = id("reset");
  const modes = {surface, section:cut, vessels:id("vessels")};
  const orbit = id("orbit");
  const tools = [...Object.values(modes), orbit, depth, reset];
  for (const tool of tools) tool.disabled = true;
  function setView(view) {
    brains.setView(view);
    for (const [name, button] of Object.entries(modes)) button.setAttribute("aria-pressed",String(view===name));
    depth.disabled = view !== "section";
    id("probe-help").textContent = view === "vessels"
      ? "Copper shows atlas arteries · Click to identify · Colour does not encode flow"
      : "Click tissue to identify · Enter probes the centre · Esc clears";
  }
  async function loadAtlas() {
    try {
      const {mountTheatreBrains} = await import("./replay-theatre-brain.js");
      let rendererStatus = "";
      brains = await mountTheatreBrains({
        previous:id("previous"), next:id("next"),
        onOrbit(active) {
          orbit.setAttribute("aria-pressed",String(active));
          orbit.querySelector("span").textContent = active ? "Pause orbit" : "Orbit";
          orbit.title = active ? "Pause camera rotation" : "Rotate both views independently of replay time";
        },
        onProbe(selection) {
          id("probe").hidden = !selection;
          if (!selection) { id("probe-output").textContent = ""; return; }
          const coords = selection.coordinates.map((value, i) => `${"XYZ"[i]} ${(Math.abs(value) < 0.05 ? 0 : value).toFixed(1)}`);
          id("probe-output").textContent = `${selection.label} · ${selection.surface} · ${coords.join(" / ")} mm`;
        },
        onStatus(message) {
          rendererStatus = message;
          id("status").textContent = message;
        }
      });
      if (!rendererStatus) id("status").textContent = "Linked views · drag to rotate, scroll to zoom";
      id("probe-help").hidden = false;
      id("clear-probe").addEventListener("click",() => {
        brains.clearProbe();
        id("previous").querySelector("canvas")?.focus({preventScroll:true});
      });
      for (const tool of tools) tool.disabled = false;
      for (const [name, button] of Object.entries(modes)) button.addEventListener("click",() => setView(name));
      orbit.addEventListener("click",() => brains.setOrbit(orbit.getAttribute("aria-pressed") !== "true"));
      document.addEventListener("visibilitychange",() => { if (document.hidden) brains.setOrbit(false); });
      window.addEventListener("pagehide",() => brains.setOrbit(false));
      reset.addEventListener("click",() => brains.reset());
      depth.addEventListener("input",() => {
        const mm = Number(depth.value);
        brains.setPlane(mm);
        id("depth-value").textContent = `${mm > 0 ? "+" : ""}${mm} mm`;
        depth.setAttribute("aria-valuetext",`${mm} millimetres`);
      });
      // Only the camera can be preset. The recorded case determines the initial sample.
      const options = new URLSearchParams(location.search);
      const view = options.get("view");
      if (Object.hasOwn(modes, view)) setView(view);
      if (options.get("orbit") === "1" && !document.hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        brains.setOrbit(true);
      }
      render(points[selected].ms);
    } catch (error) {
      id("status").textContent = "Anatomy could not be loaded. The recorded QNX readouts are available below each view.";
    }
  }
  // An older or interrupted host can still run the range, report and atlas.
  if (id("dock") && document.querySelector('link[href="/replay-dock.css"]')) {
    import("./replay-dock.js").then(({mountReplayDock}) => mountReplayDock(section, model))
      .catch(error => console.warn("Keeping the original question form.", error));
    import("./replay-scrub.js").then(({mountReplayScrub}) => mountReplayScrub(section, model))
      .catch(error => console.warn("Keeping the native time slider.", error));
  }
  loadAtlas();
}
setupTheatre();
