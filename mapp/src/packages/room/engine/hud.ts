/**
 * 画布内 HUD：把整个界面（状态卡 / 工具栏 / 底部交互坞 / 气泡 / toast / 爱心 /
 * 帮助弹层）画进 webgl 画布，而不是用叠在画布上面的 DOM。
 *
 * 为什么这么做：webgl canvas 是原生组件，真机上压在一切 webview 内容之上；
 * 覆盖层用 View 会被整个盖住，改用 cover-view 在部分机型 / 基础库上依然不出图。
 * 最稳的办法是干脆不用覆盖层 —— 全部画进画布。
 *
 * 实现：
 * 1. 一张与屏幕等大的离屏 2D canvas，按 750 设计稿坐标绘制（绘制前统一缩放）；
 * 2. 把这张 canvas 当贴图，用一个全屏正交面片，在主场景之后叠加渲染；
 * 3. 绘制时顺便登记可点击矩形（CSS px），页面把触摸点交给 hitTest，
 *    判断这一下是点 UI 还是摸猫 / 转视角。
 *
 * 重绘策略：状态变化置 dirty，动画（爱心 / 舔屏）期间按 ~10fps 重绘，
 * 其余时候不动 —— 避免反复上传整屏贴图。
 */
import Taro from '@tarojs/taro'
import * as THREE from 'three-platformize'
import type { RoomSetup } from './setup'
import { COATS } from './cat'
import type { Coat } from './textures'

export interface HudStats {
  hunger: number
  thirst: number
  energy: number
  mood: number
  moodKey: 'hungry' | 'thirsty' | 'sleepy' | 'happy' | 'playful' | 'grumpy'
  moodLabel: string
  status: string
  name: string
  coat: Coat
}

export interface HudHeart {
  id: number
  /** 画布坐标（CSS px） */
  x: number
  y: number
  glyph: string
  bornAt: number
}

export interface HudLick {
  id: number
  /** 画布坐标（CSS px） */
  x: number
  y: number
  bornAt: number
}

/** 页面推给 HUD 的完整界面状态 */
export interface RoomUiState {
  /** 顶部安全区（状态栏 + 胶囊），CSS px */
  insetTop: number
  /** 底部安全区（Home 指示条），CSS px */
  safeBottom: number
  stats: HudStats
  bubble: { emoji: string; text: string } | null
  /** 气泡锚点（CSS px，相对画布左上角） */
  anchor: { x: number; y: number }
  hearts: HudHeart[]
  licks: HudLick[]
  toast: string
  help: boolean
  loading: boolean
  muted: boolean
  laserOn: boolean
  /** 输入框里的文字（输入本身走页面上那个透明原生 Input） */
  text: string
  inputFocused: boolean
}

export interface HudInputRect {
  left: number
  top: number
  width: number
  height: number
}

export interface RoomHud {
  set: (ui: RoomUiState) => void
  /** 每帧调用：处理重绘节流 */
  tick: (dt: number) => void
  /** 主场景渲染完之后叠加这一层 */
  render: (renderer: THREE.WebGLRenderer) => void
  resize: (width: number, height: number) => void
  /** 命中则返回 UI id（'back' / 'coat:orange' / 'action:feed' ...），否则 null */
  hitTest: (x: number, y: number) => string | null
  /** 输入框在屏幕上的位置（CSS px），页面用它摆那个透明的原生 Input */
  getInputRect: () => HudInputRect
  dispose: () => void
}

/* ---- 视觉常量（全部是 750 设计稿坐标） -------------------------------------------- */

const FONT = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif'
const DESIGN_W = 750

const CARD = { x: 24, w: 330, pad: 20, radius: 26 }
const BACK = 84
const TOOL = 72
const COAT_SIZE = 48
const CHIP_H = 56
const ACTION_H = 96
const ACTION_PAD = 10
const TALK_H = 84

