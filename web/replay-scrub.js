// Keep the browser's range control in charge of seeking and keyboard input.
// The visual timeline uses the same evenly spaced sample grid as the range.
export function mountReplayScrub(section, model) {
  const range = section.querySelector("#theatre-range");
  const {points} = model;
  if (!range || !points.length || range.closest(".replay-scrub-plot")) return;

  const scrub = document.createElement("div");
  scrub.className = "replay-scrub";
  scrub.innerHTML = `
    <div id="scrub-legend">
      <span>Airway gap (U)</span>
      <span class="scrub-previous">Previous <b></b></span>
      <span class="scrub-new">New <b></b></span>
      <span class="scrub-failed">Failed check</span>
    </div>
    <div class="replay-scrub-plot">
      <div class="scrub-field" aria-hidden="true">
        <svg viewBox="0 0 1000 44" preserveAspectRatio="none">
          <g class="scrub-failures"></g>
          <path class="scrub-grid" d="M0,20 H1000"></path>
          <g class="scrub-ticks"></g>
          <polyline class="scrub-previous"></polyline>
          <polyline class="scrub-new"></polyline>
        </svg>
        <div class="scrub-cursor"><i class="scrub-previous"></i><i class="scrub-new"></i></div>
      </div>
    </div>`;
  range.before(scrub);
  scrub.querySelector(".replay-scrub-plot").append(range);
  range.setAttribute("aria-describedby","scrub-legend");

  const width = 1000;
  const spacing = points.length > 1 ? width / (points.length - 1) : width;
  const x = index => points.length === 1 ? width / 2 : index * spacing;
  const ceiling = Math.max(1,...points.map(p => Math.max(p.previous,p.new)));
  const y = ticks => 35 - 30 * ticks / ceiling;
  const ticks = scrub.querySelector(".scrub-ticks");
  const bands = scrub.querySelector(".scrub-failures");
  const svg = "http://www.w3.org/2000/svg";

  for (const [index, point] of points.entries()) {
    const failed = !point.budgetPass || !point.relativePass;
    const mark = document.createElementNS(svg,"line");
    mark.setAttribute("x1",x(index));
    mark.setAttribute("x2",x(index));
    mark.setAttribute("y1",failed ? 38 : 41);
    mark.setAttribute("y2",44);
    mark.setAttribute("class",failed ? "scrub-failed" : "scrub-pass");
    ticks.append(mark);
    if (failed) {
      // Shade the interval for which the native slider rounds to this sample.
      const rect = document.createElementNS(svg,"rect");
      rect.setAttribute("x",x(index) - spacing / 2);
      rect.setAttribute("width",spacing);
      rect.setAttribute("height",44);
      bands.append(rect);
    }
  }
  if (!bands.childElementCount) scrub.querySelector("#scrub-legend .scrub-failed").hidden = true;

  const series = ["previous","new"].map(field => {
    const selector = ".scrub-" + field;
    const line = scrub.querySelector("polyline" + selector);
    line.setAttribute("points",points.map((point,i) => `${x(i)},${y(point[field])}`).join(" "));
    return {
      field,
      value:scrub.querySelector("#scrub-legend " + selector + " b"),
      dot:scrub.querySelector(".scrub-cursor " + selector)
    };
  });
  const cursor = scrub.querySelector(".scrub-cursor");
  function place(ms) {
    const index = points.findIndex(point => point.ms === ms);
    if (index < 0) return;
    cursor.style.left = (100 * x(index) / width) + "%";
    for (const {field,value,dot} of series) {
      const amount = points[index][field];
      value.textContent = (amount / 100000000).toFixed(8);
      dot.style.top = (100 * y(amount) / 44) + "%";
    }
  }
  document.addEventListener("replay:cursor",event => place(event.detail?.ms));
  place(range.valueAsNumber);
}
