/**
 * 3D 猫咪引擎(小程序版):WebGL 毛发渲染 + 完整动画系统,移植自网页版
 * public/js/cat/engine.js。差异:
 * - canvas 节点由页面传入(<Canvas type="webgl"> / <Canvas type="2d">)
 * - 图片用 canvas.createImage() 加载,模型用 Taro.request(arraybuffer)
 * - rAF 用 canvas.requestAnimationFrame
 * - 触摸由页面通过 touch(x, y, phase) 转发,坐标为 viewport client 坐标
 */
import Taro from '@tarojs/taro'
import { VERT, FRAG } from './shaders'
import { Spring, clamp, damp } from './spring'
import { purr } from '../audio'
import { API_BASE } from '../config'

// 与着色器中常量一致的模型空间 pivot。
const HEAD_PIVOT = [-0.03, 0, 0.3]
const BODY_PIVOT = [-0.02, 0, -0.1]

const now = () => (globalThis as any).performance?.now?.() ?? Date.now()

export interface CatRect {
  left: number
  top: number
  width: number
  height: number
}

export interface CatEngineOptions {
  canvas: any // webgl canvas 节点,铺满整个舞台
  rect: CatRect // 画布(舞台)的 client rect
  catRect: CatRect // 猫视图在舞台内的 client rect(子视口)
  dpr: number
  onPet?: (x: number, y: number) => void
  onSteal?: (taken: boolean) => void
  onReady?: () => void
}

export type TouchPhase = 'down' | 'move' | 'up'
export type HandPose = 'open' | 'hold' | 'grip'

