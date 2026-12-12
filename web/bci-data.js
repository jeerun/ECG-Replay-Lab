const imagery={left:true,right:true};
export function checkArchive(data){
  if(!data || !Number.isFinite(data.hz) || !Number.isFinite(data.window_s) || !Array.isArray(data.trials) || !data.trials.length ||
      !data.receipt || !Array.isArray(data.train_runs))throw Error("Incomplete EEG study archive.");
  const expected=data.hz*data.window_s;
  if(!Number.isInteger(expected)||expected<=0||expected>10000)throw Error("Unsupported EEG sampling window.");
  for(const t of data.trials){
    if(!Object.hasOwn(imagery,t.cue) || !Object.hasOwn(imagery,t.prediction) || !Number.isFinite(t.score) ||
       ![t.c3,t.c4].every(a=>Array.isArray(a)&&a.length===expected&&a.every(Number.isFinite)))throw Error("Incomplete EEG trial or decision.");
  }
  if(data.hits!==data.trials.filter(t=>t.cue===t.prediction).length)throw Error("The archived cue-match count differs from the trial outcomes.");
  return data;
}
