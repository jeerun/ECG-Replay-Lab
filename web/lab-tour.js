// The guide points to live controls. Each step also has a keyboard path.
// It stores nothing on disk. Closing or leaving cancels pending work.
export const compass = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.3"/><path d="m16.6 7.4-3 6.2-6.2 3 3-6.2z"/></svg>';
const arrow = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15m-6-6 6 6-6 6"/></svg>';
const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
const resolve=x=>typeof x==="string"?document.querySelector(x):x;
const read=x=>typeof x==="function"?x():x;

// A small target can share the screen with the card even in landscape mode.
// Fit above or below it on phones and use the nearest free column on a desktop.
export function cardPosition(box,w,h,width,height){
  const {left,top,right,bottom}=box;
  const pad=10,gap=17,cx=(left+right)/2,cy=(top+bottom)/2;
  const x=clamp(cx-w/2,pad,width-w-pad),y=clamp(cy-h/2,pad,height-h-pad);
  const sides=[
    ["right",right+gap,y,width-right-gap-w-pad],
    ["left",left-w-gap,y,left-gap-w-pad],
    ["bottom",x,bottom+gap,height-bottom-gap-h-pad],
    ["top",x,top-gap-h,top-gap-h-pad]
  ];
  const [side,leftAt,topAt]=sides.find(s=>s[3]>=0) || sides.sort((a,b)=>b[3]-a[3])[0];
  const px=clamp(leftAt,pad,width-w-pad),py=clamp(topAt,pad,height-h-pad);
  const horizontal=side==="left"||side==="right";
  return {side,x:Math.round(px),y:Math.round(py),
    tip:Math.round(horizontal?clamp(cy-py,18,h-18):clamp(cx-px,18,w-18))};
}

export function setTourButton(button,label){
  button.type="button";
  button.classList.add("lab-tour-start");
  button.innerHTML=compass+"<span></span>";
  button.lastElementChild.textContent=label;
  button.hidden=false;
}

export function tourLink(key){
  const offline=document.documentElement.hasAttribute("data-offline-start");
  const q=key==="race"?"view=sensors&replay=watchdog&panel=race&tour=race":"tour=organs";
  return offline?"#"+q:"/organ-lab?"+q;
}

