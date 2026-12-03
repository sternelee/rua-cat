/**
 * 所有程序化纹理（不使用任何网络图片，全部用离屏 canvas 现画）。
 *
 * 小程序里没有 document.createElement('canvas')，统一走
 * `Taro.createOffscreenCanvas({ type: '2d', width, height })`，画完交给
 * `THREE.CanvasTexture` 就能上传成贴图。
 *
 * 性能取舍（对齐 mini 端）：
 * - 毛发主贴图仍是 1024²，但毛丝从 28000 条减到约 8000 条，同时把每根毛丝的
 *   透明度压低（对比度降低），稀疏处不会明显露出底色，视觉密度靠「低对比 + 多层
 *   毛壳」补回来；画一张大约一百多毫秒，只在首次用到某个毛色时画一次。
 * - 四套毛色 / 虹膜纹理懒加载并按毛色缓存，切换毛色只换贴图引用，不重画。
 * - 地板、地毯、毛发凹凸、毛壳 alpha 都是「全场景一张」，首次用到时生成一次。
 */
import Taro from '@tarojs/taro'
import * as THREE from 'three-platformize'

/** 四种写实毛色 */
export type Coat = 'orange' | 'tuxedo' | 'blue' | 'calico'

/** 一张离屏 canvas + 它的 2d 上下文 */
interface Canvas2D {
  canvas: any
  ctx: any
}

/** 生成的贴图缓存：key -> THREE.CanvasTexture */
const cache: Record<string, THREE.Texture> = {}
/** 生成过的离屏 canvas，页面卸载时统一清掉引用 */
const canvases: any[] = []

function offscreen(width: number, height: number): Canvas2D {
  const canvas: any = Taro.createOffscreenCanvas({ type: '2d', width, height })
  canvases.push(canvas)
  const ctx = canvas.getContext('2d')
  return { canvas, ctx }
}

/**
 * 带缓存的贴图工厂：同一个 key 只画一次。
 * repeat 同时设置 wrapS/wrapT，省得每个调用点再写一遍。
 */
function cached(
  key: string,
  width: number,
  height: number,
  draw: (ctx: any, w: number, h: number) => void,
  repeat?: number,
): THREE.Texture {
  const hit = cache[key]
  if (hit) return hit
  const { canvas, ctx } = offscreen(width, height)
  ctx.clearRect(0, 0, width, height)
  draw(ctx, width, height)
  const tex = new THREE.CanvasTexture(canvas)
  tex.encoding = THREE.sRGBEncoding
  if (repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping
    tex.repeat.set(repeat, repeat)
  }
  cache[key] = tex
  return tex
}

/** 实木地板：一条一条木板 + 木纹 + 错缝。512 够用（repeat 4×4） */
export function woodFloorTexture(): THREE.Texture {
  return cached(
    'floor',
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = '#c89b6e'
      ctx.fillRect(0, 0, w, h)
      const plankH = 64
      for (let y = 0; y < h; y += plankH) {
        const shade = (Math.random() - 0.5) * 18
        ctx.fillStyle = `rgb(${Math.round(200 + shade)}, ${Math.round(152 + shade * 0.8)}, ${Math.round(106 + shade * 0.6)})`
        ctx.fillRect(0, y, w, plankH - 2)
        ctx.fillStyle = 'rgba(95, 58, 28, 0.25)'
        ctx.fillRect(0, y + plankH - 2, w, 2)
        for (let g = 0; g < 18; g++) {
          ctx.strokeStyle = `rgba(110, 68, 32, ${0.04 + Math.random() * 0.07})`
          ctx.lineWidth = 1 + Math.random() * 1.5
          ctx.beginPath()
          const gy = y + Math.random() * plankH
          ctx.moveTo(0, gy)
          ctx.bezierCurveTo(170, gy + (Math.random() - 0.5) * 8, 340, gy + (Math.random() - 0.5) * 8, w, gy)
          ctx.stroke()
        }
        const jx = ((y / plankH) % 2 === 0 ? 180 : 360) + (Math.random() - 0.5) * 30
        ctx.fillStyle = 'rgba(95, 58, 28, 0.28)'
        ctx.fillRect(jx, y, 2, plankH)
      }
    },
    4,
  )
}

