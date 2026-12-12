// Evaluate the selected setting and its immediate sampled neighbors on each axis.
export function assessSweepBudget(grid,threshold,hold,limit){
  if(!Number.isInteger(limit) || limit<0 || limit>grid.sampleCount)
    throw Error("Choose a whole-number budget between 0 and "+grid.sampleCount+".");
  const row=grid.thresholds.indexOf(threshold),column=grid.holds.indexOf(hold);
  if(row<0 || column<0)throw Error("Choose a threshold and hold from the measured grid.");
  const thresholdMin=grid.thresholds[Math.max(0,row-1)],thresholdMax=grid.thresholds[Math.min(grid.thresholds.length-1,row+1)];
  const holdMin=grid.holds[Math.max(0,column-1)],holdMax=grid.holds[Math.min(grid.holds.length-1,column+1)];
  const cells=grid.cells.filter(cell=>cell.thresholdMmhg>=thresholdMin && cell.thresholdMmhg<=thresholdMax &&
    cell.holdMs>=holdMin && cell.holdMs<=holdMax);
  const worst=cells.reduce((a,b)=>a.unequal>=b.unequal?a:b);
  const failed=cells.filter(cell=>cell.unequal>limit).length;
  return {tested:cells.length,failed,worst,worstUnequal:worst.unequal,pass:failed===0,thresholdMin,thresholdMax,holdMin,holdMax};
}

export function createSweepBudget(host,{onSelect,onReview,initialLimit}){
  host.classList.add("rs-instrument");
  host.innerHTML=`<div class="rs-section-head"><h2>Neighborhood budget</h2>
    <label for="sw-limit">Max unequal samples <input type="number" id="sw-limit" min="0" max="2743" step="1" value="625"></label></div>
    <div class="rs-budget-line"><strong id="sw-verdict" role="status"></strong><span id="sw-budget-detail"></span>
    <div class="rs-budget-actions"><button type="button" id="sw-worst" disabled>Inspect worst setting ↗</button>
    <button type="button" id="sw-case" disabled>Review regression case ↗</button></div></div>
    <p id="sw-case-note" role="status"></p>`;
  const limit=host.querySelector("#sw-limit"),verdict=host.querySelector("#sw-verdict");
  const detail=host.querySelector("#sw-budget-detail"),jump=host.querySelector("#sw-worst");
  const review=host.querySelector("#sw-case"),note=host.querySelector("#sw-case-note");
  if(initialLimit!==null && initialLimit!==undefined)limit.value=initialLimit;
  let grid,cell,worst;
  function render(){
    if(!grid || !cell)return;
    review.disabled=true;note.textContent="";
    try{
      const r=assessSweepBudget(grid,cell.thresholdMmhg,cell.holdMs,limit.valueAsNumber);
      verdict.textContent=r.pass?"Pass · "+r.tested+"/"+r.tested+" within budget":"Fail · "+r.failed+"/"+r.tested+" over budget";
      host.dataset.state=r.pass?"pass":"fail";
      detail.textContent=r.thresholdMin+"–"+r.thresholdMax+" mmHg · "+r.holdMin+"–"+r.holdMax+" ms · peak "+r.worstUnequal+" unequal samples";
      worst=r.worst;jump.disabled=worst===cell;review.disabled=false;
      jump.title=worst.thresholdMmhg+" mmHg · "+worst.holdMs+" ms · "+worst.unequal+" unequal samples";
    }catch(error){
      host.dataset.state="invalid";verdict.textContent="";detail.textContent=error.message;worst=null;jump.disabled=true;
    }
  }
  jump.onclick=()=>{if(worst)onSelect(worst.thresholdMmhg,worst.holdMs);};
  review.onclick=()=>{
    if(review.disabled)return;
    try{onReview({thresholdMmhg:cell.thresholdMmhg,holdMs:cell.holdMs,limit:limit.valueAsNumber},worst);}
    catch(error){note.textContent="Could not transfer this sweep. "+error.message;}
  };
  limit.addEventListener("input",render);
  return {setCell(value,selected){grid=value;cell=selected;render();}};
}
