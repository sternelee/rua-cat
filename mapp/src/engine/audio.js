import Taro from "@tarojs/taro";
import { platformName } from "./platform.js";

/**
 * 呼噜声：与网页版同一套合成参数（24kHz / 9s），
 * 小程序端生成 WAV 后交给 InnerAudioContext 循环播放，靠音量模拟按压强度。
 */
export const { Purr } = (() => {
  const RATE = 24000;
  const SECONDS = 9;

  function breathBand(gain, a1, a2, b1, b2) {
    let z1 = 0,
      z2 = 0,
      w1 = 0,
      w2 = 0;
    return () => {
      const x = gain * (2 * Math.random() - 1);
      const y = x + z1;
      z1 = 2 * x - a1 * y + z2;
      z2 = x - a2 * y;
      const out = y + w1;
      w1 = -2 * y - b1 * out + w2;
      w2 = y - b2 * out;
      return out;
    };
  }

  function renderPurr() {
    const clip = new Float32Array(RATE * SECONDS);
    const throatNoise = breathBand(
      0.031123062,
      -1.840968141,
      0.858616601,
      -1.968871069,
      0.96963571,
    );
    const airNoise = breathBand(
      0.045636007,
      -1.796412445,
      0.83151183,
      -1.941966293,
      0.945405516,
    );
    const drift =
      "ULHHNTVELQZWEPWNBXNTXJIFZOVAEDRMQYRCZBWNUCRXWQGLFYEMHUFFAICVOKFVULWOOZHJRBNEISTXRYFGWGQAONCBBGJGDGZC";
    const tau = 2 * Math.PI;
    let phase = 0,
      noise = 0;
    for (let i = 0; i < clip.length; i++) {
      const t = i / RATE,
        a = Math.sin((t * tau) / 3),
        b = Math.sin(tau * (t / 3 + 0.07 * Math.sin((t * tau) / 7)));
      const pos = (t + 1) / 0.11,
        j = Math.floor(pos),
        v = drift.charCodeAt(j);
      const wobble =
        (v - 65 + (drift.charCodeAt(j + 1) - v) * (pos - j)) * 0.056 - 0.7;
      phase +=
        (tau *
          (24.1 +
            0.725 * a +
            0.175 * Math.sin((t * tau) / 1.5) +
            0.7 * b +
            0.3 * wobble)) /
        RATE;
      const h = Math.sin(phase),
        pulse = (1 + h) * 0.5,
        sq = pulse * pulse,
        cube = sq * pulse;
      noise = 0.6561 * noise + 0.2432 * (2 * Math.random() - 1);
      const bright =
        0.28 * h + 0.16 * Math.sin(2 * phase) + 0.1 * Math.sin(3 * phase);
      const deep =
        0.35 * h +
        0.19 * Math.sin(2 * phase + 0.2) +
        0.064 * Math.sin(3 * phase + 0.4) +
        0.038 * Math.sin(4 * phase + 0.6) +
        0.023 * Math.sin(5 * phase + 0.8);
      const aVoice =
        (bright * (0.6 + 0.4 * cube) + noise * (0.2 + 0.74 * cube)) *
        (0.31 + 0.4 * Math.abs(a) + 0.19 * Math.max(0, a));
      const rasp = 0.043 * throatNoise() * (0.38 + 0.62 * sq);
      const air = 0.009 * airNoise() * (0.18 + 0.82 * Math.max(0, -b) ** 2);
      const bVoice =
        (deep * (0.69 + 0.31 * sq) + rasp + air) *
        (0.37 + 0.38 * Math.abs(b) + 0.16 * Math.max(0, b));
      const edge = Math.min(
        1,
        i / (RATE * 0.09),
        (clip.length - 1 - i) / (RATE * 0.09),
      );
      clip[i] = 0.5 * (aVoice + bVoice) * edge;
    }
    return clip;
  }

  function encodeWav(samples, rate) {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    const text = (offset, value) => {
      for (let i = 0; i < value.length; i++)
        view.setUint8(offset + i, value.charCodeAt(i));
    };
    text(0, "RIFF");
    view.setUint32(4, 36 + samples.length * 2, true);
    text(8, "WAVE");
    text(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    text(36, "data");
    view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return buffer;
  }

  const follow = (a, b, dt, seconds) => a + (b - a) * -Math.expm1(-dt / seconds);

  class Purr {
    enabled = false;

    async toggle() {
      if (!this.ready) await this.init();
      this.enabled = !this.enabled;
      await this.resume();
      this.update(0, true);
      return this.enabled;
    }

    /** H5：Web Audio，行为与网页版一致。 */
    initWeb() {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) throw new Error("audio unavailable");
      const ctx = new Audio();
      this.context = ctx;
      const clip = ctx.createBuffer(1, RATE * SECONDS, RATE);
      clip.getChannelData(0).set(renderPurr());
      const source = ctx.createBufferSource();
      source.buffer = clip;
      source.loop = true;
      this.gain = ctx.createGain();
      this.gain.gain.value = 0;
      const low = ctx.createBiquadFilter();
      low.type = "lowpass";
      low.frequency.value = 590;
      source.connect(low).connect(this.gain).connect(ctx.destination);
      source.start();
      this.ready = true;
    }

    /** 小程序：WAV 落盘 + InnerAudioContext 循环。 */
    async initWeapp() {
      const file = `${Taro.env.USER_DATA_PATH}/purr.wav`;
      const fs = Taro.getFileSystemManager();
      let exists = true;
      try {
        fs.accessSync(file);
      } catch {
        exists = false;
      }
      if (!exists) fs.writeFileSync(file, encodeWav(renderPurr(), RATE));
      const audio = Taro.createInnerAudioContext();
      audio.src = file;
      audio.loop = true;
      audio.volume = 0;
      audio.obeyMuteSwitch = false;
      this.audio = audio;
      this.ready = true;
    }

    async init() {
      if (platformName === "h5") this.initWeb();
      else await this.initWeapp();
    }

    async resume() {
      if (this.context && this.context.state !== "running")
        await this.context.resume();
      if (this.audio) {
        if (this.enabled) this.audio.play();
        else this.audio.pause();
      }
    }

    update(value, immediate = false) {
      if (!this.ready) return;
      const target = this.enabled ? 0.05 + 0.58 * value : 0;
      if (this.context) {
        if (immediate || Math.abs(target - (this.target ?? -1)) > 0.008) {
          this.target = target;
          this.gain.gain.setTargetAtTime(
            target,
            this.context.currentTime,
            immediate ? 0.1 : 0.24,
          );
        }
        return;
      }
      // InnerAudio 的音量没法做自动 ramp，按时间常数手动跟随并限流。
      const now = Date.now();
      const dt = this.lastUpdate ? Math.min(0.2, (now - this.lastUpdate) / 1000) : 1 / 60;
      this.lastUpdate = now;
      this.volume = follow(this.volume ?? 0, target, dt, immediate ? 0.1 : 0.24);
      if (
        this.audio &&
        this.enabled &&
        (this.written === undefined || Math.abs(this.volume - this.written) > 0.02) &&
        now - (this.writtenAt ?? 0) > 90
      ) {
        this.written = this.volume;
        this.writtenAt = now;
        this.audio.volume = Math.max(0, Math.min(1, this.volume));
      }
    }
  }

  return { Purr };
})();
