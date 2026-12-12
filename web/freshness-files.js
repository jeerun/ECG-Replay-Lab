// Compare captures at their own guest-clock intervals. There is no common
// wall-clock origin between different native processes.
function signed(value, decimalPlaces = 0) {
  const rounded = Number(value.toFixed(decimalPlaces));
  const sign = rounded > 0 ? "+" : rounded < 0 ? "−" : "";
  return sign + Math.abs(rounded).toFixed(decimalPlaces);
}

function numberRow(label, reference, selected, unit = "", places = 0) {
  const suffix = unit ? " " + unit : "";
  return [label, reference.toFixed(places) + suffix, selected.toFixed(places) + suffix,
    signed(selected - reference, places) + suffix];
}

function replayId(capture) {
  return capture.events.find(event => event.state === "STALE DATA")?.trigger_seq;
}

export function compareCaptures(selected, reference) {
  const ref = reference.receipt, current = selected.receipt;
  const firstReplay = replayId(reference), secondReplay = replayId(selected);
  const sameTranscript = ref.transcript_sha256 === current.transcript_sha256;
  const rows = [
    ["Receiver PID", String(ref.monitor_pid), String(current.monitor_pid),
      ref.monitor_pid === current.monitor_pid ? "Same ID" : "Different ID"],
    ["First repeated acquisition", "#" + firstReplay, "#" + secondReplay,
      firstReplay === secondReplay ? "Same ID" : "Different ID"],
    numberRow("Timer pulses", ref.timer_count, current.timer_count),
    numberRow("Last arrival to loss", reference.metrics.loss_ms, selected.metrics.loss_ms, "ms", 1),
    numberRow("Time beyond timeout", reference.metrics.loss_ms - reference.timeout_ms,
      selected.metrics.loss_ms - selected.timeout_ms, "ms", 1),
  ];
  return {sameTranscript, rows};
}

export function createCaptureFiles(host, {loadFile}) {
  host.classList.add("fr-capture-files");
  host.setAttribute("aria-labelledby","fr-files-title");
  host.innerHTML = `<header class="fr-files-head">
    <div><h2 id="fr-files-title">Compare captures</h2><p id="fr-compare-status" role="status">Waiting for the reference recording.</p></div>
    <button id="fr-open-file" type="button">Open saved JSON</button>
    <input id="fr-file-input" type="file" accept=".json,application/json" aria-label="Saved pressure capture JSON" hidden>
  </header>
  <p id="fr-file-feedback" role="status" hidden></p>
  <div class="fr-compare-body" hidden>
    <table id="fr-capture-compare"><caption>Native receiver results compared with the bundled recording</caption>
      <thead><tr><th scope="col">Measurement</th><th scope="col">Reference</th><th scope="col">Selected</th><th scope="col">Change</th></tr></thead><tbody></tbody>
    </table>
    <p class="fr-compare-note"></p>
  </div>`;
  const input = host.querySelector("#fr-file-input");
  const open = host.querySelector("#fr-open-file");
  const feedback = host.querySelector("#fr-file-feedback");
  const status = host.querySelector("#fr-compare-status");
  const content = host.querySelector(".fr-compare-body");
  const tbody = host.querySelector("tbody");
  const note = host.querySelector(".fr-compare-note");
  let request = 0;

  function fileStatus(message, error = false) {
    feedback.textContent = message;
    feedback.dataset.error = String(error);
    feedback.hidden = !message;
  }
  open.addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    input.value = "";
    const version = ++request;
    fileStatus("Checking " + file.name + "…");
    try {
      const applied = await loadFile(file);
      if (version === request) fileStatus(applied ? "Opened " + file.name : "");
    } catch (error) {
      if (version === request) fileStatus(error instanceof Error ? error.message : "Could not open the saved capture.", true);
    }
  });

  return {
    setCase(selected, reference) {
      fileStatus("");
      content.hidden = !selected || !reference;
      if (content.hidden) {
        status.textContent = selected ? "Waiting for the reference recording." : "No capture selected.";
        tbody.replaceChildren();
        return;
      }
      const comparison = compareCaptures(selected, reference);
      status.textContent = comparison.sameTranscript
        ? "The selected capture matches the bundled transcript."
        : "Two different native transcripts. Changes are relative to the bundled recording.";
      status.dataset.same = String(comparison.sameTranscript);
      const fragment = document.createDocumentFragment();
      for (const cells of comparison.rows) {
        const row = document.createElement("tr");
        cells.forEach((value, index) => {
          const cell = document.createElement(index === 0 ? "th" : "td");
          if (index === 0) cell.scope = "row";
          cell.textContent = value;
          row.append(cell);
        });
        fragment.append(row);
      }
      tbody.replaceChildren(fragment);
      note.textContent = "Time beyond timeout subtracts the configured threshold from the measured interval between the last arrival and the loss decision.";
    }
  };
}
