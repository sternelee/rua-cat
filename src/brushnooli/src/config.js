/**
 * Single source of truth for assets, phase names and gameplay tuning.
 * Nothing in here touches the DOM, so it is safe to import from anywhere.
 */

export const PHASE = Object.freeze({
  PASSIVE: "passive",
  WARNING: "warning",
  AGGRESSIVE: "aggressive",
  JUMPSCARE: "jumpscare",
  DEAD: "dead",
});

/** Phases that render the lunging cat instead of the sitting one. */
export const SCARY_PHASES = Object.freeze([PHASE.JUMPSCARE, PHASE.DEAD]);

export const ASSETS = Object.freeze({
  cat: Object.freeze({
    passive: "assets/cat-passive.webp",
    warning: "assets/cat-warning.webp",
    lunge: "assets/cat-lunge-open-mouth.webp",
  }),
  brush: "assets/brush.png",
  logo: "assets/brush-nooli-logo.png",
  audio: Object.freeze({
    brush: "assets/brush-sound.mp3",
    hiss: "assets/hiss.mp3",
    bite: "assets/bite.mp3",
    gameOver: "assets/game-over.mp3",
  }),
});

/**
 * Every magic number the game depends on. Tweak here, not in the engine.
 * Values mirror the original build so the feel stays identical.
 */
export const TUNING = Object.freeze({
  // Scoring: one point per 40px of brushing, at most one per 150ms.
  scorePerDistance: 40,
  scoreCooldown: 0.15,
  scoreLerp: 9,
  tierSize: 20,

  // How many successful strokes before the cat notices (5..10 inclusive).
  thresholdMin: 5,
  thresholdSpan: 6,

  // Phase durations in seconds.
  warningDuration: 0.5,
  aggressiveDuration: 1.8,
  jumpscareDuration: 0.78,

  // Fur particles.
  furPerPixel: 20,
  maxParticles: 140,
  furGravity: 185,
  furDrag: 1.8,

  // Loop.
  maxDelta: 0.05,
  dustCount: 14,

  // Brush sprite.
  brushRestAngle: -0.4,
  brushAngleGain: 0.18,
  brushAnchorY: 0.54,

  // Audio.
  gameOverVolume: 0.7,

  storageKey: "brushnooli.best",
});
