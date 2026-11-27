/**
 * 音频：全部走 InnerAudioContext（小程序和 H5 都支持）。
 * 网页版用 <audio> + autoplay 规则，这里换成原生播放器，
 * 首次用户操作时 init()，避免被系统的自动播放限制拦掉。
 */
import Taro from "@tarojs/taro";
import { ASSETS, TUNING, assetCandidates } from "./engine/config";

const pool = {};
let enabled = true;

function get(name, src, loop) {
  if (pool[name]) return pool[name];
  const candidates = assetCandidates(src);
  const audio = Taro.createInnerAudioContext();
  audio.src = candidates[0];
  audio.loop = !!loop;
  // 游戏靠「哈气」提示玩家住手，静音开关不应该把提示一起静掉
  audio.obeyMuteSwitch = false;
  if (name === "gameOver") audio.volume = TUNING.gameOverVolume;
  // 分包绝对路径在部分基础库上解析不到，报错就换相对路径重试一次
  let tried = 0;
  audio.onError(() => {
    tried += 1;
    if (tried < candidates.length) audio.src = candidates[tried];
  });
  pool[name] = audio;
  return audio;
}

export function init() {
  get("brush", ASSETS.audio.brush, true);
  get("hiss", ASSETS.audio.hiss, false);
  get("bite", ASSETS.audio.bite, false);
  get("gameOver", ASSETS.audio.gameOver, true);
}

/** 一次性音效：从头开始放。 */
export function play(name) {
  if (!enabled) return;
  const audio = pool[name];
  if (!audio) return;
  try {
    audio.stop();
    audio.play();
  } catch {
    /* 音频还没准备好，忽略 */
  }
}

/** 循环音效：刷毛声跟着「是否正在猫身上刷」开关。 */
export function setLooping(name, on) {
  const audio = pool[name];
  if (!audio) return;
  if (on) {
    if (!enabled) return;
    try {
      if (audio.paused) {
        audio.seek(0);
        audio.play();
      }
    } catch {
      /* ignore */
    }
  } else {
    try {
      audio.stop();
    } catch {
      /* ignore */
    }
  }
}

export function stopAll() {
  for (const audio of Object.values(pool)) {
    try {
      audio.stop();
    } catch {
      /* ignore */
    }
  }
}

export function toggle() {
  enabled = !enabled;
  if (!enabled) stopAll();
  return enabled;
}

export const isEnabled = () => enabled;
