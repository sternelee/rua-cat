/*
 * The hand that follows the pointer over the stage: 25 open-palm frames
 * cross-faded by a springy "flex" value driven by pointer velocity, plus a
 * hold pose (carrying a potato) and a grip pose (the cat's potato stolen).
 *
 * createHand() → {
 *   el,                  // .handWrap element
 *   angle,               // current rotation, used to tilt the stolen potato
 *   move(x, y),          // pointer position in client coords
 *   setVisible(bool),    // shows/hides and runs the flex animation loop
 *   setPose(pose),       // 'open' | 'hold' | 'grip'
 * }
 */
import { h } from '../dom.js?v=4';

const FRAME_COUNT = 25;

export function createHand({ stage }) {
  const hand = h('div', { class: 'hand pose-open', style: { width: '140px', height: '800px' } },
    h('img', { class: 'handArm', src: '/props/hand_arm.webp?v=7', alt: '', draggable: 'false' }),
    Array.from({ length: FRAME_COUNT }, (_, i) =>
      h('img', { class: `handOpen f${i}`, src: `/props/hand_open${i}.webp?v=7`, alt: '', draggable: 'false' })),
    h('img', { class: 'handHold', src: '/props/hand_hold.webp?v=7', alt: '', draggable: 'false' }),
    h('img', { class: 'handGrip', src: '/props/hand_grip.webp?v=7', alt: '', draggable: 'false' }),
  );
  const el = h('div', { class: 'handWrap', 'aria-hidden': 'true' }, hand);

  const api = {
    el,
    angle: 0,
    pose: 'open',
    setPose(pose) {
      if (pose === api.pose) return;
      hand.classList.remove(`pose-${api.pose}`);
      hand.classList.add(`pose-${pose}`);
      api.pose = pose;
    },
  };

  // Physics state for the flex/sway animation.
  const phys = { x: 0, y: 0, t: 0, vx: 0, vy: 0, flex: 0, sway: 0, phase: 0 };
  let rafId = null;
  let lastT = 0;

  api.move = (clientX, clientY) => {
    const rect = stage.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const scale = 1.9 * Math.max(0.55, Math.min(1.15, rect.height / 640));
    const angle =
      (180 * Math.atan2(0.5 * rect.width + (x - 0.5 * rect.width) * 0.45 - x, rect.height + 320 * scale - y)) /
      Math.PI;
    api.angle = angle;
    el.style.transform = `translate(${x - 70}px, ${y - 46}px) scale(${scale}) rotate(${-angle}deg)`;
    el.style.transformOrigin = '70px 46px';
    const now = performance.now();
    const dt = now - phys.t;
    if (dt > 0 && dt < 120) {
      const k = Math.min(1, dt / 40);
      phys.vx += (((x - phys.x) / dt) * (1e3 / (140 * scale)) - phys.vx) * k;
      phys.vy += (((y - phys.y) / dt) * (1e3 / (140 * scale)) - phys.vy) * k;
    }
    phys.x = x;
    phys.y = y;
    phys.t = now;
  };

  const tick = (now) => {
    rafId = requestAnimationFrame(tick);
    const dt = Math.min(50, now - lastT);
    lastT = now;
    if (now - phys.t > 60) {
      const decay = Math.exp(-dt / 90);
      phys.vx *= decay;
      phys.vy *= decay;
    }
    const speed = Math.min(1, Math.hypot(phys.vx, phys.vy) / 1.6);
    phys.phase += 0.012 * dt * (0.35 + speed);
    const flexTarget = Math.max(-1, Math.min(1, -(0.4 * phys.vy) + 0.75 * Math.sin(phys.phase) * speed));
    const swayTarget = Math.max(-7, Math.min(7, 2.6 * phys.vx));
    const ease = 1 - Math.exp(-dt / 70);
    phys.flex += (flexTarget - phys.flex) * ease;
    phys.sway += (swayTarget - phys.sway) * ease;
    const frames = hand.querySelectorAll('.handOpen');
    const pos = Math.max(0, Math.min(frames.length - 1, 12 + 12 * phys.flex));
    const lo = Math.min(frames.length - 2, Math.floor(pos));
    const frac = pos - lo;
    frames.forEach((frame, i) => {
      const opacity =
        i === lo
          ? Math.min(1, Math.max(0, (0.7 - frac) * 5))
          : i === lo + 1
            ? Math.min(1, Math.max(0, (frac - 0.3) * 5))
            : 0;
      frame.style.opacity = opacity.toFixed(3);
    });
    // Sway the whole hand (palm + arm as one piece) — rotating the arm alone
    // would tear it away from the palm while moving.
    hand.style.rotate = `${phys.sway.toFixed(2)}deg`;
  };

  api.setVisible = (visible) => {
    el.classList.toggle('on', visible);
    if (visible && !rafId) {
      lastT = performance.now();
      rafId = requestAnimationFrame(tick);
    } else if (!visible && rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  return api;
}
