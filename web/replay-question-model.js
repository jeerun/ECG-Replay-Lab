// Supervised intent retrieval for the questions this replay can answer.
(() => {
  "use strict";

  const examples = {
    sample: [
      "Why did this sample fail?", "Explain this sample's gate results", "Compare the current gap to its budget",
      "Why is no worse failing while budget passes?", "Is this readout worse than the previous input?",
      "Difference between the old and new error here", "Explain these two assertions at the cursor",
      "Does the selected point exceed the limit?", "How much did the gap change here?",
      "Interpret the reading at 2.5 s", "Explain the readout from 3000 milliseconds",
      "What does the sample at 1240 ms show?", "How do the gates compare at 4 seconds?",
      "อธิบายผลที่จุดนี้", "ทำไมจุดนี้ถึงตกทั้งที่ยังอยู่ในงบ", "ค่านี้ผ่านเกณฑ์ไหม",
      "ทำไมผ่าน budget แต่ตก no worse", "ค่าใหม่เทียบกับค่าเดิมที่เวลานี้เป็นยังไง",
      "ช่วยแปลค่าที่อ่านได้ตอน 2 วินาที", "อธิบายค่าที่เวลา 3000 มิลลิวินาที", "ที่ 1.2 วินาที ผลผ่านไหม",
      "ช่วยอ่านกราฟตรงเคอร์เซอร์", "จุดที่เลือกคลาดเคลื่อนเกินค่าที่กำหนดไหม", "ทำไมตัวอย่างนี้ไม่ผ่าน"
    ],
    first: [
      "Where is the first failure?", "Jump to the earliest failing sample", "When did the regression begin?",
      "At what time did the first check turn red?", "Show the onset of the failures", "Which gate failed first?",
      "Find the first broken assertion", "When does it start getting worse?", "Where does the first regression occur?",
      "จุดแรกที่พังคือตรงไหน", "เริ่มตกที่เวลาเท่าไหร่", "พาไปจุดแรกที่ไม่ผ่าน",
      "เกณฑ์ไหนตกเป็นครั้งแรก", "ผลเริ่มแย่ลงตั้งแต่เมื่อไร", "เวลาแรกที่เจอปัญหา",
      "ความผิดพลาดเริ่มต้นตรงไหน", "ตัวอย่างแรกที่ตกอยู่กี่มิลลิวินาที"
    ],
    worst: [
      "Where is the worst failure?", "Find the largest excess over a limit", "Which sample has the biggest regression?",
      "Show the peak violation", "When did the new gap exceed its allowance the most?", "Maximum overshoot in this band",
      "Point with the greatest excess", "Find the most severe regression", "Which breach was largest?",
      "จุดไหนแย่ที่สุด", "ส่วนต่างเกินเกณฑ์มากที่สุดเมื่อไร", "หาจุดที่คลาดเคลื่อนรุนแรงที่สุด",
      "ช่วงไหนหลุดกรอบหนักสุด", "ตรงไหนเพิ่มขึ้นเยอะที่สุด", "จุดที่เกินขีดจำกัดสูงสุด",
      "ผลแย่สุดเกิดเมื่อไร", "เวลาไหนผิดพลาดมากสุด", "ผลการทดลองส่วนที่แย่ที่สุด", "กราฟช่วงไหนทะลุเกณฑ์สูงสุด"
    ],
    repeat: [
      "Did the repeat match?", "Was the independent run reproducible?", "Did both captures agree?",
      "How many matching values came back on the rerun?", "Were the worker receipts reused?",
      "Are these separate executions?", "Compare the rerun measurements", "Did QNX reproduce the result?",
      "Do the captures have distinct receipts?", "Was a second capture supplied?",
      "รันซ้ำแล้วผลตรงกันไหม", "ผลทำซ้ำได้หรือเปล่า", "รอบที่สองใช้หลักฐานเดิมหรือเปล่า",
      "มีการรันอิสระจริงไหม", "เทียบค่าทั้งสองรอบ", "จำนวนค่าที่ตรงกันตอนรันใหม่",
      "ใบยืนยันของรอบซ้ำต่างกันไหม", "การทดลองสองครั้งให้ผลเหมือนกันไหม"
    ],
    source: [
      "Which worker produced this row?", "Show me the raw stdout lines", "What is the original source for this measurement?",
      "Can I see the process IDs?", "Locate the native transcript", "Show the QNX evidence and line numbers",
      "Find the native rows at 1 second", "Which lines of output were printed at 3400 ms?",
      "ขอดูแถวดิบตอน 900 มิลลิวินาที", "ที่ 3 วินาที บรรทัดต้นทางจาก QNX อยู่ตรงไหน",
      "Which PID wrote the reading?", "Where did the raw values come from?", "What did the worker actually print?",
      "ขอดูบรรทัดต้นฉบับจาก QNX", "PID ของโพรเซสไหนบ้าง", "ข้อมูลดิบมาจากไหน",
      "หลักฐานต้นทางอยู่บรรทัดไหน", "ขอดู stdout ของ worker", "ตัวเลขนี้มาจากโปรเซสอะไร",
      "ขอเลขบรรทัดของผลลัพธ์จริง", "ดูค่าที่พิมพ์จากตัวเก็บข้อมูล"
    ],
    summary: [
      "Summarize this CI job", "Give me an overview of the test run", "What is the overall verdict?",
      "How many checks passed or failed?", "What happened in this build?", "Show total assertions and failures",
      "Quick summary of the report", "Did the whole test suite pass?", "Why is the build red?",
      "Summarize the assertions across the band", "What do the test results say overall?",
      "สรุปผลการทดสอบให้หน่อย", "ภาพรวมรายงานนี้เป็นอย่างไร", "รวมข้อที่ผ่านและไม่ผ่าน",
      "งาน CI นี้ตกกี่ข้อ", "ผลรวมของการตรวจทั้งชุด", "สรุปงานนี้สั้นๆ",
      "ผลทดสอบทั้งหมดเป็นยังไง", "ทำไมบิลด์นี้ถึงแดง"
    ],
    scope: [
      "Is the QNX replay running live?", "Do these recordings come from a patient?",
      "Explain the limits of this simulation", "Does every region have its own measurement?",
      "Does the atlas measure tracer in individual brain areas?", "What is actually simulated here?",
      "Does the anatomy reflect real patient data?", "Is this a real time feed from a device?"
    ],
    gap: [
      "How is the absolute gap calculated?", "What does the airway gap mean?",
      "What is the difference between the budget and no worse rules?",
      "How is the gap computed from column 5?", "What do these two checks measure?",
      "What does this delta represent?", "Explain the gap calculation"
    ],
    // Negative training examples keep common wording in unrelated questions from choosing a replay intent.
    outside: [
      "What is the weather tomorrow?", "Write code for a new feature", "What medicine should I take?",
      "Does this patient have a heart condition?", "Explain how to install QNX", "Tell me a joke",
      "Who will win the first prize?", "Which restaurant has the worst reviews?", "Please summarize this movie",
      "What is causing a headache?", "How much does the computer cost?", "Show the source code of Linux",
      "Can a heart failure diagnosis predict my prognosis?", "What is the risk of stroke?",
      "What is my monthly household budget?", "Why?", "What are my credit limits?",
      "What is the first symptom of heart failure?", "Worst laptop for running games",
      "พรุ่งนี้อากาศเป็นอย่างไร", "ช่วยวินิจฉัยโรคให้หน่อย", "กินยาอะไรดี", "เขียนโค้ดโปรแกรมให้หน่อย",
      "ติดตั้ง QNX อย่างไร", "สรุปเนื้อเรื่องหนัง", "รางวัลที่หนึ่งคืออะไร", "ร้านอาหารไหนแย่ที่สุด",
      "เครื่องคอมพิวเตอร์ราคาเท่าไร", "อาการปวดหัวเกิดจากอะไร", "สอนทำอาหารหน่อย",
      "หัวใจล้มเหลวรักษายังไง", "ความเสี่ยงโรคหัวใจของคนไข้", "งบประมาณประเทศปีนี้", "ทำไม", "ยังไง"
    ]
  };

  const stop = new Set("a an and are as at be can could did do does for from give have i in into is it me my of on or please show than that the their these this to us was were what when where which with would you".split(" "));

  const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("th", {granularity:"word"}) : null;

  function features(text) {
    const result = new Set();
    // The report resolves positions independently. A numeric time unit carries no intent:
    // "second" in a timestamp has a different meaning from "second capture".
    const withoutTimes = text.normalize("NFKC").replace(
      /[+−-]?[\d๐-๙][\d๐-๙.,]*\s*(?:milliseconds?\b|msecs?\b|ms\b|seconds?\b|secs?\b|s\b|มิลลิวินาที|วินาที)/giu, " "
    );
    const words = withoutTimes.toLowerCase().match(/[a-z]+|[\u0e01-\u0e4e]+/gu) || [];
    for (const word of words) {
      const latin = /^[a-z]/.test(word);
      if (latin && stop.has(word)) continue;
      if (latin) result.add("w:" + word);
      else if (segmenter) {
        for (const part of segmenter.segment(word)) {
          if (part.isWordLike) result.add("w:" + part.segment);
        }
      }
      const padded = "^" + word + "$";
      for (const size of [3, 4]) {
        for (let i = 0; i + size <= padded.length; i++) {
          result.add(padded.slice(i, i + size));
        }
      }
    }
    return result;
  }

  const corpus = [];
  const documentCounts = new Map();
  const labelCounts = new Map();
  for (const [intent, phrases] of Object.entries(examples)) {
    const counts = new Map();
    labelCounts.set(intent, counts);
    for (const phrase of phrases) {
      const tokens = features(phrase);
      corpus.push({intent, tokens});
      for (const token of tokens) {
        documentCounts.set(token, (documentCounts.get(token) || 0) + 1);
        counts.set(token, (counts.get(token) || 0) + 1);
      }
    }
  }

  // Binary term frequency. Use the same IDF for training and inference. Unseen terms
  // contribute to the query norm so excessive unrelated words lower the match.
  function weighted(tokens) {
    const values = new Map();
    let squares = 0;
    for (const token of tokens) {
      const count = documentCounts.get(token) || 0;
      const idf = Math.log((1 + corpus.length) / (1 + count)) + 1;
      const weight = idf * (token.startsWith("w:") ? 1.7 : 1);
      values.set(token, weight);
      squares += weight * weight;
    }
    return {values, norm:Math.sqrt(squares)};
  }

  const neighbors = corpus.map(({intent, tokens}) => ({intent, ...weighted(tokens)}));
  // Ordering words can be far apart in a longer question. Require a failure
  // concept as well as an order, and leave ambiguous requests unanswered.
  function replayConcept(text) {
    const words = text.toLowerCase();
    if (/\b(?:diagnos\w*|heart failure|stroke|symptoms?|treatment|medicine|medication|dosage|prescri\w*|financial|economic|household)\b/.test(words)) return "outside";
    if (/\blinux\b/.test(words)) {
      return /\b(?:qnx|replay|runs?|benchmark)\b/.test(words) &&
        /\b(?:compare\w*|versus|vs|faster|slower|fast|speed\w*|performance|latency|timing\w*|benchmark\w*|outperform\w*)\b/.test(words)
        ? "benchmark" : "outside";
    }
    const ordered = /\b(?:fail(?:s|ures?|ing|ed)?|regress(?:ions?|ed|ing)?|breach\w*|overshoot\w*|excess|violat\w*|broke|broken|worsen\w*|red flag)\b/.test(words);
    const first = /\b(?:first|earliest|initial|onset|begin|began|start(?:ed)?)\b/.test(words);
    const worst = /\b(?:worst|largest|greatest|biggest|maximum|peak|most severe\w*|most serious|by the most)\b/.test(words);
    if (ordered && (first || worst)) {
      if ((first && worst) || /\b(?:summary|summarize|verdict)\b/.test(words)) return "outside";
      const anchored = /\b(?:samples?|readings?|readouts?|assertions?|checks?|regressions?|no[- ]worse|overshoot|violation|gap|budget|trace|band|point|build|ci|replay|qnx)\b/.test(words);
      if (!anchored) {
        // "First failure" is useful alone but weak evidence when followed
        // by unrelated domain words outside the labeled vocabulary.
        const novel = (words.match(/[a-z]{4,}/g) || []).some(word =>
          !stop.has(word) && !documentCounts.has("w:" + word));
        if (novel) return "outside";
      }
      return first ? "first" : "worst";
    }
    if (/\b(?:simulation|replay|demo|recording|qnx|atlas|anatomy|brain|tracer|data|feed)\b/.test(words) &&
        /\b(?:limitations?|live|real[- ]time|simulated|patient|regions?|regional|voxels?|hemisphere|per[- ]region|prerecorded|pre-recorded)\b/.test(words)) return "scope";
    if (/\b(?:calculat\w*|comput\w*|definition|means?|defined|deriv\w*|represent\w*)\b/.test(words) &&
        /\b(?:gaps?|delta|no[- ]worse)\b/.test(words)) return "gap";
    if (/\b(?:second time|second run|second execution|independent run)\b/.test(words) &&
        /\b(?:workers?|receipts?|execut\w*|capture\w*|reproduc\w*|measurements?)\b/.test(words)) return "repeat";
    if (/\bwhat happened\b/.test(words) && /\d\s*(?:ms|seconds?|s)\b/.test(words)) return "sample";
    return null;
  }

  function classify(text) {
    if (typeof text !== "string" || text.length > 400) return null;
    const concept = replayConcept(text);
    if (concept) return concept === "outside" ? null : concept;
    const query = weighted(features(text));
    if (!query.norm) return null;
    const top = new Map();
    for (const row of neighbors) {
      let dot = 0;
      for (const [token, value] of row.values) dot += value * (query.values.get(token) || 0);
      const similarity = dot / (row.norm * query.norm);
      const pair = top.get(row.intent) || [0, 0];
      if (similarity > pair[0]) {
        pair[1] = pair[0];
        pair[0] = similarity;
      } else if (similarity > pair[1]) {
        pair[1] = similarity;
      }
      top.set(row.intent, pair);
    }
    // A label profile pools evidence across paraphrases. Tokens seen repeatedly
    // in just one class carry more weight than a word shared by several classes.
    const ranked = Array.from(top, ([intent, [first, second]]) => {
      const counts = labelCounts.get(intent);
      let coverage = 0;
      for (const [token, weight] of query.values) {
        const hits = counts.get(token) || 0;
        if (hits) coverage += weight * weight * (hits / (1 + documentCounts.get(token)));
      }
      const profile = coverage / (query.norm * query.norm);
      return {intent, score:0.55 * first + 0.15 * second + 0.30 * profile};
    }).sort((a, b) => b.score - a.score);
    const [best, next] = ranked;
    if (best.intent === "outside" || best.score < 0.24 || best.score - next.score < 0.045) return null;
    return best.intent;
  }

  globalThis.ReplayQuestionModel = Object.freeze({classify});
})();