/** 圆形地毯：同心色环 + 细碎绒点 */
export function rugTexture(): THREE.Texture {
  return cached('rug', 512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#f3e7d8'
    ctx.fillRect(0, 0, w, h)
    const rings = [
      { r: 245, color: '#e6ccb2' },
      { r: 220, color: '#f6ede3' },
      { r: 190, color: '#ddb892' },
      { r: 155, color: '#f8f1e9' },
      { r: 105, color: '#ede0d4' },
      { r: 60, color: '#e6ccb2' },
    ]
    rings.forEach((ring) => {
      ctx.beginPath()
      ctx.arc(w / 2, h / 2, ring.r, 0, Math.PI * 2)
      ctx.fillStyle = ring.color
      ctx.fill()
    })
    for (let i = 0; i < 4500; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(160,130,100,0.08)' : 'rgba(255,255,255,0.18)'
      ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2)
    }
  })
}

/** 毛发凹凸贴图（灰底 + 短毛丝），给 fur 材质加一点绒感 */
export function furBumpTexture(): THREE.Texture {
  return cached(
    'furBump',
    512,
    512,
    (ctx, w, h) => {
      ctx.fillStyle = '#808080'
      ctx.fillRect(0, 0, w, h)
      for (let i = 0; i < 18000; i++) {
        const x = Math.random() * w
        const y = Math.random() * h
        const v = 95 + Math.floor(Math.random() * 145)
        ctx.strokeStyle = `rgb(${v},${v},${v})`
        ctx.lineWidth = 0.9
        ctx.beginPath()
        ctx.moveTo(x, y)
        ctx.lineTo(x + (Math.random() - 0.5) * 3, y + 5 + Math.random() * 8)
        ctx.stroke()
      }
    },
    2,
  )
}

/** 毛壳层的 alpha 贴图：白色短竖条，density 越低毛越稀（外层壳用低密度） */
export function furShellAlphaTexture(density: number): THREE.Texture {
  return cached(
    `shell|${density}`,
    256,
    256,
    (ctx, w, h) => {
      const count = Math.floor(9000 * density)
      for (let i = 0; i < count; i++) {
        ctx.fillStyle = `rgba(255, 255, 255, ${0.55 + Math.random() * 0.45})`
        ctx.fillRect(Math.random() * w, Math.random() * h, 1.6, 2.6)
      }
    },
    4,
  )
}

/**
 * 猫身主贴图：底色渐变（或三花花斑）+ 定向毛丝（agouti 明暗交替）。
 * 按毛色缓存 —— 切毛色不再重画。
 */
