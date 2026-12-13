import {setTourButton,startTour,tourLink} from "./lab-tour.js";

function button(id,after){
  const entry=document.createElement("button");
  entry.id=id;
  setTourButton(entry,"Tour");
  entry.title="Take a tour";
  entry.setAttribute("aria-label","Take a tour");
  after.after(entry);
  return entry;
}

export function anatomyTour({query,begin,prepare,restore}){
  const launcher=button("organ-tour",document.querySelector(".lab-top h1"));
  const steps=[
    {target:'[data-name="heart"] .settings button',context:['[data-name="heart"] .stage','[data-name="heart"] .plot'],press:true,
      title:"Stop at the valve opening",
      note:"Select Valve event to move the heart trace to the first recorded sample after the aortic valve opens."},
    {target:'[data-name="lungs"] .jump',context:['[data-name="lungs"] .stage','[data-name="lungs"] .measures'],press:true,
      title:"Compare the two lungs",
      note:"Select Largest gap to compare the two sides at the same instant. The lung trace has its own clock."},
    {target:'[data-name="brain"] .layers button:last-child',context:'[data-name="brain"] .stage',press:true,
      title:"Look inside the brain",
      note:"Choose Section to cut through the atlas. The heart and brain share a sample clock, so their time markers move together."},
    {target:'[data-name="brain"] .section-tools',context:'[data-name="brain"] .stage',
      title:"Move the slice",
      note:"Drag Plane to explore different depths. The slice changes the view only. Next, test whether the display uses the correct sample."},
    {target:"#inject",press:true,
      title:"Replay a stale heart sample",
      note:"Select Inject stale frame. The display will reuse the previous heart value for one update. Watch the timestamps."},
    {target:"#inject",context:"#comparison",press:true,
      title:"Check the timestamp",
      note:()=>document.getElementById("verdict").textContent+". "+
        document.getElementById("test-note").textContent.split(". ").slice(1).join(". ")+" Select Restore & retest."},
    {target:"#verdict",context:"#comparison",
      title:"Verify the repair",
      note:"The shown and expected samples match again. Open QNX evidence after the tour to find the values in each worker record."}
  ];
  launcher.onclick=()=>{
    begin();
    startTour({subject:"Organ replay",steps,launcher,prepare,restore,
      more:{href:tourLink("race"),label:"Try Debug C"}});
  };
  if(query.get("tour")==="organs"&&!document.querySelector("dialog[open]"))launcher.click();
}

export function pulseTour({after,start,stage,restore,query}){
  const launcher=button("race-help",after);
  const host=document.getElementById("wt-tool");
  let walk;
  const steps=[
    {target:"#race-inside",context:"#race-scene",press:true,
      title:"Read the wrist display",
      note:"00280 is a packet ID. Select Inside to see the anatomical model beneath this virtual display. The labels 41 and 42 identify two different requests."},
    {target:"#race-debug",context:"#race-strip",press:true,
      title:"Catch the wrong alert",
      note:"This simulated wrist display requested packet 280 twice. Select Debug C to see why the old pulse warns on the new request."},
    {target:"#pd-break",context:"#pd-source",press:true,
      title:"Break at line 33",
      note:"Pulse 41 reaches the check while ticket 42 is active. Select Breakpoint to stop each time the replay visits this C decision."},
    {target:"#pd-back",context:"#pd-watch",press:true,
      title:"Rewind one event",
      note:"Choose Step back to see when the second request opened. The observer was still holding pulse 41."},
    {target:"#pd-run",context:"#pd-watch",press:true,
      title:"Follow the retry",
      note:"The handler opened ticket 42 for the same packet. Select Run to return to the breakpoint."},
    {target:"#race-fix",context:"#pd-watch",press:true,
      title:"Check the pulse ticket",
      note:"The C code only checks pending. Apply fix also requires pulse == active. That rejects a pulse from a closed request."},
    {target:"#pd-run",context:"#pd-watch",press:true,
      title:"Keep the real warning",
      note:"Pulse 41 is now ignored. Select Run to stop at the check for 42. This time warn and expected should both be true."},
    {target:"#race-debug",context:"#pd-watch",press:true,
      title:"Check every event order",
      note:"The warning for ticket 42 survived. Choose Timeline to check the same fix against all 22 orders in this test."},
    {target:"#race-proof",context:".race-stats",press:true,
      title:"Read the test result",
      note:"All 22 orders pass. The fix removed nine extra alerts and kept all nine required alerts. Open Evidence to inspect the QNX output."},
    {target:"#race-lines .race-highlight",
      title:"Verify the alert on QNX",
      note:"The final two bits are expected and observed. Both are 1 for ticket 42. Finish returns to Debug C, where VS Code kit exports the replay."}
  ];
  launcher.onclick=()=>{
    if(walk?.active()||!start())return;
    walk=startTour({subject:"Pulse race",steps,launcher,host,prepare:stage,restore});
  };
  if(query.get("tour")==="race"&&!query.has("demo"))launcher.click();
  return {
    dispose(){walk?.dispose();launcher.remove();},
    hide(hidden){launcher.hidden=hidden;},
    active(){return walk?.active();}
  };
}
