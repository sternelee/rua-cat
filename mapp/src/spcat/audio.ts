/**
 * WebAudio 音效(移植自网页版):pop / meow / purr / munch。
 * 小程序用 Taro.createWebAudioContext()(基础库 2.19+),接口与 Web 一致。
 * 默认静音,用户点工具栏喇叭后创建 context。
 */
import Taro from '@tarojs/taro'

let ctx: any = null
let muted = true

export const isMuted = () => muted

/** 切换静音;取消静音时创建/恢复 AudioContext。返回新的静音状态。 */
export function setMuted(value: boolean): boolean {
  muted = value
  if (!muted && !ctx) {
    try {
      ctx = (Taro as any).createWebAudioContext()
    } catch {
      ctx = null
    }
  }
  if (!muted) ctx?.resume?.()
  else purr(0)
  if (!muted) pop()
  return muted
}

/** 短促的 triangle 音。 */
export function pop() {
  if (muted || !ctx) return
  const t = ctx.currentTime
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(660, t)
  osc.frequency.exponentialRampToValueAtTime(900, t + 0.06)
  gain.gain.setValueAtTime(1e-4, t)
  gain.gain.exponentialRampToValueAtTime(0.06, t + 0.01)
  gain.gain.exponentialRampToValueAtTime(1e-4, t + 0.09)
  osc.connect(gain).connect(ctx.destination)
  osc.start(t)
  osc.stop(t + 0.1)
}

/** 一声猫叫。 */
export function meow(delay = 0, pitch = 1) {
  if (muted || !ctx) return
  const t0 = ctx.currentTime + delay
  const dur = 0.5 + 0.12 * Math.random()
  const base = (560 + 60 * Math.random()) * pitch
  const osc = ctx.createOscillator()
  osc.type = 'sawtooth'
  osc.frequency.setValueAtTime(0.82 * base, t0)
  osc.frequency.linearRampToValueAtTime(1.28 * base, t0 + 0.3 * dur)
  osc.frequency.linearRampToValueAtTime(1.12 * base, t0 + 0.6 * dur)
  osc.frequency.exponentialRampToValueAtTime(0.7 * base, t0 + dur)
  const vib = ctx.createOscillator()
  const vibGain = ctx.createGain()
  vib.frequency.value = 7
  vibGain.gain.setValueAtTime(0, t0)
  vibGain.gain.linearRampToValueAtTime(0.035 * base, t0 + 0.7 * dur)
  vib.connect(vibGain).connect(osc.frequency)
  const out = ctx.createGain()
  out.gain.setValueAtTime(1e-4, t0)
  out.gain.exponentialRampToValueAtTime(0.2, t0 + 0.07)
  out.gain.setValueAtTime(0.2, t0 + 0.55 * dur)
  out.gain.exponentialRampToValueAtTime(1e-4, t0 + dur)
  out.connect(ctx.destination)
  const formant = (f0: number, f1: number, f2: number, q: number, level: number) => {
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.Q.value = q
    bp.frequency.setValueAtTime(f0, t0)
    bp.frequency.exponentialRampToValueAtTime(f1, t0 + 0.3 * dur)
    bp.frequency.exponentialRampToValueAtTime(f2, t0 + dur)
    const g = ctx.createGain()
    g.gain.value = level
    osc.connect(bp).connect(g).connect(out)
  }
  formant(650, 1250, 700, 5, 1)
  formant(1500, 2900, 1300, 7, 0.55)
  osc.start(t0)
  vib.start(t0)
  osc.stop(t0 + dur + 0.05)
  vib.stop(t0 + dur + 0.05)
}

/** 连叫两声(被偷红薯时)。 */
export function meowTwice() {
  meow(0, 1)
  meow(0.62, 1.07)
}

// --- 呼噜声 ------------------------------------------------------------------

let purrSource: any = null
let purrGain: any = null
let purrLevel = -1

function purrBuffer() {
  const buffer = ctx.createBuffer(1, 88200, 22050)
  const data = buffer.getChannelData(0)
  let phase = 0
  let noise = 0
  for (let i = 0; i < data.length; i++) {
    const t = i / 22050
    const lfo = Math.sin((t * Math.PI * 2) / 2)
    const s = Math.sin((phase += (2 * Math.PI * (25.5 + 1.6 * lfo + 0.5 * Math.sin(9.4 * t))) / 22050))
    const env = ((1 + s) / 2) ** 3
    noise = 0.66 * noise + 0.34 * (2 * Math.random() - 1)
    const tone =
      0.34 * s +
      0.2 * Math.sin(2 * phase + 0.2) +
      0.1 * Math.sin(3 * phase + 0.4) +
      0.05 * Math.sin(4 * phase)
    const fade = Math.min(1, i / 1500, (data.length - 1 - i) / 1500)
    data[i] = (tone * (0.65 + 0.35 * env) + noise * (0.15 + 0.8 * env) * 0.55) * (0.4 + 0.6 * Math.abs(lfo)) * fade
  }
  return buffer
}

/** 每帧以摸猫强度(0..1)调用。 */
export function purr(level: number) {
  if (!ctx) return
  const target = muted ? 0 : 0.55 * Math.max(0, Math.min(1, level))
  if (!purrSource) {
    if (target === 0) return
    const src = ctx.createBufferSource()
    src.buffer = purrBuffer()
    src.loop = true
    const lowpass = ctx.createBiquadFilter()
    lowpass.type = 'lowpass'
    lowpass.frequency.value = 640
    purrGain = ctx.createGain()
    purrGain.gain.value = 0
    src.connect(lowpass).connect(purrGain).connect(ctx.destination)
    src.start()
    purrSource = src
  }
  if (Math.abs(target - purrLevel) > 0.01) {
    purrLevel = target
    purrGain.gain.setTargetAtTime(target, ctx.currentTime, 0.2)
  }
}

/** 咬下红薯时的噪声 + 下滑音。 */
export function munch() {
  if (muted || !ctx) return
  const t = ctx.currentTime
  const len = Math.floor(0.09 * ctx.sampleRate)
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < len; i++) data[i] = (2 * Math.random() - 1) * (1 - i / len) ** 2
  const noise = ctx.createBufferSource()
  noise.buffer = buffer
  const lowpass = ctx.createBiquadFilter()
  lowpass.type = 'lowpass'
  lowpass.frequency.value = 1400
  const noiseGain = ctx.createGain()
  noiseGain.gain.value = 0.25
  noise.connect(lowpass).connect(noiseGain).connect(ctx.destination)
  noise.start(t)
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(420 + 60 * Math.random(), t + 0.03)
  osc.frequency.exponentialRampToValueAtTime(220, t + 0.16)
  gain.gain.setValueAtTime(1e-4, t + 0.03)
  gain.gain.exponentialRampToValueAtTime(0.12, t + 0.05)
  gain.gain.exponentialRampToValueAtTime(1e-4, t + 0.2)
  osc.connect(gain).connect(ctx.destination)
  osc.start(t + 0.03)
  osc.stop(t + 0.22)
}
