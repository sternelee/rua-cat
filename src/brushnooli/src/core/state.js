/** Game state factory. No DOM, no side effects. */

import { PHASE, TUNING } from "../config.js";

export function randomThreshold() {
  return TUNING.thresholdMin + Math.floor(Math.random() * TUNING.thresholdSpan);
}

/**
 * @param {number} width  stage width
 * @param {number} height stage height
 */
export function createState(width, height) {
  return {
    phase: PHASE.PASSIVE,

    // Pointer.
    down: false,
    mx: width / 2,
    my: 0.75 * height,
    brushAngle: TUNING.brushRestAngle,
    frameMove: 0,

    // Score.
    score: 0,
    shownScore: 0,
    scoreTimer: 0,
    distBucket: 0,
    tier: 0,
    threshold: randomThreshold(),
    strokes: 0,

    // Brush audio tracking (kept in state so the engine stays stateless-ish).
    brushing: false,
    prevBrushing: false,
    brushPlaying: false,

    // Phase timers.
    warningTimer: 0,
    aggressiveTimer: 0,
    jumpscareTimer: 0,
    lungeFrame: -1,
    zoom: 1,

    // Effects.
    parts: [],
    red: 0,
  };
}
