/** Fur-particle simulation. Pure maths over plain objects. */

import { TUNING } from "../config.js";

const FUR_COLORS = [
  { color: "#d99257", shadow: "#7a4520", highlight: "#ffd9a8" },
  { color: "#e9c690", shadow: "#8a6630", highlight: "#fff2d4" },
  { color: "#a86638", shadow: "#5a2f12", highlight: "#e8b078" },
  { color: "#5a3920", shadow: "#2a1808", highlight: "#a87a4a" },
];

const pickColor = () => {
  const r = Math.random();
  if (r < 0.45) return FUR_COLORS[0];
  if (r < 0.78) return FUR_COLORS[1];
  if (r < 0.94) return FUR_COLORS[2];
  return FUR_COLORS[3];
};

/** Emit fur where the brush moved. `parts` is mutated in place. */
export function spawnFur(parts, x, y, distance) {
  const count = Math.max(1, Math.round(distance / TUNING.furPerPixel));
  for (let i = 0; i < count; i++) {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.9;
    const speed = 55 + 110 * Math.random();
    const { color, shadow, highlight } = pickColor();

    parts.push({
      x: x + (Math.random() - 0.5) * 34,
      y: y + (Math.random() - 0.5) * 24,
      vx: Math.cos(angle) * speed * 0.5 + (Math.random() - 0.5) * 38,
      vy: Math.sin(angle) * speed - 28,
      len: 7 + 16 * Math.random(),
      w: 0.55 + 0.65 * Math.random(),
      angle: Math.PI / 2 + (Math.random() - 0.5) * 0.9,
      spin: (Math.random() - 0.5) * 2.2,
      a0: 0.78 + 0.22 * Math.random(),
      alpha: 1,
      life: 0,
      maxLife: 0.7 + 0.8 * Math.random(),
      color,
      shadow,
      highlight,
    });
  }
  if (parts.length > TUNING.maxParticles) {
    parts.splice(0, parts.length - TUNING.maxParticles);
  }
}

/** Advance and cull particles. `parts` is mutated in place. */
export function updateParticles(parts, dt) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    p.life += dt;
    p.vy += TUNING.furGravity * dt;
    p.vx *= 1 - TUNING.furDrag * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.angle += p.spin * dt;
    p.alpha = p.a0 * Math.max(0, 1 - Math.pow(p.life / p.maxLife, 1.4));
    if (p.life >= p.maxLife) parts.splice(i, 1);
  }
}

/** Ambient dust motes drifting behind the cat. */
export function createMotes(width, height) {
  return Array.from({ length: TUNING.dustCount }, () => ({
    x: Math.random() * width,
    y: Math.random() * height,
    r: 1.5 + 2.5 * Math.random(),
    vx: (Math.random() - 0.5) * 8,
    vy: -4 - 8 * Math.random(),
    alpha: 0.06 + 0.14 * Math.random(),
    phase: Math.random() * Math.PI * 2,
  }));
}

/** Advance motes in place; wraps them around the stage edges. */
export function updateMotes(motes, width, height) {
  for (const m of motes) {
    m.x += 0.016 * m.vx;
    m.y += 0.016 * m.vy;
    m.phase += 0.0176;
    m.x += 5 * Math.sin(0.7 * m.phase) * 0.016;
    if (m.y < -10) {
      m.y = height + 10;
      m.x = Math.random() * width;
    }
    if (m.x < -10) m.x = width + 10;
    if (m.x > width + 10) m.x = -10;
  }
}
