import assert from "node:assert/strict";
import test from "node:test";
import "../web/replay-question-model.js";

const {classify} = globalThis.ReplayQuestionModel;

// Hold these paraphrases out of the labeled training corpus.
const questions = {
  sample: [
    "Explain the gap here against the budget and previous reading",
    "Why does the selected sample pass budget but fail no-worse?",
    "ทำไมค่าที่จุดนี้ผ่านงบแต่ตกอีกเกณฑ์", "ค่าใหม่กับค่าเดิมที่จุดนี้ต่างกันเท่าไร"
  ],
  first: [
    "Which failing reading appeared earliest?", "Take me to the first regression in the band",
    "อยากรู้ว่าผลเริ่มแย่ลงเมื่อไหร่", "ขอดูเวลาแรกที่ไม่ผ่านเกณฑ์"
  ],
  worst: [
    "Take me to the greatest overshoot", "Where is the biggest breach of the budget?",
    "พาไปดูจุดที่แย่ที่สุดของการทดสอบ", "จุดไหนเกินเกณฑ์มากที่สุดในกราฟ"
  ],
  repeat: [
    "Could the second execution reproduce the measurements?", "How many receipts match on the repeated run?",
    "สองรอบให้ผลตรงกันหรือเปล่า", "ทดลองรันซ้ำแล้วได้ค่าเหมือนเดิมไหม"
  ],
  source: [
    "What are the PID and transcript line for that measurement?", "Display the original stdout from each worker",
    "ดูบรรทัดต้นทางจากโปรเซสได้ที่ไหน", "ข้อมูลดิบจริงมาจาก worker ตัวไหน"
  ],
  summary: [
    "Give me a short overview of the CI results", "What's the total number of failed checks?",
    "ช่วยสรุปภาพรวมผลทดสอบที", "ผลรวมทั้งหมดผ่านกี่ข้อและตกกี่ข้อ"
  ]
};

for (const [intent, probes] of Object.entries(questions)) {
  test("recognizes held-out English and Thai questions about " + intent, () => {
    for (const probe of probes) assert.equal(classify(probe), intent, probe);
  });
}

test("abstains on unrelated, unsupported or missing input", () => {
  for (const probe of [null, 5, {}, "", "?", "5840", "the", "a".repeat(401),
    "What color is Jupiter?", "Can you predict the weather in December?",
    "What dose of medicine should I take?", "Recommend a movie",
    "ควรกินยาอะไรถ้าปวดหัว", "ขอสูตรข้าวผัดหน่อย", "ช่วยแต่งเพลงให้หน่อย",
    "unspecified", "ช่วยหน่อย", "What is the risk of heart failure?",
    "What is the economic budget limit?", "Summarize the verdict or find the worst violation"]) {
    assert.equal(classify(probe), null, String(probe));
  }
});


test("routes evidence requests independently of the timestamp or capture grid", () => {
  for (const q of [
    "Explain the reading at 6.16 seconds", "How did the sample do at 6161 ms?",
    "ช่วยอธิบายค่าที่อ่านได้ที่ ๖.๑๖ วินาที"
  ]) assert.equal(classify(q), "sample", q);
  for (const q of [
    "Show native rows at 6.16 seconds", "Which PID generated the stdout at 6161 ms?",
    "ขอดูข้อมูลดิบจากโพรเซสที่ ๖,๑๖๐ มิลลิวินาที"
  ]) assert.equal(classify(q), "source", q);
  for (const q of [
    "6.16 seconds", "๖,๑๖๐ มิลลิวินาที", "How much medicine should I take at 6.16 seconds?",
    "Summarize the verdict or find the worst violation at 6160 ms"
  ]) assert.equal(classify(q), null, q);
});
