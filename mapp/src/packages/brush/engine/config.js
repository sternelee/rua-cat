/**
 * 素材路径、阶段名和手感参数的唯一来源。
 * 这份文件不碰 DOM，任何地方都能 import。
 *
 * 路径指向分包 packages/brush/assets（微信主包 1.66MB 已接近 2MB 上限，
 * 所以刷猫整页走分包，素材也一并放进分包）。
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

const BASE = "/packages/brush/assets";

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

/**
 * 分包素材的候选路径：绝对路径优先，相对路径兜底。
 * 微信对分包内静态资源的绝对路径解析在不同基础库上表现不一致，
 * createImage() 拿不到时换相对路径（相对页面目录）再试一次。
 */
export function assetCandidates(path) {
  const isAbs = path.startsWith("/");
  const absolute = isAbs ? path : "/packages/brush/" + path.replace(/^\.\.\/\.\//, "");
  const relative = isAbs ? path.replace(/^\/packages\/brush\//, "../../") : path;
  // 绝对路径在前、相对路径兜底：哪个能解析出来用哪个
  return [absolute, relative];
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
