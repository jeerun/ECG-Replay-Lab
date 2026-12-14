import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,readFileSync,rmSync,mkdirSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";

const read=name=>readFileSync(new URL("../"+name,import.meta.url),"utf8");
const script=fileURLToPath(new URL("../tools/delivery_action.mjs",import.meta.url));
const records=JSON.parse(read("evidence/qnx-delivery.json"));
const examples=name=>read("examples/packet-timing/"+name+".csv");

function action(t,env={},data=examples("safe")){
  const dir=mkdtempSync(join(tmpdir(),"Packet check "));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const workspace=join(dir,"workspace"),output=join(dir,"outputs"),summary=join(dir,"summary");
  mkdirSync(workspace);
  writeFileSync(join(dir,"outside.csv"),examples("safe"));
  writeFileSync(join(workspace,"my 20%,input.csv"),data);
  writeFileSync(join(workspace,"safe.txt"),records.safe);
  writeFileSync(join(workspace,"earlier build.csv"),examples("bug"));
  const result=spawnSync(process.execPath,[script],{
    cwd:workspace,timeout:20000,encoding:"utf8",windowsHide:true,
    env:{...process.env,RUNNER_TEMP:dir,GITHUB_WORKSPACE:workspace,GITHUB_OUTPUT:output,
      GITHUB_STEP_SUMMARY:summary,ECG_TRACE:"my 20%,input.csv",ECG_BUDGET:"100",ECG_CHECK:"display",
      ECG_NATIVE:"",ECG_BEFORE:"",ECG_KIT:"false",...env}
  });
  assert.equal(result.stderr,"");
  const fields=Object.fromEntries(readFileSync(output,"utf8").trimEnd().split("\n").map(line=>{
    const split=line.indexOf("=");return [line.slice(0,split),line.slice(split+1)];
  }));
  return {...result,...fields,summary:existsSync(summary)?readFileSync(summary,"utf8"):""};
}

test("action verifies a real QNX log from a different project folder",t=>{
  const r=action(t,{ECG_NATIVE:"safe.txt",ECG_KIT:"true"});
  assert.equal(r.status,0,r.stdout);assert.equal(r.verdict,"pass");assert.equal(r.line,"");
  assert.match(r.summary,/Native input and decisions matched/);
  assert.equal(JSON.parse(readFileSync(join(r.reports,"result.json"))).rejected,1);
  assert.match(readFileSync(join(r.reports,"junit.xml"),"utf8"),/failures="0"/);
  assert(existsSync(join(r.reports,"test.zip")));
});

test("action annotates the exact CSV line and keeps the trace out of the default report",t=>{
  const r=action(t,{},examples("bug"));
  assert.equal(r.status,1,r.stdout);assert.equal(r.verdict,"fail");assert.equal(r.line,"4");
  assert.match(r.stdout,/::error file=my 20%25%2Cinput.csv,line=4,/);
  assert.match(r.summary,/Displayed 71, expected 72/);
  assert(!existsSync(join(r.reports,"test.zip")));
  assert(!r.summary.includes("172000"));
  const out=action(t,{ECG_KIT:"true"},examples("bug"));
  assert.equal(out.status,1);
  assert(existsSync(join(out.reports,"repro.zip")));
});

test("action refuses unrelated receipts and malformed inputs without emitting user data",t=>{
  for(const [settings,data] of [[{ECG_NATIVE:"safe.txt"},examples("bug")],
    [{ECG_TRACE:"../outside.csv"}],[{ECG_CHECK:"delivery"}],[{ECG_BUDGET:"1;echo BAD"}],
    [{ECG_KIT:"bad"}],[{},"sequence,sent_us,received_us\n::error::SECRET\n"]]){
    const r=action(t,settings,data);
    assert.equal(r.status,2,r.stdout);
    assert.equal(r.verdict,"invalid");assert(!r.reports);
    assert(!r.stdout.includes("SECRET"));assert(!r.stdout.includes("BAD"));
  }
});

test("action checks a baseline without letting equal scores hide a new mismatch",t=>{
  const before={ECG_BEFORE:"earlier build.csv"};
  const fail=action(t,{...before,ECG_KIT:"true"},examples("regressed"));
  assert.equal(fail.status,1,fail.stdout);
  assert.equal(fail.verdict,"fail");assert.equal(fail.first_new_line,"5");assert.equal(fail.line,"5");
  assert.equal(fail.fixed,"1");assert.equal(fail.introduced,"1");
  assert.match(fail.summary,/1 fixed · 1 new · 0 still wrong/);
  assert.match(readFileSync(join(fail.reports,"changes.csv"),"utf8"),/5,73,73,72,73,new/);
  const pass=action(t,{...before,ECG_NATIVE:"safe.txt"});
  assert.equal(pass.status,0);assert.equal(pass.introduced,"0");assert.equal(pass.fixed,"1");
  assert.equal(pass.first_new_line,"");assert(!existsSync(join(pass.reports,"changes.csv")));
  const invalid=action(t,before,examples("safe").replace("39000","39001"));
  assert.equal(invalid.status,2);assert.match(invalid.stdout,/line 3 has a different received_us/);
  for(const options of [{ECG_BEFORE:"../outside.csv"},{...before,ECG_CHECK:"transport"}]){
    const r=action(t,options);
    assert.equal(r.status,2);assert(!r.reports);
  }
});
