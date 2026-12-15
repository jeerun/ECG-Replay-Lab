// Small on-device text model shared by both evidence inspectors.
// Returns topics only. All measurements are resolved against verified logs.
const ignored=new Set("a an and are as at be can could how please would tell give did do does for from had has here i in is it me my of on or our please show so that the these this to was were what when where which who why will with would you your explain".split(" "));
function tokens(question){
  const words=(question.toLowerCase().match(/[a-z0-9]+/g)||[]).filter(s=>!ignored.has(s));
  return [...new Set([...words,...words.slice(1).map((s,i)=>words[i]+" "+s)])];
}
export function safeQuestion(s){
  return typeof s==="string"&&s.trim().length>=2&&s.length<=300&&
    !/(?:\b(?:sk|rk|pk)-[a-z0-9_-]{10,}|bearer\s+[!-~]{8,}|[\w.-]+@[\w.-]+\.[a-z]{2,}|[\x00-\x08\x0b-\x1f])/i.test(s);
}

export function trainTopics(examples){
  const counts=new Map(),freq=new Map();
  let samples=0;
  for(const [key,group] of Object.entries(examples)){
    const bag=new Map();
    for(const prompt of group){
      samples++;
      for(const t of tokens(prompt)){counts.set(t,(counts.get(t)||0)+1);bag.set(t,(bag.get(t)||0)+1);}
    }
    freq.set(key,bag);
  }
  const weight=t=>Math.log((1+samples)/(1+(counts.get(t)||0)))+1;
  function normalized(pairs){
    const vec=new Map(),raw=[...pairs];
    let norm=0;
    for(const [word,n] of raw){
      const v=(1+Math.log(n))*weight(word);vec.set(word,v);norm+=v*v;
    }
    if(norm)for(const [word,v] of vec)vec.set(word,v/Math.sqrt(norm));
    return vec;
  }
  const centroids=[...freq].map(([k,bag])=>[k,normalized(bag)]);
  function localPlan(question){
    if(!safeQuestion(question))return ["unknown"];
    if(/\b(?:diagnos\w*|symptoms?|medicines?|treatments?|patients?|doses?|prescribe|medical)\b/i.test(question))return ["limits"];
    const words=tokens(question).filter(t=>counts.has(t));
    if(!words.length)return ["unknown"];
    const vector=normalized(words.map(t=>[t,1]));
    const scores=centroids.map(([key,c])=>[key,words.reduce((s,t)=>s+vector.get(t)*(c.get(t)||0),0)])
      .sort((a,b)=>b[1]-a[1]);
    const [[first,best],[next,second]]=scores;
    if(best<.062)return ["unknown"];
    return second>.15&&second>=best*.8?[first,next]:[first];
  }
  return {localPlan,trainingSize:samples};
}
