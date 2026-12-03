/**
 * 合成猫叫 / 舔屏 / 咀嚼 / 铃铛 / 呼噜（原版 CatAudioEngine 的小程序版）。
 *
 * 小程序用 `Taro.createWebAudioContext()`（基础库 2.19+），接口与 Web Audio 一致。
 * 三条额外约束：
 * 1. 不能在模块加载时就建 context（部分机型会静默失败），首次交互时才 init。
 * 2. 所有音源统一接到一个 master gain 上：静音 / 退到后台直接把 gain 归零，
 *    不用逐个 stop 已经排出去的振荡器。
 * 3. close() 之后不能再用（页面卸载后残留的音源会在别的页面继续响），
 *    所以 dispose 之后所有播放方法直接 return。
 */
import Taro from '@tarojs/taro'

export class CatAudioEngine {
  private ctx: any = null
  private master: any = null
  private muted = false
  private paused = false
  private disposed = false

  /** 首次用户交互时调用；创建 / 恢复 AudioContext */
  init() {
    if (this.disposed) return
    if (!this.ctx) {
      try {
        this.ctx = (Taro as any).createWebAudioContext()
        this.master = this.ctx.createGain()
        this.master.gain.value = this.muted || this.paused ? 0 : 1
        this.master.connect(this.ctx.destination)
      } catch {
        this.ctx = null
        this.master = null
        return
      }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume?.()
  }

  /** 是否可以出声（未静音、未暂停、context 可用） */
  private ready(): boolean {
    if (this.disposed || this.muted || this.paused) return false
    this.init()
    return !!this.ctx && !!this.master
  }

  setMuted(value: boolean) {
    this.muted = value
    this.applyGain()
  }

  getMuted() {
    return this.muted
  }

  private applyGain() {
    if (!this.master) return
    this.master.gain.value = this.muted || this.paused ? 0 : 1
  }

  /** 退到后台：静音 + 挂起 context（挂起失败就只靠 gain 归零） */
  pause() {
    this.paused = true
    this.applyGain()
    try {
      this.ctx?.suspend?.()
    } catch {}
  }

  /** 回到前台 */
  resume() {
    if (this.disposed) return
    this.paused = false
    this.applyGain()
    try {
      this.ctx?.resume?.()
    } catch {}
  }

  /** 页面卸载：断开 master 并关闭 context，之后不再出声 */
  close() {
    if (this.disposed) return
    this.disposed = true
    this.paused = true
    this.muted = true
    try {
      this.master?.disconnect?.()
    } catch {}
    try {
      this.ctx?.close?.()
    } catch {}
    this.master = null
    this.ctx = null
  }

  /** 一声喵：两路振荡器过两个带通（共振峰），按 type 换音高走向 */
  playMeow(type: 'happy' | 'trill' | 'hungry' | 'sleepy' | 'grumpy' = 'happy') {
    if (!this.ready()) return
    const ctx = this.ctx
    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const osc2 = ctx.createOscillator()
    const formant1 = ctx.createBiquadFilter()
    const formant2 = ctx.createBiquadFilter()
    const gain = ctx.createGain()

    osc.type = 'sawtooth'
    osc2.type = 'triangle'
    formant1.type = 'bandpass'
    formant1.Q.value = 3.2
    formant2.type = 'bandpass'
    formant2.Q.value = 4.5

    let dur = 0.52
    if (type === 'happy' || type === 'trill') {
      dur = 0.42
      osc.frequency.setValueAtTime(520, now)
      osc.frequency.exponentialRampToValueAtTime(860, now + 0.16)
      osc.frequency.exponentialRampToValueAtTime(640, now + dur)
      osc2.frequency.setValueAtTime(1040, now)
      osc2.frequency.exponentialRampToValueAtTime(1720, now + 0.16)
      osc2.frequency.exponentialRampToValueAtTime(1280, now + dur)
      formant1.frequency.setValueAtTime(650, now)
      formant1.frequency.linearRampToValueAtTime(1150, now + 0.15)
      formant1.frequency.linearRampToValueAtTime(780, now + dur)
      formant2.frequency.setValueAtTime(1700, now)
      formant2.frequency.linearRampToValueAtTime(2200, now + 0.2)
    } else if (type === 'hungry') {
      dur = 0.72
      osc.frequency.setValueAtTime(430, now)
      osc.frequency.linearRampToValueAtTime(760, now + 0.25)
      osc.frequency.exponentialRampToValueAtTime(390, now + dur)
      osc2.frequency.setValueAtTime(860, now)
      osc2.frequency.linearRampToValueAtTime(1520, now + 0.25)
      osc2.frequency.exponentialRampToValueAtTime(780, now + dur)
      formant1.frequency.setValueAtTime(600, now)
      formant1.frequency.linearRampToValueAtTime(1080, now + 0.22)
      formant1.frequency.linearRampToValueAtTime(540, now + dur)
      formant2.frequency.setValueAtTime(1500, now)
      formant2.frequency.linearRampToValueAtTime(2000, now + 0.3)
    } else if (type === 'sleepy') {
      dur = 0.32
      osc.frequency.setValueAtTime(380, now)
      osc.frequency.exponentialRampToValueAtTime(490, now + 0.14)
      osc.frequency.exponentialRampToValueAtTime(340, now + dur)
      osc2.frequency.setValueAtTime(760, now)
      formant1.frequency.setValueAtTime(550, now)
      formant2.frequency.setValueAtTime(1200, now)
    } else {
      dur = 0.45
      osc.frequency.setValueAtTime(340, now)
      osc.frequency.linearRampToValueAtTime(270, now + dur)
      osc2.frequency.setValueAtTime(510, now)
      formant1.frequency.setValueAtTime(500, now)
      formant2.frequency.setValueAtTime(1100, now)
    }

    gain.gain.setValueAtTime(0.001, now)
    gain.gain.linearRampToValueAtTime(0.16, now + 0.06)
    gain.gain.setValueAtTime(0.14, now + dur * 0.55)
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur)

    osc.connect(formant1)
    osc2.connect(formant2)
    formant1.connect(gain)
    formant2.connect(gain)
    gain.connect(this.master)

    osc.start(now)
    osc2.start(now)
    osc.stop(now + dur + 0.02)
    osc2.stop(now + dur + 0.02)
  }

