/*
 * WebAudio sounds, ported from the original: a tiny synth for the pop, the
 * meow (sawtooth + vibrato through two bandpass formants), the purr (looped
 * noise/modulated buffer through a lowpass) and the munch (noise burst +
 * falling sine). Muted by default until the user turns sound on.
 */

let ctx = null;
let muted = true;

export const isMuted = () => muted;

/** Toggle mute; creates/resumes the AudioContext on unmute. Returns muted. */
export function setMuted(value) {
  muted = value;
  if (!muted && !ctx) {
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
    } catch {
      ctx = null;
    }
  }
  if (!muted) ctx?.resume?.();
  else purr(0);
  if (!muted) pop();
  return muted;
}

/** Short triangle blip. */
export function pop() {
  if (muted || !ctx) return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(660, t);
  osc.frequency.exponentialRampToValueAtTime(900, t + 0.06);
  gain.gain.setValueAtTime(1e-4, t);
  gain.gain.exponentialRampToValueAtTime(0.06, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(1e-4, t + 0.09);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.1);
}

/** One meow. */
export function meow(delay = 0, pitch = 1) {
  if (muted || !ctx) return;
  const t0 = ctx.currentTime + delay;
  const dur = 0.5 + 0.12 * Math.random();
  const base = (560 + 60 * Math.random()) * pitch;
  const osc = ctx.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(0.82 * base, t0);
  osc.frequency.linearRampToValueAtTime(1.28 * base, t0 + 0.3 * dur);
  osc.frequency.linearRampToValueAtTime(1.12 * base, t0 + 0.6 * dur);
  osc.frequency.exponentialRampToValueAtTime(0.7 * base, t0 + dur);
  const vib = ctx.createOscillator();
  const vibGain = ctx.createGain();
  vib.frequency.value = 7;
  vibGain.gain.setValueAtTime(0, t0);
  vibGain.gain.linearRampToValueAtTime(0.035 * base, t0 + 0.7 * dur);
  vib.connect(vibGain).connect(osc.frequency);
  const out = ctx.createGain();
  out.gain.setValueAtTime(1e-4, t0);
  out.gain.exponentialRampToValueAtTime(0.2, t0 + 0.07);
  out.gain.setValueAtTime(0.2, t0 + 0.55 * dur);
  out.gain.exponentialRampToValueAtTime(1e-4, t0 + dur);
  out.connect(ctx.destination);
  const formant = (f0, f1, f2, q, level) => {
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = q;
    bp.frequency.setValueAtTime(f0, t0);
    bp.frequency.exponentialRampToValueAtTime(f1, t0 + 0.3 * dur);
    bp.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
    const g = ctx.createGain();
    g.gain.value = level;
    osc.connect(bp).connect(g).connect(out);
  };
  formant(650, 1250, 700, 5, 1);
  formant(1500, 2900, 1300, 7, 0.55);
  osc.start(t0);
  vib.start(t0);
  osc.stop(t0 + dur + 0.05);
  vib.stop(t0 + dur + 0.05);
}

/** Two meows in a row. */
export function meowTwice() {
  meow(0, 1);
  meow(0.62, 1.07);
}

// --- purr --------------------------------------------------------------------

let purrSource = null;
let purrGain = null;
let purrLevel = -1;

function purrBuffer() {
  const buffer = ctx.createBuffer(1, 88200, 22050);
  const data = buffer.getChannelData(0);
  let phase = 0;
  let noise = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / 22050;
    const lfo = Math.sin((t * Math.PI * 2) / 2);
    const s = Math.sin((phase += (2 * Math.PI * (25.5 + 1.6 * lfo + 0.5 * Math.sin(9.4 * t))) / 22050));
    const env = ((1 + s) / 2) ** 3;
    noise = 0.66 * noise + 0.34 * (2 * Math.random() - 1);
    const tone =
      0.34 * s +
      0.2 * Math.sin(2 * phase + 0.2) +
      0.1 * Math.sin(3 * phase + 0.4) +
      0.05 * Math.sin(4 * phase);
    const fade = Math.min(1, i / 1500, (data.length - 1 - i) / 1500);
    data[i] = (tone * (0.65 + 0.35 * env) + noise * (0.15 + 0.8 * env) * 0.55) * (0.4 + 0.6 * Math.abs(lfo)) * fade;
  }
  return buffer;
}

/** Set the purr loudness, 0..1 (called every frame with the petting level). */
export function purr(level) {
  if (!ctx) return;
  const target = muted ? 0 : 0.55 * Math.max(0, Math.min(1, level));
  if (!purrSource) {
    if (target === 0) return;
    const src = ctx.createBufferSource();
    src.buffer = purrBuffer();
    src.loop = true;
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 640;
    purrGain = ctx.createGain();
    purrGain.gain.value = 0;
    src.connect(lowpass).connect(purrGain).connect(ctx.destination);
    src.start();
    purrSource = src;
  }
  if (Math.abs(target - purrLevel) > 0.01) {
    purrLevel = target;
    purrGain.gain.setTargetAtTime(target, ctx.currentTime, 0.2);
  }
}

/** Noise burst + falling blip when the cat takes a bite. */
export function munch() {
  if (muted || !ctx) return;
  const t = ctx.currentTime;
  const len = Math.floor(0.09 * ctx.sampleRate);
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (2 * Math.random() - 1) * (1 - i / len) ** 2;
  const noise = ctx.createBufferSource();
  noise.buffer = buffer;
  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 1400;
  const noiseGain = ctx.createGain();
  noiseGain.gain.value = 0.25;
  noise.connect(lowpass).connect(noiseGain).connect(ctx.destination);
  noise.start(t);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(420 + 60 * Math.random(), t + 0.03);
  osc.frequency.exponentialRampToValueAtTime(220, t + 0.16);
  gain.gain.setValueAtTime(1e-4, t + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.12, t + 0.05);
  gain.gain.exponentialRampToValueAtTime(1e-4, t + 0.2);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t + 0.03);
  osc.stop(t + 0.22);
}