export function createCatEngine(opts: CatEngineOptions) {
  const { canvas: glCanvas, rect, catRect, dpr, onPet, onSteal, onReady } = opts

  const live = { mood: 'idle', holding: false }

  let mouthPos = [-0.068 / (0.8 * 1.12), 0.34375]

  const toWorld = (clientX: number, clientY: number) => {
    if (!catRect.width) return null
    const k = 6.05 / 6.5
    return {
      x: (((clientX - catRect.left) / catRect.width) * 2 - 1) * 1.12 * (catRect.width / catRect.height) * k,
      z: 0.03 + (1 - ((clientY - catRect.top) / catRect.height) * 2) * 1.12 * k,
    }
  }
  const overCat = (x: number, z: number) =>
    ((x + 0.02) / 0.7) ** 2 + ((z + 0.32) / 0.66) ** 2 < 1 ||
    ((x + 0.03) / 0.52) ** 2 + ((z - 0.58) / 0.42) ** 2 < 1

  function mouth() {
    if (!catRect.width) return null
    const [mx, mz] = mouthPos
    return {
      x: catRect.left + ((mx + 1) / 2) * catRect.width,
      y: catRect.top + ((1 - mz) / 2) * catRect.height,
      r: Math.max(40, 0.8 * catRect.height * 0.13),
    }
  }
  function potato() {
    if (!catRect.width) return null
    const scale = (catRect.height / 2.24) * (6.5 / 5.96)
    return {
      x: catRect.left + catRect.width / 2 + -0.072 * scale,
      y: catRect.top + catRect.height / 2 - -0.13 * scale,
      w: 0.6 * scale,
      h: 0.9 * scale,
    }
  }
  function hit(clientX: number, clientY: number) {
    const p = toWorld(clientX, clientY)
    return !!p && overCat(p.x, p.z)
  }

  const gl = glCanvas.getContext('webgl', {
    antialias: false,
    depth: true,
    premultipliedAlpha: true,
    // 必须显式开启透明：部分安卓真机的 WebGL 默认是不透明黑色，
    // clearColor(0,0,0,0) 的 alpha 会被丢弃，画布直接盖住背景和篮子。
    alpha: true,
    // 保留绘制缓冲：安卓合成器可能在一帧内多次读取画布，缓冲被清空后
    // 会读到空白，表现为猫动起来只刷新局部区域。
    preserveDrawingBuffer: true,
  })
  // 临时诊断：打印真机 WebGL 能力，定位移动端渲染问题。
  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info')
    console.log('[spcat-gl] RENDERER:', dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'N/A')
    console.log('[spcat-gl] VENDOR:', dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : 'N/A')
    console.log('[spcat-gl] VERSION:', gl.getParameter(gl.VERSION))
    console.log('[spcat-gl] GLSL:', gl.getParameter(gl.SHADING_LANGUAGE_VERSION))
    console.log('[spcat-gl] MAX_TEXTURE_SIZE:', gl.getParameter(gl.MAX_TEXTURE_SIZE))
    console.log('[spcat-gl] DEPTH_BITS:', gl.getParameter(gl.DEPTH_BITS))
    console.log('[spcat-gl] MAX_VERTEX_UNIFORM_VECTORS:', gl.getParameter(gl.MAX_VERTEX_UNIFORM_VECTORS))
    console.log('[spcat-gl] MAX_VARYING_VECTORS:', gl.getParameter(gl.MAX_VARYING_VECTORS))
    console.log('[spcat-gl] GL_ERROR:', gl.getError())
  } catch (e) {
    console.log('[spcat-gl] 诊断失败:', e)
  }
  if (!gl) {
    return {
      mouth, potato, hit,
      touch() {}, setMood() {}, setHolding() {}, destroy() {},
      setHand() {}, setStolen() {}, setBubble() {}, spawnFx() {},
      burst() {}, mega() {},
    }
  }

  let destroyed = false
  let loaded = false

  const program = gl.createProgram()
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, src)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(shader))
    gl.attachShader(program, shader)
  }
  gl.linkProgram(program)
  gl.useProgram(program)

  const uni: Record<string, any> = {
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
    pass: gl.getUniformLocation(program, 'uPass'),
  }
  ;['uTex', 'uFur', 'uComb', 'uFaces'].forEach((name, i) =>
    gl.uniform1i(gl.getUniformLocation(program, name), i))
  gl.enable(gl.DEPTH_TEST)
  gl.enable(gl.CULL_FACE)

  const makeTexture = (unit: number, image: any, repeat: boolean, mip: boolean) => {
    const tex = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    if (image) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
    if (mip) gl.generateMipmap(gl.TEXTURE_2D)
    return tex
  }

  // 单元 1:每根毛发丝的随机数(LCG,NEAREST)。
  const furNoiseTex = makeTexture(1, null, true, false)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, (() => {
    const data = new Uint8Array(262144)
    let seed = 873713
    for (let i = 0; i < data.length; i++) {
      data[i] = (seed = (Math.imul(seed, 1664525) + 0x3c6ef35f) >>> 0) >>> 24
    }
    return data
  })())
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)

  // 单元 2:梳毛场 —— 最近一次抚摸的方向 + 新鲜度。
  const combX = new Float32Array(16384)
  const combZ = new Float32Array(16384)
  const combAmt = new Float32Array(16384)
  const combPixels = new Uint8Array(65536)
  for (let i = 0; i < combPixels.length; i += 4) combPixels[i] = combPixels[i + 1] = 128
  let combDirty = false
  const combTex = makeTexture(2, null, false, false)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 128, 128, 0, gl.RGBA, gl.UNSIGNED_BYTE, combPixels)

  let indexCount = 0
  let modelMesh: any = null
  let catTex: any = null
  let facesTexGl: any = null
  const makeMesh = (verts: any, idx: any) => {
    const vb = gl.createBuffer()
    const ib = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, vb)
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW)
    return { vb, ib, n: idx.length }
  }
  const bindMesh = (mesh: any) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vb)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ib)
    ;([
      ['aP', 4, gl.SHORT, 0],
      ['aN', 4, gl.BYTE, 8],
      ['aU', 2, gl.UNSIGNED_SHORT, 12],
    ] as const).forEach(([name, size, type, offset]) => {
      const loc = gl.getAttribLocation(program, name)
      gl.enableVertexAttribArray(loc)
      gl.vertexAttribPointer(loc, size, type, true, 16, offset)
    })
  }

  // 胡须:两侧脸颊程序化生成的软条带。
  const whiskerMesh = (() => {
    const strands: { root: number[]; ang: number; len: number; y0: number }[] = []
    for (const side of [-1, 1]) {
      ;[22, 9, -5, -19].forEach((ang, i) =>
        strands.push({
          root: [side * (0.115 + 0.012 * i), 0.012 - 0.024 * i],
          ang: side > 0 ? ang : 180 - ang,
          len: 0.5 - 0.035 * Math.abs(i - 1.2),
          y0: -0.455 + 0.006 * i,
        }))
      ;[66].forEach((ang, i) =>
        strands.push({
          root: [side * (0.21 + 0.04 * i), 0.22],
          ang: side > 0 ? ang : 180 - ang,
          len: 0.11,
          y0: -0.37,
        }))
    }
    const buf = new ArrayBuffer(16 * (15 * strands.length * 2))
    const view = new DataView(buf)
    const idx = new Uint16Array(14 * strands.length * 6)
    let v = 0
    let f = 0
    for (const s of strands) {
      const rad = (s.ang * Math.PI) / 180
      for (let i = 0; i <= 14; i++) {
        const t = i / 14
        const bx = s.root[0] + Math.cos(rad) * s.len * t
        const bz = s.root[1] + Math.sin(rad) * s.len * t - 0.07 * t * t * s.len * 2
        const by = s.y0 - 0.05 * Math.sin(t * Math.PI * 0.9) + 0.22 * t * t
        const dx = Math.cos(rad)
        const dz = Math.sin(rad) - 0.28 * t
        const dl = Math.hypot(dx, dz)
        const half = 0.0058 * (1 - 0.8 * t) + 9e-4
        for (const side of [-1, 1]) {
          const px = bx + (-dz / dl) * half * side
          const pz = bz + (dx / dl) * half * side
          const o = 16 * v
          view.setInt16(o, Math.round((-0.05 + 0.9701373249726354 * px - -0.24255632478857206 * pz) * 32767), true)
          view.setInt16(o + 2, Math.round(32767 * by), true)
          view.setInt16(o + 4, Math.round((0.47 + -0.24255632478857206 * px + 0.9701373249726354 * pz) * 32767), true)
          view.setInt8(o + 9, -127)
          view.setInt8(o + 11, Math.round(127 * t))
          view.setUint16(o + 12, side < 0 ? 0 : 65535, true)
          view.setUint16(o + 14, Math.round(65535 * t), true)
          v++
        }
        if (i < 14) {
          const e = v - 2
          idx.set([e, e + 1, e + 2, e + 1, e + 3, e + 2], f)
          f += 6
        }
      }
    }
    return { buf, idx }
  })()
  const whiskers = makeMesh(whiskerMesh.buf, whiskerMesh.idx)

  // --- 精灵渲染管线 -----------------------------------------------------------
  // webgl canvas 在部分环境(开发者工具/部分安卓)被置顶于所有 View 之上,
  // cover-view 也压不住。因此手/红薯/气泡/飘字/碎屑/彩带全部作为纹理 quad
  // 在同一个 GL 上下文里画在猫之后(关深度测试),从架构上消除层级问题。
  const spriteProg = gl.createProgram()
  for (const [type, src] of [
    [gl.VERTEX_SHADER, `
attribute vec2 aPos;
uniform vec4 uRect;uniform vec2 uCanvas;uniform float uRot;
varying vec2 vUv;
void main(){
  vec2 p=(aPos-0.5)*uRect.zw;
  float c=cos(uRot),s=sin(uRot);
  p=vec2(p.x*c-p.y*s,p.x*s+p.y*c)+uRect.xy;
  gl_Position=vec4(p.x/uCanvas.x*2.-1.,1.-p.y/uCanvas.y*2.,0.,1.);
  vUv=aPos;
}`],
    [gl.FRAGMENT_SHADER, `
precision mediump float;
uniform sampler2D uSprite;uniform vec4 uTint;
varying vec2 vUv;
void main(){gl_FragColor=texture2D(uSprite,vUv)*uTint;}`],
  ] as const) {
    const sh = gl.createShader(type)
    gl.shaderSource(sh, src)
    gl.compileShader(sh)
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(sh))
    gl.attachShader(spriteProg, sh)
  }
  gl.linkProgram(spriteProg)
  const sp = {
    aPos: gl.getAttribLocation(spriteProg, 'aPos'),
    rect: gl.getUniformLocation(spriteProg, 'uRect'),
    canvas: gl.getUniformLocation(spriteProg, 'uCanvas'),
    rot: gl.getUniformLocation(spriteProg, 'uRot'),
    tint: gl.getUniformLocation(spriteProg, 'uTint'),
    sprite: gl.getUniformLocation(spriteProg, 'uSprite'),
  }
  const quadVb = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, quadVb)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)

  // 1x1 白纹理:着色 quad(碎屑/彩带色块)用
  const whiteTex = gl.createTexture()
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, whiteTex)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]))
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  const whiteTexEntry = { tex: whiteTex, w: 1, h: 1 }

  const spriteTex = (image: any) => {
    const tex = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    return { tex, w: image.width, h: image.height }
  }

  // 文本(可带胶囊底) → 离屏 2d 画布 → 纹理,按内容缓存。
  // 任何环境不支持离屏画布时返回 null,调用方跳过,不影响主渲染。
  const textTexCache = new Map<string, { tex: any; w: number; h: number } | null>()
  const textTexture = (text: string, fontPx: number, color: string, pill: boolean) => {
    const key = `${pill ? 'p' : 't'}|${fontPx}|${color}|${text}`
    if (textTexCache.has(key)) return textTexCache.get(key) ?? null
    let entry: { tex: any; w: number; h: number } | null = null
    try {
      const pad = pill ? Math.round(fontPx * 0.9) : 4
      const mCtx = (Taro.createOffscreenCanvas({ type: '2d', width: 8, height: 8 }) as any).getContext('2d')
      mCtx.font = `${pill ? '' : '700 '}${fontPx}px sans-serif`
      const tw = Math.ceil(mCtx.measureText(text).width)
      const w = tw + pad * 2
      const h = Math.round(fontPx * (pill ? 2.0 : 1.5))
      const off = Taro.createOffscreenCanvas({ type: '2d', width: w, height: h }) as any
      const ctx = off.getContext('2d')
      if (pill) {
        ctx.fillStyle = 'rgba(255,250,242,0.88)'
        const r = h / 2
        ctx.beginPath()
        ctx.moveTo(r, 0)
        ctx.lineTo(w - r, 0)
        ctx.arcTo(w, 0, w, r, r)
        ctx.lineTo(w, h - r)
        ctx.arcTo(w, h, w - r, h, r)
        ctx.lineTo(r * 0.4, h)
        ctx.arcTo(0, h, 0, h - r, r * 0.6)
        ctx.lineTo(0, r)
        ctx.arcTo(0, 0, r, 0, r)
        ctx.closePath()
        ctx.fill()
      }
      ctx.font = `${pill ? '' : '700 '}${fontPx}px sans-serif`
      ctx.fillStyle = color
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, w / 2, h / 2 + fontPx * 0.05)
      // spriteTex 已经返回 { tex, w, h }，不能再包一层，否则 bindTexture 收到的是对象。
      entry = spriteTex(off)
    } catch (e) {
      console.error('text texture failed', e)
      entry = null
    }
    if (textTexCache.size > 80) textTexCache.clear()
    textTexCache.set(key, entry)
    return entry
  }

  // 画一个以 (cx,cy) 为中心、可旋转的纹理 quad(画布像素坐标)
  const drawSprite = (t: { tex: any; w: number; h: number } | null, cx: number, cy: number, w: number, h: number, rot: number, alpha: number, tint?: [number, number, number]) => {
    if (!t || !t.tex) return
    gl.useProgram(spriteProg)
    gl.bindBuffer(gl.ARRAY_BUFFER, quadVb)
    gl.enableVertexAttribArray(sp.aPos)
    gl.vertexAttribPointer(sp.aPos, 2, gl.FLOAT, false, 0, 0)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, t.tex)
    gl.uniform1i(sp.sprite, 0)
    gl.uniform4f(sp.rect, cx, cy, w, h)
    gl.uniform2f(sp.canvas, glCanvas.width, glCanvas.height)
    gl.uniform1f(sp.rot, rot)
    const [tr, tg, tb] = tint ?? [1, 1, 1]
    gl.uniform4f(sp.tint, tr, tg, tb, alpha)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }
  const hexTint = (hex: string): [number, number, number] => [
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255,
  ]

  const loadImage = (src: string) =>
    new Promise<any>((resolve, reject) => {
      const img = glCanvas.createImage()
      img.onload = () => resolve(img)
      img.onerror = reject
      img.src = src
    })

  ;(async () => {
    const [binRes, catImg, facesImg] = await Promise.all([
      Taro.request({ url: `${API_BASE}/cat/cat.bin`, responseType: 'arraybuffer' }),
      loadImage(`${API_BASE}/cat/cat.webp`),
      loadImage(`${API_BASE}/cat/faces.webp`),
    ])
    // 覆盖层图片 → 精灵纹理(画进同一 GL 上下文,位于猫之上)
    loadImage(`${API_BASE}/props/hand_arm.webp`).then((i) => { overlayTex.arm = spriteTex(i) }).catch(() => {})
    loadImage(`${API_BASE}/props/hand_open12.webp`).then((i) => { overlayTex.open = spriteTex(i) }).catch(() => {})
    loadImage(`${API_BASE}/props/hand_hold.webp`).then((i) => { overlayTex.hold = spriteTex(i) }).catch(() => {})
    loadImage(`${API_BASE}/props/hand_grip.webp`).then((i) => { overlayTex.grip = spriteTex(i) }).catch(() => {})
    loadImage(`${API_BASE}/props/potato.webp`).then((i) => { overlayTex.potato = spriteTex(i) }).catch(() => {})
    if (destroyed) return
    const bin: ArrayBuffer = binRes.data as ArrayBuffer
    const [vertCount, idxCount] = new Uint32Array(bin, 0, 2)
    modelMesh = makeMesh(
      new Uint8Array(bin, 8, 16 * vertCount),
      new Uint16Array(bin, 8 + 16 * vertCount, idxCount),
    )
    indexCount = idxCount
    const maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), 2048)
    let texImage: any = catImg
    if (catImg.width > maxSize) {
      const off = Taro.createOffscreenCanvas({ type: '2d', width: maxSize, height: maxSize }) as any
      off.getContext('2d').drawImage(catImg, 0, 0, maxSize, maxSize)
      texImage = off
    }
    let facesTex: any = facesImg
    if (facesImg.width > maxSize) {
      const hgt = Math.round((facesImg.height * maxSize) / facesImg.width)
      const off = Taro.createOffscreenCanvas({ type: '2d', width: maxSize, height: hgt }) as any
      off.getContext('2d').drawImage(facesImg, 0, 0, maxSize, hgt)
      facesTex = off
    }
    catTex = makeTexture(0, texImage, false, true)
    facesTexGl = makeTexture(3, facesTex, false, false)
    loaded = true
    onReady?.()
  })().catch((e) => console.error('cat assets load failed', e))

  // --- 触摸状态 ------------------------------------------------------------------
  const ptr = { x: 0, z: 0.6, px: 0, pz: 0.6, down: false, over: false, seen: false, movedAt: -1e9 }
  const overPotato = (x: number, z: number) => ((x + 0.05) / 0.27) ** 2 + ((z - 0.03) / 0.42) ** 2 < 1
  let stealing = false

  function touch(clientX: number, clientY: number, phase: TouchPhase, overUi = false) {
    const p = toWorld(clientX, clientY)
    if (!p) return
    if (phase === 'move' || phase === 'down') {
      if (Math.hypot(p.x - ptr.x, p.z - ptr.z) > 0.003) ptr.movedAt = now()
      ptr.x = p.x
      ptr.z = p.z
      ptr.seen = true
      ptr.over = overCat(p.x, p.z)
    }
    if (phase === 'down') {
      ptr.px = ptr.x
      ptr.pz = ptr.z
      ptr.down = true
      if (loaded && !live.holding && live.mood === 'idle' && overPotato(ptr.x, ptr.z) && !overUi) {
        stealing = true
        onSteal?.(true)
      }
    } else if (phase === 'up') {
      ptr.down = false
      if (stealing) {
        stealing = false
        postEatUntil = time + 1.6
        squash.v += 1.2
        onSteal?.(false)
      }
      ptr.over = false
    }
  }

  // --- 动画状态 --------------------------------------------------------------------
  const squash = new Spring(2.6, 0.22)
  const tilt = new Spring(1.7, 0.2)
  const headTurnS = new Spring(2.2, 0.45)
  const leanS = new Spring(1.8, 0.6)
  const nodS = new Spring(3.2, 0.35)
  const tailLiftS = new Spring(3, 0.4)
  const bodyTurnS = new Spring(1.4, 0.7)
  const bodyPitchS = new Spring(1.4, 0.7)
  const wobbleS = new Spring(1.5, 0.25)

  let petLevel = 0
  let petFast = 0
  let petSpeed = 0
  let dentX = 0
  let dentZ = 0
  let eyeCell = 1
  let eyeMix = 0
  let mouthCell = 1
  let mouthMix = 0
  let light = 0.25
  let petStreak = 0
  let postEatUntil = 0
  let blinkIn = 2
  let blinkAt = 0
  let petFxTimer = 0
  let prevMood = 'idle'
  let time = 0
  let dozeIn = 4 + 3 * Math.random()
  let dozeT = -1
  const offerS = new Spring(2, 0.55)
  const wakeS = new Spring(1.6, 0.7)
  const whiskerS = new Spring(3.4, 0.25)
  let stealT = 0
  let cryT = 0
  let prevChew = 0
  const crumbs: any[] = []
  let shells = 16
  let frameAvg = 0.016
  let resScale = 1
  let lastAdapt = 0

  // --- 覆盖层状态(全部为 GL 精灵,画在猫之后) -----------------------------------
  const overlayTex: Record<string, { tex: any; w: number; h: number }> = {}
  const handState = { visible: false, x: 0, y: 0, pose: 'open' as HandPose }
  const stolenState = { on: false, x: 0, y: 0 }
  let bubbleText = ''
  const spriteFx: { kind: 'nom' | 'potato'; x: number; y: number; sx: number; sy: number; text: string; t0: number; ttl: number }[] = []
  const confetti: { kind: 'chunk' | 'emoji'; x: number; y: number; vx: number; vy: number; r: number; rot: number; vr: number; life: number; max: number; color: string; g: number; text?: string }[] = []

  const spawnConfetti = (x: number, y: number, scale: number, mega: boolean) => {
    // x,y 为 client 坐标;粒子在画布坐标系内模拟
    const S = glCanvas.width / rect.width || 1
    const cx = (x - rect.left) * S
    const cy = (y - rect.top) * S
    const k = glCanvas.width / 375 // 粒子尺寸随屏宽
    const chunks = Math.round(10 * scale)
    for (let i = 0; i < chunks; i++) {
      const heart = 0.25 > Math.random()
      const ang = -Math.PI + Math.random() * Math.PI
      const spd = (2 + Math.random() * 4) * scale * k
      confetti.push({
        kind: heart ? 'emoji' : 'chunk',
        x: cx, y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - (heart ? 1 : 2) * k,
        r: (heart ? 8 + Math.random() * 4 : 2 + Math.random() * 2.5) * k,
        rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.2,
        life: 0, max: Math.round(45 + Math.random() * 30),
        color: ['#ffd23f', '#ffc21a', '#ffe066', '#f5a623'][Math.floor(Math.random() * 4)],
        g: (heart ? -0.03 : 0.25) * k,
        text: heart ? ['💗', '🤍', '🧡'][Math.floor(Math.random() * 3)] : undefined,
      })
    }
    if (mega) {
      for (let i = 0; i < 16; i++) {
        const ang = (i / 16) * Math.PI * 2
        confetti.push({
          kind: 'emoji', x: cx, y: cy,
          vx: 3 * Math.cos(ang) * k, vy: (3 * Math.sin(ang) - 1.5) * k,
          r: (9 + Math.random() * 5) * k, rot: 0, vr: 0,
          life: 0, max: 90, color: '#ffffff', g: -0.04 * k,
          text: ['💗', '🤍', '🧡', '✨'][Math.floor(Math.random() * 4)],
        })
      }
    }
    if (confetti.length > 220) confetti.splice(0, confetti.length - 220)
  }

  // 画布铺满舞台;猫渲染在 catRect 对应的子视口里(GL viewport 原点在左下)。
  let catVP = { x: 0, y: 0, w: 1, h: 1 }
  const resize = () => {
    const w = Math.max(1, Math.round(rect.width * dpr * resScale))
    const hgt = Math.max(1, Math.round(rect.height * dpr * resScale))
    if (glCanvas.width !== w || glCanvas.height !== hgt) {
      glCanvas.width = w
      glCanvas.height = hgt
    }
    const k = w / rect.width
    const vx = Math.round((catRect.left - rect.left) * k)
    const vw = Math.max(1, Math.round(catRect.width * k))
    const vh = Math.max(1, Math.round(catRect.height * k))
    const vy = Math.round(hgt - ((catRect.top - rect.top) + catRect.height) * k)
    catVP = { x: vx, y: vy, w: vw, h: vh }
    gl.viewport(0, 0, w, hgt)
  }
  resize()

  const updateComb = (dt: number, petting: boolean, vx: number, vz: number) => {
    const speed = Math.hypot(vx, vz)
    if (petting && speed > 0.04) {
      const dirX = vx / speed
      const dirZ = vz / speed
      const strength = Math.min(1, speed / 0.5)
      const cx = ((ptr.x + 0.8) / 1.6) * 128
      const cz = ((ptr.z + 1) / 2) * 128
      for (let row = Math.max(0, Math.floor(cz - 13)); row <= Math.min(127, Math.ceil(cz + 13)); row++) {
        for (let col = Math.max(0, Math.floor(cx - 13)); col <= Math.min(127, Math.ceil(cx + 13)); col++) {
          const ox = ((col + 0.5 - cx) / 128) * 1.6
          const oz = ((row + 0.5 - cz) / 128) * 2
          const fall = Math.exp(-(ox * ox + oz * oz) / 0.009)
          if (fall < 0.02) continue
          const idx = 128 * row + col
          const k = 0.45 * fall
          combX[idx] += (dirX - combX[idx]) * k
          combZ[idx] += (dirZ - combZ[idx]) * k
          combAmt[idx] = Math.max(combAmt[idx], fall * strength)
        }
      }
      combDirty = true
    }
    if (!combDirty) return
    const decay = Math.exp(-dt / 9)
    let any = false
    for (let i = 0; i < combAmt.length; i++) {
      const v = (combAmt[i] *= decay)
      if (v > 0.004) any = true
      combPixels[4 * i] = 128 + 127 * combX[i]
      combPixels[4 * i + 1] = 128 + 127 * combZ[i]
      combPixels[4 * i + 3] = 255 * v
    }
    combDirty = any
    gl.activeTexture(gl.TEXTURE2)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 128, 128, gl.RGBA, gl.UNSIGNED_BYTE, combPixels)
  }

  let rafId = 0
  let lastT = now()

  const frame = (t: number) => {
    rafId = glCanvas.requestAnimationFrame(frame)
    const dt = Math.min(0.05, (t - lastT) / 1e3)
    lastT = t
    if (!loaded) return
    time += dt
    const mood = live.mood
    const petting =
      ptr.over &&
      !live.holding &&
      !stealing &&
      t - ptr.movedAt < 320 &&
      !(stealT < 0.5 && overPotato(ptr.x, ptr.z))
    const vx = (ptr.x - ptr.px) / Math.max(dt, 0.001)
    const vz = (ptr.z - ptr.pz) / Math.max(dt, 0.001)
    ptr.px = ptr.x
    ptr.pz = ptr.z
    const speed = Math.hypot(vx, vz)
    petLevel = damp(petLevel, +!!petting, dt, petting ? 0.12 : 0.55)
    petFast = damp(petFast, +!!petting, dt, petting ? 0.07 : 0.16)
    petSpeed = damp(petSpeed, petting ? clamp(speed / 3.6, 0, 1) : 0, dt, 0.2)
    dentX = damp(dentX, petting ? clamp(0.03 * vx, -0.1, 0.1) : 0, dt, 0.09)
    dentZ = damp(dentZ, petting ? clamp(0.03 * vz, -0.1, 0.1) : 0, dt, 0.09)
    updateComb(dt, petting, vx, vz)
    if (petting) {
      tilt.v += 0.8 * clamp(vx, -6, 6) * dt * 0.72 * 60
      petFxTimer += dt * (0.6 + 2 * petSpeed)
      if (petFxTimer > 0.42) {
        petFxTimer = 0
        const k = 6.5 / 6.05
        onPet?.(
          rect.left + (((ptr.x - 0) * k) / (1.12 * (rect.width / rect.height)) + 1) * 0.5 * rect.width,
          rect.top + (1 - ((ptr.z - 0.03) * k) / 1.12) * 0.5 * rect.height,
        )
      }
    }
    if (mood !== prevMood) {
      if (mood === 'eating') {
        squash.v += 1.5
        nodS.v -= 0.4
        wobbleS.v += 3
      } else if (mood === 'wide') {
        squash.v -= 0.7
        tailLiftS.v += 0.2
      } else if (prevMood === 'eating') {
        postEatUntil = time + 1.6
      }
      prevMood = mood
    }
    const potatoDist = Math.hypot(ptr.x + 0.05, ptr.z - 0.07)
    stealT = damp(stealT, +!!stealing, dt, 0.07)
    cryT = damp(cryT, stealing ? clamp((potatoDist - 0.12) / 0.85, 0.12, 1) : 0, dt, stealing ? 0.14 : 0.3)
    // 打盹周期:打哈欠 → 睡着 → 醒来,只在闲置无人打扰时发生。
    if (mood !== 'idle' || petting || stealing || !(cryT < 0.05)) {
      dozeT = -1
      dozeIn = Math.max(dozeIn, 3)
    } else if (dozeT < 0) {
      dozeIn -= dt
      if (dozeIn < 0) dozeT = 0
    } else {
      dozeT += dt
      if (dozeT > 5.6) {
        dozeT = -1
        dozeIn = 6 + 6 * Math.random()
      }
    }
    const dozing = dozeT > 0.1 && dozeT < 1.25
    const sleeping = dozeT >= 1.25 && dozeT < 3.3
    const waking = dozeT >= 3.3 && dozeT < 5
    const chewing = mood === 'eating' || (dozeT > 0.35 && dozeT < 1.25)
    purr(petLevel)
    blinkIn -= dt
    if (blinkIn < 0) {
      blinkIn = 2.2 + 3.8 * Math.random()
      blinkAt = time + 0.14
    }
    const blissful = ((petStreak = petting ? petStreak + dt : petLevel < 0.3 ? 0 : petStreak) > 1.5 && petLevel > 0.3) || time < postEatUntil
    const content = petLevel > 0.35 || chewing
    const eyeTarget =
      cryT > 0.04 ? 3
        : mood === 'wide' || waking ? 2
          : blissful || dozing ? 1
            : content ? 0
              : time < blinkAt ? 1
                : -1
    if (eyeTarget >= 0) eyeCell = eyeTarget
    eyeMix = damp(eyeMix, +(eyeTarget === eyeCell), dt, 0.035)
    const mouthTarget =
      cryT > 0.04 ? (cryT > 0.8 ? 0 : 3)
        : mood === 'wide' ? 0
          : chewing ? (Math.sin(17 * time) > -0.2 ? 0 : -1)
            : sleeping || waking ? 2
              : blissful ? 1
                : petLevel > 0.35 ? 2
                  : -1
    if (mouthTarget >= 0) mouthCell = mouthTarget
    mouthMix = damp(mouthMix, +(mouthTarget === mouthCell), dt, 0.035)
    light = damp(
      light,
      clamp(0.2 + 0.8 * Math.max(petLevel, +!!chewing, +!!blissful, 0.6 * +(mood === 'wide')), 0, 1),
      dt,
      0.15,
    )
    const breath = 0.011 * Math.sin(2 * time)
    const bounce =
      squash.step(petFast * (0.03 + 0.025 * clamp((0.9 - ptr.z) / 1.6, 0, 1)), dt) +
      (chewing ? 0.012 * Math.abs(Math.sin(17 * time)) : 0) +
      (waking ? 0.02 * Math.abs(Math.sin(9 * dozeT)) : 0)
    const tiltX =
      tilt.step(waking ? 0.45 * Math.sin(9 * dozeT) : 0, dt) +
      0.035 * Math.sin(41 * time) * cryT * cryT
    const ptrNX = ptr.seen ? clamp((ptr.x + 0.02) / 1.3, -1, 1) : 0
    const ptrNZ = ptr.seen ? clamp((ptr.z - 0.3) / 1.4, -1, 1) : 0
    const headTurn =
      headTurnS.step(
        petting ? 0.12 * clamp((ptr.x + 0.03) / 0.5, -1, 1)
          : waking ? -0.17
            : sleeping ? 0.05 * Math.sin(5 * dozeT)
              : 0.03 * Math.sin(0.8 * time),
        dt,
      ) - 0.05 * tiltX
    const lean = leanS.step(mood === 'wide' ? 0.3 * ptrNX : ptrNX * (0.16 - 0.04 * stealT), dt)
    const nod =
      nodS.step(mood === 'wide' ? 0.025 : dozing ? -0.045 : petting && ptr.z > 0.5 ? -0.03 : 0, dt) +
      (chewing ? 0.008 * Math.sin(17 * time) : 0)
    const tailLift =
      tailLiftS.step(mood === 'wide' ? 0.03 : dozing ? 0.1 : 0.02 * +!!waking, dt) +
      0.004 * Math.sin(2 * time + 0.6)
    const bodyTurn = bodyTurnS.step(ptrNX * (waking ? 0.12 : 0.3 - 0.24 * stealT) + 0.05 * Math.sin(0.5 * time), dt)
    const bodyPitch = bodyPitchS.step(dozing ? 0.07 : waking ? 0.1 : -(0.09 * ptrNZ), dt)
    const offer = offerS.step(+!!waking, dt)
    const wake = wakeS.step(+!!waking, dt)
    const whiskerBase = 0.6 * lean + 0.25 * tiltX
    const whiskerTwitch = whiskerS.step(whiskerBase + 0.5 * +(Math.sin(1.3 * time) > 0.97), dt) - whiskerBase
    const camZoom = 1.12 * (1 - 0.06 * wake)
    const stealReach = Math.min(0.07, 0.14 * potatoDist) * stealT * (1 + 0.2 * Math.sin(8 * time))
    const wobble = wobbleS.step(0, dt)
    const tailWag =
      Math.sin(time * (1.7 + 2.4 * petLevel)) * (0.22 + 0.16 * petLevel) +
      0.05 * Math.sin(3.1 * time) +
      0.12 * wobble -
      0.1 * tiltX
    const scaleX = 1 - 0.6 * breath + 0.75 * bounce
    const scaleY = 1 + breath - bounce
    const aspect = catVP.w / catVP.h

    // 让嘴部位置跟随所有身体变换(用于喂食判定 + 碎屑)。
    {
      const rot2 = (x: number, y: number, a: number): [number, number] =>
        [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]
      let mx = -0.068 - HEAD_PIVOT[0]
      let my = -0.452
      let mz = 0.415 - HEAD_PIVOT[2]
      ;[mx, mz] = rot2(mx, mz, headTurn)
      ;[mx, my] = rot2(mx, my, lean)
      mx += HEAD_PIVOT[0]
      const up = Math.max(0, ((mz += HEAD_PIVOT[2] + nod) - -0.952) / 1.9)
      mz = -0.952 + (mz - -0.952) * scaleY
      mx = -0.05 + (mx + 0.05) * scaleX + tiltX * up ** 1.35 * 0.1
      my *= scaleX
      mx -= BODY_PIVOT[0]
      mz -= BODY_PIVOT[2]
      ;[mx, my] = rot2(mx, my, bodyTurn)
      ;[my, mz] = rot2(my, mz, bodyPitch)
      mx += BODY_PIVOT[0]
      mz += BODY_PIVOT[2]
      const depth = my + 6.5
      mouthPos = [
        ((mx - 0) * 6.5) / (camZoom * aspect) / depth,
        ((mz - 0.03) * 6.5) / camZoom / depth,
      ]
    }


    // 精灵绘制会切换 program 并改写纹理绑定(精灵占用 TEXTURE0),
    // 这里必须切回猫的主 program 并重新绑定猫自己的四张纹理,
    // 否则猫会拿上一次精灵的纹理渲染(花纹错乱 / 整猫发白闪烁)。
    gl.useProgram(program)
    if (catTex) {
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, catTex)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, furNoiseTex)
      gl.activeTexture(gl.TEXTURE2)
      gl.bindTexture(gl.TEXTURE_2D, combTex)
      gl.activeTexture(gl.TEXTURE3)
      gl.bindTexture(gl.TEXTURE_2D, facesTexGl)
    }
    gl.uniform4f(uni.proj, 6.5 / (camZoom * aspect), 6.5 / camZoom, 2, 12)
    gl.uniform4f(uni.act, offer, 0.12 * whiskerTwitch, 0.004 * Math.sin(2.3 * time) - 0.02 * Math.abs(whiskerTwitch), 0)
    gl.uniform4f(uni.body, scaleX, scaleY, tiltX, bodyTurn)
    gl.uniform4f(uni.head, headTurn, lean, nod, bodyPitch)
    gl.uniform4f(uni.misc, tailWag, tailLift, petFast, 0.036)
    gl.uniform4f(uni.ptr, ptr.x, ptr.z, dentX, dentZ)
    gl.uniform4f(uni.face, eyeCell, eyeMix, mouthCell, mouthMix)
    gl.uniform4f(
      uni.steal,
      stealT,
      ((ptr.x + 0.05) / (potatoDist || 1)) * stealReach,
      ((ptr.z - 0.07) / (potatoDist || 1)) * stealReach,
      0,
    )
    gl.uniform4f(uni.cry, cryT, time, stealT, 0)
    gl.viewport(0, 0, glCanvas.width, glCanvas.height)
    // 必须在 clear 之前恢复 depthMask！上一帧画胡须时 depthMask(false)，
    // 而 WebGL 规定 depthMask=false 时 gl.clear(DEPTH_BUFFER_BIT) 会被忽略，
    // 导致深度缓冲从第二帧起永不清空，猫一动就大片片元被旧深度挡掉。
    gl.depthMask(true)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.viewport(catVP.x, catVP.y, catVP.w, catVP.h)
    gl.cullFace(gl.BACK)
    gl.enable(gl.CULL_FACE)
    gl.disable(gl.BLEND)
    bindMesh(modelMesh)
    // 自适应画质:帧耗时过长时降分辨率/壳层数。
    frameAvg = damp(frameAvg, dt, dt, 1.5)
    // 自适应画质：只降壳层数，绝不在渲染循环里改 canvas 尺寸。
    // 修改 canvas.width/height 会重置 WebGL 上下文状态（纹理绑定、viewport 全丢），
    // 导致猫纹理采样失败、只剩胡须。真机帧耗时高时尤其明显。
    if (time > 1.2 && time - lastAdapt > 1 && frameAvg > 0.024 && shells > 8) {
      shells = Math.max(8, shells - 4)
      lastAdapt = time
      frameAvg = 0.016
    }
    // 第一遍:身体(不含红薯)
    gl.uniform1f(uni.pass, 1)
    for (let i = 0; i <= shells; i++) {
      const shell = i / shells
      gl.uniform4f(uni.cam, 0, 0.03, 6.5, shell)
      gl.uniform4f(uni.fx, light, shell, 1150, 0)
      gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0)
    }
    // 第二遍:红薯单独绘制,深度函数 LEQUAL + 负偏移,
    // 低精度深度缓冲下与身体深度相等/接近时也保证显示在前。
    gl.uniform1f(uni.pass, 2)
    gl.uniform4f(uni.cam, 0, 0.03, 6.5, 0)
    gl.uniform4f(uni.fx, light, 0, 1150, 0)
    gl.enable(gl.POLYGON_OFFSET_FILL)
    gl.polygonOffset(-2, -4)
    gl.depthFunc(gl.LEQUAL)
    gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0)
    gl.depthFunc(gl.LESS)
    gl.disable(gl.POLYGON_OFFSET_FILL)
    gl.uniform1f(uni.pass, 0)
    bindMesh(whiskers)
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(false)
    gl.uniform4f(uni.cam, 0, 0.03, 6.5, 0)
    gl.uniform4f(uni.fx, light, 0, 1150, 1)
    gl.drawElements(gl.TRIANGLES, whiskers.n, gl.UNSIGNED_SHORT, 0)

    // ---- GL 覆盖层:碎屑 / 飘字 / 飞红薯 / 彩带 / 偷走的红薯 / 手 / 气泡 -------
    // 全部作为纹理 quad 画在猫之上(关深度测试),不受原生组件层级影响。
    // 任何绘制异常都不影响主猫渲染。
    try {
      gl.viewport(0, 0, glCanvas.width, glCanvas.height)
      const S = glCanvas.width / rect.width // 画布 px / client pt
      const D = catVP.w / 748 // 画布 px / 设计 px(猫视图设计宽 748)
      const nowMs = now()

      // 碎屑生成(咀嚼时从嘴边喷出)
      const k = glCanvas.height / 650
      const chewNow = chewing ? Math.sin(17 * time) : -1
      if (chewing && chewNow > 0 && prevChew <= 0) {
        const [mx, mz] = mouthPos
        for (let i = 0; i < 3; i++) {
          const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.6
          const spd = (90 + 170 * Math.random()) * k
          crumbs.push({
            x: catVP.x + ((mx + 1) / 2) * catVP.w + (Math.random() - 0.5) * 26 * k,
            y: catVP.y + ((1 - mz) / 2) * catVP.h + 14 * k,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd * 0.7,
            r: (2.2 + 3 * Math.random()) * k,
            life: 0.55 + 0.35 * Math.random(),
            c: ['#ffd23e', '#ffdf6b', '#f5b32c', '#fff1a8', '#7a4a3c'][Math.floor(5 * Math.random())],
          })
        }
      }
      prevChew = chewNow

      gl.disable(gl.DEPTH_TEST)
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

      // 碎屑(着色小 quad)
      for (let i = crumbs.length - 1; i >= 0; i--) {
        const c = crumbs[i]
        c.life -= dt
        if (c.life <= 0) {
          crumbs.splice(i, 1)
          continue
        }
        c.vy += 900 * k * dt
        c.x += c.vx * dt
        c.y += c.vy * dt
        drawSprite(whiteTexEntry, c.x, c.y, c.r * 2, c.r * 1.6, 0, Math.min(1, 4 * c.life), hexTint(c.c))
      }

      // 彩带(喂食迸发)
      for (let i = confetti.length - 1; i >= 0; i--) {
        const p = confetti[i]
        p.life++
        p.vy += p.g
        p.vx *= 0.985
        p.vy *= 0.985
        p.x += p.vx
        p.y += p.vy
        p.rot += p.vr
        const t = p.life / p.max
        if (t >= 1 || p.y > glCanvas.height + 60) {
          confetti.splice(i, 1)
          continue
        }
        const alpha = t > 0.75 ? (1 - t) / 0.25 : 1
        if (p.kind === 'chunk') {
          drawSprite(whiteTexEntry, p.x, p.y, p.r * 2, p.r * 1.6, p.rot, alpha, hexTint(p.color))
        } else {
          const et = textTexture(p.text ?? '💖', Math.round(p.r * 1.6), '#ffffff', false)
          if (et) drawSprite(et, p.x, p.y, et.w, et.h, p.rot, alpha)
        }
      }

      // 飘字 / 飞红薯(摸猫反馈 + 其它玩家喂食)
      for (let i = spriteFx.length - 1; i >= 0; i--) {
        const fx = spriteFx[i]
        const p = (nowMs - fx.t0) / fx.ttl
        if (p >= 1) {
          spriteFx.splice(i, 1)
          continue
        }
        const cx = (fx.x - rect.left) * S
        const cy = (fx.y - rect.top) * S
        if (fx.kind === 'nom') {
          const nt = textTexture(fx.text, Math.round(30 * D), '#413024', false)
          if (nt) drawSprite(nt, cx, cy - 45 * D * p, nt.w, nt.h, 0, 0.9 * (1 - p))
        } else if (overlayTex.potato) {
          const q = p ** 1.6
          const ox = (fx.sx - fx.x) * S * (1 - q)
          const oy = (fx.sy - fx.y) * S * (1 - q) - 50 * D * p * (1 - p)
          const pw = 80 * D * (1 - 0.8 * q)
          drawSprite(overlayTex.potato, cx + ox, cy + oy, pw, (pw * 352) / 526, (300 * p * Math.PI) / 180, p > 0.8 ? 1 - (p - 0.8) * 3 : 1)
        }
      }

      // 被偷走的红薯(跟手)
      if (stolenState.on && overlayTex.potato) {
        const pot = potato()
        const pw = (pot ? pot.h : 90) * S
        drawSprite(
          overlayTex.potato,
          (stolenState.x - rect.left) * S,
          (stolenState.y - rect.top) * S,
          pw,
          (pw * 352) / 526,
          0,
          1,
        )
      }

      // 手(手臂 + 手掌;hold/grip 为整手图)
      // 几何:手宽 hw(设计 120),手心锚点 = 触点上方 hw/3;
      // 手掌高 696/420·hw,手臂从手掌顶下 1.65·hw 处接上。
      if (handState.visible) {
        const hw = 120 * D
        const cx = (handState.x - rect.left) * S
        const palmTop = (handState.y - rect.top) * S - (40 / 120) * hw
        if (handState.pose === 'open') {
          if (overlayTex.arm) {
            const ah = hw * (1715 / 420)
            drawSprite(overlayTex.arm, cx, palmTop + hw * 1.65 + ah / 2, hw, ah, 0, 1)
          }
          if (overlayTex.open) {
            const ph = hw * (696 / 420)
            drawSprite(overlayTex.open, cx, palmTop + ph / 2, hw, ph, 0, 1)
          }
        } else {
          const img = handState.pose === 'hold' ? overlayTex.hold : overlayTex.grip
          if (img) {
            const ih = hw * (700 / 120)
            drawSprite(img, cx, palmTop + ih / 2, hw, ih, 0, 1)
          }
        }
      }

      // 气泡(猫头右上方,胶囊底 + 文本烘焙为一张纹理)
      if (bubbleText) {
        const bt = textTexture(bubbleText, Math.round(24 * D), '#413024', true)
        if (bt) {
          const cbw = catVP.w / 1.7 // catBox 宽(画布 px)
          drawSprite(bt, catVP.x + cbw * 1.45 - bt.w / 2, catVP.y + 4 * D + bt.h / 2, bt.w, bt.h, 0, 1)
        }
      }

      gl.enable(gl.DEPTH_TEST)
    } catch (e) {
      console.error('overlay draw failed', e)
    }
  }
  rafId = glCanvas.requestAnimationFrame(frame)

  function destroy() {
    destroyed = true
    glCanvas.cancelAnimationFrame?.(rafId)
    purr(0)
  }

  return {
    mouth,
    potato,
    hit,
    touch,
    setMood: (m: string) => { live.mood = m },
    setHolding: (b: boolean) => { live.holding = b },
    // 覆盖层 API(画在 fx 画布上,保证位于猫之上)
    setHand: (visible: boolean, x = 0, y = 0, pose: HandPose = 'open') => {
      handState.visible = visible
      handState.x = x
      handState.y = y
      handState.pose = pose
    },
    setStolen: (on: boolean, x = 0, y = 0) => {
      stolenState.on = on
      stolenState.x = x
      stolenState.y = y
    },
    setBubble: (text: string) => { bubbleText = text },
    spawnFx: (fx: { kind: 'nom' | 'potato'; x: number; y: number; sx?: number; sy?: number; text?: string; ttl?: number }) => {
      spriteFx.push({
        kind: fx.kind,
        x: fx.x,
        y: fx.y,
        sx: fx.sx ?? fx.x,
        sy: fx.sy ?? fx.y,
        text: fx.text ?? '',
        t0: now(),
        ttl: fx.ttl ?? (fx.kind === 'potato' ? 520 : 900),
      })
      if (spriteFx.length > 24) spriteFx.splice(0, spriteFx.length - 24)
    },
    // 彩带(x,y 为 client 坐标)
    burst: (x: number, y: number, scale = 1) => spawnConfetti(x, y, scale, false),
    mega: (x: number, y: number) => spawnConfetti(x, y, 1.4, true),
    destroy,
  }
}

export type CatEngine = ReturnType<typeof createCatEngine>
