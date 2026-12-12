// Common CLI input, reference and output checks for both recorded QNX probes.
import {lstat,readFile,writeFile} from "node:fs/promises";
import {resolve} from "node:path";
import {createHash} from "node:crypto";
import {sources} from "../web/organ-data.js";
import {maxProbeBytes} from "../web/organ-guest.js";

export const digest=s=>createHash("sha256").update(s).digest("hex");
const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");

export function argumentsFor(args,flags,usage){
  const options=new Map();
  for(let i=0;i<args.length;i+=2){
    const flag=args[i],value=args[i+1];
    if(!flags.includes(flag) || !value || value.startsWith("--") || options.has(flag))throw Error(usage);
    options.set(flag,value);
  }
  return options;
}

export async function checkOutputs(files){
  const outputs=files.filter(Boolean);
  const canonical=name=>process.platform==="win32"?resolve(name).toLowerCase():resolve(name);
  if(new Set(outputs.map(canonical)).size!==outputs.length)throw Error("Choose different output files.");
  for(const path of outputs){
    try{await lstat(path);throw Error("Choose a new output file.");}
    catch(error){if(error.code!=="ENOENT")throw error;}
  }
}

export async function openStudy(file,example,verify){
  if(file){
    const info=await lstat(file);
    if(!info.isFile() || info.size>maxProbeBytes)throw Error("Choose a regular file up to 256 KiB.");
  }
  const record=file?await readFile(file,"utf8"):await read(example);
  const reference=(await read(sources.pulse.file)).replace(/\r\n/g,"\n");
  if(digest(reference)!==sources.pulse.sha256)throw Error("The reference heartbeat changed.");
  return verify(record,JSON.parse(reference).heart,!file,digest);
}

export async function saveOutputs(pairs){
  for(const [name,content] of pairs)if(name)await writeFile(name,content,{flag:"wx"});
}
