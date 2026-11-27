/**
 * DOM view: caches element references and applies engine state to the page.
 * It knows nothing about the rules; it only renders what it is told.
 */

import { ASSETS, PHASE, SCARY_PHASES, TUNING } from "../config.js";
import { createMetrics } from "../core/geometry.js";
import { createDustPainter, createFurPainter } from "./canvas.js";

const byId = (id) => document.getElementById(id);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function createView() {
  const el = {
    stage: byId("stage"),
    cat: byId("cat"),
    brush: byId("brush"),
    lungeBg: byId("lungeBg"),
    lunge: byId("lunge"),
    shadow: byId("shadow"),
    dust: byId("dust"),
    fur: byId("fur"),
    redwash: byId("redwash"),
    score: byId("score"),
    danger: byId("danger"),
    hint: byId("hint"),
    warning: byId("warning"),
    aggressive: byId("aggressive"),
    overlay: byId("overlay"),
    overTitle: byId("overTitle"),
    overSub: byId("overSub"),
    scoreLabel: byId("scoreLabel"),
    finalScore: byId("finalScore"),
    bestLine: byId("bestLine"),
    playBtn: byId("playBtn"),
    soundBtn: byId("soundBtn"),
  };

  const dust = createDustPainter(el.dust);
  const fur = createFurPainter(el.fur);
  let metrics = createMetrics(480, 820);
  let zoom = 1;

  function measure() {
    const rect = el.stage.getBoundingClientRect();
    metrics = createMetrics(rect.width, rect.height);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    dust.resize(metrics.width, metrics.height, dpr);
    fur.resize(metrics.width, metrics.height, dpr);
    applyStaticLayout();
    return metrics;
  }

  function applyStaticLayout() {
    const { cat, shadow, brush, font } = metrics;
    Object.assign(el.cat.style, {
      left: `${cat.left}px`,
      top: `${cat.top}px`,
      width: `${cat.width}px`,
      height: `${cat.height}px`,
    });
    Object.assign(el.shadow.style, {
      left: `${shadow.left}px`,
      top: `${shadow.top}px`,
      width: `${shadow.width}px`,
      height: `${shadow.height}px`,
    });
    el.score.style.fontSize = `${font.score}px`;
    el.hint.style.fontSize = `${font.hint}px`;
    el.warning.style.fontSize = `${font.warning}px`;
    el.aggressive.style.fontSize = `${font.aggressive}px`;
    el.brush.style.width = `${brush.width}px`;
    el.brush.style.height = `${brush.height}px`;
  }

  function setPhase(phase, hint) {
    const scary = SCARY_PHASES.includes(phase);
    el.lungeBg.classList.toggle("hidden", !scary);
    el.lunge.classList.toggle("hidden", !scary);
    el.cat.classList.toggle("hidden", scary);
    el.shadow.classList.toggle("hidden", scary);

    el.warning.classList.toggle("hidden", hint !== "warning");
    el.aggressive.classList.toggle("hidden", hint !== "aggressive");
    el.hint.classList.toggle("hidden", !(phase === PHASE.PASSIVE && Number(el.score.textContent) < 1));

    if (!scary) {
      const src = phase === PHASE.WARNING ? ASSETS.cat.warning : ASSETS.cat.passive;
      if (el.cat.getAttribute("src") !== src) el.cat.setAttribute("src", src);
    }
  }

  function setZoom(value, phase) {
    zoom = value;
    if (phase === PHASE.JUMPSCARE || phase === PHASE.DEAD) {
      const scale = Math.max(1, 0.6 * zoom);
      const rotation = zoom < 3 ? -2 : 2 * (zoom < 5);
      el.lunge.style.transform = `scale(${scale}) rotate(${rotation}deg)`;
    }
  }

  function drawMotes(motes, time) {
    dust.draw(motes, metrics.width, metrics.height, time);
  }

  function drawParticles(parts) {
    fur.draw(parts, metrics.width, metrics.height);
  }

  function setBrush(x, y, angle) {
    const width = metrics.brush.width;
    const height = metrics.brush.height;
    el.brush.style.left = `${x - width / 2}px`;
    el.brush.style.top = `${y - TUNING.brushAnchorY * height}px`;
    el.brush.style.transform = `rotate(${angle ?? TUNING.brushRestAngle}rad)`;
  }

  function setScore(shown, actual) {
    const text = String(Math.floor(shown));
    if (el.score.textContent !== text) {
      el.score.textContent = text;
      el.score.classList.remove("bump");
      void el.score.offsetWidth;
      el.score.classList.add("bump");
    }
    el.hint.classList.toggle("hidden", actual >= 1);
  }

  function setTier(tier) {
    el.danger.textContent = `Danger Lv. ${tier}`;
    el.danger.classList.toggle("hidden", tier === 0);
  }

  function setRed(alpha) {
    el.redwash.style.background = `rgba(155,0,0,${alpha})`;
  }

  function showGameOver(score, best) {
    el.overTitle.textContent = "Game Over";
    el.overSub.textContent = "The cat woke up. Not your fault. Probably.";
    el.scoreLabel.textContent = "Your Score";
    el.finalScore.textContent = String(score);
    el.bestLine.textContent = `Best: ${best}`;
    el.playBtn.textContent = "Play Again";
    el.overlay.classList.remove("hidden");
  }

  function reset() {
    el.score.textContent = "0";
    el.danger.classList.add("hidden");
    el.danger.textContent = "Danger Lv. 0";
    el.brush.classList.remove("hidden");
    el.overlay.classList.add("hidden");
    el.hint.classList.remove("hidden");
    el.warning.classList.add("hidden");
    el.aggressive.classList.add("hidden");
    el.redwash.style.background = "rgba(155,0,0,0)";
    setZoom(1, PHASE.PASSIVE);
    setPhase(PHASE.PASSIVE, null);
  }

  return {
    el,
    measure,
    setPhase,
    setZoom,
    drawMotes,
    drawParticles,
    setBrush,
    setScore,
    setTier,
    setRed,
    showGameOver,
    reset,
    get metrics() {
      return metrics;
    },
  };
}
