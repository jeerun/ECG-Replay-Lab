// GitHub adapter for the same CLI used locally. No network access or token.
import {mkdtemp,realpath,lstat,readFile,appendFile} from "node:fs/promises";
import {join,relative,resolve,sep,isAbsolute} from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {budgetUS,csvHeader,maxFile} from "../web/delivery-data.js";

const env=process.env;
const esc=s=>s.replaceAll("%","%25").replaceAll("\r","%0D").replaceAll("\n","%0A");
const attr=s=>esc(s).replaceAll(":","%3A").replaceAll(",","%2C");
const cli=fileURLToPath(new URL("./check_delivery.mjs",import.meta.url));

async function file(root,name){
  if(!name||isAbsolute(name)||/[\0-\x1f\x7f]/.test(name))throw Error("Use a relative path in the workspace.");
  const path=await realpath(resolve(root,name)).catch(()=>null);
  if(!path)throw Error("Could not open the input file.");
  const rel=relative(root,path);
  if(!rel||isAbsolute(rel)||rel.split(sep)[0]==="..")throw Error("Input must stay inside the workspace.");
  const stat=await lstat(path);
  if(!stat.isFile()||stat.size>maxFile)throw Error("Use a regular file up to 3 MiB.");
  return {path,rel:rel.split(sep).join("/")};
}

async function output(key,value){
  if(/[\r\n]/.test(value))throw Error("Unexpected line break in output.");
  await appendFile(env.GITHUB_OUTPUT,key+"="+value+"\n");
}

async function check(){
  if(!env.GITHUB_WORKSPACE||!env.GITHUB_OUTPUT||!env.RUNNER_TEMP)throw Error("Run this adapter as a GitHub Action.");
  if(!["display","transport"].includes(env.ECG_CHECK))throw Error("Choose a display or transport check.");
  if(!["true","false"].includes(env.ECG_KIT))throw Error("Set kit to true or false.");
  budgetUS(env.ECG_BUDGET);
  const root=await realpath(env.GITHUB_WORKSPACE);
  const trace=await file(root,env.ECG_TRACE);
  const before=env.ECG_BEFORE?await file(root,env.ECG_BEFORE):null;
  if(before&&env.ECG_CHECK!=="display")throw Error("Comparisons require the display check.");
  const native=env.ECG_NATIVE?await file(root,env.ECG_NATIVE):null;
  const dir=await mkdtemp(join(env.RUNNER_TEMP,"ecg-delivery-"));
  const report=join(dir,"result.json");
  const input=await readFile(trace.path);
  if(input.length>maxFile||!input.subarray(0,csvHeader.length).equals(Buffer.from(csvHeader)))
    throw Error("Use a packet CSV with the expected header.");
  const args=[cli,"--input","-","--check",env.ECG_CHECK,"--budget-ms",env.ECG_BUDGET,
    "--json",report,"--junit",join(dir,"junit.xml")];
  if(before){
    args.push("--before",before.path);
    if(env.ECG_KIT==="true")args.push("--changes",join(dir,"changes.csv"));
  }
  if(native)args.push("--result",native.path);
  if(env.ECG_KIT==="true")args.push("--kit",join(dir,"test.zip"),"--repro",join(dir,"repro.zip"));
  const result=spawnSync(process.execPath,args,{input,timeout:45000,encoding:"utf8",windowsHide:true});
  if(result.status!==0&&result.status!==1){
    // Only fixed CLI input diagnostics are safe to echo. Do not include paths or file contents.
    const detail=result.stderr?.trim()||"";
    if(/^(Line \d+ |CSV line \d+ |Different lengths|Both builds |Use |The native log |Recorded decision |Display checks |Delivery summary )/.test(detail)&&
       /^[A-Za-z0-9 ,._-]{1,220}$/.test(detail))throw Error(detail);
    throw Error("Invalid packet data or native receipt. Run tools/check_delivery.mjs locally for details.");
  }
  const run=JSON.parse(await readFile(report,"utf8"));
  if(Number(!run.pass)!==result.status)throw Error("Inconsistent delivery report.");
  const verdict=run.pass?"pass":"fail";
  await output("reports",dir);await output("line",String(run.first?.csv_line??""));await output("verdict",verdict);
  const counts=run.packets+" packets, "+run.rejected+" held"+
    (run.display_mismatches===null?"":", "+run.display_mismatches+" display mismatches")+
    ". P95 "+run.p95_us+" µs. Limit "+run.budget_us+" µs.";
  const summary=["### ECG Replay Lab · "+run.check+" "+verdict.toUpperCase(),"",counts];
  if(native)summary.push("Native input and decisions matched the CSV and the host check.");
  if(before){
    const c=run.comparison,n=c.first_new;
    await output("introduced",String(c.new_mismatches));await output("fixed",String(c.fixed));
    await output("first_new_line",String(n?.csv_line??""));
    summary.push("","**Same arrivals** · "+c.before_mismatches+" → "+c.after_mismatches+" mismatches · "+
      c.fixed+" fixed · "+c.new_mismatches+" new · "+c.remaining+" still wrong.");
    if(n){
      const detail="First new mismatch at CSV line "+n.csv_line+". Before "+(n.before??"blank")+
        ", after "+(n.after??"blank")+", expected "+(n.expected??"blank")+".";
      summary.push("",detail);
      if(n.csv_line!==run.first?.csv_line)
        console.log("::error file="+attr(trace.rel)+",line="+n.csv_line+",title=New display mismatch::"+esc(detail));
    }
  }
  if(!run.pass){
    const f=run.first;
    const message="Packet #"+f.sequence+" at CSV line "+f.csv_line+" arrived at age "+f.age_us+" µs. "+
      (run.check==="display"?"Displayed "+(f.displayed_sequence??"blank")+", expected "+(f.expected_sequence??"blank")+".":"The guard held this arrival.");
    console.log("::error file="+attr(trace.rel)+",line="+f.csv_line+",title=Packet check failed::"+esc(message));
    summary.push("",message);
    if(env.ECG_KIT==="true")summary.push("Open repro.zip for the reduced input and an in-process C regression test.");
  }
  console.log(counts);
  if(env.GITHUB_STEP_SUMMARY)await appendFile(env.GITHUB_STEP_SUMMARY,summary.join("\n")+"\n");
  return result.status;
}
try{process.exitCode=await check();}
catch(e){
  if(env.GITHUB_OUTPUT)await output("verdict","invalid").catch(()=>{});
  // Do not interpolate arbitrary OS errors or user input into workflow commands.
  const message=e.constructor===Error&&!e.code?e.message:"Could not read the workspace or write reports.";
  console.log("::error title=Invalid packet check::"+esc(message));
  process.exitCode=2;
}
