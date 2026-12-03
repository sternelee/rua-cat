/**
 * Catomino 合成音效：果冻 pop / 猫叫 / 嫌弃嘶声 / 胜利呼噜和弦。
 *
 * 小程序用 `Taro.createWebAudioContext()`（基础库 2.19+），接口和 Web Audio 一致，
 * 所以原版 index.html 里的 CatAudio 基本可以照抄，只加三条平台约束：
 * 1. 不在模块加载时建 context（部分机型会静默失败），首次交互时 init()；
 * 2. 所有音源接到一个 master gain 上：静音 / 退后台直接把 gain 归零，
 *    不用逐个 stop 已经排出去的振荡器；
 * 3. close() 之后不能再用 —— 页面卸载后残留的音源会在别的页面继续响，
 *    所以 dispose 之后所有播放方法直接 return。
 */
import Taro from '@tarojs/taro'

export class CatAudio {
  private ctx: any = null
  private master: any = null
  private muted = false
  private paused = false
  private disposed = false

  /** 首次用户交互时调用；创建 / 恢复 AudioContext。 */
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

  /** 能不能出声（未静音、未暂停、context 可用）。 */
  private ready(): boolean {
    if (this.disposed || this.muted || this.paused) return false
    this.init()
    return !!this.ctx && !!this.master
  }

  isMuted(): boolean {
    return this.muted
  }

  setMuted(value: boolean) {
    this.muted = value
    this.applyGain()
    if (!this.muted && !this.paused) this.init()
  }

  /** 切换静音，返回新的静音状态。 */
  toggle(): boolean {
    this.setMuted(!this.muted)
    return this.muted
  }

  private applyGain() {
    if (!this.master) return
    this.master.gain.value = this.muted || this.paused ? 0 : 1
  }

  /** 退到后台：静音 + 挂起 context（挂起失败就只靠 gain 归零）。 */
  pause() {
    this.paused = true
    this.applyGain()
    try {
      this.ctx?.suspend?.()
    } catch {}
  }

  /** 回到前台。 */
  resume() {
    if (this.disposed) return
    this.paused = false
    this.applyGain()
    try {
      this.ctx?.resume?.()
    } catch {}
  }

  /** 页面卸载：断开 master 并关闭 context，之后不再出声。 */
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

  /** 果冻质感的短促 pop：正弦上滑 + 快速衰减。 */
  playPop(pitch = 320) {
    if (!this.ready()) return
    const ctx = this.ctx
    const t = ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(pitch, t)
    osc.frequency.exponentialRampToValueAtTime(pitch * 1.45, t + 0.07)
    gain.gain.setValueAtTime(0.14, t)
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.09)
    osc.connect(gain)
    gain.connect(this.master)
    osc.start(t)
    osc.stop(t + 0.1)
  }

  /** 一声猫叫：锯齿/三角波 + 带通共振峰；grumpy 时音高下滑、音色更糙。 */
  playMeow(baseFreq = 420, grumpy = false) {
    if (!this.ready()) return
    const ctx = this.ctx
    const t = ctx.currentTime
    const osc = ctx.createOscillator()
    const filter = ctx.createBiquadFilter()
    const gain = ctx.createGain()

    osc.type = grumpy ? 'sawtooth' : 'triangle'
    filter.type = 'bandpass'
    filter.Q.value = 3.2

    if (grumpy) {
      osc.frequency.setValueAtTime(baseFreq * 0.72, t)
      osc.frequency.linearRampToValueAtTime(baseFreq * 0.55, t + 0.24)
      filter.frequency.setValueAtTime(750, t)
    } else {
      osc.frequency.setValueAtTime(baseFreq * 0.9, t)
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.28, t + 0.09)
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.85, t + 0.26)
      filter.frequency.setValueAtTime(1100, t)
      filter.frequency.linearRampToValueAtTime(1500, t + 0.1)
      filter.frequency.linearRampToValueAtTime(900, t + 0.26)
    }

    gain.gain.setValueAtTime(0.001, t)
    gain.gain.linearRampToValueAtTime(0.13, t + 0.04)
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28)

    osc.connect(filter)
    filter.connect(gain)
    gain.connect(this.master)
    osc.start(t)
    osc.stop(t + 0.3)
  }

  /** 嫌弃：一段高通白噪声（嘶声）。 */
  playReject() {
    if (!this.ready()) return
    const ctx = this.ctx
    const t = ctx.currentTime
    const bufSize = Math.floor(ctx.sampleRate * 0.2)
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate)
    const data = buf.getChannelData(0)
    for (let i = 0; i < bufSize; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / bufSize)
    const noise = ctx.createBufferSource()
    noise.buffer = buf
    const hp = ctx.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = 1800
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.14, t)
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2)
    noise.connect(hp)
    hp.connect(gain)
    gain.connect(this.master)
    noise.start(t)
  }

  /** 胜利：C 大调琶音式「呼噜和弦」。 */
  playPurrChord() {
    if (!this.ready()) return
    const ctx = this.ctx
    const t = ctx.currentTime
    const notes = [523.25, 659.25, 783.99, 1046.5]
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(freq, t + i * 0.07)
      gain.gain.setValueAtTime(0.001, t + i * 0.07)
      gain.gain.linearRampToValueAtTime(0.11, t + i * 0.07 + 0.03)
      gain.gain.exponentialRampToValueAtTime(0.001, t + i * 0.07 + 0.45)
      osc.connect(gain)
      gain.connect(this.master)
      osc.start(t + i * 0.07)
      osc.stop(t + i * 0.07 + 0.5)
    })
  }
}
