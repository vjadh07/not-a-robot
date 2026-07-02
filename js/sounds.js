// Tiny synthesized sound kit. No audio files, just oscillators and noise.

let ctx = null;
let muted = localStorage.getItem("naru_muted") === "1";

// browsers only allow audio after a user gesture, so call this from a click
export function ensureAudio() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === "suspended") ctx.resume();
}

export function isMuted() {
  return muted;
}

export function setMuted(m) {
  muted = m;
  localStorage.setItem("naru_muted", m ? "1" : "0");
}

function beep(freq, dur, { type = "sine", gain = 0.08, slideTo = 0, at = 0 } = {}) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function noise(dur, { gain = 0.12, at = 0 } = {}) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + at;
  const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(g).connect(ctx.destination);
  src.start(t);
}

export const sfx = {
  tick: () => beep(1050, 0.07, { type: "square", gain: 0.05 }),
  shutter: () => {
    noise(0.09, { gain: 0.18 });
    beep(2400, 0.05, { gain: 0.06, at: 0.02 });
  },
  pick: () => beep(420, 0.06, { slideTo: 700, gain: 0.07 }),
  drop: () => beep(320, 0.07, { slideTo: 240, gain: 0.06 }),
  lock: () => {
    beep(660, 0.06, { gain: 0.07 });
    beep(990, 0.09, { gain: 0.07, at: 0.07 });
  },
  win: () => {
    [523, 659, 784, 1047].forEach((f, i) =>
      beep(f, 0.14, { gain: 0.09, at: i * 0.09 })
    );
  },
  fail: () => beep(240, 0.5, { type: "sawtooth", slideTo: 90, gain: 0.08 }),
};
