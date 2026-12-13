// Reuse the same question form so a layout change preserves the conversation.
export function mountReplayDock(section, model) {
  const byId = id => document.getElementById(id);
  const dock = byId("theatre-dock");
  const panel = byId("ask-replay");
  const opener = byId("theatre-ask");
  const close = byId("theatre-dock-close");
  const input = byId("replay-question");
  const wide = matchMedia("(min-width: 1170px)");
  let pinned = true;
  let open = false;

  dock.append(panel);
  const head = panel.querySelector(".ask-head");
  head.append(close);
  const gap = dock.querySelector(".dock-gap");
  head.after(gap, dock.querySelector(".dock-brief"));

  const range = byId("theatre-range");
  const jump = byId("brief-jump");
  const {points, worst, first} = model;
  const peak = worst ?? points.length - 1;
  function seek(index) {
    document.dispatchEvent(new CustomEvent("replay:seek", {detail:{ms:points[index].ms}}));
  }
  jump.addEventListener("click", () => {
    seek(Number(jump.dataset.index));
    if (!wide.matches) {
      setOpen(false);
      range.focus({preventScroll:true});
      range.scrollIntoView({block:"center"});
    }
  });
  // Keep the answer readable when the soft keyboard would otherwise cover it.
  panel.querySelector("#ask-form").addEventListener("submit", () => {
    if (matchMedia("(pointer:coarse)").matches && byId("ask-local").getAttribute("aria-pressed") === "true") input.blur();
    requestAnimationFrame(() => {
      if (!byId("ask-response").hidden) panel.scrollTop = 0;
    });
  });
  panel.querySelector(".ask-examples").addEventListener("click", () => {
    if (!byId("ask-response").hidden) panel.scrollTop = 0;
  });

  function setOpen(value) {
    open = value;
    dock.hidden = !value;
    document.body.classList.toggle("theatre-dock-open", value);
    opener.setAttribute("aria-expanded", String(value));
  }
  function activate() {
    if (wide.matches) pinned = true;
    setOpen(true);
    const step = !wide.matches && matchMedia("(pointer:coarse)").matches ? close : input;
    step.focus({preventScroll:true});
    if (wide.matches) {
      section.scrollIntoView({block:"nearest"});
    } else {
      step.scrollIntoView({block:"nearest"});
    }
  }
  function dismiss() {
    if (wide.matches) pinned = false;
    setOpen(false);
    opener.focus({preventScroll:true});
    opener.scrollIntoView({block:"nearest"});
  }

  opener.addEventListener("click", event => {
    event.preventDefault();
    activate();
  });
  close.addEventListener("click", dismiss);
  dock.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.isComposing) {
      event.preventDefault();
      dismiss();
    }
  });
  // Expose the selected chart, anatomy or QNX rows before its citation receives focus.
  dock.addEventListener("click", event => {
    if (!wide.matches && event.target.closest("[data-cite], a[href^='#']")) setOpen(false);
  }, true);
  wide.addEventListener("change", () => {
    const keepFocus = open && dock.contains(document.activeElement);
    setOpen(keepFocus || (wide.matches && pinned));
  });
  function followQuestionLink() {
    if (location.hash !== "#ask-replay") return;
    activate();
    // A deep link can scroll to the form before we move it out of the report.
    window.scrollTo({top:0, behavior:"instant"});
    if (wide.matches) input.scrollIntoView({block:"nearest"});
  }
  window.addEventListener("hashchange", followQuestionLink);
  setOpen(wide.matches || location.hash === "#ask-replay");
  if (location.hash === "#ask-replay") {
    if (document.readyState === "complete") requestAnimationFrame(followQuestionLink);
    else window.addEventListener("load", () => requestAnimationFrame(followQuestionLink), {once:true});
  }

  // Every sample shares the same scale, including the budget marker.
  const high = Math.max(1, model.limit, ...model.points.map(p => Math.max(p.previous, p.new)));
  const width = ticks => (100 * ticks / high) + "%";
  const amount = ticks => (ticks / 100000000).toFixed(8) + " U";
  dock.style.setProperty("--limit", width(model.limit));
  byId("dock-budget").textContent = amount(model.limit);
  function draw(ms) {
    const point = model.points.find(p => p.ms === ms);
    if (!point) return;
    byId("dock-time").textContent = ms + " ms";
    byId("dock-old").textContent = amount(point.previous);
    byId("dock-new").textContent = amount(point.new);
    byId("dock-old-bar").style.width = width(point.previous);
    byId("dock-new-bar").style.width = width(point.new);
    const passed = point.budgetPass && point.relativePass;
    const delta = point.new - point.previous;
    const relation = delta > 0 ? "larger than before" : "smaller than before";
    const difference = delta === 0 ? "unchanged" : amount(Math.abs(delta)) + " " + relation;
    byId("brief-heading").textContent = passed ? "Both checks pass" : "Why this sample fails";
    byId("brief-heading").dataset.pass = String(passed);
    byId("brief-summary").textContent = "The new gap is " +
      (point.budgetPass ? "within budget" : "over budget") +
      (point.budgetPass === point.relativePass ? " and " : " but ") + difference + ".";
    const atPeak = ms === points[peak].ms;
    const index = atPeak ? (first ?? 0) : peak;
    jump.dataset.index = index;
    jump.hidden = points[index].ms === ms;
    const label = atPeak ? (first === null ? "Go to start" : "First failure") :
      (worst === null ? "Last sample" : "Worst failure");
    jump.textContent = label + " · " + points[index].ms + " ms";
  }
  draw(Number(byId("theatre-range").value));
  document.addEventListener("replay:cursor", event => draw(event.detail.ms));
  addReplayLinks(section);
  import("./replay-tour.js").then(({replayTour})=>replayTour({
    model, peak, seek, reveal(){ if (!wide.matches) setOpen(false); }
  })).catch(()=>{ byId("tour-start").hidden=true; });
  mountReplayAlerts(model, seek, question => {
    if (!input.value && !input.readOnly) input.value = question;
    activate();
  });
}

