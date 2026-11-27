/** Application entry point: wires the engine, view, audio and input together. */

import { createGame } from "./core/engine.js";
import { createView } from "./render/view.js";
import { createAudio } from "./audio.js";
import { bindInput } from "./input.js";
import { loadBest, saveBest } from "./storage.js";
import { PHASE } from "./config.js";

const view = createView();
const audio = createAudio();
let best = loadBest();
let raf = 0;

const game = createGame({
  width: view.metrics.width,
  height: view.metrics.height,
  hooks: {
    onPhase: (phase, hint) => view.setPhase(phase, hint),
    onScore: (shown, actual) => view.setScore(shown, actual),
    onTier: (tier) => view.setTier(tier),
    onBrush: (on) => audio.setLooping("brush", on),
    onSound: (name) => audio.play(name),
    onMotes: (motes, time) => view.drawMotes(motes, time),
    onParticles: (parts) => view.drawParticles(parts),
    onBrushMoveVisual: (x, y, angle) => view.setBrush(x, y, angle),
    onZoom: (zoom, frame, phase) => view.setZoom(zoom, phase),
    onFinish: (score) => {
      if (score > best) {
        best = score;
        saveBest(best);
      }
      view.showGameOver(score, best);
      cancelAnimationFrame(raf);
    },
    onReset: () => {
      cancelAnimationFrame(raf);
      audio.stopAll();
      view.reset();
    },
  },
});

function start() {
  audio.init();
  game.reset(view.metrics.width, view.metrics.height);
  raf = requestAnimationFrame(frame);
}

function frame(now) {
  game.tick(now);
  if (game.getState().phase !== PHASE.DEAD) {
    raf = requestAnimationFrame(frame);
  }
}

// Play / Play Again button. Prevent the press from reaching the stage.
for (const type of ["mousedown", "touchstart", "click"]) {
  view.el.playBtn.addEventListener(
    type,
    (event) => {
      event.stopPropagation();
      if (type === "touchstart") event.preventDefault();
      start();
    },
    { passive: false },
  );
}

// Sound toggle.
view.el.soundBtn.addEventListener("click", () => {
  const enabled = audio.toggle();
  view.el.soundBtn.textContent = `Sound: ${enabled ? "on" : "off"}`;
});

// Brush input.
bindInput(view.el.stage, {
  activate: () => audio.init(),
  down: (x, y) => game.pointerDown(x, y),
  move: (x, y) => game.pointerMove(x, y),
  up: () => game.pointerUp(),
});

// Keep logical and rendered size in sync.
window.addEventListener("resize", () => {
  const metrics = view.measure();
  game.resize(metrics.width, metrics.height);
});

// Read-only hook for automated verification.
window.__brushnooli = { get state() { return game.getState(); } };

view.measure();
game.reset(view.metrics.width, view.metrics.height);
view.setBrush(game.getState().mx, game.getState().my, game.getState().brushAngle);
raf = requestAnimationFrame(frame);
