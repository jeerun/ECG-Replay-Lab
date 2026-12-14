// Adapt the local build reviewer to a GitHub runner. Paths stay in the
// workspace. Read only results and program bytes, never execute user code.
import {appendFile,lstat,mkdtemp,realpath} from "node:fs/promises";
import {isAbsolute,join,relative,resolve,sep} from "node:path";
import {reviewFiles} from "./review_files.mjs";
import {ReviewInputError,reviewReport,reviewMarkdown,reviewHTML} from "../web/delivery-review.js";
import {saveNew} from "./watchdog_io.mjs";

const env=process.env;
const invalid="Check the test receipts, CSVs and paths. Run tools/review_build.mjs locally for details.";
const unsafe=s=>/[\0-\x1f\x7f]/.test(s);
const output=async fields=>{
  const values=Object.entries(fields).map(([k,v])=>{
    if(unsafe(String(v)))throw Error(invalid);
    return k+"="+v+"\n";
  });
  await appendFile(env.GITHUB_OUTPUT,values.join(""));
};

// Untrusted paths, Node I/O diagnostics and receipt contents stay out of
// workflow commands. Only a short list of known reviewer messages is public.
function diagnostic(e){
  return e instanceof ReviewInputError&&/^[A-Za-z0-9 ._\-(),+/]{1,200}$/.test(e.message)?e.message:invalid;
}

async function check(){
  if(!env.GITHUB_WORKSPACE||!env.GITHUB_OUTPUT||!env.RUNNER_TEMP)throw Error(invalid);
  const root=await realpath(env.GITHUB_WORKSPACE);
  async function locate(name){
    if(!name||isAbsolute(name)||unsafe(name)||name.includes(":")||name.split(/[\\/]/).includes(".."))throw Error(invalid);
    const path=resolve(root,name),stat=await lstat(path);
    if(!stat.isFile())throw Error(invalid);
    const resolved=await realpath(path),rel=relative(root,resolved);
    if(!rel||isAbsolute(rel)||rel.split(sep)[0]==="..")throw Error(invalid);
    return resolved;
  }
  const result=await reviewFiles({ctest:env.ECG_CTEST,after:env.ECG_AFTER,receiver:env.ECG_RECEIVER,
    input:env.ECG_INPUT,program:env.ECG_PROGRAM,other:env.ECG_OTHER,requirement:env.ECG_REQUIRE},locate);
  const report=reviewReport(result),markdown=reviewMarkdown(result);
  const dir=await mkdtemp(join(env.RUNNER_TEMP,"ecg-build-"));
  await saveNew([[join(dir,"review.html"),reviewHTML(result)],[join(dir,"review.md"),markdown],
    [join(dir,"review.json"),JSON.stringify(report,null,2)+"\n"]]);
  if(env.GITHUB_STEP_SUMMARY)await appendFile(env.GITHUB_STEP_SUMMARY,markdown);
  const count=report.builds.filter(b=>b.program_verified).length,row=report.first_failure;
  await output({verdict:report.pass?"pass":"fail",gate:report.gate,line:row?.csv_line??"",programs_matched:count,reports:dir});
  console.log(report.packets+" arrivals checked. "+count+" program files matched. Gate: "+report.gate+".");
  if(!report.pass){
    const escaped=env.ECG_INPUT?.replaceAll("%","%25").replaceAll(":","%3A").replaceAll(",","%2C");
    const place=escaped?"file="+escaped+",line="+row.csv_line+",":"";
    console.log("::error "+place+"title=Display check::CSV line "+row.csv_line+", packet "+row.sequence+
      " expected "+(row.expected??"blank")+". See the build check summary.");
  }
  return report.pass?0:1;
}

try{process.exitCode=await check();}
catch(e){
  if(env.GITHUB_OUTPUT)await output({verdict:"invalid"}).catch(()=>{});
  console.log("::error title=Invalid build results::"+diagnostic(e));
  process.exitCode=2;
}
