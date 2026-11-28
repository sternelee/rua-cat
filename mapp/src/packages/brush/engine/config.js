/**
 * 素材路径、阶段名和手感参数的唯一来源。
 * 这份文件不碰 DOM，任何地方都能 import。
 *
 * 图片和音效统一由 Rust 后端 /brush/* 提供，避免真机对分包静态资源路径解析不一致。
 */

export const PHASE = Object.freeze({
  PASSIVE: "passive",
  WARNING: "warning",
  AGGRESSIVE: "aggressive",
  JUMPSCARE: "jumpscare",
  DEAD: "dead",
});

/** 这些阶段画的是扑过来的猫，不是坐着的那只。 */
export const SCARY_PHASES = Object.freeze([PHASE.JUMPSCARE, PHASE.DEAD]);

import { API_BASE } from "../../../config";

const BASE = `${API_BASE}/brush`;

export const ASSETS = Object.freeze({
  cat: Object.freeze({
    passive: `${BASE}/cat-passive.webp`,
    warning: `${BASE}/cat-warning.webp`,
    lunge: `${BASE}/cat-lunge.webp`,
  }),
  brush: `${BASE}/brush.webp`,
  // Logo 只有 9KB，放主包：主包的绝对路径 /assets/* 是验证过能用的
  logo: "/assets/brush-logo.png",
  audio: Object.freeze({
    brush: `${BASE}/brush-sound.mp3`,
    hiss: `${BASE}/hiss.mp3`,
    bite: `${BASE}/bite.mp3`,
    gameOver: `${BASE}/game-over.mp3`,
  }),
});

/** 素材现在都是远程 URL；保留数组形式以兼容图片/音频加载器。 */
export function assetCandidates(path) {
  return Array.isArray(path) ? path : [path];
}

/**
 * 游戏依赖的所有魔数。调手感改这里，不要动引擎。
 * 数值与网页版完全一致，保证手感不变。
 */
export const TUNING = Object.freeze({
  // 计分：每 40px 刷毛距离得 1 分，最快每 150ms 一次。
  scorePerDistance: 40,
  scoreCooldown: 0.15,
  scoreLerp: 9,
  tierSize: 20,

  // 刷多少下猫会察觉（5..10 闭区间）。
  thresholdMin: 5,
  thresholdSpan: 6,

  // 各阶段时长（秒）。
  warningDuration: 0.5,
  aggressiveDuration: 1.8,
  jumpscareDuration: 0.78,

  // 毛发粒子。
  furPerPixel: 20,
  maxParticles: 140,
  furGravity: 185,
  furDrag: 1.8,

  // 主循环。
  maxDelta: 0.05,
  dustCount: 14,

  // 刷子贴图。
  brushRestAngle: -0.4,
  brushAngleGain: 0.18,
  brushAnchorY: 0.54,

  // 音频。
  gameOverVolume: 0.7,

  storageKey: "brushnooli.best",
});