const BADGE_COLORS: Record<string, { bg: string; fg: string }> = {
  hungry: { bg: '#ffedd5', fg: '#9a3412' },
  thirsty: { bg: '#e0f2fe', fg: '#075985' },
  sleepy: { bg: '#e0e7ff', fg: '#3730a3' },
  happy: { bg: '#ffe4e6', fg: '#9f1239' },
  playful: { bg: '#fef3c7', fg: '#92400e' },
  grumpy: { bg: '#e7e5e4', fg: '#44403c' },
}

const BARS: Array<{ key: 'hunger' | 'thirst' | 'energy' | 'mood'; icon: string; label: string; color: string }> = [
  { key: 'hunger', icon: '🍖', label: '饱腹', color: '#f59e0b' },
  { key: 'thirst', icon: '💧', label: '水分', color: '#0ea5e9' },
  { key: 'energy', icon: '⚡', label: '精力', color: '#10b981' },
  { key: 'mood', icon: '💖', label: '心情', color: '#f43f5e' },
]

const COAT_COLORS: Record<Coat, string> = {
  orange: '#f97316',
  tuxedo: '#292524',
  blue: '#64748b',
  calico: '#f59e0b',
}

const ACTIONS: Array<{ id: string; icon: string; label: string; bg: string }> = [
  { id: 'feed', icon: '🍖', label: '喂食', bg: '#fffbeb' },
  { id: 'water', icon: '💧', label: '喝水', bg: '#f0f9ff' },
  { id: 'ball', icon: '🧶', label: '玩球', bg: '#fff1f2' },
  { id: 'laser', icon: '🔴', label: '逗猫', bg: '#f5f5f4' },
  { id: 'belly', icon: '🫶', label: '求摸', bg: '#fdf2f8' },
  { id: 'nap', icon: '😴', label: '小憩', bg: '#ecfdf5' },
]

/** 快捷语音（页面命中 chip 时也用这份，避免两处漂移） */
export const PHRASES = ['咪咪过来', '亲亲屏幕舔一下', '翻肚皮求抚摸', '真乖好可爱', '摇摇尾巴']

const HELP_ITEMS = [
  '🫶 抚摸：手指在猫的头顶、下巴、背部或肚皮上来回滑动，它会眯眼呼噜、冒爱心。',
  '🍖 吃喝玩乐：点场景里的食盆 / 水盆 / 毛线球 / 猫窝，或用底部按钮喂食、倒水、玩球、逗猫、求摸、小憩。',
  '🔴 激光笔：点「逗猫」开启后，手指在地面滑动，猫会追着红点跑（瞳孔会放大）。',
  '💬 说话：点下方快捷语音或输入文字（如「饿了」「摇摇尾巴」），猫按当前心情回应。',
  '🎥 视角：单指拖动转视角，双指捏合缩放，右上角 🎥 一键回默认机位。',
]
const HELP_NOTE = '小程序版：语音识别不可用（请用快捷语音 / 文字），GLB 模型导入不可用。'

/** 引擎起来之前先用这一份，避免第一帧没有东西可画 */
export function defaultUi(insetTop = 64, safeBottom = 0): RoomUiState {
  return {
    insetTop,
    safeBottom,
    stats: {
      hunger: 78,
      thirst: 82,
      energy: 85,
      mood: 80,
      moodKey: 'happy',
      moodLabel: '开心黏人',
      status: '正在房间里悠闲散步',
      name: '橘宝',
      coat: 'orange',
    },
    bubble: null,
    anchor: { x: 375, y: 300 },
    hearts: [],
    licks: [],
    toast: '',
    help: false,
    loading: true,
    muted: false,
    laserOn: false,
    text: '',
    inputFocused: false,
  }
}

