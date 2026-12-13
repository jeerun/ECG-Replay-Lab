// A deliberately small C source check for the two-field itimerspec idiom.
// Reads text only. No preprocessor expansion, compiler or user code execution.
export const sourceLimit=256*1024;
const fail=message=>{throw new Error(message);};
const ident=/^[a-zA-Z_]\w*$/;
const fields={linux:["it_interval","it_value"],qnx:["it_value","it_interval"]};

function tokensOf(text){
  if(typeof text!=="string"||text.includes("\0")||new TextEncoder().encode(text).length>sourceLimit)
    fail("Choose a UTF-8 C file up to 256 KiB.");
  if(/\\\r?\n/.test(text))fail("Expand continued lines before checking this source.");
  const tokens=[];
  const token=/\s+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|\/\*|#[^\n\r]*|"(?:\\[^\r\n]|[^"\\\n\r])*"|'(?:\\[^\r\n]|[^'\\\n\r])*'|[a-zA-Z_]\w*|[0-9]\w*|./gy;
  const lines=[0];
  for(let i=0;i<text.length;i++)if(text[i]==="\n")lines.push(i+1);
  let line=0;
  for(let m;(m=token.exec(text));){
    const value=m[0];
    if(value==="/*"||value==="'"||value==='"')fail("Unclosed comment or literal.");
    if(/^\s|^\/[*/]/.test(value))continue;
    while(line+1<lines.length&&m.index>=lines[line+1])line++;
    tokens.push({value,at:m.index,line:line+1,column:m.index-lines[line]+1});
  }
  return tokens;
}

function partsOf(tokens,start){
  const parts=[],stack=["}"],opens={"{":"}","(":")","[":"]"};
  let part=start+1;
  for(let k=part;k<tokens.length;k++){
    const t=tokens[k].value;
    if(t.startsWith("#"))fail("Expand directives inside a timer initializer before checking it.");
    if(Object.hasOwn(opens,t)){stack.push(opens[t]);continue;}
    if(stack.length===1&&(t===","||t==="}")){
      if(k!==part)parts.push(tokens.slice(part,k));
      else if(t!=="}")fail("Empty timer field.");
      if(t==="}")return {parts,end:k};
      part=k+1;
    }else if("})]".includes(t)&&stack.pop()!==t)fail("Unbalanced timer initializer.");
  }
  fail("Unclosed timer initializer.");
}

// A single, known aggregate argument or variable can safely be prefixed with
// a field name. A scalar, a macro call or mixed designators need human review.
function whole(part,types){
  if(part[0].value==="{"&&part.at(-1).value==="}")return true;
  return part.length===1&&types.has(part[0].value);
}
function designator(part){
  return part.length>=4&&part[0].value==="."&&fields.linux.includes(part[1].value)&&part[2].value==="=";
}

export function scanTimers(text){
  const tokens=tokensOf(text),issues=[],types=new Set();
  const v=i=>tokens[i]?.value;
  let declarations=0,explicit=0,zero=0;
  for(let i=0;i<tokens.length-3;i++){
    if(v(i)!=="struct"||!["timespec","itimerspec"].includes(v(i+1)))continue;
    let j=i+2;
    while(["const","volatile","restrict"].includes(v(j)))j++;
    const variable=v(j);
    if(v(i+1)==="timespec"){
      if(variable&&ident.test(variable)&&["=",";",")",","].includes(v(j+1)))types.add(variable);
      continue;
    }
    const literal=variable===")"&&v(i-1)==="(";
    if(!literal&&(!ident.test(variable)||v(j+1)!=="="))continue;
    j+=literal?1:2;
    if(v(j)!=="{")continue;
    const {parts,end}=partsOf(tokens,j);
    declarations++;
    if(parts.length&&parts.every(designator)){explicit++;i=end;continue;}
    if(parts.length&&parts.every(p=>p.every(({value:t})=>["{","}",","].includes(t)||/^0+[ul]*$/i.test(t)))){
      zero++;i=end;continue;
    }
    const fixable=parts.length===2&&parts.every(p=>whole(p,types));
    const {line,column,at}=tokens[j];
    const starts=parts.map(p=>p[0].at);
    const message=fixable?"Positional itimerspec. Name it_value and it_interval using the intended source platform.":
      "Review this itimerspec by hand. Use explicit field names for the complete timespec values.";
    issues.push({line,column,at,endLine:tokens[end].line,endColumn:tokens[end].column+1,
      name:literal?"compound literal":variable,starts,fixable,message});
    i=end;
  }
  return {declarations,explicit,zero,issues};
}

export function nameTimerFields(text,from){
  if(!Object.hasOwn(fields,from))fail("Choose the original layout, linux or qnx.");
  const {issues}=scanTimers(text);
  if(!issues.length)fail("No positional initializer to change.");
  if(issues.some(item=>!item.fixable))fail("Manual review required. No edits applied.");
  const output=[];
  let last=0;
  for(const issue of issues)for(const [i,at] of issue.starts.entries()){
    output.push(text.slice(last,at),"."+fields[from][i]+" = ");
    last=at;
  }
  output.push(text.slice(last));
  const fixed=output.join("");
  if(scanTimers(fixed).issues.length)fail("The rewritten initializers failed the second check.");
  return fixed;
}

export function timerSarif(result,uri){
  const rule={id:"ECG201",name:"PositionalTimer",shortDescription:{text:"Name both fields of a timer initializer"}};
  return JSON.stringify({$schema:"https://json.schemastore.org/sarif-2.1.0.json",version:"2.1.0",
    runs:[{tool:{driver:{name:"ECG Replay Lab",rules:[rule]}},columnKind:"utf16CodeUnits",
      results:result.issues.map(({line,column,endLine,endColumn,message,fixable})=>({
        ruleId:rule.id,ruleIndex:0,level:"error",message:{text:message},
        locations:[{physicalLocation:{artifactLocation:{uri},region:{startLine:line,startColumn:column,endLine,endColumn}}}],
        properties:{canNameFields:fixable}
      }))}]},null,2)+"\n";
}
