/*
 * Fullscreen confetti canvas ("splash"), ported from the original. The app
 * uses the "calm" variant: soft potato chunks and hearts, no black outlines.
 * burst(x, y, scale) for small pops, mega(x, y) for every 10th feed.
 */

const LOUD_COLORS = ['#ff2e63', '#ff9f1c', '#ffe600', '#3df56b', '#2ec4ff', '#b14bff', '#ff9ee0'];
const CHUNK_COLORS = ['#ffd23f', '#ffc21a', '#ffe066', '#f5a623'];
const EMOJIS = ['🍠', '💖', '✨', '😻', '🌟', '💥'];

const rand = (min, max) => min + Math.random() * (max - min);
const pickOne = (list) => list[Math.floor(Math.random() * list.length)];

const emojiCache = new Map();
function emojiSprite(text) {
  let sprite = emojiCache.get(text);
  if (!sprite) {
    sprite = document.createElement('canvas');
    sprite.width = sprite.height = 48;
    const ctx = sprite.getContext('2d');
    ctx.font = `${0.8 * 48}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 24, 26);
    emojiCache.set(text, sprite);
  }
  return sprite;
}

export function createSplash({ variant = 'calm' } = {}) {
  const calm = variant === 'calm';
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const canvas = document.createElement('canvas');
  canvas.className = 'splash';
  canvas.setAttribute('aria-hidden', 'true');

  let particles = [];
  let splats = [];
  let rafId = null;

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    canvas.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener('resize', resize);

  const draw = () => {
    const ctx = canvas.getContext('2d');
    const W = window.innerWidth;
    const H = window.innerHeight;
    ctx.clearRect(0, 0, W, H);
    splats = splats.filter((s) => ++s.life < s.max);
    for (const s of splats) {
      ctx.globalAlpha = 0.9 * Math.min(1, (s.max - s.life) / 40);
      ctx.fillStyle = s.color;
      ctx.beginPath();
      for (let i = 0; i <= 10; i++) {
        const ang = (i / 10) * Math.PI * 2;
        const wob = 0.7 + 0.3 * Math.sin(s.seed + 2.3 * i);
        const x = s.x + Math.cos(ang) * s.r * wob;
        const y = s.y + Math.sin(ang) * s.r * wob * 0.8;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      for (let i = 0; i < 2; i++) {
        const a = 3 * s.seed + 1.7 * i;
        ctx.beginPath();
        ctx.arc(s.x + Math.cos(a) * s.r * 1.5, s.y + Math.sin(a) * s.r * 1.2, 0.18 * s.r, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    const alive = [];
    for (const p of particles) {
      p.life++;
      p.vy += p.g;
      p.vx *= 0.985;
      p.vy *= 0.985;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      const t = p.life / p.max;
      const gone = p.y > H + 60 || p.x < -80 || p.x > W + 80;
      if (t >= 1 || gone) {
        if (p.splat && !gone && splats.length < 12) {
          splats.push({ x: p.x, y: p.y, r: 1.6 * p.r, life: 0, max: 110, seed: 10 * Math.random(), color: p.color });
        }
        continue;
      }
      alive.push(p);
      ctx.globalAlpha = t > 0.75 ? (1 - t) / 0.25 : 1;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      switch (p.kind) {
        case 'chunk':
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.ellipse(0, 0, p.r, 0.8 * p.r, 0, 0, 2 * Math.PI);
          ctx.fill();
          if (!calm) {
            ctx.strokeStyle = '#1b1b1b';
            ctx.lineWidth = 2;
            ctx.stroke();
          }
          break;
        case 'confetti':
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.r, -(0.4 * p.r), 2 * p.r, 0.8 * p.r * Math.abs(Math.cos(0.2 * p.life)) + 1);
          break;
        case 'star':
          ctx.fillStyle = p.color;
          ctx.beginPath();
          for (let i = 0; i < 8; i++) {
            const r = i % 2 ? 0.4 * p.r : p.r;
            const a = (i / 8) * Math.PI * 2;
            ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
          }
          ctx.closePath();
          ctx.fill();
          break;
        case 'heart':
        case 'emoji':
          ctx.drawImage(emojiSprite(p.text ?? '💖'), -p.r, -p.r, 2 * p.r, 2 * p.r);
          break;
        case 'ring':
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 6 * (1 - t) + 1;
          ctx.beginPath();
          ctx.arc(0, 0, p.r + t * Math.max(W, H) * 0.6, 0, 2 * Math.PI);
          ctx.stroke();
          break;
      }
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    particles = alive;
    if (particles.length || splats.length) {
      rafId = requestAnimationFrame(draw);
    } else {
      rafId = null;
      ctx.clearRect(0, 0, W, H);
    }
  };

  const spawn = (list) => {
    particles.push(...list);
    if (particles.length > 220) particles.splice(0, particles.length - 220);
    if (!rafId) rafId = requestAnimationFrame(draw);
  };

  const calmBurst = (x, y, scale) => {
    const count = Math.round((reducedMotion ? 4 : 10) * scale);
    const list = [];
    for (let i = 0; i < count; i++) {
      const heart = 0.25 > Math.random();
      const ang = rand(-Math.PI, 0);
      const spd = rand(2, 6) * scale;
      list.push({
        kind: heart ? 'emoji' : 'chunk',
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - (heart ? 1 : 2),
        r: heart ? rand(8, 12) : rand(2, 4.5),
        rot: rand(0, 6),
        vr: rand(-0.1, 0.1),
        life: 0,
        max: Math.round(rand(45, 75)),
        color: pickOne(CHUNK_COLORS),
        g: heart ? -0.03 : 0.25,
        text: heart ? pickOne(['💗', '🤍', '🧡']) : undefined,
      });
    }
    return list;
  };

  const loudBurst = (x, y, scale) => {
    const base = (Math.hypot(window.innerWidth, window.innerHeight) / 55) * scale;
    const density = particles.length > 120 ? 0.4 : 1;
    const count = Math.round((reducedMotion ? 6 : 18) * scale * density);
    const list = [];
    for (let i = 0; i < count; i++) {
      const ang = rand(0, 2 * Math.PI);
      const spd = rand(0.35, 1) * base;
      const kind = pickOne(['chunk', 'chunk', 'chunk', 'confetti', 'confetti', 'star', 'heart', 'emoji']);
      list.push({
        kind,
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - rand(2, 6),
        r: kind === 'chunk' ? rand(4, 12) : kind === 'emoji' || kind === 'heart' ? rand(10, 18) : rand(4, 9),
        rot: rand(0, 6),
        vr: rand(-0.3, 0.3),
        life: 0,
        max: Math.round(rand(55, 95)),
        color: kind === 'chunk' ? pickOne(CHUNK_COLORS) : kind === 'star' ? pickOne(['#ffe600', '#fff', '#ffd23f']) : pickOne(LOUD_COLORS),
        g: kind === 'confetti' ? 0.12 : 0.32,
        text: kind === 'emoji' ? pickOne(EMOJIS) : kind === 'heart' ? pickOne(['💖', '💕', '💗']) : undefined,
        splat: kind === 'chunk' && 0.25 > Math.random(),
      });
    }
    return list;
  };

  return {
    el: canvas,
    burst(x, y, scale = 1) {
      spawn(calm ? calmBurst(x, y, scale) : loudBurst(x, y, scale));
    },
    mega(x, y) {
      if (calm) {
        spawn([
          ...Array.from({ length: reducedMotion ? 6 : 16 }, (_, i) => {
            const ang = (i / 16) * Math.PI * 2;
            return {
              kind: 'emoji', x, y,
              vx: 3 * Math.cos(ang),
              vy: 3 * Math.sin(ang) - 1.5,
              r: rand(9, 14), rot: 0, vr: 0, life: 0, max: 90,
              color: '#fff', g: -0.04,
              text: pickOne(['💗', '🤍', '🧡', '✨']),
            };
          }),
          ...calmBurst(x, y, 1.4),
        ]);
        return;
      }
      const W = window.innerWidth;
      const rain = [];
      const count = reducedMotion ? 16 : 50;
      for (let i = 0; i < count; i++) {
        rain.push({
          kind: 0.8 > Math.random() ? 'confetti' : 'emoji',
          x: rand(0, W),
          y: rand(-200, -10),
          vx: rand(-2, 2),
          vy: rand(2, 7),
          r: rand(5, 12),
          rot: rand(0, 6),
          vr: rand(-0.25, 0.25),
          life: 0,
          max: Math.round(rand(120, 190)),
          color: pickOne(LOUD_COLORS),
          g: 0.08,
          text: pickOne(EMOJIS),
        });
      }
      spawn([
        { kind: 'ring', x, y, vx: 0, vy: 0, r: 20, rot: 0, vr: 0, life: 0, max: 45, color: '#ffe600', g: 0 },
        ...loudBurst(x, y, 1.6),
        ...rain,
      ]);
    },
    destroy() {
      window.removeEventListener('resize', resize);
      if (rafId) cancelAnimationFrame(rafId);
    },
  };
}