export function createHud(setup: RoomSetup, initial: RoomUiState): RoomHud {
  // 贴图边长封顶 2048：部分机型对超过 2048 的贴图支持不好
  const maxSide = Math.max(1, setup.width, setup.height)
  const scale = Math.max(1, Math.min(2, setup.dpr || 1, 2048 / maxSide))
  let cssW = Math.max(1, setup.width)
  let cssH = Math.max(1, setup.height)
  let ui = initial
  let disposed = false

  let canvas: any = Taro.createOffscreenCanvas({
    type: '2d',
    width: Math.round(cssW * scale),
    height: Math.round(cssH * scale),
  })
  let ctx: any = canvas.getContext('2d')

  const texture = new THREE.CanvasTexture(canvas)
  // 界面颜色就是最终颜色：贴图当 sRGB 解一次，输出时再编回去，颜色才不会被冲淡
  texture.encoding = THREE.sRGBEncoding
  texture.minFilter = THREE.LinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = false
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    // 不做 tone mapping，否则 UI 颜色会被 ACES 改掉
    toneMapped: false,
  })
  const geometry = new THREE.PlaneGeometry(2, 2)
  const mesh = new THREE.Mesh(geometry, material)
  const scene = new THREE.Scene()
  scene.add(mesh)
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1)

  /* ---- 绘制小工具 ------------------------------------------------------------ */

  const setFont = (size: number, weight: number | string = 400) => {
    ctx.font = `${weight} ${size}px ${FONT}`
  }

  const textWidth = (str: string) => ctx.measureText(str).width as number

  function text(
    str: string,
    x: number,
    y: number,
    size: number,
    color: string,
    weight: number | string = 400,
    align: 'left' | 'center' | 'right' = 'left',
  ) {
    setFont(size, weight)
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.textBaseline = 'middle'
    ctx.fillText(str, x, y)
  }

  /** 圆角矩形：用 arc 而不是 arcTo（部分机型 arcTo 实现异常） */
  function roundRect(x: number, y: number, w: number, h: number, r: number) {
    const rr = Math.max(0, Math.min(r, w / 2, h / 2))
    ctx.beginPath()
    ctx.moveTo(x + rr, y)
    ctx.lineTo(x + w - rr, y)
    ctx.arc(x + w - rr, y + rr, rr, -Math.PI / 2, 0)
    ctx.lineTo(x + w, y + h - rr)
    ctx.arc(x + w - rr, y + h - rr, rr, 0, Math.PI / 2)
    ctx.lineTo(x + rr, y + h)
    ctx.arc(x + rr, y + h - rr, rr, Math.PI / 2, Math.PI)
    ctx.lineTo(x, y + rr)
    ctx.arc(x + rr, y + rr, rr, Math.PI, Math.PI * 1.5)
    ctx.closePath()
  }

  function fillRound(x: number, y: number, w: number, h: number, r: number, bg: string) {
    roundRect(x, y, w, h, r)
    ctx.fillStyle = bg
    ctx.fill()
  }

  /** 单行截断：超出宽度补省略号（状态文字 / 气泡都用它） */
  function ellipsis(str: string, maxW: number): string {
    if (textWidth(str) <= maxW) return str
    let s = str
    while (s.length > 1 && textWidth(s + '…') > maxW) s = s.slice(0, -1)
    return s + '…'
  }

  /** 按字符折行（中文友好；英文可能从单词中间断，可接受） */
  function wrap(str: string, maxW: number): string[] {
    const lines: string[] = []
    let line = ''
    for (const ch of str) {
      if (line && textWidth(line + ch) > maxW) {
        lines.push(line)
        line = ch
      } else {
        line += ch
      }
    }
    if (line) lines.push(line)
    return lines
  }

  /* ---- 命中区域（CSS px） ---------------------------------------------------- */

  const hits: Array<{ id: string; x: number; y: number; w: number; h: number }> = []

  /* ---- 布局（设计稿坐标） ---------------------------------------------------- */

  function layout() {
    const K = cssW / DESIGN_W
    const H = cssH / K
    const top = ui.insetTop / K + 8
    const safeBottom = ui.safeBottom / K

    // 快捷语音：按宽度贪心折行
    setFont(22, 500)
    const chipRows: Array<Array<{ label: string; w: number }>> = []
    let row: Array<{ label: string; w: number }> = []
    let rowW = 0
    for (const label of PHRASES) {
      const w = textWidth(label) + 44
      if (row.length && rowW + w > DESIGN_W - 40) {
        chipRows.push(row)
        row = []
        rowW = 0
      }
      row.push({ label, w })
      rowW += w + 12
    }
    if (row.length) chipRows.push(row)
    const chipsH =
      chipRows.length * CHIP_H + Math.max(0, chipRows.length - 1) * 10

    const actionsH = ACTION_H + ACTION_PAD * 2
    const dockH = chipsH + 12 + actionsH + 12 + TALK_H
    const dockTop = H - 16 - safeBottom - dockH

    const actionsTop = dockTop + chipsH + 12
    const talkTop = actionsTop + actionsH + 12

    // 输入框：mic 84 + 12 间距，右边给发送键
    setFont(23, 400)
    const sendW = textWidth('发送') + 52
    const micW = 84
    const inputX = 20 + micW + 12
    const inputW = DESIGN_W - 40 - micW - 12 - sendW - 12

    // 2×2 状态格
    const cellGap = 12
    const cellW = (CARD.w - CARD.pad * 2 - cellGap) / 2
    const headH = 60
    const barsTop = CARD.pad + headH + 14
    const cardH = CARD.pad * 2 + headH + 14 + 100

    return {
      K,
      H,
      top,
      safeBottom,
      cardX: CARD.x,
      cardY: top + BACK + 16,
      cardH,
      headH,
      barsTop,
      cellW,
      cellGap,
      chipRows,
      chipsH,
      actionsTop,
      actionsH,
      talkTop,
      inputX,
      inputW,
      sendW,
      micW,
      dockTop,
      dockH,
    }
  }

  const toCss = (v: number, K: number) => v * K

  function hit(id: string, x: number, y: number, w: number, h: number, K: number) {
    hits.push({ id, x: toCss(x, K), y: toCss(y, K), w: toCss(w, K), h: toCss(h, K) })
  }

  /* ---- 各区块绘制 ------------------------------------------------------------ */

  function drawLoading(H: number) {
    ctx.fillStyle = '#1f1916'
    ctx.fillRect(0, 0, DESIGN_W, H)
    text('正在搭建猫咪房间…', DESIGN_W / 2, H / 2, 26, '#f6ebe0', 400, 'center')
  }

  function drawHelp(H: number, K: number) {
    ctx.fillStyle = 'rgba(24, 16, 11, 0.62)'
    ctx.fillRect(0, 0, DESIGN_W, H)
    hit('help-mask', 0, 0, DESIGN_W, H, K)

    const pad = 28
    const px = 32
    const pw = DESIGN_W - px * 2
    const innerW = pw - pad * 2

    setFont(23, 400)
    const itemLines = HELP_ITEMS.map((item) => wrap(item, innerW))
    const noteLines = wrap(HELP_NOTE, innerW)
    const bodyH =
      itemLines.reduce((sum, lines) => sum + lines.length * 37 + 12, 0) +
      noteLines.length * 32 +
      8
    const ph = pad * 2 + 56 + 16 + bodyH
    let py = H * 0.16
    if (py + ph > H - 24) py = Math.max(24, H - 24 - ph)

    fillRound(px, py, pw, ph, 32, 'rgba(255, 250, 244, 0.98)')
    // 面板本体单独登记一个命中区域：点在正文上不应该关弹层（只有遮罩 / ✕ 才关）
    hit('help-panel', px, py, pw, ph, K)

    text('🐾 喵喵小屋互动指南', px + pad, py + pad + 28, 32, '#35291f', 700)

    const closeX = px + pw - pad - 56
    const closeY = py + pad
    fillRound(closeX, closeY, 56, 56, 28, 'rgba(214, 205, 196, 0.85)')
    text('✕', closeX + 28, closeY + 29, 26, '#57483a', 700, 'center')
    hit('help-close', closeX - 6, closeY - 6, 68, 68, K)

    // 正文（逐条折行）+ 底部说明
    let y = py + pad + 56 + 16
    for (const lines of itemLines) {
      for (const line of lines) {
        text(line, px + pad, y + 18, 23, '#4b3d31')
        y += 37
      }
      y += 12
    }
    y += 8
    for (const line of noteLines) {
      text(line, px + pad, y + 16, 21, '#99897a')
      y += 32
    }
  }

  function drawBubble(K: number, H: number) {
    const bubble = ui.bubble
    if (!bubble) return
    setFont(23, 500)
    const label = `${bubble.emoji} ${bubble.text}`
    const tw = textWidth(label)
    const bw = Math.min(DESIGN_W - 24, tw + 44)
    const bh = 52
    const ax = ui.anchor.x / K
    const ay = ui.anchor.y / K
    let bx = ax
    let by = ay - 8
    bx = Math.max(bw / 2 + 12, Math.min(DESIGN_W - bw / 2 - 12, bx))
    by = Math.max(bh + 60, Math.min(H - 120, by))

    fillRound(bx - bw / 2, by - bh, bw, bh, 24, 'rgba(255, 250, 244, 0.96)')
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)'
    ctx.lineWidth = 1
    roundRect(bx - bw / 2, by - bh, bw, bh, 24)
    ctx.stroke()

    text(ellipsis(label, bw - 32), bx, by - bh / 2, 23, '#5b3d1e', 500, 'center')
  }

  function drawEffects(H: number, K: number) {
    const now = Date.now()
    for (const heart of ui.hearts) {
      const age = Math.min(1.8, (now - heart.bornAt) / 1000)
      const alpha = Math.max(0, 1 - age / 1.8)
      ctx.globalAlpha = alpha
      text(heart.glyph, heart.x / K, heart.y / K - age * 36, 40, '#f43f5e', 400, 'center')
    }
    ctx.globalAlpha = 1
    for (const lick of ui.licks) {
      const age = Math.min(3.4, (now - lick.bornAt) / 1000)
      const alpha = Math.max(0, 1 - age / 3.4)
      ctx.globalAlpha = alpha
      const label = '👅 吧唧~ 亲亲主人!'
      setFont(26, 500)
      const w = textWidth(label) + 48
      const x = Math.min(DESIGN_W - w / 2 - 12, Math.max(w / 2 + 12, lick.x / K))
      const y = H * 0.5 + (lick.y / K - H * 0.5) * 0.15
      fillRound(x - w / 2, y - 28, w, 56, 28, 'rgba(255, 250, 244, 0.92)')
      text(label, x, y, 26, '#9f1239', 500, 'center')
    }
    ctx.globalAlpha = 1
  }

  function drawBack(K: number, top: number) {
    fillRound(24, top, BACK, BACK, BACK / 2, 'rgba(38, 28, 22, 0.74)')
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)'
    ctx.lineWidth = 1
    roundRect(24, top, BACK, BACK, BACK / 2)
    ctx.stroke()
    text('‹', 24 + BACK / 2, top + BACK / 2 - 2, 52, '#fffaf4', 400, 'center')
    hit('back', 18, top - 6, BACK + 12, BACK + 12, K)
  }

  function drawCard(L: ReturnType<typeof layout>) {
    const { cardX, cardY, cardH } = L
    const pad = CARD.pad
    fillRound(cardX, cardY, CARD.w, cardH, CARD.radius, 'rgba(255, 250, 244, 0.94)')
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)'
    ctx.lineWidth = 1
    roundRect(cardX, cardY, CARD.w, cardH, CARD.radius)
    ctx.stroke()

    // 爪印
    fillRound(cardX + pad, cardY + pad, 56, 56, 16, '#f97316')
    text('🐾', cardX + pad + 28, cardY + pad + 29, 30, '#fffaf4', 400, 'center')

    // 名字 + 心情徽章
    const nameX = cardX + pad + 56 + 14
    let nameRight = nameX
    setFont(30, 700)
    const nameW = textWidth(ui.stats.name)
    text(ui.stats.name, nameX, cardY + pad + 18, 30, '#35291f', 700)
    nameRight = nameX + nameW + 10

    setFont(20, 600)
    const badgeW = textWidth(ui.stats.moodLabel) + 24
    const badgeColor = BADGE_COLORS[ui.stats.moodKey] ?? BADGE_COLORS.playful
    const badgeMaxX = cardX + CARD.w - pad
    const bw = Math.min(badgeW, badgeMaxX - nameRight)
    if (bw > 30) {
      fillRound(nameRight, cardY + pad + 3, bw, 28, 14, badgeColor.bg)
      text(ellipsis(ui.stats.moodLabel, bw - 16), nameRight + bw / 2, cardY + pad + 18, 20, badgeColor.fg, 600, 'center')
    }

    // 当前行为（单行截断）
    text(ellipsis(ui.stats.status, CARD.w - pad * 2), cardX + pad, cardY + pad + 54, 21, '#8a7b6d', 400)

    // 四维 2×2
    const barsTop = cardY + L.barsTop
    BARS.forEach((bar, index) => {
      const col = index % 2
      const rowIndex = Math.floor(index / 2)
      const x = cardX + pad + col * (L.cellW + L.cellGap)
      const y = barsTop + rowIndex * 50

      text(`${bar.icon} ${bar.label}`, x, y + 10, 20, '#6b5c4e', 400)
      const value = Math.max(0, Math.min(100, Math.round(ui.stats[bar.key])))
      text(`${value}%`, x + L.cellW, y + 10, 20, '#6b5c4e', 600, 'right')

      fillRound(x, y + 24, L.cellW, 10, 5, 'rgba(214, 205, 196, 0.9)')
      if (value > 0) {
        roundRect(x, y + 24, Math.max(6, (L.cellW * value) / 100), 10, 5)
        ctx.fillStyle = bar.color
        ctx.fill()
      }
    })
    // 卡片本身不吃点击（避免挡住画布），只有里面的按钮才算
  }

  function drawTools(L: ReturnType<typeof layout>, K: number) {
    const top = L.top
    // 毛色胶囊
    const pillW = 14 + COATS.length * COAT_SIZE + (COATS.length - 1) * 10 + 12
    const pillH = 64
    const pillX = DESIGN_W - 20 - pillW
    fillRound(pillX, top, pillW, pillH, pillH / 2, 'rgba(255, 250, 244, 0.94)')
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)'
    ctx.lineWidth = 1
    roundRect(pillX, top, pillW, pillH, pillH / 2)
    ctx.stroke()

    COATS.forEach((coat, index) => {
      const cx = pillX + 14 + index * (COAT_SIZE + 10) + COAT_SIZE / 2
      const cy = top + pillH / 2
      ctx.beginPath()
      ctx.arc(cx, cy, COAT_SIZE / 2, 0, Math.PI * 2)
      ctx.fillStyle = COAT_COLORS[coat]
      ctx.fill()
      ctx.lineWidth = 3
      ctx.strokeStyle = ui.stats.coat === coat ? '#c2410c' : 'rgba(255, 255, 255, 0.9)'
      ctx.stroke()
      hit(`coat:${coat}`, cx - 30, cy - 30, 60, 60, K)
    })

    // 声音 / 视角 / 帮助
    const toolsW = 3 * TOOL + 2 * 12
    const toolsX0 = DESIGN_W - 20 - toolsW
    const toolsY = top + pillH + 12
    const tools: Array<{ id: string; glyph: string; strong?: boolean }> = [
      { id: 'sound', glyph: ui.muted ? '🔇' : '🔊' },
      { id: 'cam', glyph: '🎥' },
      { id: 'help', glyph: '?', strong: true },
    ]
    tools.forEach((tool, index) => {
      const x = toolsX0 + index * (TOOL + 12)
      fillRound(x, toolsY, TOOL, TOOL, TOOL / 2, 'rgba(255, 250, 244, 0.94)')
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)'
      ctx.lineWidth = 1
      roundRect(x, toolsY, TOOL, TOOL, TOOL / 2)
      ctx.stroke()
      text(tool.glyph, x + TOOL / 2, toolsY + TOOL / 2 + 1, 32, tool.strong ? '#57483a' : '#3b2f24', tool.strong ? 700 : 400, 'center')
      hit(tool.id, x - 6, toolsY - 6, TOOL + 12, TOOL + 12, K)
    })
  }

  function drawDock(L: ReturnType<typeof layout>, K: number) {
    // 快捷语音
    L.chipRows.forEach((chips, rowIndex) => {
      let x = 20
      const y = L.dockTop + rowIndex * (CHIP_H + 10)
      chips.forEach((chip) => {
        fillRound(x, y, chip.w, CHIP_H, CHIP_H / 2, 'rgba(255, 250, 244, 0.92)')
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)'
        ctx.lineWidth = 1
        roundRect(x, y, chip.w, CHIP_H, CHIP_H / 2)
        ctx.stroke()
        text(chip.label, x + chip.w / 2, y + CHIP_H / 2 + 1, 22, '#57483a', 500, 'center')
        const index = PHRASES.indexOf(chip.label)
        hit(`chip:${index}`, x, y, chip.w, CHIP_H, K)
        x += chip.w + 12
      })
    })

    // 操作条
    const barX = 20
    const barW = DESIGN_W - 40
    fillRound(barX, L.actionsTop, barW, L.actionsH, 28, 'rgba(255, 250, 244, 0.94)')
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)'
    ctx.lineWidth = 1
    roundRect(barX, L.actionsTop, barW, L.actionsH, 28)
    ctx.stroke()

    const btnW = (barW - ACTION_PAD * 2 - 6 * 10) / 6
    ACTIONS.forEach((action, index) => {
      const x = barX + ACTION_PAD + 5 + index * (btnW + 10)
      const y = L.actionsTop + ACTION_PAD
      const on = action.id === 'laser' && ui.laserOn
      fillRound(x, y, btnW, ACTION_H, 20, on ? '#ef4444' : action.bg)
      text(action.icon, x + btnW / 2, y + 34, 32, '#3b2f24', 400, 'center')
      text(action.label, x + btnW / 2, y + 68, 20, on ? '#fffaf4' : '#57483a', 600, 'center')
      hit(`action:${action.id}`, x, y, btnW, ACTION_H, K)
    })

    // 说话行：麦克风 + 输入框 + 发送
    const talkY = L.talkTop
    fillRound(20, talkY, L.micW, TALK_H, 24, '#f97316')
    text('🎤', 20 + L.micW / 2, talkY + TALK_H / 2 + 1, 34, '#fffaf4', 400, 'center')
    hit('mic', 20, talkY, L.micW, TALK_H, K)

    fillRound(L.inputX, talkY, L.inputW, TALK_H, 24, 'rgba(255, 255, 255, 0.95)')
    ctx.strokeStyle = 'rgba(214, 205, 196, 0.9)'
    ctx.lineWidth = 1
    roundRect(L.inputX, talkY, L.inputW, TALK_H, 24)
    ctx.stroke()
    const shown = ellipsis(ui.text || '对猫咪说话或输入指令...', L.inputW - 40)
    text(shown, L.inputX + 20, talkY + TALK_H / 2 + 1, 23, ui.text ? '#3b2f24' : '#b3a598', 400)
    hit('input', L.inputX, talkY, L.inputW, TALK_H, K)

    const sendX = DESIGN_W - 20 - L.sendW
    fillRound(sendX, talkY, L.sendW, TALK_H, 24, '#2b2320')
    text('发送', sendX + L.sendW / 2, talkY + TALK_H / 2 + 1, 23, '#fffaf4', 600, 'center')
    hit('send', sendX, talkY, L.sendW, TALK_H, K)
  }

  function drawToast(H: number) {
    if (!ui.toast) return
    setFont(22, 500)
    const w = Math.min(DESIGN_W - 40, textWidth(ui.toast) + 52)
    const x = DESIGN_W / 2
    const y = H * 0.38
    fillRound(x - w / 2, y - 28, w, 56, 28, 'rgba(38, 28, 22, 0.88)')
    text(ellipsis(ui.toast, w - 40), x, y, 22, '#fffaf4', 500, 'center')
  }

  /* ---- 主绘制 ---------------------------------------------------------------- */

  let dirty = true
  let lastDraw = 0
  const REDRAW_INTERVAL = 90 // ms：动画期间最多 ~11fps 重绘

  function draw() {
    const L = layout()
    const K = L.K

    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.scale(K * scale, K * scale)
    hits.length = 0

    if (ui.loading) {
      drawLoading(L.H)
      lastDraw = Date.now()
      return
    }

    if (ui.help) {
      drawHelp(L.H, K)
      lastDraw = Date.now()
      return
    }

    drawEffects(L.H, K)
    drawBubble(K, L.H)
    drawBack(K, L.top)
    drawCard(L)
    drawTools(L, K)
    drawDock(L, K)
    drawToast(L.H)

    lastDraw = Date.now()
  }

  /* ---- 对外接口 -------------------------------------------------------------- */

  return {
    set: (next: RoomUiState) => {
      if (disposed) return
      ui = next
      dirty = true
    },
    tick: () => {
      if (disposed) return
      const now = Date.now()
      const animating = ui.hearts.length > 0 || ui.licks.length > 0
      if (!dirty && !animating) return
      if (now - lastDraw < REDRAW_INTERVAL) return
      dirty = false
      draw()
      texture.needsUpdate = true
    },
    render: (renderer: THREE.WebGLRenderer) => {
      if (disposed) return
      const autoClear = renderer.autoClear
      renderer.autoClear = false
      renderer.render(scene, camera)
      renderer.autoClear = autoClear
    },
    resize: (width: number, height: number) => {
      if (disposed || width <= 0 || height <= 0) return
      cssW = width
      cssH = height
      canvas = Taro.createOffscreenCanvas({
        type: '2d',
        width: Math.round(cssW * scale),
        height: Math.round(cssH * scale),
      })
      ctx = canvas.getContext('2d')
      texture.image = canvas
      texture.needsUpdate = true
      dirty = true
    },
    hitTest: (x: number, y: number) => {
      if (disposed) return null
      for (let i = hits.length - 1; i >= 0; i--) {
        const r = hits[i]
        if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return r.id
      }
      return null
    },
    // 位置只取决于布局参数，随时算即可（不依赖是否重绘过）
    getInputRect: () => {
      if (disposed) return { left: 0, top: 0, width: 0, height: 0 }
      const L = layout()
      return {
        left: toCss(L.inputX, L.K),
        top: toCss(L.talkTop, L.K),
        width: toCss(L.inputW, L.K),
        height: toCss(TALK_H, L.K),
      }
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      try {
        texture.dispose()
      } catch {}
      try {
        material.dispose()
      } catch {}
      try {
        geometry.dispose()
      } catch {}
      scene.remove(mesh)
      hits.length = 0
    },
  }
}
