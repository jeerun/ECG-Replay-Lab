function mountReplayQuestions({model, cursor, inspect, units}) {
  const byId = id => document.getElementById(id);
  const panel = byId("ask-replay");
  const form = byId("ask-form");
  const input = byId("replay-question");
  const answer = byId("ask-answer");
  const citations = byId("ask-citations");
  const {points, limit, repeat} = model;
  const number = value => value.toLocaleString("en-US");
  const verdict = pass => pass ? "PASS" : "FAIL";

  // Only remember the last unambiguous answer in this Local AI session.
  let lastPoint = null;

  function queryTimes(question) {
    const digits = question.replace(/[๐-๙]/g, digit => String(digit.charCodeAt(0) - 0x0e50));
    const stamps = /([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(milliseconds?\b|msecs?\b|ms\b|seconds?\b|secs?\b|s\b|มิลลิวินาที|วินาที)/giu;
    return Array.from(digits.matchAll(stamps), ([label, value, unit]) => ({
      label:label.replace("มิลลิวินาที", " ms").replace("วินาที", " s"),
      value:Number(value.replaceAll(",","")),
      scale:/^(?:s|วินาที)/i.test(unit) ? 1000 : 1
    }));
  }

  function citation(kind, label, target, index) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.cite = kind;
    if (index !== undefined) button.dataset.ms = points[index].ms;
    button.textContent = label;
    button.addEventListener("click", () => {
      if (index !== undefined) inspect(index);
      const element = byId(target);
      element.focus({preventScroll:true});
      element.scrollIntoView({block:"center"});
    });
    return button;
  }

  function ask(intent, question) {
    const stamps = queryTimes(question);
    const selected = cursor();
    let sampleIndex = selected;
    const prior = lastPoint;
    lastPoint = null;
    if (prior) {
      // Explicit times always take priority. A fresh cursor selection supersedes
      // a time mentioned in an answer if the user has moved the graph.
      const here = selected === prior.cursor ? prior.index : selected;
      const follow = question.toLowerCase().replace(/[?!.]+$/, "").trim();
      if (stamps.length === 1 && /^(?:(?:and|what about|how about|now|same for|same at|at)\s+)*(?:at\s+)?[\d,.]+\s*(?:ms|msecs?|milliseconds?|s|seconds?|secs?)$/.test(follow)) {
        intent = prior.kind;
      } else if (!stamps.length) {
        if (/^(?:and )?(?:the )?(first|worst)(?: one| sample)?$/.test(follow)) {
          intent = follow.includes("first") ? "first" : "worst";
        } else if (/^(?:what about )?(?:the )?(?:workers|pids|sources?|stdout|evidence)(?: for (?:it|that))?$|^where did that come from$/.test(follow)) {
          intent = "source";
          sampleIndex = here;
        } else if (/^(?:why|why is that|why did (?:that|it) fail|explain that|how much worse)$/.test(follow)) {
          intent = "sample";
          sampleIndex = here;
        } else if ((intent === "source" || intent === "sample") && /\b(?:there|that|those|it)\b/.test(follow)) {
          sampleIndex = here;
        }
      }
    }
    const links = [];
    const lines = [];

    function cite(kind, label, target, index) {
      links.push(citation(kind, label, target, index));
    }

    function citeSummary() {
      cite("summary","Job verdict and counts","job-summary");
    }

    function citeSources(index) {
      const {sources, ms} = points[index];
      cite("source",`${sources.length} stdout rows · ${ms} ms`,"native-heading",index);
    }

    function citePoint(index) {
      const {ms} = points[index];
      cite("sample",`Inspect ${ms} ms`,"review-track",index);
      if (byId("replay-theatre")) cite("anatomy",`View anatomy at ${ms} ms`,"replay-theatre",index);
      citeSources(index);
      lastPoint = {index, cursor:selected, kind:"sample"};
    }

    function describeSample(index) {
      const point = points[index];
      const actual = units(point.new);
      const budget = units(limit);
      const previous = units(point.previous);
      const budgetOp = point.budgetPass ? "≤" : ">";
      const relativeOp = point.relativePass ? "≤" : ">";
      lines.push(`At ${point.ms} ms the new absolute gap is ${actual} U. Budget ${verdict(point.budgetPass)} (${actual} ${budgetOp} ${budget} U). No worse ${verdict(point.relativePass)} (${actual} ${relativeOp} ${previous} U for the previous input).`);
      citePoint(index);
    }

    if (intent && stamps.length) {
      if (stamps.length === 1) {
        const {value,scale,label} = stamps[0];
        sampleIndex = points.findIndex(point => point.ms / scale === value);
        if (sampleIndex < 0) {
          const step = points.length > 1 ? ` at ${points[1].ms - points[0].ms} ms intervals` : "";
          lines.push(`There is no recorded readout at ${label}. The graph covers ${points[0].ms}–${points[points.length - 1].ms} ms${step}.`);
          intent = null;
        }
      } else if (stamps.length > 1) {
        lines.push("Ask about one recorded time per question.");
        intent = null;
      }
    }
    switch (intent) {
      case "sample":
        describeSample(sampleIndex);
        break;
      case "first":
      case "worst": {
        const index = model[intent];
        if (index === null) {
          lines.push(`All ${points.length * 2} sample assertions passed in the required band.`);
          citeSummary();
          break;
        }
        const point = points[index];
        const title = intent === "first" ? "First failure" : "Worst failure";
        const delta = point.new - point.previous;
        const change = delta ? `${delta > 0 ? "up" : "down"} ${units(Math.abs(delta))} U` : "unchanged";
        lines.push(`${title} at ${point.ms} ms. New gap ${units(point.new)} U, ${change} from ${units(point.previous)} U.`);
        const excess = point.new - limit;
        const detail = excess > 0 ? ` by ${units(excess)} U` : "";
        lines.push(`Budget ${verdict(point.budgetPass)}${detail} (limit ${units(limit)} U). No worse ${verdict(point.relativePass)}.`);
        citePoint(index);
        break;
      }
      case "scope":
        lines.push("This replay uses recorded QNX simulation output. It has no live target or patient feed. Each worker reports one retained cerebral tracer amount per sample. The 3D atlas shows anatomy without measurements for individual brain regions.");
        citeSources(selected);
        citeSummary();
        break;
      case "benchmark":
        lines.push("The report compares two simulation inputs on QNX. It contains no Linux timing measurements, so it cannot establish a speedup or latency advantage.");
        citeSummary();
        break;
      case "gap":
        lines.push("The gap is the absolute difference between tracer amounts in the two airway runs (column 5). Delta is the new gap minus the previous gap. Budget caps the gap. No worse requires delta ≤ 0.");
        describeSample(sampleIndex);
        break;
      case "source": {
        const index = sampleIndex;
        const {ms,sources} = points[index];
        lines.push(`The ${ms} ms comparison uses ${sources.length} native stdout rows. Column 5 is the retained cerebral tracer amount.`);
        for (const row of sources) {
          lines.push(`${row.worker} · PID ${row.pid}, line ${row.line}`);
        }
        citeSources(index);
        lastPoint = {index, cursor:selected, kind:"source"};
        break;
      }
      case "repeat": {
        if (!repeat) {
          lines.push("This job has one capture. An independent repeat was not requested.");
        } else {
          const {compared_values:total, differing_values:changed, distinct_count:fresh, stream_count:streams} = repeat;
          lines.push(`Independent repeat ${verdict(repeat.passed)}. ${number(total - changed)} of ${number(total)} measured values matched. ${fresh} of ${streams} worker receipts were distinct from the reference.`);
          if (changed) lines.push(`${number(changed)} measured values differed between captures.`);
          if (fresh < streams) lines.push(`${streams - fresh} worker receipts were reused.`);
        }
        cite("repeat","Independent repeat","repeat-metric");
        break;
      }
      case "summary": {
        const failedBudget = points.filter(p => !p.budgetPass).length;
        const failedRelative = points.filter(p => !p.relativePass).length;
        const failed = failedBudget + failedRelative;
        const status = verdict(!failed && (!repeat || repeat.passed));
        lines.push(`Job ${status}. ${failed} of ${points.length * 2} sample assertions failed across ${points[0].ms}–${points[points.length - 1].ms} ms. Budget failed at ${failedBudget} samples and No worse failed at ${failedRelative}.`);
        if (repeat) lines.push(`Independent repeat ${verdict(repeat.passed)}.`);
        citeSummary();
        if (model.first !== null) {
          const ms = points[model.first].ms;
          cite("sample",`First failure · ${ms} ms`,"review-track",model.first);
        }
        break;
      }
      default:
        if (!lines.length) lines.push("Try a question about the inspected sample, first or worst failure, native stdout, repeat capture, or job verdict.");
    }

    answer.lang = "en";
    answer.dataset.intent = intent || "unsupported";
    answer.replaceChildren(...lines.map(text => {
      const line = document.createElement("p");
      line.textContent = text;
      return line;
    }));
    citations.lang = answer.lang;
    citations.replaceChildren(...links);
    byId("ask-response").hidden = false;
  }

  const apiChat = mountReplayApiChat({points, cursor, citation});
  for (const mode of ["ask-api", "ask-personal"]) {
    byId(mode)?.addEventListener("click", () => { lastPoint = null; });
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    if (apiChat.active()) {
      apiChat.send(text);
      return;
    }
    if (typeof globalThis.ReplayQuestionModel?.classify !== "function") {
      answer.textContent = "Local model unavailable. Try API AI.";
      citations.replaceChildren();
      byId("ask-response").hidden = false;
      return;
    }
    ask(globalThis.ReplayQuestionModel.classify(text),text);
  });
  for (const suggestion of panel.querySelectorAll("[data-question-intent]")) {
    suggestion.addEventListener("click", () => {
      input.value = suggestion.textContent;
      if (apiChat.active()) input.focus();
      else ask(suggestion.dataset.questionIntent,input.value);
    });
  }
  if (document.documentElement.dataset.replayDialog === "open" && window.parent !== window) {
    window.addEventListener("keydown", event => {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        window.parent.postMessage("ecg-close-replay-questions", "*");
      }
    });
  }
  panel.hidden = false;
}