let current;
export function startTour({subject,steps,launcher,host=document.body,prepare,restore,more}){
  current?.();
  const modal=host!==document.body;
  const scroller=modal?host:document.scrollingElement;
  const saved=[scroller.scrollLeft,scroller.scrollTop];
  const ctrl=new AbortController();
  const on=(node,type,fn,capture=false)=>node.addEventListener(type,fn,{capture,signal:ctrl.signal});
  const wrap=document.createElement("div");
  wrap.id="lab-guide";
  wrap.innerHTML=`<div class="lg-halo" aria-hidden="true"></div><div class="lg-pin" aria-hidden="true" hidden></div>
   <section class="lg-card" role="dialog" aria-labelledby="tour-title" aria-describedby="tour-note">
    <div class="lg-top">${compass}<span class="lg-subject"></span><span id="tour-count"></span>
      <button type="button" id="tour-close" title="End tour (Esc)" aria-label="End tour">Exit <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg></button>
    </div>
    <div class="lg-track" aria-hidden="true"></div>
    <div class="lg-copy" aria-live="polite" aria-atomic="true">
      <h2 id="tour-title"></h2><p id="tour-note"></p>
    </div>
    <div class="lg-buttons">
      <button type="button" id="tour-back">${arrow} Back</button>
      <a id="tour-more" hidden></a>
      <button type="button" id="tour-next"><span></span>${arrow}</button>
    </div>
   </section>`;
  const el=selector=>wrap.querySelector(selector);
  const halo=el(".lg-halo"),pin=el(".lg-pin"),card=el(".lg-card"),next=el("#tour-next"),back=el("#tour-back");
  const exit=el("#tour-close"),link=el("#tour-more");
  el(".lg-subject").textContent=subject;
  const ticks=steps.map(()=>el(".lg-track").appendChild(document.createElement("i")));
  host.append(wrap);
  let index=-1,step,target,interactive,queued=0,layout=0,closed=false,jumping=false;
  let detach=()=>{};
  const size=new ResizeObserver(schedule);
  size.observe(card);
  function highlight(placed=false){
    const box=target.getBoundingClientRect();
    if(!step.context)return box;
    // Preserve the anatomy or plot when it fits. On a short screen try a
    // tighter context before falling back to just the actionable control.
    for(const selector of [].concat(step.context)){
      const area=resolve(selector)?.getBoundingClientRect();
      if(!area?.height)continue;
      const zone={left:Math.min(area.left,box.left),right:Math.max(area.right,box.right),
        top:Math.min(area.top,box.top),bottom:Math.max(area.bottom,box.bottom)};
      const column=Math.max(zone.left,document.documentElement.clientWidth-zone.right);
      if(column>=card.offsetWidth+30)return zone;
      const free=window.innerHeight-(zone.bottom-zone.top);
      if(free<card.offsetHeight+56)continue;
      // Scrolling can stop at the page boundary or at a dialog header.
      // Recheck the usable row after scrolling and on every resize.
      if(placed&&Math.max(zone.top,window.innerHeight-zone.bottom)<card.offsetHeight+30)continue;
      return zone;
    }
    return box;
  }
  function place(){
    if(closed||!target)return;
    const box=highlight(true),button=target.getBoundingClientRect();
    const width=document.documentElement.clientWidth,height=window.innerHeight;
    const sticky=modal?host.querySelector(".wt-header")?.getBoundingClientRect().bottom||0:0;
    const top=Math.max(6,sticky);
    pin.hidden=!step.context||button.bottom<=top||button.top<top-2||button.bottom>height;
    wrap.dataset.context=String(!pin.hidden);
    if(!pin.hidden)Object.assign(pin.style,{left:button.left-3+"px",top:button.top-3+"px",
      width:button.width+6+"px",height:button.height+6+"px"});
    const anchor={
      left:clamp(box.left,6,width-6),right:clamp(box.right,6,width-6),
      top:clamp(box.top,top,height-6),bottom:clamp(box.bottom,top,height-6)
    };
    const visible=anchor.right>anchor.left&&anchor.bottom>anchor.top;
    halo.hidden=!visible;
    if(!visible){
      anchor.top=anchor.bottom=box.bottom<top?top:height-6;
      anchor.left=anchor.right=width/2;
    }
    Object.assign(halo.style,{left:anchor.left-4+"px",top:anchor.top-4+"px",
      width:anchor.right-anchor.left+8+"px",height:anchor.bottom-anchor.top+8+"px"});
    const p=cardPosition(anchor,card.offsetWidth,card.offsetHeight,width,height);
    card.dataset.side=p.side;
    card.style.setProperty("--tip",p.tip+"px");
    card.style.left=p.x+"px";card.style.top=p.y+"px";
    wrap.dataset.visible=String(visible);
  }
  function schedule(){
    if(!layout&&!closed)layout=requestAnimationFrame(()=>{layout=0;place();});
  }
  function stop(reason="cancel"){
    if(closed)return;
    closed=true;current=null;
    ctrl.abort();size.disconnect();detach();
    cancelAnimationFrame(layout);cancelAnimationFrame(queued);
    wrap.remove();
    if(reason==="dispose")return;
    restore?.(reason);
    if(reason==="leave")return;
    if(launcher?.isConnected)launcher.focus({preventScroll:true});
    scroller.scrollTo({left:saved[0],top:saved[1],behavior:"instant"});
  }
  function move(delta){
    if(jumping||closed)return;
    jumping=true;
    queued=requestAnimationFrame(()=>{
      jumping=false;
      if(index+delta===steps.length)stop("complete");
      else show(Math.max(0,index+delta));
    });
  }
  function proceed(){
    if(jumping||closed)return;
    if(step.press&&target.isConnected&&!target.disabled)target.click();
    else move(1);
  }
  function show(n){
    if(closed)return;
    detach();
    index=n;step=steps[n];
    prepare?.(n);
    step.enter?.();
    target=resolve(read(step.target));
    if(!target?.isConnected||!target.getClientRects().length){stop();return;}
    const last=n===steps.length-1;
    back.disabled=n===0;
    link.hidden=!last||!more||location.href.startsWith("about:srcdoc");
    if(!link.hidden){link.textContent=more.label+" ↗";link.href=more.href;}
    el("#tour-count").textContent=(n+1)+" / "+steps.length;
    el("#tour-title").textContent=read(step.title);
    el("#tour-note").textContent=read(step.note);
    const action=step.press&&!target.disabled;
    interactive=action?target:target.querySelector('input[type="range"]:enabled');
    el("#tour-next span").textContent=last?"Finish":action?"Show me":"Next";
    next.setAttribute("aria-label",action?"Show me · "+(target.getAttribute("aria-label")||target.textContent.trim()):next.textContent);
    ticks.forEach((t,k)=>t.dataset.status=k<n?"done":k===n?"here":"");
    const described=target.getAttribute("aria-describedby");
    if(action)target.setAttribute("aria-describedby",((described||"")+" tour-note").trim());
    function advance(event){
      if(step.blockLink)event.preventDefault();
      move(1);
    }
    if(action)target.addEventListener("click",advance,true);
    size.observe(target);
    detach=()=>{
      size.unobserve(target);
      target.removeEventListener("click",advance,true);
      if(action){
        if(described===null)target.removeAttribute("aria-describedby");
        else target.setAttribute("aria-describedby",described);
      }
    };
    wrap.dataset.step=n+1;
    wrap.dataset.action=String(Boolean(action));
    card.scrollTop=0;
    const top=modal?host.querySelector(".wt-header").getBoundingClientRect().bottom:0;
    const bottom=modal?host.getBoundingClientRect().bottom:window.innerHeight;
    const r=highlight();
    const column=Math.max(r.left,innerWidth-r.right)>card.offsetWidth+30;
    const space=card.offsetHeight+30;
    let delta=0;
    if(r.top<top+9||r.bottom>bottom-9)delta=(r.top+r.bottom-top-bottom)/2;
    if(!column&&r.top-delta<space&&innerHeight-r.bottom+delta<space){
      delta=r.top+r.bottom<top+bottom?r.top-top-12:r.bottom-bottom+12;
    }
    if(delta)scroller.scrollBy({top:delta,behavior:"instant"});
    place();schedule();
    next.focus({preventScroll:true});
  }
  function contain(e){
    if(!e.isTrusted||wrap.contains(e.target)||interactive?.contains(e.target))return;
    if(target?.contains(e.target)){
      // A highlighted link may describe a feature without needing to open it.
      // Keep read-only steps from triggering navigation or a second dialog.
      if(!e.target.closest("a,button"))return;
      if(e.type==="click")move(1);
    }else if(e.type==="click")stop();
    e.preventDefault();e.stopImmediatePropagation();
  }
  function key(e){
    if(e.isComposing||e.metaKey||e.ctrlKey||e.altKey)return;
    if(e.target===interactive&&interactive?.type==="range"&&e.key.startsWith("Arrow")){
      e.stopImmediatePropagation();
      return;
    }
    if(e.key==="Escape"){stop();}
    else if(e.key==="ArrowRight"){proceed();}
    else if(e.key==="ArrowLeft"){if(index>0)move(-1);}
    else if(e.key==="Tab"){
      const items=[interactive,exit,back,link,next].filter(b=>b&&!b.disabled&&!b.hidden&&b.tabIndex>=0);
      const at=items.indexOf(document.activeElement);
      items[(at+(e.shiftKey?-1:1)+items.length)%items.length].focus({preventScroll:true});
    }else{
      if(e.key===" "||e.key==="Enter")e.stopImmediatePropagation();
      return;
    }
    e.preventDefault();e.stopImmediatePropagation();
  }
  on(document,"keydown",key,true);
  on(document,"click",contain,true);
  on(document,"pointerdown",contain,true);
  on(document,"scroll",schedule,true);
  on(window,"resize",schedule);
  on(window,"pagehide",event=>stop(event.persisted?"leave":"dispose"));
  on(exit,"click",()=>stop());
  on(back,"click",()=>move(-1));
  on(next,"click",proceed);
  on(link,"click",()=>stop("leave"));
  current=()=>stop("dispose");
  show(0);
  return {dispose:()=>stop("dispose"),close:()=>stop(),active:()=>!closed};
}
