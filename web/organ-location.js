// The graph paints every sample. Only the latest replay position belongs in
// the address bar. History writes are rate limited, including in file:// tabs.
export function replayLocation(offline,view=window){
  const {location,history}=view;
  // The interactive player owns navigation in srcdoc. A child fragment
  // would resolve against the player file and can replace the parent scene.
  if(offline&&location.href.startsWith("about:srcdoc"))return ()=>{};

  // Keep ordinary clicks synchronous. Give long scrubs a bounded write rate
  // even when a keyboard or a pointer generates hundreds of input events.
  const burst=32,interval=500;
  let tokens=burst,updated=view.performance.now(),timer=null,pending=null;
  let ownHash=location.hash,blockedUntil=0,attempt=0,scrub=null;
  function cancel(){
    if(timer!==null)view.clearTimeout(timer);
    if(scrub!==null)view.clearTimeout(scrub);
    timer=scrub=pending=null;
  }
  function flush(){
    timer=null;
    if(scrub!==null)return;
    // A dialog close or a queued write must not undo a user navigation.
    if(offline&&ownHash!==location.hash){cancel();return;}
    if(pending===null||pending===(offline?location.hash:location.href)){pending=null;return;}
    const now=view.performance.now();
    tokens=Math.min(burst,tokens+(now-updated)/interval);
    updated=now;
    const wait=Math.max(blockedUntil-now,(1-tokens)*interval);
    if(wait>0){
      timer=view.setTimeout(flush,Math.ceil(wait));
      return;
    }
    tokens--;
    try{
      history.replaceState(null,"",pending);
      ownHash=location.hash;
      pending=null;attempt=0;
    }catch(error){
      if(error.name!=="SecurityError")throw error;
      // Another frame can share the same history quota. Do not turn a
      // failed URL update into a failed recording or a broken replay.
      if(attempt>=4){pending=null;attempt=0;return;}
      const delay=[250,1000,3000,6500][attempt++];
      blockedUntil=now+delay;
      timer=view.setTimeout(flush,delay);
    }
  }
  // Reserve the burst for discrete actions. A drag only needs to publish
  // the final sample. The quiet period also covers keyboard repeat and
  // gestures ending outside the window.
  function release(){
    if(scrub===null)return;
    view.clearTimeout(scrub);
    scrub=null;
    if(timer===null)flush();
  }
  view.addEventListener("input",event=>{
    if(event.target?.type!=="range")return;
    if(scrub!==null)view.clearTimeout(scrub);
    scrub=view.setTimeout(release,120);
  },true);
  for(const key of ["pointerup","pointercancel","keyup","click"])view.addEventListener(key,release,true);
  view.addEventListener("pagehide",cancel);
  return url=>{
    pending=offline?"#"+(url.searchParams.toString()||"local"):url.href;
    if(timer===null)flush();
  };
}
