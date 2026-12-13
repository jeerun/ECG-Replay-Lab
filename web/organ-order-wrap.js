// A counterfactual host test over captured QNX reply orders. A and B keep
// their logical identities. Only the identifiers presented to the guard wrap.
import {requireEvidence as check} from "./native-pair.js";
import {rank} from "./organ-order.js";

export const rolloverRules=Object.freeze({
  plain:"incoming > current",
  changed:"incoming != current",
  next:"delta == 1",
  inclusive:"delta > 0 && delta <= 128",
  half:"delta > 0 && delta < 128"
});
export const rolloverNames=Object.freeze({
  plain:"Greater than",changed:"Any change",next:"Next only",inclusive:"Include 128",half:"Half range"
});
export const byteOK=x=>Number.isInteger(x)&&x>=0&&x<256;
export const distance=(current,incoming)=>(incoming-current+256)%256;
export const pairKind=d=>d===0?"duplicate":d<128?"newer":d===128?"ambiguous":"older";
const ids=["current","incoming","delta"];
const cmp={"==":(x,y)=>x===y,"!=":(x,y)=>x!==y,"<":(x,y)=>x<y,"<=":(x,y)=>x<=y,
  ">":(x,y)=>x>y,">=":(x,y)=>x>=y};

// Only finite comparisons can be expressed. Parse once into pure functions
// and *rebuild* C from known tokens. Neither JS nor C executes the input text.
export function parseGuard(input){
  check(typeof input==="string"&&input.length>0&&input.length<=160,"Enter a comparison of up to 160 characters.");
  const parts=input.match(/[a-zA-Z_]\w*|\d+[uU]?|[<>!=]=|&&|\|\||[^ \t]/g)||[];
  check(!/[\r\n]/.test(input)&&parts.length>0,"Use one line, e.g. incoming > current.");
  let pos=0,leaves=0;
  const take=token=>parts[pos]===token?(pos++,true):false;
  const number=t=>/^(?:0|[1-9]\d{0,2})[uU]?$/.test(t)&&parseInt(t,10)<=255;
  function atom(depth){
    check(depth<=8,"Use at most eight levels of parentheses.");
    const negate=take("!");
    if(take("(")){
      const a=or(depth+1);
      check(take(")"),"Close the group with ).");
      return negate?{text:"!("+a.text+")",fn:v=>!a.fn(v)}:a;
    }
    check(!negate,"Put the comparison in parentheses after !.");
    const a=parts[pos++],op=parts[pos++],b=parts[pos++];
    check(ids.includes(a),"Start each comparison with delta, incoming or current.");
    check(Object.hasOwn(cmp,op),"Compare with <, <=, >, >=, == or !=.");
    check((ids.includes(b)||number(b))&&a!==b,"Use a different field or a decimal integer from 0 to 255.");
    check(++leaves<=8,"Use at most eight comparisons.");
    const i=ids.indexOf(a),j=ids.indexOf(b),n=parseInt(b,10),compare=cmp[op];
    return {text:a+" "+op+" "+(j<0?n:b),fn:v=>compare(v[i],j<0?n:v[j])};
  }
  function group(token,next,depth){
    const items=[next(depth)];
    while(take(token))items.push(next(depth));
    if(items.length===1)return items[0];
    return {text:items.map(x=>x.group?"("+x.text+")":x.text).join(" "+token+" "),group:true,
      fn:token==="&&"?v=>items.every(p=>p.fn(v)):v=>items.some(p=>p.fn(v))};
  }
  function and(d){return group("&&",atom,d);}
  function or(d){return group("||",and,d);}
  const root=or(0);
  check(pos===parts.length,"Use && or || between comparisons.");
  check(root.text.length<=160,"Shorten the formatted condition to 160 characters.");
  const rule=Object.keys(rolloverRules).find(k=>rolloverRules[k]===root.text)||"custom";
  return {rule,expression:root.text,test:(a,b)=>root.fn([a,b,distance(a,b)])};
}

export function guardTable(input){
  const guard=parseGuard(input),table=new Uint8Array(65536);
  for(let i=0;i<table.length;i++)table[i]=Number(guard.test(i>>8,i&255));
  return {rule:guard.rule,expression:guard.expression,table};
}

export function pairCheck(result,current,incoming){
  check(byteOK(current)&&byteOK(incoming),"Choose two 8-bit IDs.");
  const delta=distance(current,incoming),kind=pairKind(delta);
  const expected=kind==="newer",actual=!!result.table[256*current+incoming];
  return {current,incoming,delta,kind,expected,actual,pass:expected===actual};
}

