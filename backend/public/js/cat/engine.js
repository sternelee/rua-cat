/*
 * The 3D cat engine: WebGL fur-shell renderer + the whole animation system
 * (petting/combing, mood faces, blinking, sleeping, purring, stealing the
 * potato, crumb particles), ported 1:1 from the original component.
 *
 * createCat({ onPet, onSteal }) → {
 *   el,                       // .animeCat element (still image + 2 canvases)
 *   mouth(), potato(), hit(x, y),   // geometry queries in client coords
 *   setMood(m), setHolding(b),      // 'idle' | 'eating' | 'wide'
 *   destroy(),
 * }
 */
import { VERT, FRAG } from './shaders.js?v=4';
import { Spring, clamp, damp } from './spring.js?v=4';
import { purr } from '../audio.js?v=4';

// Pivots in model space (must match the constants baked into the shaders).
const HEAD_PIVOT = [-0.03, 0, 0.3];
const BODY_PIVOT = [-0.02, 0, -0.1];

export function createCat({ onPet, onSteal } = {}) {
  // --- DOM -------------------------------------------------------------------
  const el = document.createElement('div');
  el.className = 'animeCat';
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', 'A chubby fold-eared cat with a sooty face hugging a roasted sweet potato');
  const still = document.createElement('img');
  still.className = 'animeCatStill';
  still.src = '/cat/still.webp';
  still.alt = '';
  still.draggable = false;
  const glCanvas = document.createElement('canvas');
  const fxCanvas = document.createElement('canvas');
  fxCanvas.className = 'animeCatFx';
  el.append(still, glCanvas, fxCanvas);

  // Live props (the original forwarded React props through a ref).
  const live = { mood: 'idle', holding: false, onPet, onSteal };

  // Mouth position in clip-ish space, refreshed every frame; the initial
  // value matches the original.
  let mouthPos = [-0.068 / (0.8 * 1.12), 0.34375];

  // Client coords → world XZ on the cat plane.
  const toWorld = (clientX, clientY) => {
    const rect = glCanvas.getBoundingClientRect();
    if (!rect || !rect.width) return null;
    const k = 6.05 / 6.5;
    return {
      x: (((clientX - rect.left) / rect.width) * 2 - 1) * 1.12 * (rect.width / rect.height) * k,
      z: 0.03 + (1 - ((clientY - rect.top) / rect.height) * 2) * 1.12 * k,
    };
  };
  // Rough "on the cat" test (body or head ellipse).
  const overCat = (x, z) =>
    ((x + 0.02) / 0.7) ** 2 + ((z + 0.32) / 0.66) ** 2 < 1 ||
    ((x + 0.03) / 0.52) ** 2 + ((z - 0.58) / 0.42) ** 2 < 1;

  function mouth() {
    const rect = glCanvas.getBoundingClientRect();
    if (!rect || !rect.width) return null;
    const [mx, mz] = mouthPos;
    return {
      x: rect.left + ((mx + 1) / 2) * rect.width,
      y: rect.top + ((1 - mz) / 2) * rect.height,
      r: Math.max(40, 0.8 * rect.height * 0.13),
    };
  }
  function potato() {
    const rect = glCanvas.getBoundingClientRect();
    if (!rect || !rect.width) return null;
    const scale = (rect.height / 2.24) * (6.5 / 5.96);
    return {
      x: rect.left + rect.width / 2 + -0.072 * scale,
      y: rect.top + rect.height / 2 - -0.13 * scale,
      w: 0.6 * scale,
      h: 0.9 * scale,
    };
  }
  function hit(clientX, clientY) {
    const p = toWorld(clientX, clientY);
    return !!p && overCat(p.x, p.z);
  }

  // --- engine init (the original mount effect) --------------------------------
  const lowPower =
    window.matchMedia?.('(pointer: coarse)').matches ||
    (navigator.hardwareConcurrency ?? 8) <= 4;
  const glOpts = {
    antialias: !lowPower,
    depth: true,
    premultipliedAlpha: true,
    powerPreference: 'high-performance',
  };
  const gl = glCanvas.getContext('webgl2', glOpts) || glCanvas.getContext('webgl', glOpts);
  if (!gl) {
    return { el, mouth, potato, hit, setMood() {}, setHolding() {}, destroy() {} };
  }

  let destroyed = false;
  let loaded = false;

  const program = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);

  const uni = {
    cam: gl.getUniformLocation(program, 'uCam'),
    proj: gl.getUniformLocation(program, 'uProj'),
    body: gl.getUniformLocation(program, 'uBody'),
    head: gl.getUniformLocation(program, 'uHead'),
    misc: gl.getUniformLocation(program, 'uMisc'),
    ptr: gl.getUniformLocation(program, 'uPtr'),
    face: gl.getUniformLocation(program, 'uFace'),
    fx: gl.getUniformLocation(program, 'uFx'),
    act: gl.getUniformLocation(program, 'uAct'),
    steal: gl.getUniformLocation(program, 'uSteal'),
    cry: gl.getUniformLocation(program, 'uCry'),
  };
  ['uTex', 'uFur', 'uComb', 'uFaces'].forEach((name, i) =>
    gl.uniform1i(gl.getUniformLocation(program, name), i));
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);

  const makeTexture = (unit, image, repeat, mip) => {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (image) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    return tex;
  };

  // Unit 1: per-strand randomness (LCG noise, NEAREST).
  makeTexture(1, null, true, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, (() => {
    const data = new Uint8Array(262144);
    let seed = 873713;
    for (let i = 0; i < data.length; i++) {
      data[i] = (seed = (Math.imul(seed, 1664525) + 0x3c6ef35f) >>> 0) >>> 24;
    }
    return data;
  })());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);

  // Unit 2: the comb field — direction + freshness of the last strokes.
  const combX = new Float32Array(16384);
  const combZ = new Float32Array(16384);
  const combAmt = new Float32Array(16384);
  const combPixels = new Uint8Array(65536);
  for (let i = 0; i < combPixels.length; i += 4) combPixels[i] = combPixels[i + 1] = 128;
  let combDirty = false;
  makeTexture(2, null, false, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 128, 128, 0, gl.RGBA, gl.UNSIGNED_BYTE, combPixels);

  let indexCount = 0;
  let modelMesh = null;
  const makeMesh = (verts, idx) => {
    const vb = gl.createBuffer();
    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    return { vb, ib, n: idx.length };
  };
  const bindMesh = (mesh) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vb);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ib);
    [['aP', 4, gl.SHORT, 0], ['aN', 4, gl.BYTE, 8], ['aU', 2, gl.UNSIGNED_SHORT, 12]]
      .forEach(([name, size, type, offset]) => {
        const loc = gl.getAttribLocation(program, name);
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, type, true, 16, offset);
      });
  };

  // Whiskers: soft ribbons fanned out on both cheeks (built procedurally).
  const whiskerMesh = (() => {
    const strands = [];
    for (const side of [-1, 1]) {
      [22, 9, -5, -19].forEach((ang, i) =>
        strands.push({
          root: [side * (0.115 + 0.012 * i), 0.012 - 0.024 * i],
          ang: side > 0 ? ang : 180 - ang,
          len: 0.5 - 0.035 * Math.abs(i - 1.2),
          y0: -0.455 + 0.006 * i,
        }));
      [66].forEach((ang, i) =>
        strands.push({
          root: [side * (0.21 + 0.04 * i), 0.22],
          ang: side > 0 ? ang : 180 - ang,
          len: 0.11,
          y0: -0.37,
        }));
    }
    const buf = new ArrayBuffer(16 * (15 * strands.length * 2));
    const view = new DataView(buf);
    const idx = new Uint16Array(14 * strands.length * 6);
    let v = 0;
    let f = 0;
    for (const s of strands) {
      const rad = (s.ang * Math.PI) / 180;
      for (let i = 0; i <= 14; i++) {
        const t = i / 14;
        const bx = s.root[0] + Math.cos(rad) * s.len * t;
        const bz = s.root[1] + Math.sin(rad) * s.len * t - 0.07 * t * t * s.len * 2;
        const by = s.y0 - 0.05 * Math.sin(t * Math.PI * 0.9) + 0.22 * t * t;
        const dx = Math.cos(rad);
        const dz = Math.sin(rad) - 0.28 * t;
        const dl = Math.hypot(dx, dz);
        const half = 0.0058 * (1 - 0.8 * t) + 9e-4;
        for (const side of [-1, 1]) {
          const px = bx + (-dz / dl) * half * side;
          const pz = bz + (dx / dl) * half * side;
          const o = 16 * v;
          view.setInt16(o, Math.round((-0.05 + 0.9701373249726354 * px - -0.24255632478857206 * pz) * 32767), true);
          view.setInt16(o + 2, Math.round(32767 * by), true);
          view.setInt16(o + 4, Math.round((0.47 + -0.24255632478857206 * px + 0.9701373249726354 * pz) * 32767), true);
          view.setInt8(o + 9, -127);
          view.setInt8(o + 11, Math.round(127 * t));
          view.setUint16(o + 12, side < 0 ? 0 : 65535, true);
          view.setUint16(o + 14, Math.round(65535 * t), true);
          v++;
        }
        if (i < 14) {
          const e = v - 2;
          idx.set([e, e + 1, e + 2, e + 1, e + 3, e + 2], f);
          f += 6;
        }
      }
    }
    return { buf, idx };
  })();
  const whiskers = makeMesh(whiskerMesh.buf, whiskerMesh.idx);

  const loadImage = (src) =>
    new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });

  (async () => {
    const [bin, catImg, facesImg] = await Promise.all([
      fetch('/cat/cat.bin').then((r) => r.arrayBuffer()),
      loadImage('/cat/cat.webp'),
      loadImage('/cat/faces.webp'),
    ]);
    if (destroyed) return;
    const [vertCount, idxCount] = new Uint32Array(bin, 0, 2);
    modelMesh = makeMesh(
      new Uint8Array(bin, 8, 16 * vertCount),
      new Uint16Array(bin, 8 + 16 * vertCount, idxCount),
    );
    indexCount = idxCount;
    const maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), 2048);
    let texImage = catImg;
    if (catImg.width > maxSize) {
      const c = document.createElement('canvas');
      c.width = c.height = maxSize;
      c.getContext('2d').drawImage(catImg, 0, 0, maxSize, maxSize);
      texImage = c;
    }
    makeTexture(0, texImage, false, true);
    makeTexture(3, facesImg, false, false);
    loaded = true;
    glCanvas.dataset.ready = '1';
  })().catch(() => {});

  // --- pointer state -----------------------------------------------------------
  const ptr = { x: 0, z: 0.6, px: 0, pz: 0.6, down: false, over: false, seen: false, movedAt: -1e9 };
  const onPointerMove = (e) => {
    const p = toWorld(e.clientX, e.clientY);
    if (!p) return;
    if (Math.hypot(p.x - ptr.x, p.z - ptr.z) > 0.003) ptr.movedAt = performance.now();
    ptr.x = p.x;
    ptr.z = p.z;
    ptr.seen = true;
    ptr.over = overCat(p.x, p.z);
  };
  const overPotato = (x, z) => ((x + 0.05) / 0.27) ** 2 + ((z - 0.03) / 0.42) ** 2 < 1;
  let stealing = false;
  const onPointerDown = (e) => {
    onPointerMove(e);
    ptr.px = ptr.x;
    ptr.pz = ptr.z;
    ptr.down = true;
    if (
      loaded &&
      !live.holding &&
      live.mood === 'idle' &&
      overPotato(ptr.x, ptr.z) &&
      !(e.target instanceof Element && e.target.closest('button, a, input, .basket'))
    ) {
      stealing = true;
      live.onSteal?.(true);
    }
  };
  const onPointerUp = (e) => {
    ptr.down = false;
    if (stealing) {
      stealing = false;
      postEatUntil = time + 1.6;
      squash.v += 1.2;
      live.onSteal?.(false);
    }
    if (e.pointerType !== 'mouse') ptr.over = false;
  };
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);

  // --- animation state -----------------------------------------------------------
  const squash = new Spring(2.6, 0.22);   // vertical bounce
  const tilt = new Spring(1.7, 0.2);      // sideways tilt from strokes
  const headTurnS = new Spring(2.2, 0.45);
  const leanS = new Spring(1.8, 0.6);
  const nodS = new Spring(3.2, 0.35);
  const tailLiftS = new Spring(3, 0.4);
  const bodyTurnS = new Spring(1.4, 0.7);
  const bodyPitchS = new Spring(1.4, 0.7);
  const wobbleS = new Spring(1.5, 0.25);

  let petLevel = 0;        // K  — purring / relaxed level
  let petFast = 0;         // Z  — quick reaction to strokes
  let petSpeed = 0;        // J
  let dentX = 0;           // Q  — hand dent direction
  let dentZ = 0;           // ee
  let eyeCell = 1;         // et — current eye patch
  let eyeMix = 0;          // ea
  let mouthCell = 1;       // en
  let mouthMix = 0;        // er
  let light = 0.25;        // eo
  let petStreak = 0;       // es
  let postEatUntil = 0;    // ei
  let blinkIn = 2;         // el — countdown to next blink
  let blinkAt = 0;         // ec
  let petFxTimer = 0;      // eh
  let prevMood = 'idle';   // ed
  let time = 0;            // eu
  let dozeIn = 4 + 3 * Math.random(); // em
  let dozeT = -1;          // ef — position inside the doze cycle
  const offerS = new Spring(2, 0.55);   // ep — holding potato out
  const wakeS = new Spring(1.6, 0.7);   // ex
  const whiskerS = new Spring(3.4, 0.25); // eg
  let stealT = 0;          // ev — potato-taken amount
  let cryT = 0;            // ey — sadness amount
  let prevChew = 0;        // ew
  const crumbs = [];       // eb
  const fxCtx = fxCanvas.getContext('2d') || null;
  let shells = lowPower ? 14 : 22; // eM
  let frameAvg = 0.016;    // ek
  let resScale = lowPower ? 0.75 : 1; // eR
  let lastAdapt = 0;       // eT

  const resize = () => {
    const rect = glCanvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2) * resScale;
    const w = Math.max(1, Math.round(rect.width * dpr));
    const hgt = Math.max(1, Math.round(rect.height * dpr));
    if (glCanvas.width !== w || glCanvas.height !== hgt) {
      glCanvas.width = w;
      glCanvas.height = hgt;
    }
    gl.viewport(0, 0, w, hgt);
    if (fxCanvas.width !== w || fxCanvas.height !== hgt) {
      fxCanvas.width = w;
      fxCanvas.height = hgt;
    }
  };
  const resizeObs = new ResizeObserver(resize);
  resizeObs.observe(glCanvas);
  resize();

  // Comb field update + upload (runs every frame).
  const updateComb = (dt, petting, vx, vz) => {
    const speed = Math.hypot(vx, vz);
    if (petting && speed > 0.04) {
      const dirX = vx / speed;
      const dirZ = vz / speed;
      const strength = Math.min(1, speed / 0.5);
      const cx = ((ptr.x + 0.8) / 1.6) * 128;
      const cz = ((ptr.z + 1) / 2) * 128;
      for (let row = Math.max(0, Math.floor(cz - 13)); row <= Math.min(127, Math.ceil(cz + 13)); row++) {
        for (let col = Math.max(0, Math.floor(cx - 13)); col <= Math.min(127, Math.ceil(cx + 13)); col++) {
          const ox = ((col + 0.5 - cx) / 128) * 1.6;
          const oz = ((row + 0.5 - cz) / 128) * 2;
          const fall = Math.exp(-(ox * ox + oz * oz) / 0.009);
          if (fall < 0.02) continue;
          const idx = 128 * row + col;
          const k = 0.45 * fall;
          combX[idx] += (dirX - combX[idx]) * k;
          combZ[idx] += (dirZ - combZ[idx]) * k;
          combAmt[idx] = Math.max(combAmt[idx], fall * strength);
        }
      }
      combDirty = true;
    }
    if (!combDirty) return;
    const decay = Math.exp(-dt / 9);
    let any = false;
    for (let i = 0; i < combAmt.length; i++) {
      const v = (combAmt[i] *= decay);
      if (v > 0.004) any = true;
      combPixels[4 * i] = 128 + 127 * combX[i];
      combPixels[4 * i + 1] = 128 + 127 * combZ[i];
      combPixels[4 * i + 3] = 255 * v;
    }
    combDirty = any;
    gl.activeTexture(gl.TEXTURE2);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 128, 128, gl.RGBA, gl.UNSIGNED_BYTE, combPixels);
  };

  let rafId = 0;
  let lastT = performance.now();

  const frame = (t) => {
    rafId = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (t - lastT) / 1e3);
    lastT = t;
    if (!loaded) return;
    time += dt;
    const mood = live.mood;
    const petting =
      ptr.over &&
      !live.holding &&
      !stealing &&
      t - ptr.movedAt < 320 &&
      !(stealT < 0.5 && overPotato(ptr.x, ptr.z));
    const vx = (ptr.x - ptr.px) / Math.max(dt, 0.001);
    const vz = (ptr.z - ptr.pz) / Math.max(dt, 0.001);
    ptr.px = ptr.x;
    ptr.pz = ptr.z;
    const speed = Math.hypot(vx, vz);
    petLevel = damp(petLevel, +!!petting, dt, petting ? 0.12 : 0.55);
    petFast = damp(petFast, +!!petting, dt, petting ? 0.07 : 0.16);
    petSpeed = damp(petSpeed, petting ? clamp(speed / 3.6, 0, 1) : 0, dt, 0.2);
    dentX = damp(dentX, petting ? clamp(0.03 * vx, -0.1, 0.1) : 0, dt, 0.09);
    dentZ = damp(dentZ, petting ? clamp(0.03 * vz, -0.1, 0.1) : 0, dt, 0.09);
    updateComb(dt, petting, vx, vz);
    if (petting) {
      tilt.v += 0.8 * clamp(vx, -6, 6) * dt * 0.72 * 60;
      petFxTimer += dt * (0.6 + 2 * petSpeed);
      if (petFxTimer > 0.42) {
        petFxTimer = 0;
        const rect = glCanvas.getBoundingClientRect();
        const k = 6.5 / 6.05;
        live.onPet?.(
          rect.left + (((ptr.x - 0) * k) / (1.12 * (rect.width / rect.height)) + 1) * 0.5 * rect.width,
          rect.top + (1 - ((ptr.z - 0.03) * k) / 1.12) * 0.5 * rect.height,
        );
      }
    }
    if (mood !== prevMood) {
      if (mood === 'eating') {
        squash.v += 1.5;
        nodS.v -= 0.4;
        wobbleS.v += 3;
      } else if (mood === 'wide') {
        squash.v -= 0.7;
        tailLiftS.v += 0.2;
      } else if (prevMood === 'eating') {
        postEatUntil = time + 1.6;
      }
      prevMood = mood;
    }
    const potatoDist = Math.hypot(ptr.x + 0.05, ptr.z - 0.07);
    stealT = damp(stealT, +!!stealing, dt, 0.07);
    cryT = damp(cryT, stealing ? clamp((potatoDist - 0.12) / 0.85, 0.12, 1) : 0, dt, stealing ? 0.14 : 0.3);
    // Doze cycle: yawn → sleep → wake, only while idle and untouched.
    if (mood !== 'idle' || petting || stealing || !(cryT < 0.05)) {
      dozeT = -1;
      dozeIn = Math.max(dozeIn, 3);
    } else if (dozeT < 0) {
      dozeIn -= dt;
      if (dozeIn < 0) dozeT = 0;
    } else {
      dozeT += dt;
      if (dozeT > 5.6) {
        dozeT = -1;
        dozeIn = 6 + 6 * Math.random();
      }
    }
    const dozing = dozeT > 0.1 && dozeT < 1.25;
    const sleeping = dozeT >= 1.25 && dozeT < 3.3;
    const waking = dozeT >= 3.3 && dozeT < 5;
    const chewing = mood === 'eating' || (dozeT > 0.35 && dozeT < 1.25);
    purr(petLevel);
    blinkIn -= dt;
    if (blinkIn < 0) {
      blinkIn = 2.2 + 3.8 * Math.random();
      blinkAt = time + 0.14;
    }
    const blissful = ((petStreak = petting ? petStreak + dt : petLevel < 0.3 ? 0 : petStreak) > 1.5 && petLevel > 0.3) || time < postEatUntil;
    const content = petLevel > 0.35 || chewing;
    // eye / mouth patch selection (cells in the faces atlas)
    const eyeTarget =
      cryT > 0.04 ? 3
        : mood === 'wide' || waking ? 2
          : blissful || dozing ? 1
            : content ? 0
              : time < blinkAt ? 1
                : -1;
    if (eyeTarget >= 0) eyeCell = eyeTarget;
    eyeMix = damp(eyeMix, +(eyeTarget === eyeCell), dt, 0.035);
    const mouthTarget =
      cryT > 0.04 ? (cryT > 0.8 ? 0 : 3)
        : mood === 'wide' ? 0
          : chewing ? (Math.sin(17 * time) > -0.2 ? 0 : -1)
            : sleeping || waking ? 2
              : blissful ? 1
                : petLevel > 0.35 ? 2
                  : -1;
    if (mouthTarget >= 0) mouthCell = mouthTarget;
    mouthMix = damp(mouthMix, +(mouthTarget === mouthCell), dt, 0.035);
    light = damp(
      light,
      clamp(0.2 + 0.8 * Math.max(petLevel, +!!chewing, +!!blissful, 0.6 * (mood === 'wide')), 0, 1),
      dt,
      0.15,
    );
    const breath = 0.011 * Math.sin(2 * time);
    const bounce =
      squash.step(petFast * (0.03 + 0.025 * clamp((0.9 - ptr.z) / 1.6, 0, 1)), dt) +
      (chewing ? 0.012 * Math.abs(Math.sin(17 * time)) : 0) +
      (waking ? 0.02 * Math.abs(Math.sin(9 * dozeT)) : 0);
    const tiltX =
      tilt.step(waking ? 0.45 * Math.sin(9 * dozeT) : 0, dt) +
      0.035 * Math.sin(41 * time) * cryT * cryT;
    const ptrNX = ptr.seen ? clamp((ptr.x + 0.02) / 1.3, -1, 1) : 0;
    const ptrNZ = ptr.seen ? clamp((ptr.z - 0.3) / 1.4, -1, 1) : 0;
    const headTurn =
      headTurnS.step(
        petting ? 0.12 * clamp((ptr.x + 0.03) / 0.5, -1, 1)
          : waking ? -0.17
            : sleeping ? 0.05 * Math.sin(5 * dozeT)
              : 0.03 * Math.sin(0.8 * time),
        dt,
      ) - 0.05 * tiltX;
    const lean = leanS.step(mood === 'wide' ? 0.3 * ptrNX : ptrNX * (0.16 - 0.04 * stealT), dt);
    const nod =
      nodS.step(mood === 'wide' ? 0.025 : dozing ? -0.045 : petting && ptr.z > 0.5 ? -0.03 : 0, dt) +
      (chewing ? 0.008 * Math.sin(17 * time) : 0);
    const tailLift =
      tailLiftS.step(mood === 'wide' ? 0.03 : dozing ? 0.1 : 0.02 * !!waking, dt) +
      0.004 * Math.sin(2 * time + 0.6);
    const bodyTurn = bodyTurnS.step(ptrNX * (waking ? 0.12 : 0.3 - 0.24 * stealT) + 0.05 * Math.sin(0.5 * time), dt);
    const bodyPitch = bodyPitchS.step(dozing ? 0.07 : waking ? 0.1 : -(0.09 * ptrNZ), dt);
    const offer = offerS.step(+!!waking, dt);
    const wake = wakeS.step(+!!waking, dt);
    const whiskerBase = 0.6 * lean + 0.25 * tiltX;
    const whiskerTwitch = whiskerS.step(whiskerBase + 0.5 * (Math.sin(1.3 * time) > 0.97), dt) - whiskerBase;
    const camZoom = 1.12 * (1 - 0.06 * wake);
    const stealReach = Math.min(0.07, 0.14 * potatoDist) * stealT * (1 + 0.2 * Math.sin(8 * time));
    const wobble = wobbleS.step(0, dt);
    const tailWag =
      Math.sin(time * (1.7 + 2.4 * petLevel)) * (0.22 + 0.16 * petLevel) +
      0.05 * Math.sin(3.1 * time) +
      0.12 * wobble -
      0.1 * tiltX;
    const scaleX = 1 - 0.6 * breath + 0.75 * bounce;
    const scaleY = 1 + breath - bounce;
    const aspect = glCanvas.width / glCanvas.height;

    // Track the mouth through all the body transforms (for feeding + crumbs).
    {
      const rot2 = (x, y, a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
      let mx = -0.068 - HEAD_PIVOT[0];
      let my = -0.452;
      let mz = 0.415 - HEAD_PIVOT[2];
      [mx, mz] = rot2(mx, mz, headTurn);
      [mx, my] = rot2(mx, my, lean);
      mx += HEAD_PIVOT[0];
      const up = Math.max(0, ((mz += HEAD_PIVOT[2] + nod) - -0.952) / 1.9);
      mz = -0.952 + (mz - -0.952) * scaleY;
      mx = -0.05 + (mx + 0.05) * scaleX + tiltX * up ** 1.35 * 0.1;
      my *= scaleX;
      mx -= BODY_PIVOT[0];
      mz -= BODY_PIVOT[2];
      [mx, my] = rot2(mx, my, bodyTurn);
      [my, mz] = rot2(my, mz, bodyPitch);
      mx += BODY_PIVOT[0];
      mz += BODY_PIVOT[2];
      const depth = my + 6.5;
      mouthPos = [
        ((mx - 0) * 6.5) / (camZoom * aspect) / depth,
        ((mz - 0.03) * 6.5) / camZoom / depth,
      ];
    }

    // Crumb particles on the fx canvas while chewing.
    if (fxCtx) {
      const w = fxCanvas.width;
      const hgt = fxCanvas.height;
      const k = hgt / 650;
      const chew = chewing ? Math.sin(17 * time) : -1;
      if (chewing && chew > 0 && prevChew <= 0) {
        const [mx, mz] = mouthPos;
        for (let i = 0; i < 3; i++) {
          const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.6;
          const spd = (90 + 170 * Math.random()) * k;
          crumbs.push({
            x: ((mx + 1) / 2) * w + (Math.random() - 0.5) * 26 * k,
            y: ((1 - mz) / 2) * hgt + 14 * k,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd * 0.7,
            r: (2.2 + 3 * Math.random()) * k,
            life: 0.55 + 0.35 * Math.random(),
            c: ['#ffd23e', '#ffdf6b', '#f5b32c', '#fff1a8', '#7a4a3c'][Math.floor(5 * Math.random())],
          });
        }
      }
      prevChew = chew;
      if (crumbs.length || fxCanvas.dataset.dirty) {
        fxCtx.clearRect(0, 0, w, hgt);
        fxCanvas.dataset.dirty = crumbs.length ? '1' : '';
        for (let i = crumbs.length - 1; i >= 0; i--) {
          const c = crumbs[i];
          c.life -= dt;
          if (c.life <= 0) {
            crumbs.splice(i, 1);
            continue;
          }
          c.vy += 900 * k * dt;
          c.x += c.vx * dt;
          c.y += c.vy * dt;
          fxCtx.globalAlpha = Math.min(1, 4 * c.life);
          fxCtx.fillStyle = c.c;
          fxCtx.beginPath();
          fxCtx.ellipse(c.x, c.y, c.r, 0.8 * c.r, 0.05 * c.x, 0, 2 * Math.PI);
          fxCtx.fill();
        }
        fxCtx.globalAlpha = 1;
      }
    }

    gl.uniform4f(uni.proj, 6.5 / (camZoom * aspect), 6.5 / camZoom, 2, 12);
    gl.uniform4f(uni.act, offer, 0.12 * whiskerTwitch, 0.004 * Math.sin(2.3 * time) - 0.02 * Math.abs(whiskerTwitch), 0);
    gl.uniform4f(uni.body, scaleX, scaleY, tiltX, bodyTurn);
    gl.uniform4f(uni.head, headTurn, lean, nod, bodyPitch);
    gl.uniform4f(uni.misc, tailWag, tailLift, petFast, 0.036);
    gl.uniform4f(uni.ptr, ptr.x, ptr.z, dentX, dentZ);
    gl.uniform4f(uni.face, eyeCell, eyeMix, mouthCell, mouthMix);
    gl.uniform4f(
      uni.steal,
      stealT,
      ((ptr.x + 0.05) / (potatoDist || 1)) * stealReach,
      ((ptr.z - 0.07) / (potatoDist || 1)) * stealReach,
      0,
    );
    gl.uniform4f(uni.cry, cryT, time, stealT, 0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.cullFace(gl.BACK);
    gl.enable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    bindMesh(modelMesh);
    // Adaptive quality: drop resolution / shell count if frames run long.
    frameAvg = damp(frameAvg, dt, dt, 1.5);
    if (time > 1.2 && time - lastAdapt > 1 && frameAvg > 0.024 && (resScale > 0.55 || shells > 8)) {
      if (resScale > 0.55 && (resScale > 0.8 || shells <= 12)) {
        resScale = Math.max(0.55, resScale - 0.15);
        resize();
      } else {
        shells = Math.max(8, shells - 4);
      }
      lastAdapt = time;
      frameAvg = 0.016;
    }
    for (let i = 0; i <= shells; i++) {
      const shell = i / shells;
      gl.uniform4f(uni.cam, 0, 0.03, 6.5, shell);
      gl.uniform4f(uni.fx, light, shell, 1150, 0);
      gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);
    }
    bindMesh(whiskers);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.uniform4f(uni.cam, 0, 0.03, 6.5, 0);
    gl.uniform4f(uni.fx, light, 0, 1150, 1);
    gl.drawElements(gl.TRIANGLES, whiskers.n, gl.UNSIGNED_SHORT, 0);
  };
  rafId = requestAnimationFrame(frame);

  function destroy() {
    destroyed = true;
    cancelAnimationFrame(rafId);
    resizeObs.disconnect();
    purr(0);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
  }

  return {
    el,
    mouth,
    potato,
    hit,
    setMood: (m) => { live.mood = m; },
    setHolding: (b) => { live.holding = b; },
    destroy,
  };
}
