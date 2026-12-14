// Keep links to the original studio tours, intro and anchored reports intact.
const query=new URLSearchParams(location.search);
const legacy=(query.has("tour")&&!["quick","play"].includes(query.get("tour")))||query.has("intro")||
  location.hash||["case","study","replay","panel"].some(k=>query.has(k))&&query.get("view")!=="simulation";
if(legacy)location.replace("/replay-studio"+location.search+location.hash);
else start();

async function start(){
  const button=document.getElementById("sm-start");
  const preflight=document.getElementById("sm-preflight");
  const queue=()=>{preflight.textContent="Opening guided tour…";};
  button.onclick=e=>{e.preventDefault();query.set("tour","quick");queue();};
  if(query.has("tour"))queue();
  const tasks=new Map();
  function read(name){
    if(!tasks.has(name)){
      const task=fetch("/"+name).then(response=>{
        if(!response.ok)throw Error("Recording unavailable.");
        return response.text();
      });
      task.catch(()=>{}); // Concurrent loads are checked together by the verifier.
      tasks.set(name,task);
    }
    return tasks.get(name);
  }
  const scan=document.getElementById("sm-scan");
  let stop,closed=false;
  const endPreview=()=>{closed=true;stop?.(true);scan.remove();};
  if(!matchMedia("(prefers-reduced-motion: reduce)").matches){
    import("./signal-scan.js").then(({startScan})=>{if(!closed)stop=startScan(scan);}).catch(()=>{});
  }
  try{
    // Start these independent requests together, before Three.js is parsed.
    const boot=import("./simulation-view.js");
    const model=import("./simulation-scene.js");model.catch(()=>{});
    const inputs=import("./organ-data.js");
    for(const name of ["qnx-circulation-live.json","qnx-ventilation.json","qnx-signal-links.json","sensor-guard.txt"])read(name);
    const {mountSimulation}=await boot;
    const data=(await inputs).decodeRecordings(read);
    await mountSimulation(data,query,{read,offline:false,model,scan,endPreview});
  }catch{
    endPreview();preflight.textContent="Simulation unavailable. Reload over HTTPS or localhost.";
    document.getElementById("sm-rescue").hidden=false;
  }
}
