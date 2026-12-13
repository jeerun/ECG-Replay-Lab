import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,writeFileSync,rmSync,existsSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {scanTimers,nameTimerFields,timerSarif,sourceLimit} from "../web/timer-check.js";

const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8").replaceAll("\r\n","\n");
const source=read("native/timer_layout.c"),probe=JSON.parse(read("evidence/qnx-timer-layout.json"));
const fixed=nameTimerFields(source,"linux");
const sha=text=>createHash("sha256").update(text).digest("hex");
test("the rewrite is exactly the named source compiled twice on QNX",()=>{
  assert.equal(fixed,source.replace("{{0, 0}, delay}","{.it_interval = {0, 0}, .it_value = delay}"));
  assert.deepEqual([source,fixed].map(sha),probe.runs.map(row=>row.source_sha256));
  for(const row of probe.runs)assert.equal(sha(row.stdout),row.stdout_sha256);
  assert.match(probe.runs[0].stdout,/TIMER1 QNX 16 32 0 16 0 2000000000 0 0\nEXIT 1\n$/);
  assert.match(probe.runs[1].stdout,/TIMER1 QNX 16 32 0 16 2000000000 0 0 [1-9]\d*\nEXIT 0\n$/);
  assert.deepEqual(scanTimers(fixed),{declarations:1,explicit:1,zero:0,issues:[]});
  assert.equal(scanTimers(read("native/qnx.c")).explicit,1);
  assert.equal(scanTimers(read("native/display_clock.c")).explicit,1);
});

test("comments, directive text, strings and compound literals retain positions and spelling",()=>{
  const prefix=['// struct itimerspec hidden = {{1},{0}};','#define FOO "struct itimerspec t = {broken}"',
    'char *x = "struct itimerspec v = {{0},{1}}";','/* multiline','struct itimerspec s = {x,y}; */'].join("\r\n");
  const stmt='x = (struct itimerspec){ /* a */ {0,0},\r\n  {1,0}, };';
  const text=prefix+"\r\n"+stmt;
  const {issues:[finding],declarations}=scanTimers(text);
  assert.equal(declarations,1);
  assert.equal(finding.line,6);
  assert.equal(finding.column,stmt.indexOf("{")+1);
  assert.equal(nameTimerFields(text,"qnx"),text.replace("{0,0}",".it_value = {0,0}").replace("{1,0}",".it_interval = {1,0}"));
  assert.equal(scanTimers("struct itimerspec a = {0};struct itimerspec b={{0,0}, {0L, 0U}};").zero,2);
});

test("review mixed, scalar and unknown arguments without attempting an edit",()=>{
  for(const init of ["{.it_value={1}, {2}}","{1,2,3,4}","{t,other}","{{0},make_delay(1,2)}","{{0},(a,b)}","{.other=t}"]){
    const src="struct itimerspec x = "+init+";";
    assert.equal(scanTimers(src).issues[0].fixable,false,init);
    assert.throws(()=>nameTimerFields(src,"linux"),/Manual review/);
  }
  assert.throws(()=>nameTimerFields(fixed,"linux"));
  assert.throws(()=>nameTimerFields(source,"auto"));
  assert.throws(()=>nameTimerFields(source,"__proto__"));
  for(const input of ["struct itimerspec x = {{0},{1}","struct itimerspec x = {{0},(1}};","a\0",
    "struct itimerspec x={\n#ifdef A\n{0},{1}\n#endif\n};","a\\\nb","/*","'a",'"a',"x".repeat(sourceLimit+1)])
    assert.throws(()=>scanTimers(input));
});

test("report exact review ranges and preserve two declarations",()=>{
  const text="struct itimerspec a={{0},{1}};\nstruct itimerspec b={{2},{1}};";
  const scan=scanTimers(text);
  assert.equal(scan.declarations,2);
  assert.equal(scanTimers(nameTimerFields(text,"linux")).explicit,2);
  const sarif=JSON.parse(timerSarif(scan,"port.c"));
  assert.equal(sarif.runs[0].results.length,2);
  for(const [i,r] of sarif.runs[0].results.entries()){
    assert.equal(r.ruleId,"ECG201");
    const {startLine,startColumn,endColumn}=r.locations[0].physicalLocation.region;
    assert.equal(startLine,i+1);
    assert.equal(text.split("\n")[i].slice(startColumn-1,endColumn-1),i?"{{2},{1}}":"{{0},{1}}");
  }
});

test("CLI never compiles an input and writes only to explicit new files",t=>{
  const dir=mkdtempSync(join(tmpdir(),"ecg timer "));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const run=(...args)=>spawnSync(process.execPath,[resolve("tools/check_timer.mjs"),...args],{cwd:dir,encoding:"utf8"});
  const file=join(dir,"old timer.c");
  writeFileSync(file,source.replaceAll("\n","\r\n"));
  const options=["--file",file,"--from","linux","--fixed","fixed.c","--sarif","issues.sarif","--diagnostics"];
  const result=run(...options);
  assert.equal(result.status,1,result.stderr);
  assert.ok(result.stderr.includes(file+":30:35: error: "));
  assert.equal(readFileSync(join(dir,"fixed.c"),"utf8"),fixed.replaceAll("\n","\r\n"));
  assert.equal(run("--file","fixed.c").status,0);
  assert.equal(run(...options).status,2);
  assert.equal(run("--file",file,"--from","linux","--fixed","new.c","--sarif","issues.sarif").status,2);
  assert.ok(!existsSync(join(dir,"new.c")));
  assert.equal(run("--file",file,"--fixed",file,"--from","linux").status,2);
  assert.equal(run("--file",file,"--fixed","new.c").status,2);
  assert.equal(run("--file",file,"--file",file).status,2);
  writeFileSync(join(dir,"invalid.c"),Buffer.from([255,255]));
  assert.equal(run("--file","invalid.c").status,2);
  assert.equal(readFileSync(file,"utf8"),source.replaceAll("\n","\r\n"));
});
