import {sha256} from "./organ-data.js";
import {bodySample,clockRows,clocks,spanMs} from "./organ-body-data.js";
import {archive} from "./organ-order-kit.js";

export function clockJUnit(grade,locked=false){
  const failed=locked?grade.lockedWrong:grade.wrong,first=locked?grade.firstLocked:grade.first;
  const id=locked?"six-beat-reset":"selected";
  const failure=failed?'    <failure message="'+failed+' wrong frames. First at '+first+' ms."/>\n':"";
  return '<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="Clock replay" tests="1" failures="'+
    Number(failed>0)+'" errors="0">\n  <testcase classname="compositor" name="'+id+'">\n'+failure+
    "  </testcase>\n</testsuite>\n";
}

export function maxClockError(data,preset){
  const rows=data.ventilation[preset].samples;
  let maximum=-1,first=0;
  for(let ms=0;ms<spanMs;ms+=20){
    const t=clocks(ms);
    const delta=Math.abs(rows[t.breath/20].left_ml-rows[t.locked/20].left_ml);
    if(delta>maximum){maximum=delta;first=ms;}
  }
  return first;
}

export async function clockKit(data,state,proof,digest=sha256){
  const files={"README.txt":`ECG Replay Lab   /   Two sampled clocks

1. Compile on a host
   cc -std=c11 -O2 clock_replay.c -o clocks

2. Reproduce the six-beat error
   ./clocks --locked
   Expect exit 1. The first mismatch is at 5000 ms. The display holds row
   249 until 5040 ms while the respiratory producer has returned to row 0.

3. Replay the timestamp policy
   ./clocks
   ./clocks --dump > actual.txt
   Expect exit 0. Compare actual.txt against reference.txt as text.
   To test a different compositor, edit select_lung() and run again.

4. Run on QNX 8
   qcc -Vgcc_ntox86_64 -std=c11 -O2 clock_replay.c -o clocks
   Copy that binary to your x86-64 QNX target and run it there. The two
   producer processes use MsgSend. A collector receives the row indices
   with MsgReceive and releases each logical tick with MsgReply.
   The portable build uses local counters without QNX IPC.

reference.txt has 26,250 rows of five decimal integers. From left to right
they are model ms, pulse index, respiratory index, six-beat candidate and
timestamp candidate. Pulse rows 0..209 repeat every 840 ms. Respiratory
rows 0..249 repeat every 5,000 ms. Ticks between lung updates retain the
previous row. Test one common 105 s period, including its first tick and
excluding its end. No claim about physical response time follows.

qnx-clocks.json records two QNX runs with different process IDs. Each
CLOCK1 header contains collector PID, pulse PID, lung PID, channel,
pulse and lung message counts, then start and end in monotonic guest ns.
The dump hash covers all rows with LF line endings. The recorded synthetic
signals and the clock runs are separate. sample.json selects the signals
queried at the pictured tick. The synthetic breath is independent of the
heart-to-brain pressure model. For software tests only.
`,
    "clock_replay.c":proof.code,"qnx-clocks.json":proof.text,"reference.txt":clockRows(),
    "sample.json":bodySample(data,state,proof),"locked.xml":clockJUnit(proof.grade,true),
    "timestamps.xml":clockJUnit(proof.grade)};
  const sums=await Promise.all(Object.entries(files).map(async ([name,body])=>await digest(body)+"  "+name));
  files.SHA256SUMS=sums.join("\n")+"\n";
  return archive(files);
}