// Group consecutive failures of the same checks. Acknowledgements last for this page only.
function mountReplayAlerts(model, seek, showQuestion) {
  const el = name => document.getElementById("theatre-alert" + name);
  const bar = el("");
  if (!bar || model.first === null) return;
  const {points, worst} = model;
  const groups = [];
  for (const point of points) {
    const rule = [!point.budgetPass && "Budget", !point.relativePass && "No worse"].filter(Boolean).join(" + ");
    const previous = groups[groups.length - 1];
    groups.push(!rule ? null : previous?.rule === rule ? previous : {rule});
  }
  const peak = {rule:groups[worst]?.rule};
  const play = document.getElementById("theatre-play");
  const ack = el("-ack"), announcement = el("-announce");
  let current, target, previousIndex;
  let playing = false;

  function showAcknowledgement() {
    const seen = Boolean(current?.seen);
    bar.dataset.acknowledged = String(seen);
    ack.hidden = !current;
    ack.setAttribute("aria-disabled", String(seen));
    ack.textContent = seen ? "Acknowledged" : "Acknowledge";
  }
  function draw(index) {
    const group = groups[index];
    const running = play.getAttribute("aria-pressed") === "true";
    // A sample lasts only 200 ms. Keep the peak visible through uninterrupted playback.
    const hold = current === peak && playing && index === previousIndex + 1 &&
      (running || index === points.length - 1) && group === groups[worst];
    previousIndex = index;
    playing = running;
    const previous = current;
    current = group && (index === worst || hold) ? peak : group;
    target = current === peak ? worst : index;
    const stamp = points[target].ms + " ms";
    const heading = !current ? "Replay checks" : current === peak ? "Peak replay failure" : "Replay warning";
    if (current !== previous) {
      bar.dataset.level = !current ? "clear" : current === peak ? "peak" : "warning";
      el("-level").textContent = heading;
      showAcknowledgement();
    }
    el("-rule").textContent = (current?.rule || "Both pass") + " · " + stamp;
    el("-inspect").setAttribute("aria-label", "Inspect QNX rows at " + stamp);
    el("-explain").setAttribute("aria-label", "Prepare a question about " + stamp);
    bar.hidden = false;
    if (current && !current.announced) {
      current.announced = true;
      announcement.textContent = heading + ". " + current.rule + " failed at " + stamp + ".";
    }
  }
  ack.addEventListener("click", () => {
    if (!current || current.seen) return;
    current.seen = true;
    showAcknowledgement();
    announcement.textContent = "Warning acknowledged. The failed check remains in the report.";
  });
  el("-inspect").addEventListener("click", event => {
    event.preventDefault();
    seek(target);
    const heading = document.getElementById("native-heading");
    heading.focus({preventScroll:true});
    heading.scrollIntoView({block:"start"});
  });
  el("-explain").addEventListener("click", event => {
    event.preventDefault();
    seek(target);
    showQuestion(current ? "Why did this sample fail?" : "Explain this sample");
  });
  draw(points.findIndex(p => p.ms === document.getElementById("theatre-range").valueAsNumber));
  document.addEventListener("replay:cursor", event => {
    const index = points.findIndex(p => p.ms === event.detail.ms);
    if (index >= 0) draw(index);
  });
}

function addReplayLinks(section) {
  const el = name => document.getElementById(name);
  // Keep a short way back at both destinations of the AI citations.
  for (const anchor of [document.querySelector("main>.title>div"), el("native-heading").parentElement]) {
    const link = document.createElement("a");
    link.className = "back-to-replay";
    link.href = "#replay-theatre";
    link.textContent = "↑ Back to 3D";
    link.addEventListener("click", event => {
      event.preventDefault();
      section.focus({preventScroll:true});
      section.scrollIntoView({block:"start"});
    });
    anchor.append(link);
  }
}
