// Build only from the repository's two hash-checked QNX recordings.
import {lstat,readFile} from "node:fs/promises";
import {decodeRecordings} from "../web/organ-data.js";
import {audit,sensorTables,sensorCode,sensorHeader,packetText,omitSequence} from "../web/organ-sensor-data.js";
import {readUnit,maxUnitBytes,unitFixture,unitFixtures} from "../web/organ-sensor-policy.js";
import {wristFixtures} from "../web/organ-wrist-data.js";
import {digest} from "./probe_files.mjs";

const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");
const tables=sensorTables(await decodeRecordings(read,digest));
const opt=process.argv[2];
if((opt==="--unit"||opt==="--control-unit")&&process.argv.length===4){
  const path=process.argv[3],info=await lstat(path);
  if(!info.isFile()||info.size>maxUnitBytes)throw Error("Select one small C test.");
  const {state,bits}=readUnit(tables,opt==="--control-unit"?"clean":"faults",await readFile(path,"utf8"));
  process.stdout.write(JSON.stringify([unitFixture(tables,state,bits)]));
}else if(process.argv.length!==3)throw Error("Choose one sensor fixture.");
else if(opt==="--header")process.stdout.write(sensorHeader(tables));
else if(opt==="--code"||opt==="--omit-sequence"){
  const source=await readFile(new URL("../native/sensor_guard.c",import.meta.url),"utf8");
  const code=sensorCode(source,tables);
  process.stdout.write(opt==="--code"?code:omitSequence(code));
}else if(opt==="--clean"||opt==="--faults")process.stdout.write(audit(tables,opt.slice(2)).rows);
else if(opt==="--packets"||opt==="--clean-packets")process.stdout.write(packetText(tables,opt==="--packets"?"faults":"clean"));
else if(opt==="--wrist")process.stdout.write(JSON.stringify(wristFixtures(tables,audit(tables))));
else if(opt==="--tests")process.stdout.write(JSON.stringify(unitFixtures(tables,audit(tables))));
else throw Error("Unknown fixture.");
