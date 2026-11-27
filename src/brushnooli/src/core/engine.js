/**
 * Game engine: owns the state machine and scoring. It never touches the DOM.
 * The outside world observes it through the `hooks` callbacks, which keeps the
 * rules testable and the rendering layer replaceable.
 */

import { PHASE, TUNING } from "../config.js";
import { createState, randomThreshold } from "./state.js";
import { inCat } from "./geometry.js";
import {
  spawnFur,
  updateParticles,
  createMotes,
  updateMotes,
} from "./particles.js";

/**
 * @param {object} options
 * @param {number} options.width
 * @param {number} options.height
 * @param {object} options.hooks  event sinks (all optional)
 */
export function createGame({ width, height, hooks = {} }) {
  const emit = (name, ...args) => hooks[name]?.(...args);

  let state = createState(width, height);
  let motes = createMotes(width, height);
  let lastTime = 0;

  function setPhase(phase, hint = null) {
    state.phase = phase;
    emit("onPhase", phase, hint);
  }

  /** Reset everything for a new run. */
  function reset(w = width, h = height) {
    state = createState(w, h);
    motes = createMotes(w, h);
    lastTime = 0;
    emit("onPhase", PHASE.PASSIVE, null);
    emit("onScore", 0, 0);
    emit("onTier", 0);
    emit("onBrush", false);
    emit("onReset");
  }

  /** Keep the logical size in sync with the rendered stage. */
  function resize(w, h) {
    width = w;
    height = h;
    state.mx = Math.min(state.mx, w);
    state.my = Math.min(state.my, h);
    motes = createMotes(w, h);
  }

  function pointerDown(x, y) {
    if (state.phase === PHASE.DEAD || state.phase === PHASE.JUMPSCARE) return;
    state.down = true;
    state.mx = x;
    state.my = y;
    state.frameMove = 0;
    state.brushAngle = TUNING.brushRestAngle;
  }

  function pointerMove(x, y) {
    const dx = x - state.mx;
    const dy = y - state.my;
    const distance = Math.hypot(dx, dy);
    state.brushAngle =
      distance > 0.5
        ? TUNING.brushRestAngle + TUNING.brushAngleGain * Math.atan2(dy, dx)
        : TUNING.brushRestAngle;
    state.mx = x;
    state.my = y;
    if (state.down && state.phase === PHASE.PASSIVE && inCat(x, y, { width, height })) {
      state.frameMove += distance;
    }
  }

  function pointerUp() {
    state.down = false;
  }

  function updateBrushAudio() {
    const brushing = state.down && inCat(state.mx, state.my, { width, height });
    state.brushing = brushing;

    if (brushing && !state.prevBrushing) {
      emit("onBrush", true);
      state.brushPlaying = true;
    } else if (!brushing && state.prevBrushing && state.brushPlaying) {
      emit("onBrush", false);
      state.brushPlaying = false;
    }
    state.prevBrushing = brushing;
    return brushing;
  }

  function stopBrushAudio() {
    if (state.brushPlaying) {
      emit("onBrush", false);
      state.brushPlaying = false;
    }
    state.prevBrushing = false;
  }

  function stepPassive(dt) {
    const moved = state.frameMove;
    state.frameMove = 0;
    const brushing = updateBrushAudio();

    if (brushing) {
      emit("onBrushMove");
      if (moved > 0) {
        spawnFur(state.parts, state.mx, state.my, moved);
        state.distBucket += moved;
        state.scoreTimer += dt;

        while (
          state.distBucket >= TUNING.scorePerDistance &&
          state.scoreTimer >= TUNING.scoreCooldown
        ) {
          state.distBucket -= TUNING.scorePerDistance;
          state.scoreTimer = 0;
          state.score += 1;
          state.strokes += 1;

          const tier = Math.floor(state.score / TUNING.tierSize);
          if (tier !== state.tier) {
            state.tier = tier;
            emit("onTier", tier);
          }
          emit("onScore", state.score, state.score);

          if (state.strokes >= state.threshold) {
            state.strokes = 0;
            state.threshold = randomThreshold();
            state.distBucket = 0;
            stopBrushAudio();
            setPhase(PHASE.WARNING, Math.random() < 0.5 ? "warning" : null);
            state.warningTimer = 0;
            return;
          }
        }
      }
    } else {
      state.distBucket = 0;
      state.scoreTimer = 0;
      state.frameMove = 0;
    }

    const diff = state.score - state.shownScore;
    if (Math.abs(diff) >= 0.25) {
      state.shownScore += diff * Math.min(1, TUNING.scoreLerp * dt);
    } else {
      state.shownScore = state.score;
    }
    emit("onScore", state.shownScore, state.score);
  }

  function stepWarning(dt) {
    state.warningTimer += dt;
    if (state.warningTimer >= TUNING.warningDuration) {
      setPhase(PHASE.AGGRESSIVE, "aggressive");
      state.aggressiveTimer = 0;
      emit("onSound", "hiss");
    }
  }

  function stepAggressive(dt) {
    state.aggressiveTimer += dt;
    if (state.down) {
      setPhase(PHASE.JUMPSCARE, null);
      state.jumpscareTimer = 0;
      state.lungeFrame = -1;
      state.red = 0;
      emit("onSound", "bite");
      return;
    }
    if (state.aggressiveTimer >= TUNING.aggressiveDuration) {
      setPhase(PHASE.PASSIVE, null);
      state.strokes = 0;
    }
  }

  function jumpscareZoom(t) {
    if (t < 0.18) return { zoom: 1.4 + (t / 0.18) * 1.6, frame: 0 };
    if (t < 0.48) return { zoom: 3 + ((t - 0.18) / 0.3) * 2.2, frame: 1 };
    return {
      zoom: 5.2 + 2.6 * Math.min(1, (t - 0.18 - 0.3) / 0.3),
      frame: 2,
    };
  }

  function stepJumpscare(dt) {
    state.jumpscareTimer += dt;
    const { zoom, frame } = jumpscareZoom(state.jumpscareTimer);
    state.zoom = zoom;
    if (frame !== state.lungeFrame) {
      state.lungeFrame = frame;
      emit("onZoom", zoom, frame, PHASE.JUMPSCARE);
    }

    if (state.jumpscareTimer >= TUNING.jumpscareDuration) {
      setPhase(PHASE.DEAD, null);
      state.zoom = 7.8;
      emit("onZoom", 7.8, 2, PHASE.DEAD);
      emit("onFinish", state.score);
      emit("onSound", "gameOver");
    }
  }

  /** Advance one frame. `now` is a DOMHighResTimeStamp (ms). */
  function tick(now) {
    if (state.phase === PHASE.DEAD) return;
    if (!lastTime) lastTime = now;
    const dt = Math.min((now - lastTime) / 1000, TUNING.maxDelta);
    lastTime = now;

    updateMotes(motes, width, height);
    emit("onMotes", motes, now / 1000);
    updateParticles(state.parts, dt);
    emit("onParticles", state.parts);

    switch (state.phase) {
      case PHASE.PASSIVE:
        stepPassive(dt);
        break;
      case PHASE.WARNING:
        stepWarning(dt);
        break;
      case PHASE.AGGRESSIVE:
        stepAggressive(dt);
        break;
      case PHASE.JUMPSCARE:
        stepJumpscare(dt);
        break;
    }

    emit("onBrushMoveVisual", state.mx, state.my, state.brushAngle);
  }

  return {
    tick,
    reset,
    resize,
    pointerDown,
    pointerMove,
    pointerUp,
    getState: () => state,
  };
}
