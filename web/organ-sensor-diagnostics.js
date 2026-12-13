// Line/column witnesses refer to the normalized packets file. Columns are
// 1-based, end-exclusive, and count ASCII code units, even on a CRLF host.
import {probes,sweeps,reasons,observe,reference,encodePacket,packetText} from "./organ-sensor-data.js";
import {archive} from "./organ-order-kit.js";
import {sha256} from "./organ-data.js";
import {sensorJUnit} from "./organ-sensor-tools.js";

const limit=500;
const ids=["Loss","Channel","Source","Sequence","Row","Payload"];
const rules=ids.map((code,i)=>({
  id:"ECG00"+(i+1),name:"Packet"+code,shortDescription:{text:reasons[i]+" mismatch"},
  defaultConfiguration:{level:"error"}
}));

export function packetLocation(ms,slot,packets,mask){
  const i=sweeps.findIndex((_,j)=>Boolean(mask&(1<<j)));
  const packet=encodePacket(packets[slot]);
  const token=packet.split(":"),offset=i===0?0:token.slice(0,i-1).reduce((s,f)=>s+f.length+1,0);
  const column=String(ms).length+2+offset+
    packets.slice(0,slot).reduce((s,p)=>s+encodePacket(p).length+1,0);
  return {line:ms/4+1,column,end:column+token[Math.max(0,i-1)].length,rule:i};
}

export function findings(tables,mode,report){
  const entries=[];
  let total=0;
  for(const event of report.events){
    const ms=event.start;
    const packets=entries.length<limit?probes.map((_,k)=>observe(tables,ms,mode,k)):null;
    for(let k=0;k<6;k++){
      if(!(event.slots&(1<<k)))continue;
      total++;
      if(entries.length>=limit)continue;
      const mask=report.mask[ms/4*6+k];
      const {line,column,end,rule}=packetLocation(ms,k,packets,mask);
      const ref=reference(tables,ms,k);
      const expected=encodePacket(ref).split(":")[rule-1],seen=encodePacket(packets[k]).split(":")[rule-1];
      const what=rule===0?"missing packet":reasons[rule]+" "+seen+", expected "+expected;
      entries.push({line,column,end,rule,mask,ms,slot:k,
        message:probes[k].name+" at "+ms+" ms, "+what+".",until:event.end});
    }
  }
  return {total,entries};
}

export function compilerLog(items,name="packets.txt"){
  return items.entries.map(r=>name+":"+r.line+":"+r.column+": error: "+r.message+" ["+rules[r.rule].id+"]\n").join("");
}

export function sarif(items,uri="packets.txt"){
  const results=items.entries.map(({line,column,end,rule,slot,ms,mask,until,message})=>({
    ruleId:rules[rule].id,ruleIndex:rule,level:"error",message:{text:message},
    locations:[{physicalLocation:{artifactLocation:{uri},
      region:{startLine:line,startColumn:column,endColumn:end}}}],
    properties:{tick_ms:ms,channel:probes[slot].id,mask,episode_end_exclusive_ms:until}
  }));
  return JSON.stringify({
    $schema:"https://json.schemastore.org/sarif-2.1.0.json",version:"2.1.0",
    runs:[{tool:{driver:{name:"ECG Replay Lab",informationUri:"https://github.com/jeerun/ECG-Replay-Lab",rules}},
      columnKind:"utf16CodeUnits",results,
      properties:items.guard?{uncheckedFields:items.total,truncated:false}:
        {affectedChannelsAtEpisodeStarts:items.total,truncated:items.total>results.length}}]
  },null,2)+"\n";
}

export async function diagnosticKit(tables,mode,report,digest=sha256){
  const items=findings(tables,mode,report);
  const files={"README.txt":`ECG Replay Lab   /   Packet diagnostics

This archive contains the selected synthetic packet stream.
Open packets.txt beside packets.sarif in a SARIF viewer, or read
diagnostics.txt for compiler-style line and column numbers. Both
reports point to the first differing field of each affected channel
at the start of each incident. Lines and columns start at one.

Exported ${items.entries.length} of ${items.total} locations (limit ${limit}).
Full replay: ${report.wrong} failed channel checks in ${report.total}.
The JUnit summary covers every channel check, including any below
the report's location limit. The diagnostic text uses integer wire
values, including fixed-point units scaled by 100,000,000.

To reproduce from the root of a source checkout, use
  node tools/check_sensors.mjs --observed packets.txt --diagnostics

The source labels are recorded QNX waveform identifiers.
Any imported trace is a local observation with no target attestation.
`,
    "packets.txt":packetText(tables,mode),"packets.sarif":sarif(items),
    "diagnostics.txt":compilerLog(items),"sensors.xml":sensorJUnit(report)};
  const sums=await Promise.all(Object.entries(files).map(async ([name,body])=>await digest(body)+"  "+name));
  files.SHA256SUMS=sums.join("\n")+"\n";
  return archive(files);
}