export function furTexture(coat: Coat): THREE.Texture {
  return cached(`fur|${coat}`, 1024, 1024, (ctx, w, h) => {
    const paintBase = () => {
      if (coat === 'orange') {
        // 橘虎斑：背部深、肚子奶油色
        const bg = ctx.createLinearGradient(0, 0, 0, h)
        bg.addColorStop(0, '#a85416')
        bg.addColorStop(0.35, '#cf762b')
        bg.addColorStop(0.68, '#df934a')
        bg.addColorStop(0.86, '#f6e7d6')
        bg.addColorStop(1, '#fbf3ea')
        ctx.fillStyle = bg
        ctx.fillRect(0, 0, w, h)
        // 鲭鱼纹（竖条带）
        for (let i = 0; i < 22; i++) {
          const x = i * 48 + (Math.random() - 0.5) * 14
          ctx.strokeStyle = 'rgba(122, 49, 10, 0.52)'
          ctx.lineWidth = 14 + Math.random() * 10
          ctx.lineCap = 'round'
          ctx.beginPath()
          ctx.moveTo(x, 40)
          ctx.bezierCurveTo(x + 22, 260, x - 18, 480, x + 8, 690)
          ctx.stroke()
        }
      } else if (coat === 'tuxedo') {
        // 奶牛猫：上黑下白
        const bg = ctx.createLinearGradient(0, 0, 0, h)
        bg.addColorStop(0, '#18181b')
        bg.addColorStop(0.62, '#27272a')
        bg.addColorStop(0.76, '#f4f1ec')
        bg.addColorStop(1, '#faf8f5')
        ctx.fillStyle = bg
        ctx.fillRect(0, 0, w, h)
      } else if (coat === 'blue') {
        // 俄罗斯蓝猫：冷灰蓝
        const bg = ctx.createLinearGradient(0, 0, 0, h)
        bg.addColorStop(0, '#4f5d6e')
        bg.addColorStop(0.55, '#687788')
        bg.addColorStop(1, '#8c99a8')
        ctx.fillStyle = bg
        ctx.fillRect(0, 0, w, h)
      } else {
        // 三花：奶白底 + 橘/黑斑块（用 transform 画圆，不依赖 ctx.ellipse）
        ctx.fillStyle = '#f5efe6'
        ctx.fillRect(0, 0, w, h)
        const patches = [
          { x: 200, y: 260, rx: 190, ry: 150, rot: 0.35, c: '#c9671e' },
          { x: 720, y: 340, rx: 210, ry: 170, rot: 0.35, c: '#23201e' },
          { x: 450, y: 140, rx: 170, ry: 130, rot: 0.35, c: '#d87a2e' },
          { x: 160, y: 540, rx: 150, ry: 120, rot: 0.35, c: '#2b2725' },
          { x: 840, y: 180, rx: 140, ry: 140, rot: 0.35, c: '#c9671e' },
        ]
        patches.forEach((p) => {
          ctx.save()
          ctx.translate(p.x, p.y)
          ctx.rotate(p.rot)
          ctx.scale(1, p.ry / p.rx)
          ctx.beginPath()
          ctx.arc(0, 0, p.rx, 0, Math.PI * 2)
          ctx.fillStyle = p.c
          ctx.fill()
          ctx.restore()
        })
      }
    }
    paintBase()

    // 定向毛丝：明暗交替，单根对比度比网页版低（0.13/0.12 -> 0.085/0.08），
    // 这样条数减到原来的三成也不会看出「稀」
    for (let i = 0; i < 8000; i++) {
      const x = Math.random() * w
      const y = Math.random() * h
      const light = Math.random() > 0.45
      ctx.strokeStyle = light ? 'rgba(255,248,235,0.085)' : 'rgba(20,12,6,0.08)'
      ctx.lineWidth = 1.1
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x + (Math.random() - 0.5) * 5, y + 8 + Math.random() * 12)
      ctx.stroke()
    }
  })
}

/** 虹膜：径向渐变 + 放射状肌理。按毛色缓存 */
export function irisTexture(coat: Coat): THREE.Texture {
  return cached(`iris|${coat}`, 512, 512, (ctx, w, h) => {
    const grad = ctx.createRadialGradient(w / 2, h / 2, 35, w / 2, h / 2, 250)
    if (coat === 'blue') {
      grad.addColorStop(0, '#fbbf24')
      grad.addColorStop(0.45, '#d97706')
      grad.addColorStop(0.85, '#92400e')
      grad.addColorStop(1, '#291506')
    } else if (coat === 'tuxedo') {
      grad.addColorStop(0, '#d9f99d')
      grad.addColorStop(0.45, '#65a30d')
      grad.addColorStop(0.85, '#3f6212')
      grad.addColorStop(1, '#1a2e05')
    } else {
      grad.addColorStop(0, '#fef08a')
      grad.addColorStop(0.35, '#a3e635')
      grad.addColorStop(0.75, '#4d7c0f')
      grad.addColorStop(1, '#1a2e05')
    }
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)

    for (let i = 0; i < 240; i++) {
      const a = (i / 240) * Math.PI * 2
      ctx.strokeStyle = i % 2 === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(20,30,10,0.18)'
      ctx.lineWidth = 1.6
      ctx.beginPath()
      ctx.moveTo(w / 2 + Math.cos(a) * 45, h / 2 + Math.sin(a) * 45)
      ctx.lineTo(w / 2 + Math.cos(a) * 240, h / 2 + Math.sin(a) * 240)
      ctx.stroke()
    }
  })
}

/**
 * 释放全部贴图并清空缓存。
 * 必须在 WebGLRenderer 还活着的时候调用（贴图的 GPU 资源挂在 context 上）。
 */
export function disposeTextures() {
  Object.keys(cache).forEach((key) => {
    try {
      cache[key].dispose()
    } catch {}
    delete cache[key]
  })
  canvases.length = 0
}
