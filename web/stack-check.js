import {encodeSection} from "./section-input.js";

function agrees(receipt, pose) {
  const archived = pose.archive;
  return receipt.mode === "live" && receipt.backend === "qnx"
    && receipt.caller_pid !== receipt.worker_pid
    && receipt.guest_elf_sha256 === pose.elf && receipt.input_sha256 === archived.input_sha256
    && receipt.triangles === archived.triangles && receipt.segments === archived.segments
    && receipt.parts.length === archived.parts.length
    && archived.parts.every((expected, i) => {
      const actual = receipt.parts[i];
      return actual.id === expected.id && actual.segments === expected.segments
        && Math.abs(actual.perimeter * archived.mm_per_world_unit - expected.perimeter_mm) < 1e-5;
    });
}

export function createStackCheck(element) {
  element.classList.add("stack-native-check");
  element.innerHTML = `<button type="button" class="rerun-slice" hidden>Recheck on QNX</button>
    <output aria-live="polite"></output>`;
  const button = element.querySelector("button"), output = element.querySelector("output");
  let pose = null, available = false, busy = false, selectionVersion = 0;
  function update() {
    button.hidden = !available;
    button.disabled = busy || !pose?.archive || !pose?.section;
  }
  fetch("/api/sections/status").then(r => r.ok ? r.json() : null).then(info => {
    available = Boolean(info?.live_configured); update();
  }).catch(() => update());
  button.addEventListener("click", async () => {
    if (button.disabled) return;
    const selected = pose, version = selectionVersion;
    busy = true; update(); output.textContent = "Waiting for the QNX receiver…";
    try {
      const input = encodeSection(selected.group, selected.parts, selected.section, selected.archive.id);
      const reply = await fetch("/api/sections/live", {method:"POST", headers:{"Content-Type":"application/octet-stream"}, body:input});
      const receipt = await reply.json();
      if (!reply.ok) throw new Error(receipt.error || "The target could not complete this check.");
      if (version !== selectionVersion) return;
      const match = agrees(receipt, selected);
      const ms = (Number(receipt.worker_compute_ns) / 1e6).toFixed(2);
      output.dataset.match = String(match);
      output.textContent = match
        ? "Live match · " + receipt.parts.length + " surfaces · " + ms + " ms receiver compute"
        : "Live result differs from the recorded geometry or fingerprint.";
    } catch (error) {
      if (version === selectionVersion) output.textContent = error.message || "Could not reach QNX.";
    } finally { busy = false; update(); }
  });
  return {
    setPose(next) {
      if (!next || !pose || pose.time !== next.time || pose.depth !== next.depth || pose.archive?.input_sha256 !== next.archive?.input_sha256) {
        selectionVersion++; output.textContent = ""; delete output.dataset.match;
      }
      pose = next; update();
    },
    dispose() { selectionVersion++; pose = null; }
  };
}
