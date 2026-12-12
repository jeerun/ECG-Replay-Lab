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
  mountStudyTour(section, model, peak, seek, () => { if (!wide.matches) setOpen(false); });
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

// The guide navigates the existing sample cursor. No server or AI request is made.
function mountStudyTour(section, model, peak, seek, reveal) {
  const el = name => document.getElementById(name);
  const tour = el("study-tour");
  const start = el("tour-start"), back = el("tour-back"), next = el("tour-next");
  const close = el("tour-close");
  const {points, first, repeat} = model;
  const opening = first ?? 0;
  const sample = points[opening], extreme = points[peak];
  const count = points.reduce((n,p) => n + Number(!p.budgetPass) + Number(!p.relativePass), 0);
  const total = points.length * 2;
  const matched = repeat && (repeat.compared_values - repeat.differing_values).toLocaleString("en-US");
  const steps = [
    {
      target:section.querySelector(".theatre-layout"), index:opening,
      title:"Compare two QNX runs",
      note:"Both views use the same brain model. The numbers below show the tracer recorded for each input at " +
        sample.ms + " ms. Drag either view to rotate both."
    },
    {
      target:section.querySelector(".theatre-transport"), index:peak,
      title:first === null ? "Check the last sample" : "Find the worst failure",
      note:"At " + extreme.ms + " ms, the new gap must fit the budget and be no larger than the previous gap. " +
        (first === null ? "Both checks pass across the entire chart." : "Orange marks show where a check failed.")
    },
    {
      target:document.querySelector(".panel.native"), index:peak,
      title:"Trace a value back to QNX",
      note:"At " + extreme.ms + " ms, each highlighted value comes from a recorded QNX worker. " +
        "The process ID and line number tell you where to find it."
    },
    {
      target:el("job-summary"), index:opening,
      title:"Read the test result",
      note:(count ? count + " of " + total + " checks failed. " : "All " + total + " checks passed. ") +
        (repeat ? matched + " of " + repeat.compared_values.toLocaleString("en-US") + " values matched on a separate run." :
          "This control has no independent repeat. Open the regression case to compare.")
    }
  ];
  let index = 0, saved = opening;
  function writeStep() {
    const step = steps[index], last = index === steps.length - 1;
    el("tour-count").textContent = (index + 1) + " / " + steps.length;
    el("tour-title").textContent = step.title;
    el("tour-note").textContent = step.note;
    back.disabled = !index;
    next.textContent = last ? "Back to 3D" : "Next →";
  }
  function show(position) {
    index = position;
    reveal();
    seek(steps[index].index);
    tour.hidden = false;
    steps[index].target.before(tour);
    writeStep();
    next.focus({preventScroll:true});
    tour.scrollIntoView({block:"start"});
  }
  function finish() {
    tour.hidden = true;
    seek(saved);
    start.focus({preventScroll:true});
    section.scrollIntoView({block:"start"});
  }
  start.hidden = false;
  start.addEventListener("click", () => {
    if (tour.hidden) saved = Math.max(0, points.findIndex(p => p.ms === el("theatre-range").valueAsNumber));
    show(0);
  });
  back.addEventListener("click", () => show(index - 1));
  next.addEventListener("click", () => index === steps.length - 1 ? finish() : show(index + 1));
  close.addEventListener("click", finish);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing && !tour.hidden &&
        !event.target.closest("input, canvas, #theatre-dock")) {
      event.preventDefault();
      finish();
    }
  });

  // Keep a short way back at both destinations of the AI citations.
  for (const anchor of [document.querySelector("main>.title>div"), el("native-heading").parentElement]) {
    const link = document.createElement("a");
    link.className = "back-to-replay";
    link.href = "#replay-theatre";
    link.textContent = "↑ Back to 3D";
    link.addEventListener("click", event => {
      event.preventDefault();
      tour.hidden = true;
      section.focus({preventScroll:true});
      section.scrollIntoView({block:"start"});
    });
    anchor.append(link);
  }
}
