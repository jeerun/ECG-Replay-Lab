import {createRaceLineage, lineageRecord} from "./race-lineage-data.js";

const time = ns => (ns / 1e6).toFixed(6);
const span = ns => Number((ns / 1e6).toFixed(6)) + " ms";

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function counterpart(frame, same) {
  if (same) return "Both displays hold this source sample.";
  if (!frame) return "The other display has no completed frame yet.";
  const tag = "Tag #" + frame.slot;
  switch (frame.state) {
    case "upcoming": return tag + " reaches this lane at " + time(frame.readNs) + " ms.";
    case "waiting": return tag + " is waiting for the painter.";
    case "painting": return tag + " is in service until " + time(frame.finishNs) + " ms.";
    case "superseded": return tag + " left this display at " + time(frame.heldUntilNs) + " ms.";
    case "replaced": return tag + " was replaced by #" + frame.bySlot + " at " + time(frame.replacedNs) + " ms.";
    default: return tag + " is on this display.";
  }
}

function eventRow(list, label, value, note) {
  const row = node("div", undefined, "rl-event");
  row.append(node("dt", label), node("dd", value));
  if (note) row.append(node("small", note));
  list.append(row);
}

function guestRow(parent, label, row) {
  if (!row) return;
  const box = node("div", undefined, "rl-native-row");
  box.append(node("span", label + " · stdout line " + row.lineNumber), node("code", row.text));
  parent.append(box);
}

function makeLane(name, label) {
  const card = node("section", undefined, "rl-lane");
  card.dataset.lane = name;
  const header = node("div", undefined, "rl-lane-head");
  const title = node("h4", label), tag = node("strong");
  header.append(title, tag);
  const strip = node("div", undefined, "rl-rail");
  strip.setAttribute("aria-hidden", "true");
  const events = node("dl", undefined, "rl-events");
  const fate = node("p", undefined, "rl-fate");
  const native = node("details", undefined, "rl-native");
  const summary = node("summary", "QNX worker evidence");
  const rows = node("div", undefined, "rl-raw");
  native.append(summary, rows);
  const unchecked = node("p", "Host replay · no matching worker receipt", "rl-unchecked");
  card.append(header, strip, events, fate, native, unchecked);
  return {card, tag, strip, events, fate, native, rows, unchecked};
}

function paintRail(strip, frame, lo, hi) {
  strip.replaceChildren();
  if (!frame) return;
  const pct = t => 100 * (t - lo) / (hi - lo);
  for (const [phase, start, end] of [["wait", frame.readNs, frame.startNs], ["paint", frame.startNs, frame.finishNs]]) {
    if (end <= start) continue;
    const segment = node("i", undefined, "rl-" + phase);
    segment.style.left = pct(start) + "%";
    segment.style.width = (pct(end) - pct(start)) + "%";
    strip.append(segment);
  }
  const marker = node("i", undefined, "rl-present");
  marker.style.left = pct(frame.finishNs) + "%";
  strip.append(marker);
}

// Keep the worker evidence disclosures mounted while the pressure cursor moves.
export function createRaceLineageView(host) {
  const guide = node("div", undefined, "rl-guide");
  const title = node("strong"), key = node("div", undefined, "rl-key");
  for (const label of ["Queued", "Painting", "Presented"]) key.append(node("span", label));
  guide.append(title, key);
  const grid = node("div", undefined, "rl-grid");
  const lanes = [makeLane("original", "Original display"), makeLane("adjusted", "Retimed display")];
  grid.append(...lanes.map(lane => lane.card));
  host.replaceChildren(guide, grid);
  let context, index, record;

  function update(clock, report, proof, cursorNs) {
    if (context !== report) {
      index = createRaceLineage(clock, report);
      context = report;
    }
    record = lineageRecord(index.at(cursorNs), report, proof?.matches(report) ? proof : null);
    const results = [record.original, record.adjusted];
    const reads = results.flatMap(lane => lane.held ? [lane.held.readNs] : []);
    const lo = Math.min(cursorNs, ...reads), hi = Math.max(lo + 1, cursorNs);
    const same = Boolean(record.original.held && record.original.held.slot === record.adjusted.held?.slot);
    title.textContent = "Replay clock  " + time(cursorNs) + " ms";
    host.dataset.cursorNs = String(cursorNs);
    for (const [i, lane] of lanes.entries()) {
      const {held, counterpart:other, native:raw} = results[i];
      lane.card.dataset.slot = held?.slot ?? "";
      lane.card.dataset.counterpartState = other?.state ?? "";
      lane.tag.textContent = held ? "#" + held.slot + " on screen" : "Awaiting first frame";
      paintRail(lane.strip, held, lo, hi);
      lane.events.replaceChildren();
      if (held) {
        eventRow(lane.events, "Source sample", held.sourceMs + " ms", "Physiology clock");
        eventRow(lane.events, held.readKind === "retimed" ? "Retimed read" : "QNX read", time(held.readNs) + " ms",
          held.readKind === "retimed" ? "Recorded at " + time(held.recordedReadNs) + " ms" : "Receiver PID " + record.receiverPid);
        eventRow(lane.events, "Paint start", time(held.startNs) + " ms", "Waited " + span(held.waitNs));
        eventRow(lane.events, "Presented", time(held.finishNs) + " ms", "Painted for " + span(held.finishNs - held.startNs));
      }
      lane.fate.textContent = !held && !other ? "The painter has yet to present its first frame." : counterpart(other, same);
      lane.native.hidden = !raw;
      lane.unchecked.hidden = Boolean(raw);
      if (raw) {
        lane.rows.replaceChildren();
        lane.rows.append(node("span", "Caller " + raw.callerPid + " → worker " + raw.workerPid),
          node("code", "Input SHA-256  " + raw.inputSha256));
        if (raw.held) guestRow(lane.rows, "Displayed #" + raw.held.slot, raw.held);
        if (other) guestRow(lane.rows, "Other display’s #" + other.slot, raw.counterpart);
        if (!raw.held && !other) lane.rows.append(node("span", "No job has finished by this cursor."));
      } else {
        lane.rows.replaceChildren();
        lane.native.open = false;
      }
    }
  }
  return {update, record:() => record};
}
