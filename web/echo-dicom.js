// DICOM PS3.3 A.8.5, multi-frame true color Secondary Capture, Explicit VR Little Endian.
const sopClass = "1.2.840.10008.5.1.4.1.1.7.4";
const transferSyntax = "1.2.840.10008.1.2.1";
const implementation = "2.25.281319448813241635964495157236783978881";
const textEncoder = new TextEncoder();
const longVR = new Set(["OB", "SQ", "UT"]);

function uid() {
  return "2.25." + BigInt("0x" + crypto.randomUUID().replaceAll("-", "")).toString();
}

function element(group, tag, vr, input) {
  let bytes;
  if (vr === "US" || vr === "UL" || vr === "AT") {
    bytes = new Uint8Array(vr === "US" ? 2 : 4);
    const value = new DataView(bytes.buffer);
    if (vr === "AT") {
      value.setUint16(0, input[0], true);
      value.setUint16(2, input[1], true);
    } else if (vr === "US") {
      value.setUint16(0, input, true);
    } else {
      value.setUint32(0, input, true);
    }
  } else {
    bytes = typeof input === "string" ? textEncoder.encode(input) : input;
  }
  const paddedLength = bytes.length + (bytes.length % 2);
  const headerSize = longVR.has(vr) ? 12 : 8;
  const out = new Uint8Array(headerSize + paddedLength);
  const header = new DataView(out.buffer);
  header.setUint16(0, group, true);
  header.setUint16(2, tag, true);
  out.set(textEncoder.encode(vr), 4);
  if (headerSize === 12) header.setUint32(8, paddedLength, true);
  else header.setUint16(6, paddedLength, true);
  out.set(bytes, headerSize);
  if (bytes.length % 2 && typeof input === "string" && vr !== "UI") out[out.length - 1] = 32;
  return out;
}

const encode = fields => fields.map(field => element(...field));
const frameTime = 20;

// Input is an inspected QNX run and the same deterministic image operator used by the viewport.
export async function makeEchoCine(study, beat, color, imager, onProgress = () => {}) {
  const {sampleMs, periodMs, receipt, load} = study;
  if (sampleMs !== 4 || periodMs !== 840) throw Error("Expected a complete native 840 ms beat.");
  const frames = periodMs / frameTime;
  let rows, columns, pixels;
  for (let n = 0; n < frames; n++) {
    const sample = study.at(beat, n * frameTime / sampleMs);
    const {width, height, data} = imager.frame(sample, {color});
    if (n === 0) {
      rows = height;
      columns = width;
      pixels = new Uint8Array(frames * rows * columns * 3);
    }
    if (width !== columns || height !== rows || data.length !== rows * columns * 4)
      throw Error("Inconsistent sector frame dimensions.");
    let dest = n * rows * columns * 3;
    for (let src = 0; src < data.length; src += 4) {
      pixels[dest++] = data[src];
      pixels[dest++] = data[src + 1];
      pixels[dest++] = data[src + 2];
    }
    if (n % 3 === 0 || n === frames - 1) {
      onProgress(n + 1, frames);
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }
  const instance = uid();
  const iso = new Date().toISOString();
  const date = iso.slice(0, 10).replaceAll("-", "");
  const time = iso.slice(11, 23).replaceAll(":", "");
  const description = [
    "Synthetic apical long-axis phantom. QNX cardiac solver, host acoustic rendering.",
    "Protocol " + load + "%, beat " + beat + ", " + (color ? "B-mode and directional flow." : "B-mode."),
    "Source samples every 4 ms; cine 0 to 820 ms in 20 ms steps.",
    "Waveform SHA-256 " + receipt.waveform_sha256 + ". ELF SHA-256 " + receipt.guest_elf_sha256 + ".",
    "QNX PID " + receipt.caller_pid + " to " + receipt.worker_pid + "; send_ns " + receipt.send_ns + "."
  ].join(" ");
  const meta = encode([
    [2,1,"OB",Uint8Array.of(0,1)], [2,2,"UI",sopClass], [2,3,"UI",instance],
    [2,0x10,"UI",transferSyntax], [2,0x12,"UI",implementation], [2,0x13,"SH","ECGREPLAY_1"]
  ]);
  const attributes = encode([
    [8,8,"CS","DERIVED\\SECONDARY"], [8,0x16,"UI",sopClass], [8,0x18,"UI",instance],
    [8,0x1c,"CS","YES"], [8,0x20,"DA",date], [8,0x23,"DA",date],
    [8,0x30,"TM",time], [8,0x33,"TM",time], [8,0x50,"SH",""], [8,0x60,"CS","OT"],
    [8,0x64,"CS","SYN"], [8,0x70,"LO","ECG Replay Lab"], [8,0x90,"PN",""],
    [8,0x201,"SH","+0000"], [8,0x1030,"LO","Synthetic cardiac afterload experiment"],
    [8,0x103e,"LO","Virtual echo - " + load + "% protocol - beat " + beat],
    [8,0x2111,"ST",description], [8,0x2144,"IS","50"],
    [0x10,0x10,"PN","SYNTHETIC^PHANTOM"], [0x10,0x20,"LO","ECG-REPLAY-PHANTOM"],
    [0x10,0x30,"DA",""], [0x10,0x40,"CS",""],
    [0x18,0x1063,"DS",String(frameTime)],
    [0x20,0x0d,"UI",uid()], [0x20,0x0e,"UI",uid()], [0x20,0x10,"SH","ECHO"],
    [0x20,0x11,"IS","1"], [0x20,0x13,"IS",String(beat)], [0x20,0x20,"CS",""],
    [0x28,2,"US",3], [0x28,4,"CS","RGB"], [0x28,6,"US",0], [0x28,8,"IS",String(frames)],
    [0x28,9,"AT",[0x18,0x1063]], [0x28,0x10,"US",rows], [0x28,0x11,"US",columns],
    [0x28,0x100,"US",8], [0x28,0x101,"US",8], [0x28,0x102,"US",7], [0x28,0x103,"US",0],
    [0x28,0x301,"CS","NO"], [0x28,0x2110,"CS","00"]
  ]);
  // Pixel data is even (42 frames). Keep the buffer as a Blob part without copying it into another element.
  const pixelHeader = element(0x7fe0,0x10,"OB",new Uint8Array(0));
  new DataView(pixelHeader.buffer).setUint32(8, pixels.length, true);
  return new Blob([
    new Uint8Array(128), "DICM", element(2,0,"UL",meta.reduce((sum, part) => sum + part.length, 0)),
    ...meta, ...attributes, pixelHeader, pixels
  ], {type:"application/dicom"});
}
