import {archive} from "./organ-order-kit.js";
import {packetCSV,deliveryReport,deliveryJUnit,minimizeDelivery} from "./delivery-data.js";

// Keep this function self-contained. The kit exports the same recorder used
// to capture the live browser stream as a dependency-free ES module.
export function createPacketRecorder({display=false,capacity=20000}={}){
  if(!Number.isInteger(capacity)||capacity<1||capacity>20000||typeof display!=="boolean")
    throw Error("Choose 1 to 20,000 arrivals and one display mode.");
  const uint=n=>Number.isInteger(n)&&n>=0&&n<=4294967295;
  const now=()=>Math.round(performance.now()*1000);
  const rows=[];
  function mark(seq){
    if(!uint(seq))throw Error("Expected one unsigned 32-bit sequence.");
    return {seq,sent:now()};
  }
  function add(seq,sent,received,shown){
    if(rows.length>=capacity)throw Error("Capture full. Save it before starting a new stream.");
    if(!uint(seq)||!Number.isSafeInteger(sent)||sent<0||!Number.isSafeInteger(received)||
      received<sent||received<(rows.at(-1)?.received??0))throw Error("Check sequence, timestamps and arrival order.");
    if(display?shown!==null&&!uint(shown):shown!==undefined)throw Error("Check the displayed sequence or the display option.");
    rows.push({seq,sent,received,shown:shown??null});
  }
  function csv(){
    if(!rows.length)throw Error("Capture at least one packet.");
    const header="sequence,sent_us,received_us"+(display?",displayed_sequence":"");
    return header+"\n"+rows.map(r=>
      [r.seq,r.sent,r.received,...(display?[r.shown??"-"]:[])].join(",")).join("\n")+"\n";
  }
  return {mark,now,add,csv,get size(){return rows.length;},snapshot(){return rows.map(r=>({...r}));}};
}

export const recorderJS=()=>"// One stream, one monotonic clock. Keep only packet numbers and timestamps.\nexport "+
  createPacketRecorder.toString().replaceAll("\r\n","\n")+"\n";

const recorderExample=`// node record.mjs > observed.csv
// Replace the four calls with arrival records from one test stream.
import {createPacketRecorder} from "./packet-recorder.mjs";
const trace=createPacketRecorder({display:true});

// At send:    const stamp=trace.mark(sequence);
// At receive: const received=trace.now();
// After your receiver has decided what to show:
// trace.add(stamp.seq,stamp.sent,received,numberOnScreen);
// Use null for a blank screen. For transport alone omit {display:true}
// and the fourth argument. Use the same clock for send and receive.

trace.add(70,0,2000,70);
trace.add(72,24000,39000,72);
trace.add(71,12000,172000,71); // The display went backwards here.
trace.add(73,180000,185000,73);
process.stdout.write(trace.csv());
`;

const recorderC=`/* cc -std=c11 -O2 record.c -o record
 * ./record > observed.csv
 * Use the same monotonic clock for both timestamps, in microseconds.
 * Record the actual number left on screen after each arrival.
 * Keep logging out of the time-critical path. Stop before the buffer fills.
 */
#define ECG_DELIVERY_LIBRARY
#include "delivery.c"

int main(void)
{
    /* sequence, sent_us, received_us, visible, displayed_sequence */
    const struct delivery_record trace[] = {
        {70,      0,   2000, 1, 70},
        {72,  24000,  39000, 1, 72},
        {71,  12000, 172000, 1, 71},  /* Display went backwards. */
        {73, 180000, 185000, 1, 73}
    };
    /* Change the last argument to 0 for transport alone. */
    return delivery_write_csv(stdout, trace, sizeof trace / sizeof trace[0], 1) ? 2 : 0;
}
`;
export function recorderFiles(source){
  return {"delivery.c":source,"record.c":recorderC,"packet-recorder.mjs":recorderJS(),"record.mjs":recorderExample};
}

export function deliveryCommand(run){
  return "./delivery --budget-us "+run.budget+" --check "+run.gate+" < packets.csv > result.txt";
}

const license=`MIT License

Copyright (c) 2026 ECG Replay Lab contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

// Expected values are explicit constants. A modified delivery_step cannot
// regenerate its own test oracle. This test exercises the in-process guard.
export function deliveryUnit({run,lines}){
  const body=run.rows.map((r,i)=>`    /* Arrival from CSV line ${lines[i]} */
    flags = delivery_step(&state, UINT32_C(${r.seq}), UINT64_C(${r.sent}),
                          UINT64_C(${r.received}), UINT64_C(${run.budget}));
    if (flags != ${r.flags}u || state.valid != ${Number(r.expected!==null)}${r.expected===null?"":" || state.sequence != UINT32_C("+r.expected+")"}) {
        fputs("Guard regression at original CSV line ${lines[i]}.\\n", stderr);
        return 1;
    }`).join("\n");
  return `/* Generated guard regression test. Run from the extracted folder.
 * cc -std=c11 -O2 test_guard.c -o test_guard
 * ./test_guard
 * This checks the guard. The original packet or display failure is
 * reproduced separately with delivery.c and packets.csv.
 */
#define ECG_DELIVERY_LIBRARY
#include "delivery.c"