  /** 舔屏 / 喝水的「吧唧」声：短噪声一段带通过 */
  playLick() {
    if (!this.ready()) return
    const ctx = this.ctx
    const now = ctx.currentTime
    const bufSize = Math.floor(ctx.sampleRate * 0.14)
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate)
    const data = buf.getChannelData(0)
    for (let i = 0; i < bufSize; i++) data[i] = (Math.random() * 2 - 1) * Math.sin((i / bufSize) * Math.PI)
    const src = ctx.createBufferSource()
    src.buffer = buf
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(900, now)
    filter.frequency.exponentialRampToValueAtTime(2400, now + 0.12)
    filter.Q.value = 2.8
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.001, now)
    gain.gain.linearRampToValueAtTime(0.22, now + 0.03)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14)
    src.connect(filter)
    filter.connect(gain)
    gain.connect(this.master)
    src.start(now)
  }

  /** 吃猫粮的脆响 */
  playCrunch() {
    if (!this.ready()) return
    const ctx = this.ctx
    const now = ctx.currentTime
    const bufSize = Math.floor(ctx.sampleRate * 0.09)
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate)
    const data = buf.getChannelData(0)
    for (let i = 0; i < bufSize; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / bufSize, 1.5)
    const src = ctx.createBufferSource()
    src.buffer = buf
    const filter = ctx.createBiquadFilter()
    filter.type = 'highpass'
    filter.frequency.value = 1100
    const gain = ctx.createGain()
    gain.gain.value = 0.12
    src.connect(filter)
    filter.connect(gain)
    gain.connect(this.master)
    src.start(now)
  }

  /** 玩具小铃铛 */
  playBell() {
    if (!this.ready()) return
    const ctx = this.ctx
    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(2400, now)
    osc.frequency.exponentialRampToValueAtTime(2200, now + 0.22)
    gain.gain.setValueAtTime(0.08, now)
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25)
    osc.connect(gain)
    gain.connect(this.master)
    osc.start(now)
    osc.stop(now + 0.26)
  }

  /** 呼噜：低频锯齿 + 25Hz 颤音 LFO，自动收尾（不需要手工 stop） */
  startPurr(durationMs = 1600) {
    if (!this.ready()) return
    const ctx = this.ctx
    const now = ctx.currentTime
    const dur = durationMs / 1000
    const osc = ctx.createOscillator()
    const lfo = ctx.createOscillator()
    const lfoGain = ctx.createGain()
    const master = ctx.createGain()
    const filter = ctx.createBiquadFilter()
    osc.type = 'sawtooth'
    osc.frequency.value = 54
    filter.type = 'lowpass'
    filter.frequency.value = 180
    lfo.type = 'sine'
    lfo.frequency.value = 25
    lfoGain.gain.value = 0.045
    master.gain.setValueAtTime(0.001, now)
    master.gain.linearRampToValueAtTime(0.06, now + 0.2)
    master.gain.setValueAtTime(0.055, now + Math.max(0.2, dur - 0.3))
    master.gain.exponentialRampToValueAtTime(0.001, now + dur)
    lfo.connect(lfoGain)
    lfoGain.connect(master.gain)
    osc.connect(filter)
    filter.connect(master)
    master.connect(this.master)
    osc.start(now)
    lfo.start(now)
    osc.stop(now + dur + 0.05)
    lfo.stop(now + dur + 0.05)
  }
}
