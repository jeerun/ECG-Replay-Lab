// Minimize a failure of the single-slot-per-widget reference host. A cold
// request is always correct. Reusing its binding takes exactly one earlier
// write and one hit. Re-execute both deletions instead of trusting this rule.
import {matchesValue} from "./native-pair.js";
import {explainRow,inspectTrace,keys,replaySlots,resolveSequence,sequenceSchema} from "./organ-trace.js";

export const keyNames={text:"Text only",time:"Text + time",identity:"Sample identity"};
export const signals={heart:"Heart","brain/high":"Brain · high","brain/low":"Brain · low",
  "lungs/symmetric":"Lungs · 1×","lungs/obstructed":"Lungs · 4×"};

const sequence=requests=>({schema:sequenceSchema,requests:requests.map(({signal,requested_ms})=>({signal,requested_ms}))});
export const writeSequence=input=>JSON.stringify(sequence(input.requests),null,2)+"\n";
export function replaySequence(data,input,mode){
  const {trace,writers}=replaySlots(resolveSequence(data,input),mode);
  return {...inspectTrace(data,trace),writers};
}

export function pairTests(data,input){
  if(input?.requests?.length!==2)throw Error("Choose a two-request cache test.");
  resolveSequence(data,input);
  const [first,last]=input.requests;
  const seqs=[sequence([first]),sequence([last]),sequence([first,last])];
  return Object.fromEntries(keys.map(mode=>[mode,seqs.map(seq=>replaySequence(data,seq,mode))]));
}

function sourceRequest(data,target){
  const {source,key}=explainRow(data,target);
  if(!source)return null;
  const signal=key==="heart"?"heart":key==="lungs"?"lungs/"+source.preset:
    source===data.pulse.high?"brain/high":"brain/low";
  return {signal,requested_ms:target.shown.time_ms};
}

// Only the affected widget can alter its slot. Require that every captured
// binding for that widget up to the selected failure agrees with the replay.
// A new setup is a hypothesis, never silently counted as a retained request.
export function reduceFailure(data,report,index,preferred){
  const {observations}=report.trace;
  if(!Number.isInteger(index) || index<0 || index>=observations.length)throw Error("Choose a request in the capture.");
  if(preferred!==undefined && !keys.includes(preferred))throw Error("Unknown cache key.");
  const target=report.results[index],last=observations[index],size=observations.length;
  const skip=reason=>({kind:"unavailable",reason,index,size});
  if(target.passed)return skip("This request already matches its QNX sample.");
  if(target.text!==target.expected.value.toFixed(1))
    return skip("The label itself changed. All three cache keys would display the requested label.");
  const seed=sourceRequest(data,target);
  if(!seed)return skip("No recorded source matches the displayed binding. A replay would require inventing a sample.");
  const input=sequence([seed,last]);
  const tests=pairTests(data,input);
  const candidates=keys.filter(mode=>{
    const [first,second,both]=tests[mode];
    return first.passed && second.passed && both.results[0].passed && !both.results[1].passed &&
      matchesValue(both.trace.observations[1],last);
  });
  if(!candidates.length)return skip("None of the three cache keys reproduces this binding.");
  const widget=last.signal.split("/")[0],positions=[];
  for(let i=0;i<=index;i++)if(observations[i].signal.split("/")[0]===widget)positions.push(i);
  const prefix=resolveSequence(data,sequence(positions.map(i=>observations[i])));
  const writers={};
  for(const mode of candidates){
    const replay=replaySlots(prefix,mode);
    const writer=positions[replay.writers.at(-1)];
    if(writer<index && observations[writer].signal===seed.signal &&
       observations[writer].requested_ms===seed.requested_ms &&
       replay.trace.observations.every((o,i)=>matchesValue(o,observations[positions[i]])))writers[mode]=writer;
  }
  const observed=Object.keys(writers);
  const mode=preferred??observed.at(-1)??candidates.at(-1);
  if(!candidates.includes(mode))return skip(keyNames[mode]+" does not reproduce the selected binding.");
  const writer=writers[mode];
  const kind=writer===undefined?"generated":"retained";
  return {kind,input,tests,mode,writer,index,size,observed,candidates,checked:positions.length};
}

export function describePair(data,input){
  const tests=pairTests(data,input);
  const candidates=keys.filter(mode=>!tests[mode][2].passed);
  const mode=candidates.at(-1)??"text";
  return {kind:"sequence",input:sequence(input.requests),tests,mode,candidates,observed:[],size:2,index:1,writer:0};
}

// Group only captures that this cold cache model reproduces in full. A group
// is defined by two exact input coordinates, not by the rounded readout.
export function failureGroups(data,report,mode){
  const actions=report.trace.observations;
  const {trace,writers}=replaySlots(resolveSequence(data,sequence(actions)),mode);
  if(!matchesValue(trace,report.trace))
    throw Error("The full trace differs from this cache model. Reduce one request instead.");
  const groups=new Map();
  for(const index of report.failures){
    const writer=writers[index];
    const input=sequence([actions[writer],actions[index]]);
    const key=writeSequence(input);
    if(!groups.has(key)){
      const replay=replaySequence(data,input,mode);
      if(!replay.results[0].passed || replay.results[1].passed ||
         !matchesValue(replay.trace.observations[1],actions[index]))throw Error("Cannot replay this pair.");
      groups.set(key,{input,index,writer,count:0});
    }
    groups.get(key).count++;
  }
  return [...groups.values()].sort((a,b)=>b.count-a.count || a.index-b.index);
}
