// Only text and fixed reports cross this boundary. Never evaluate an input.
import {lstat,readFile,writeFile} from "node:fs/promises";
import {isAbsolute,relative,resolve,basename,sep} from "node:path";
import {createHash} from "node:crypto";

export function argsOf(args,values,flags){
  const options=new Map();
  for(let i=0;i<args.length;i++){
    const key=args[i];
    if(options.has(key))throw Error("Repeated option "+key);
    if(flags.includes(key)){options.set(key,true);continue;}
    if(!values.includes(key)||!args[i+1]||args[i+1].startsWith("--"))throw Error("Invalid option or missing value. Use --help.");
    options.set(key,args[++i]);
  }
  return Object.fromEntries(options);
}
export const digest=text=>createHash("sha256").update(text).digest("hex");
export async function bounded(path,limit){
  const stat=await lstat(path);
  if(!stat.isFile()||stat.size>limit)throw Error("Choose a regular file of at most "+limit+" bytes.");
  const data=await readFile(path);
  if(data.length>limit)throw Error("Input changed while reading.");
  return new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(data);
}

export async function saveNew(pairs){
  const used=new Set(),items=pairs.filter(([name])=>name);
  for(const [name] of items){
    const path=resolve(name),normalized=process.platform==="win32"?path.toLowerCase():path;
    if(used.has(normalized))throw Error("Choose different output names.");
    used.add(normalized);
    try{await lstat(path);throw Error("Output exists. Choose a new file.");}
    catch(error){if(error.code!=="ENOENT")throw error;}
  }
  for(const [name,content] of items)await writeFile(name,content,{flag:"wx"});
}

export const diagnosticName=path=>resolve(path).replace(/[\x00-\x1f\x7f]/g,"?");
export function relativeUri(path){
  const local=relative(process.cwd(),path);
  const name=isAbsolute(local)||local.split(sep).includes("..")?basename(path):local;
  return name.split(sep).map(encodeURIComponent).join("/");
}