int main(void)
{
    struct delivery_state state = {0};
    unsigned flags;
${body}
    puts("PASS All guard decisions match the reference.");
    return 0;
}
`;
}

export function reducedKit(original,source){
  const small=minimizeDelivery(original);
  if(!small)throw Error("The selected check passed. No failure to reduce.");
  const {run,originalCount,lines}=small;
  const map={schema:"ecg-delivery-lines/v1",original_packets:originalCount,original_csv_lines:lines};
  const instructions=[
    "ECG Replay Lab   /   Minimal packet test",
    "",
    "Original packet count  "+originalCount,
    "Kept CSV lines         "+lines.join(", "),
    "Failing CSV line       "+lines.at(-1),
    "Reduced packet count   "+lines.length,
    "",
    "Start with an empty receiver. These original arrivals reproduce the",
    "first "+run.gate+" failure, including the same reason bits and expected",
    "number. Files refer to the smaller CSV unless marked original.",
    "",
    "1. Reproduce the input failure. Expected exit 1.",
    "    cc -std=c11 -O2 delivery.c -o delivery",
    "    "+deliveryCommand(run),
    "    echo $?",
    "",
    "2. Verify the guard implementation. Expected exit 0.",
    "    cc -std=c11 -O2 test_guard.c -o test_guard",
    "    ./test_guard",
    "",
    "The first command checks the captured input or display. The second",
    "runs an in-process regression test with fixed expectations. Change",
    "delivery_step or delivery_flags in delivery.c and recompile test_guard.c",
    "to check your implementation. No runtime package or network is needed.",
    "",
    "The minimum applies to this guard and this first issue. It does not",
    "preserve the run's latency distribution or prove a cause in other code.",
    "The selected rows retain their original timestamps and packet numbers.",
    "Use the full capture for whole-run statistics and IPC timing.",""
  ].join("\n");
  return archive({"START HERE.txt":instructions,"LICENSE":license,"delivery.c":source,
    "packets.csv":packetCSV(run),"source-lines.json":JSON.stringify(map,null,2)+"\n",
    "expected.json":JSON.stringify(deliveryReport(run),null,2)+"\n","delivery.xml":deliveryJUnit(run),
    "test_guard.c":deliveryUnit(small)});
}

export function deliveryKit(run,source,originalLog=null){
  const report=deliveryReport(run);
  const instructions=[
    "ECG Replay Lab   /   Packet timing",
    "",
    "This folder is a self-contained C11 test. It contains packet numbers and",
    "timestamps from the selected run. Keep it with the owners of the data.",
    "",
    "Compile on a host with a C11 compiler",
    "    cc -O2 -std=c11 delivery.c -o delivery",
    "",
    "Or compile with QNX SDP 8.0 for an x86-64 target",
    "    qcc -Vgcc_ntox86_64 -O2 -std=c11 delivery.c -o delivery",
    "    Copy delivery and packets.csv to the guest.",
    "",
    "Run in a shell from this directory",
    "    "+deliveryCommand(run),
    "    echo $?",
    "",
    "Expected exit "+Number(!run.pass)+" for this "+run.gate+" check.",
    "Exit 0 means pass. Exit 1 means the check failed. Exit 2 means invalid",
    "data or a run error. The display check requires displayed_sequence.",
    "Results are written even on exit 1. Open result.txt in Run live test",
    "with Open file to compare every C decision with the independent lookup.",
    "The QNX executable runs separate sender and monitor processes. Each row",
    "gets one synchronous request and reply. IPC time is separate from age.",
    "",
    "Capture data from your own receiver",
    "    cc -std=c11 -O2 record.c -o record && ./record > observed.csv",
    "    node record.mjs > observed.csv",
    "Both examples write a deliberately faulty four-row display log.",
    "    ./delivery --check display < observed.csv > observed.txt",
    "Change the displayed number on the third row from 71 to 72 to pass.",
    "Use delivery_write_csv in C or packet-recorder.mjs in a web or Node app.",
    "Keep stamps on a single clock and flush outside the timing-critical path.",
    "",
    "For another run, replace packets.csv with a single stream in receive",
    "order, one row per packet. Times are on the same microsecond clock.",
    "Use unsigned decimal values without padding. Keep at most 20,000 rows.",
    "Sequence numbers wrap at 2^32. A reset requires a new file.",
    "Use a dash in displayed_sequence for a blank screen. Leave out the column",
    "if the display was not measured. The limit is inclusive.",
    "",
    "The reference keeps the last accepted sequence on a late packet, a",
    "duplicate of the current sequence, a backwards jump or a reversed send",
    "time. A sequence jump of 2^31 is treated as backwards. Forward gaps",
    "are allowed. This is a software test policy for one stream.",
    "",
    "Set ECG_DELIVERY_LIBRARY before including delivery.c to reuse the state",
    "and delivery_step() at the receiver. Use one zeroed state per stream.",
    "For a fresh experiment run ./delivery --demo. The example deliberately",
    "delays, reorders and repeats packets, so it normally exits 1.",
    "",
    "Source and license at https://github.com/jeerun/ECG-Replay-Lab",
    ""
  ].join("\n");
  return archive({"START HERE.txt":instructions,"LICENSE":license,...recorderFiles(source),"packets.csv":packetCSV(run),
    "expected.json":JSON.stringify(report,null,2)+"\n","delivery.xml":deliveryJUnit(run),
    ...(originalLog?{"input-log.txt":originalLog.raw}:{})});
}