// A complete-frame guard can produce just three visible sequences here.
// If B was never accepted, A remains on screen. Accepting both directions
// is equivalent to the captured batch policy. The native C replays each
// callback independently. Its entire trace is checked against these masks.
const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const replayCache=new WeakMap();
function scenarios(study){
  if(replayCache.has(study))return replayCache.get(study);
  check(study.trials.length===720,"Expected a complete set of QNX trials.");
  const modes={};
  for(const id of ["miss","rollback","pass"]){
    let bad=0,wrong=0,first=null,trace="";
    const orders=study.trials.map(({order,screens},i)=>{
      check(rank(order)===i+1,"Unexpected QNX trial sequence.");
      const words=id==="pass"?screens.versioned:id==="rollback"?screens.batch:Array(6).fill("AAA");
      let mask=0,errors=0,step=0;
      for(let j=0;j<6;j++){
        if(words[j]==="BBB")mask|=1<<j;
        if(words[j]!==screens.versioned[j]){
          errors++;step||=j+1;
        }
      }
      trace+=alphabet[mask];
      if(errors){bad++;wrong+=errors;first||={order:i+1,step};}
      return {words,errors,step};
    });
    modes[id]={id,bad,wrong,first,trace,orders};
  }
  replayCache.set(study,modes);
  return modes;
}

export function rollover(study,guard){
  const {table,expression,rule}=typeof guard==="string"?guardTable(guard):guard;
  check(table instanceof Uint8Array&&table.length===65536,"Expected 65,536 guard decisions.");
  const modes=scenarios(study),starts=[],pairs=[],counts={duplicate:0,older:0,ambiguous:0,newer:0};
  let failed=0,wrong=0,unsafe=0,firstPair=null,first=null;
  for(let current=0;current<256;current++){
    const incoming=(current+1)%256;
    const mode=!table[256*current+incoming]?modes.miss:
      table[256*incoming+current]?modes.rollback:modes.pass;
    starts.push(mode);failed+=mode.bad;wrong+=mode.wrong;
    if(mode.bad)first||={current,...mode.first};
    let bad=0,witness=null;
    for(let d=0;d<256;d++){
      const other=(current+d)%256,value=table[256*current+other];
      if(value!==+(d>0&&d<128)){
        check(value===0||value===1,"A guard decision must be 0 or 1.");
        counts[pairKind(d)]++;bad++;unsafe++;
        witness??=other;
      }
    }
    pairs.push({bad,witness});
    if(bad)firstPair||={current,incoming:witness};
  }
  return {study,table,expression,rule,starts,pairs,counts,failed,wrong,unsafe,first,firstPair,
    passed:failed===0&&unsafe===0};
}

export function inspectRollover(result,current,n){
  check(byteOK(current)&&Number.isInteger(n)&&n>=1&&n<=720,"Choose start 0..255 and order 1..720.");
  const trial=result.study.trials[n-1],run=result.starts[current].orders[n-1];
  const incoming=(current+1)%256,ids=[current,incoming],seen=[0,0];
  const steps=Array.from(trial.order,(slot,i)=>{
    const rev=slot>=3?1:0,id=ids[rev],complete=++seen[rev]===3;
    const before=i&&run.words[i-1]==="BBB"?incoming:current;
    const word=run.words[i],reference=trial.screens.versioned[i];
    return {slot:Number(slot),id,complete,decision:complete?pairCheck(result,before,id):null,
      word,reference,display:word==="BBB"?incoming:current,expected:reference==="BBB"?incoming:current,
      pass:word===reference};
  });
  return {current,incoming,n,order:trial.order,steps,errors:run.errors,step:run.step};
}

export const dumpSchema="ecg-counter-v1";
const hex="0123456789abcdef";
export function counterDump(result){
  let text=dumpSchema+" "+result.study.hash+"\n";
  for(let i=0;i<65536;i+=4){
    const a=result.table;
    text+=hex[a[i]+a[i+1]*2+a[i+2]*4+a[i+3]*8];
  }
  return text+"\n"+result.starts.map(m=>m.trace).join("\n")+"\n";
}

export function readCounterDump(studies,raw){
  check(typeof raw==="string"&&raw.length<=202000,"Choose a counter dump from --dump.");
  const lines=raw.replaceAll("\r\n","\n").split("\n");
  const study=studies.find(s=>lines[0]===dumpSchema+" "+s.hash);
  check(study,"Choose output from --dump for either bundled capture.");
  check(lines.length===259&&lines[258]===""&&/^[\da-f]{16384}$/.test(lines[1]),
    "Incomplete counter dump. Keep the decision table and all 256 rows.");
  const table=new Uint8Array(65536);
  for(let i=0;i<16384;i++){
    const v=parseInt(lines[1][i],16);
    for(let j=0;j<4;j++)table[i*4+j]=(v>>j)&1;
  }
  const result=rollover(study,{rule:"imported",expression:null,table});
  for(let i=0;i<256;i++){
    const row=lines[i+2],expected=result.starts[i].trace;
    if(row===expected)continue;
    check(row.length===720,"Expected 720 orders at start "+i+".");
    let j=0;
    while(row[j]===expected[j])j++;
    throw Error("Screen trace conflicts with the guard at start "+i+", order "+(j+1)+".");
  }
  return result;
}
