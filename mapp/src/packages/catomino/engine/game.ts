/**
 * Catomino 游戏引擎（小程序 2D canvas 版）。
 *
 * 逻辑照搬单文件网页版 index.html 的第 4~6 节：棋盘布局、拖拽 / 放置 / 旋转、
 * 需求评估、暴躁 vs 吵闹的弹飞判定、杂物清理、猫窝扩展、胜负与渲染。
 *
 * 平台差异都在这里收口：
 * - 不碰 document / window / 键盘 / 指针事件：页面负责把触摸点转进来；
 * - 动画不用全局 requestAnimationFrame：优先用 canvas 节点自带的 rAF（拿不到的
 *   环境退回 setTimeout），时间用 Date.now() 累加 dt，弹簧/粒子按 60fps 归一化；
 * - 进度（通关关卡 + 星级连胜）由页面负责落盘，引擎只算、通过 onProgress 上报；
 * - dispose() 之后不再排帧、不再触发任何回调（离开页面不能留下 rAF）；
 * - 反馈条 / 检查器 / 三个弹窗都画在画布内（见「画布内 UI」一节）：真机上 2D canvas
 *   是原生组件，压在它上面的 View 会被整个盖住，所以页面只剩顶部 HUD 条。
 */
import { LEVELS, TRAIT_META } from './data'
import type { CatDef, ClutterDef, ExpansionDef, LevelDef, Trait } from './data'
import type { CatAudio } from './audio'

export interface HudState {
  /** 0 起的关卡下标 */
  levelIndex: number
  levelId: number
  levelCount: number
  title: string
  placed: number
  total: number
  /** 星级连胜（首次通关累加） */
  streak: number
}

/** 当前打开的弹窗；null = 没有 */
type ModalKind = 'levels' | 'almanac' | 'win' | null

/** 画布内 UI 的可点区域（CSS px）：绘制时登记，触摸时用它做命中测试 */
interface HitRect {
  id: string
  x: number
  y: number
  w: number
  h: number
}

export interface ProgressState {
  completedLevels: number[]
  starStreak: number
}

export interface GameHooks {
  onHud: (hud: HudState) => void
  onProgress: (progress: ProgressState) => void
}

export interface GameOptions {
  canvas: any
  ctx: any
  /** 画布 CSS 尺寸（逻辑像素），触摸坐标就是相对它的 */
  width: number
  height: number
  dpr: number
  /** 底部安全区（Home 指示条），待放区避开它 */
  safeBottom?: number
  audio: CatAudio
  hooks: GameHooks
  progress: ProgressState
}

/** 只读快照：给调试 / 测试看几何和每只猫的位置，不涉及内部状态 */
export interface GameSnapshot {
  levelIndex: number
  levelId: number
  cellSize: number
  boardX: number
  boardY: number
  won: boolean
  basket: { x: number; y: number; placed: boolean } | null
  cats: Array<{
    id: string
    x: number
    y: number
    gridRow: number | null
    gridCol: number | null
    shape: number[][]
    demandMet: boolean
    conflictMsg: string
  }>
}

export interface CatominoGame {
  loadLevel: (index: number) => void
  getLevelIndex: () => number
  getProgress: () => ProgressState
  getSnapshot: () => GameSnapshot
  resize: (width: number, height: number, dpr?: number, safeBottom?: number) => void
  rotateCurrentCat: () => void
  showHint: () => void
  /** 打开关卡选择弹窗（HUD 的「🗺️ 关卡」） */
  openLevels: () => void
  /** 打开性格图鉴弹窗（HUD 的「🐾 图鉴」） */
  openAlmanac: () => void
  pointerDown: (x: number, y: number) => void
  pointerMove: (x: number, y: number) => void
  pointerUp: () => void
  start: () => void
  stop: () => void
  dispose: () => void
}

/** 运行时猫咪：关卡数据 + 位置 / 动画 / 需求状态 */
interface GameCat extends CatDef {
  gridRow: number | null
  gridCol: number | null
  x: number
  y: number
  targetX: number
  targetY: number
  squishX: number
  squishY: number
  wobblePhase: number
  angryTimer: number
  happy: boolean
  demandMet: boolean
  conflictMsg: string
  /** 关卡里的原始顺序：待放区按它排，避免拖动后猫的顺序乱跳 */
  order: number
}

interface GameClutter extends ClutterDef {
  x: number
  y: number
  placedOnBoard: boolean
}

interface GameBasket extends ExpansionDef {
  x: number
  y: number
}

type DragKind = 'cat' | 'clutter' | 'expansion'

interface DragItem {
  kind: DragKind
  /** 按 kind 决定实际类型 */
  ref: GameCat | GameClutter | GameBasket
  offsetX: number
  offsetY: number
}

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  emoji: string
}

interface BoardState {
  level: LevelDef | null
  cats: GameCat[]
  clutter: GameClutter[]
  expansion: GameBasket | null
  dragItem: DragItem | null
  selectedCat: GameCat | null
  hoverCell: { row: number; col: number } | null
  cellSize: number
  boardX: number
  boardY: number
  particles: Particle[]
  time: number
  won: boolean
  /** 待放区里每只猫（和未落位猫窝）的格子左上角，按 id 索引 */
  dockSlots: Map<string, { x: number; y: number }>
  /** 弹窗 / 反馈条 / 检查器的状态：全部由画布自己画，不经过 React */
  modal: ModalKind
  /** 弹窗内容滚动偏移（CSS px，0..modalScrollMax） */
  modalScroll: number
  /** 每次绘制按内容高度算出来的滚动上限 */
  modalScrollMax: number
  /** 顶部反馈条：带 Date.now() 过期时间，绘制时判断，不用定时器 */
  feedback: { text: string; until: number } | null
  /** 按下时命中的 UI id（弹窗内），松手时没拖动就执行它 */
  pendingHit: string | null
  /** 弹窗里的拖动状态：用来区分「滚动」和「点击」 */
  scroll: { startY: number; startScroll: number; moved: boolean } | null
}

/** 顺时针旋转 90° 并把形状挪回 0 起点 */
export function rotateShapeCW(shape: number[][]): number[][] {
  const rotated = shape.map(([r, c]) => [c, -r])
  const minR = Math.min(...rotated.map((p) => p[0]))
  const minC = Math.min(...rotated.map((p) => p[1]))
  return rotated.map(([r, c]) => [r - minR, c - minC])
}

function getBounds(shape: number[][]) {
  const maxR = Math.max(...shape.map((p) => p[0]))
  const maxC = Math.max(...shape.map((p) => p[1]))
  return { rows: maxR + 1, cols: maxC + 1 }
}

export function createCatominoGame(options: GameOptions): CatominoGame {
  const { canvas, ctx, audio, hooks } = options
  let width = options.width
  let height = options.height
  let dpr = options.dpr
  /** 底部安全区，待放区避开它 */
  let safeBottom = Math.max(0, options.safeBottom || 0)

  const state: BoardState = {
    level: null,
    cats: [],
    clutter: [],
    expansion: null,
    dragItem: null,
    selectedCat: null,
    hoverCell: null,
    cellSize: 72,
    boardX: 0,
    boardY: 0,
    particles: [],
    time: 0,
    won: false,
    dockSlots: new Map(),
    modal: null,
    modalScroll: 0,
    modalScrollMax: 0,
    feedback: null,
    pendingHit: null,
    scroll: null,
  }

  let currentLevelIdx = 0
  let starStreak = options.progress.starStreak
  const completed = new Set<number>(options.progress.completedLevels)
  /** 检查器里现在显示的那只猫（需求文案要跟着变） */
  let inspected: GameCat | null = null

  /* ---- 画布内 UI 的状态与命中区 -------------------------------------------------- */

  /** 弹窗面板的几何（CSS px）：按下点落在里面就不算「点了遮罩」 */
  let panelRect: HitRect | null = null
  /** 最近一次按下的位置：pointerUp 没有入参，判断点在不在面板里要用它 */
  let pressX = 0
  let pressY = 0

  /** 命中矩形：每次绘制按绘制顺序重建（后画的在上层，命中时倒着找） */
  const hits: HitRect[] = []

  const hit = (id: string, x: number, y: number, w: number, h: number) => {
    hits.push({ id, x, y, w, h })
  }

  const hitAt = (x: number, y: number): string | null => {
    for (let i = hits.length - 1; i >= 0; i--) {
      const r = hits[i]
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return r.id
    }
    return null
  }

  const insidePanel = (x: number, y: number) => {
    const p = panelRect
    if (!p) return false
    return x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h
  }

  const closeModal = () => {
    state.modal = null
    state.modalScroll = 0
    state.modalScrollMax = 0
    state.pendingHit = null
    state.scroll = null
    panelRect = null
  }

  const openModal = (kind: ModalKind) => {
    if (disposed || !state.level) return
    state.modal = kind
    state.modalScroll = 0
    state.modalScrollMax = 0
    state.pendingHit = null
    state.scroll = null
  }

  // ---------------------------------------------------------------------------
  // 帧循环
  // ---------------------------------------------------------------------------
  let running = false
  let rafId = 0
  let lastTime = 0
  let disposed = false

  const scheduleFrame = (cb: () => void): number => {
    if (typeof canvas?.requestAnimationFrame === 'function') return canvas.requestAnimationFrame(cb)
    // 没有 canvas rAF 的环境（例如 H5 的自定义元素）用定时器兜底，
    // 但绝不去碰全局 requestAnimationFrame —— 小程序里根本没有。
    return setTimeout(cb, 16) as unknown as number
  }

  const cancelFrame = (id: number) => {
    if (!id) return
    try {
      if (typeof canvas?.cancelAnimationFrame === 'function') {
        canvas.cancelAnimationFrame(id)
        return
      }
    } catch {}
    clearTimeout(id as unknown as ReturnType<typeof setTimeout>)
  }

  // ---------------------------------------------------------------------------
  // HUD / 反馈 / 检查器
  // ---------------------------------------------------------------------------
  const notifyHud = () => {
    const lvl = state.level
    if (!lvl) return
    hooks.onHud({
      levelIndex: currentLevelIdx,
      levelId: lvl.id,
      levelCount: LEVELS.length,
      title: lvl.title,
      placed: state.cats.filter((c) => c.gridRow !== null).length,
      total: state.cats.length,
      streak: starStreak,
    })
  }

  /** 顶部反馈条：只记一条带过期时间的文案，绘制时判断要不要画（不用定时器） */
  const feedback = (message: string, ms = 2000) => {
    state.feedback = { text: message, until: Date.now() + ms }
  }

  /** 检查器是画布左下角的一张卡片：这里只记住是哪只猫，绘制时按它当前的需求画 */
  const showInspector = (cat: GameCat | null) => {
    inspected = cat
  }

  const emitProgress = () => {
    hooks.onProgress({
      completedLevels: [...completed].sort((a, b) => a - b),
      starStreak,
    })
  }

  // ---------------------------------------------------------------------------
  // 棋盘几何 + 待放区（棋盘外的猫咪 / 猫窝停靠位）
  // ---------------------------------------------------------------------------

  /** 待放区里最小格宽：再小就点不中了 */
  const DOCK_MIN_CELL = 28

  interface DockItem {
    key: string
    w: number
    h: number
  }

  /** 待放区里要摆的东西：未落位的猫窝 + 还没上棋盘的猫，按关卡顺序 */
  const dockItems = (cs: number): DockItem[] => {
    const items: DockItem[] = []
    const ex = state.expansion
    if (ex && !ex.placed) items.push({ key: ex.id, w: cs * 2, h: cs })
    state.cats
      .filter((cat) => cat.gridRow === null)
      // 按关卡原始顺序排：state.cats 在拖动时会被重排（拖起的猫移到末尾），
      // 这里不固定顺序的话，失败放下后待放区会整体跳一下。
      .sort((a, b) => a.order - b.order)
      .forEach((cat) => {
        const bounds = getBounds(cat.shape)
        items.push({ key: cat.id, w: bounds.cols * cs, h: bounds.rows * cs })
      })
    return items
  }

  /**
   * 把待放区的东西排在棋盘上方 / 下方的空白带里：一行放满就换行，上面放满就流到下面。
   * 返回 null 表示这个格宽一条带都放不下（调用方会再缩小格宽试试）。
   *
   * 为什么不用原版的 startOffset 绝对坐标：原版是桌面宽画布，待放猫散在棋盘四周；
   * 小程序竖屏画布只有 ~375pt 宽，按格子单位偏移会跑到画布外或压住棋盘。
   */
  const dockFlow = (cs: number): Map<string, { x: number; y: number }> | null => {
    const lvl = state.level
    if (!lvl) return null
    const items = dockItems(cs)
    const result = new Map<string, { x: number; y: number }>()
    if (!items.length) return result

    const pad = Math.round(cs * 0.2)
    const gap = Math.round(cs * 0.2)
    const extraRow = lvl.expansion ? 1 : 0
    const boardHeight = (lvl.rows + extraRow) * cs
    const boardTop = Math.floor((height - (lvl.rows + extraRow * 0.6) * cs) / 2)
    const boardBottom = boardTop + boardHeight
    const usableBottom = height - safeBottom
    const bands = [
      { top: pad, height: boardTop - pad * 2 },
      { top: boardBottom + pad, height: usableBottom - boardBottom - pad * 2 },
    ]

    let band = 0
    let x = pad
    let y = bands[0].top
    let rowHeight = 0
    for (const item of items) {
      if (bands[band].height < item.h) return null
      if (x + item.w > width - pad) {
        x = pad
        y += rowHeight + gap
        rowHeight = 0
      }
      if (y + item.h > bands[band].top + bands[band].height) {
        band += 1
        if (band >= bands.length) return null
        x = pad
        y = bands[band].top
        rowHeight = 0
        if (y + item.h > bands[band].top + bands[band].height) return null
      }
      result.set(item.key, { x, y })
      x += item.w + gap
      rowHeight = Math.max(rowHeight, item.h)
    }
    return result
  }

  /** 写入 state.dockSlots；极端矮的屏幕退回「从上往下硬排」，宁可压住棋盘也不让猫无处可放 */
  const layoutDock = () => {
    state.dockSlots.clear()
    const slots = dockFlow(state.cellSize)
    if (slots) {
      slots.forEach((slot, key) => state.dockSlots.set(key, slot))
      return
    }
    const cs = state.cellSize
    const pad = Math.round(cs * 0.2)
    const gap = Math.round(cs * 0.2)
    let x = pad
    let y = pad
    let rowHeight = 0
    dockItems(cs).forEach((item) => {
      if (x + item.w > width - pad) {
        x = pad
        y += rowHeight + gap
        rowHeight = 0
      }
      state.dockSlots.set(item.key, { x, y })
      x += item.w + gap
      rowHeight = Math.max(rowHeight, item.h)
    })
  }

  const computeBoardLayout = () => {
    const lvl = state.level
    if (!lvl) return
    const extraRow = lvl.expansion ? 1 : 0
    const maxCellW = Math.floor((width * 0.56) / lvl.cols)
    const maxCellH = Math.floor((height * 0.62) / (lvl.rows + extraRow))
    const ceiling = Math.min(82, maxCellW, maxCellH)
    // 从大到小试：挑第一个「棋盘 + 上下待放区」都放得下的格宽。
    // 窄屏上棋盘和待放区抢竖向空间，格子会小一点，但每只猫都能点到。
    let cell = Math.max(DOCK_MIN_CELL, Math.min(42, ceiling))
    for (let candidate = ceiling; candidate >= DOCK_MIN_CELL; candidate -= 2) {
      if (dockFlow(candidate)) {
        cell = candidate
        break
      }
    }
    state.cellSize = cell
    const totalW = lvl.cols * cell
    const totalH = (lvl.rows + extraRow * 0.6) * cell
    state.boardX = Math.floor((width - totalW) / 2)
    state.boardY = Math.floor((height - totalH) / 2)
  }

  const isPlayableCell = (r: number, c: number) => {
    const lvl = state.level
    if (!lvl) return false
    if (r >= 0 && r < lvl.rows && c >= 0 && c < lvl.cols) return true
    if (state.expansion && state.expansion.placed) {
      return state.expansion.cells.some(([er, ec]) => er === r && ec === c)
    }
    return false
  }

  const isCellBlockedByClutterOrHazard = (r: number, c: number): 'hazard' | 'clutter' | null => {
    const lvl = state.level
    if (!lvl) return null
    if (lvl.hazardCells.some(([hr, hc]) => hr === r && hc === c)) return 'hazard'
    if (state.clutter.some((cl) => cl.placedOnBoard && cl.row === r && cl.col === c)) return 'clutter'
    return null
  }

  const getCatCells = (cat: GameCat, row = cat.gridRow, col = cat.gridCol): number[][] => {
    if (row === null || col === null) return []
    return cat.shape.map(([dr, dc]) => [row + dr, col + dc])
  }

  const canPlaceCat = (
    cat: GameCat,
    row: number,
    col: number,
  ): { ok: boolean; reason?: 'out' | 'hazard' | 'clutter' | 'overlap' } => {
    const cells = getCatCells(cat, row, col)
    for (const [r, c] of cells) {
      if (!isPlayableCell(r, c)) return { ok: false, reason: 'out' }
      const block = isCellBlockedByClutterOrHazard(r, c)
      if (block === 'hazard') return { ok: false, reason: 'hazard' }
      if (block === 'clutter') return { ok: false, reason: 'clutter' }
      for (const other of state.cats) {
        if (other === cat || other.gridRow === null) continue
        const oCells = getCatCells(other)
        if (oCells.some(([or, oc]) => or === r && oc === c)) return { ok: false, reason: 'overlap' }
      }
    }
    return { ok: true }
  }

  const areCatsAdjacent = (catA: GameCat, catB: GameCat) => {
    const cellsA = getCatCells(catA)
    const cellsB = getCatCells(catB)
    for (const [ar, ac] of cellsA) {
      for (const [br, bc] of cellsB) {
        if (Math.abs(ar - br) + Math.abs(ac - bc) === 1) return true
      }
    }
    return false
  }

  // ---------------------------------------------------------------------------
  // 需求评估
  // ---------------------------------------------------------------------------
  const evaluateAllDemands = () => {
    const lvl = state.level
    if (!lvl) return
    state.cats.forEach((cat) => {
      cat.demandMet = true
      cat.conflictMsg = ''
      if (cat.gridRow === null) {
        cat.happy = false
        return
      }
      const cells = getCatCells(cat)

      if (cat.trait === 'grumpy') {
        const noisyNeighbor = state.cats.find(
          (o) => o !== cat && o.gridRow !== null && o.trait === 'noisy' && areCatsAdjacent(cat, o),
        )
        if (noisyNeighbor) {
          cat.demandMet = false
          cat.conflictMsg = `讨厌旁边的吵闹猫 ${noisyNeighbor.name.split(' ')[0]}！`
        }
      } else if (cat.trait === 'noisy') {
        const grumpyNeighbor = state.cats.find(
          (o) => o !== cat && o.gridRow !== null && o.trait === 'grumpy' && areCatsAdjacent(cat, o),
        )
        if (grumpyNeighbor) {
          cat.demandMet = false
          cat.conflictMsg = `吵到暴躁的 ${grumpyNeighbor.name.split(' ')[0]} 了！`
        }
      } else if (cat.trait === 'sun') {
        const inSun = cells.some(([r, c]) => lvl.sunCells.some(([sr, sc]) => sr === r && sc === c))
        if (!inSun) {
          cat.demandMet = false
          cat.conflictMsg = '需要晒到至少一格太阳光！'
        }
      } else if (cat.trait === 'foodie') {
        const nearFood = cells.some(([r, c]) =>
          lvl.foodCells.some(([fr, fc]) => Math.abs(fr - r) + Math.abs(fc - c) <= 1),
        )
        if (!nearFood) {
          cat.demandMet = false
          cat.conflictMsg = '想要压住或紧挨着小鱼干！'
        }
      } else if (cat.trait === 'toy') {
        const nearToy = cells.some(([r, c]) =>
          lvl.toyCells.some(([tr, tc]) => Math.abs(tr - r) + Math.abs(tc - c) <= 1),
        )
        if (!nearToy) {
          cat.demandMet = false
          cat.conflictMsg = '想要抱着或紧挨着玩具球！'
        }
      } else if (cat.trait === 'basket') {
        const inBasket =
          !!state.expansion &&
          state.expansion.placed &&
          cells.some(([r, c]) => state.expansion!.cells.some(([er, ec]) => er === r && ec === c))
        if (!inBasket) {
          cat.demandMet = false
          cat.conflictMsg = '至少要有一格踩在舒适猫窝上！'
        }
      } else if (cat.trait === 'buddy') {
        const partner = state.cats.find((o) => o.id === cat.buddyId)
        if (!partner || partner.gridRow === null || !areCatsAdjacent(cat, partner)) {
          cat.demandMet = false
          cat.conflictMsg = `想和好搭档 ${partner ? partner.name.split(' ')[0] : ''} 贴贴！`
        }
      }
      cat.happy = cat.demandMet
    })
  }

  // ---------------------------------------------------------------------------
  // 粒子 / 胜负
  // ---------------------------------------------------------------------------
  const spawnParticles = (x: number, y: number, emoji: string, count = 6) => {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.5
      const spd = 1.2 + Math.random() * 2.2
      state.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 1.2,
        life: 1,
        emoji,
      })
    }
  }

  const checkWin = () => {
    if (state.won) return
    const allPlaced = state.cats.every((c) => c.gridRow !== null)
    if (!allPlaced) return

    evaluateAllDemands()
    const allHappy = state.cats.every((c) => c.demandMet)
    if (!allHappy) return

    state.won = true
    const lvl = state.level
    let newClear = false
    if (lvl && !completed.has(lvl.id)) {
      completed.add(lvl.id)
      starStreak += 1
      newClear = true
    }
    audio.playPurrChord()
    notifyHud()
    // 胜利弹窗也是画布内绘制的：只切状态，清单在绘制时按 state.cats 现算
    openModal('win')
    if (newClear) emitProgress()
  }

  // ---------------------------------------------------------------------------
  // 关卡装载与位置同步
  // ---------------------------------------------------------------------------
  const syncPositions = () => {
    const cs = state.cellSize
    // 待放区可能变了（猫上了/下了棋盘、猫窝落位了），先重算停靠位
    layoutDock()

    state.clutter.forEach((cl, i) => {
      if (cl.placedOnBoard) {
        cl.x = state.boardX + cl.col * cs + cs * 0.5
        cl.y = state.boardY + cl.row * cs + cs * 0.5
      } else if (!state.dragItem || state.dragItem.ref !== cl) {
        // 拖出棋盘后停在棋盘左侧的「待整理」列（夹进画布，别跑到屏幕外）
        cl.x = Math.max(cs * 0.5, state.boardX - cs * 1.15)
        cl.y = Math.min(
          height - cs * 0.5,
          Math.max(cs * 0.5, state.boardY + i * cs * 0.95 + cs * 0.5),
        )
      }
    })

    if (state.expansion) {
      const ex = state.expansion
      if (ex.placed) {
        ex.x = state.boardX + ex.cells[0][1] * cs
        ex.y = state.boardY + ex.cells[0][0] * cs
      } else if (!state.dragItem || state.dragItem.ref !== ex) {
        const slot = state.dockSlots.get(ex.id)
        if (slot) {
          ex.x = slot.x
          ex.y = slot.y
        }
      }
    }

    state.cats.forEach((cat) => {
      if (state.dragItem && state.dragItem.ref === cat) return
      if (cat.gridRow !== null && cat.gridCol !== null) {
        cat.targetX = state.boardX + cat.gridCol * cs
        cat.targetY = state.boardY + cat.gridRow * cs
      } else {
        const slot = state.dockSlots.get(cat.id)
        cat.targetX = slot ? slot.x : state.boardX + cat.startOffset[0] * cs
        cat.targetY = slot ? slot.y : state.boardY + cat.startOffset[1] * cs
      }
      if (cat.x === 0 && cat.y === 0) {
        cat.x = cat.targetX
        cat.y = cat.targetY
      }
    })
  }

  const loadLevel = (index: number) => {
    if (disposed) return
    const safeIndex = Math.max(0, Math.min(LEVELS.length - 1, index))
    currentLevelIdx = safeIndex
    // JSON 深拷贝：旋转会改写 shape，别弄脏 LEVELS
    const lvl = JSON.parse(JSON.stringify(LEVELS[safeIndex])) as LevelDef
    state.level = lvl
    state.won = false
    state.dragItem = null
    state.selectedCat = null
    state.hoverCell = null
    state.particles = []
    inspected = null

    state.clutter = (lvl.clutter || []).map((cl: ClutterDef) => ({
      ...cl,
      x: 0,
      y: 0,
      placedOnBoard: true,
    }))

    state.expansion = lvl.expansion
      ? { ...lvl.expansion, x: 0, y: 0, placed: false }
      : null

    state.cats = lvl.cats.map((def, index) => {
      const minR = Math.min(...def.shape.map((p) => p[0]))
      const minC = Math.min(...def.shape.map((p) => p[1]))
      const shape = def.shape.map(([r, c]) => [r - minR, c - minC])
      const cat: GameCat = {
        ...def,
        shape,
        gridRow: def.prePlaced ? def.startOffset[0] : null,
        gridCol: def.prePlaced ? def.startOffset[1] : null,
        x: 0,
        y: 0,
        targetX: 0,
        targetY: 0,
        squishX: 1,
        squishY: 1,
        wobblePhase: Math.random() * Math.PI * 2,
        angryTimer: 0,
        happy: false,
        demandMet: true,
        conflictMsg: '',
        order: index
      }
      return cat
    })

    // 棋盘尺寸要在猫 / 猫窝建好之后算：它会把上下待放区一起考虑进去
    computeBoardLayout()

    syncPositions()
    evaluateAllDemands()
    notifyHud()
    // 切关 / 重置 / 重玩：关掉所有弹窗，清掉上一关的反馈条
    closeModal()
    state.feedback = null
    feedback(`第 ${lvl.id} 关：${lvl.title}`, 2200)
  }

  // ---------------------------------------------------------------------------
  // 命中测试与交互
  // ---------------------------------------------------------------------------
  const hitTestCat = (px: number, py: number): GameCat | null => {
    const cs = state.cellSize
    for (let i = state.cats.length - 1; i >= 0; i--) {
      const cat = state.cats[i]
      for (const [dr, dc] of cat.shape) {
        const cx = cat.x + dc * cs
        const cy = cat.y + dr * cs
        if (px >= cx && px <= cx + cs && py >= cy && py <= cy + cs) return cat
      }
    }
    return null
  }

  const hitTestClutter = (px: number, py: number): GameClutter | null => {
    const r = state.cellSize * 0.42
    for (const cl of state.clutter) {
      if (Math.hypot(px - cl.x, py - cl.y) <= r) return cl
    }
    return null
  }

  const hitTestExpansion = (px: number, py: number): GameBasket | null => {
    const ex = state.expansion
    if (!ex || ex.placed) return null
    const cs = state.cellSize
    if (px >= ex.x && px <= ex.x + cs * 2 && py >= ex.y && py <= ex.y + cs) return ex
    return null
  }

  /** 弹窗里点到的 UI：✕ 关掉、点关卡切关、胜利弹窗的两个按钮 */
  const activateHit = (id: string) => {
    if (id === 'levels-close' || id === 'almanac-close') {
      closeModal()
      return
    }
    if (id === 'win-replay') {
      loadLevel(currentLevelIdx)
      return
    }
    if (id === 'win-next') {
      loadLevel(currentLevelIdx + 1 >= LEVELS.length ? 0 : currentLevelIdx + 1)
      return
    }
    // 'level:<0 起下标>'：下标就是 loadLevel 的入参
    if (id.startsWith('level:')) {
      const index = Number(id.slice('level:'.length))
      if (Number.isInteger(index)) loadLevel(index)
    }
  }

  const pointerDown = (x: number, y: number) => {
    if (disposed || !state.level) return

    // 弹窗打开时触摸只作用于弹窗（滚动 / 点按钮 / 点遮罩关闭），绝对不穿透到棋盘
    if (state.modal) {
      state.scroll = { startY: y, startScroll: state.modalScroll, moved: false }
      state.pendingHit = hitAt(x, y)
      pressX = x
      pressY = y
      return
    }

    if (state.won) return
    audio.init()

    // 1. 杂物优先
    const cl = hitTestClutter(x, y)
    if (cl) {
      state.dragItem = { kind: 'clutter', ref: cl, offsetX: x - cl.x, offsetY: y - cl.y }
      audio.playPop(260)
      return
    }

    // 2. 猫窝
    const ex = hitTestExpansion(x, y)
    if (ex) {
      state.dragItem = { kind: 'expansion', ref: ex, offsetX: x - ex.x, offsetY: y - ex.y }
      audio.playPop(300)
      return
    }

    // 3. 猫咪
    const cat = hitTestCat(x, y)
    if (cat) {
      // 拖起来的猫放到渲染顺序最上面
      state.cats = state.cats.filter((c) => c !== cat)
      state.cats.push(cat)
      state.selectedCat = cat
      showInspector(cat)

      cat.gridRow = null
      cat.gridCol = null
      cat.squishX = 1.16
      cat.squishY = 0.86
      state.dragItem = { kind: 'cat', ref: cat, offsetX: x - cat.x, offsetY: y - cat.y }
      audio.playMeow(cat.voiceFreq, cat.trait === 'grumpy')
      evaluateAllDemands()
      notifyHud()
    } else {
      state.selectedCat = null
      showInspector(null)
    }
  }

  const pointerMove = (x: number, y: number) => {
    if (disposed || !state.level) return
    // 弹窗打开：只能滚动弹窗内容，棋盘上的猫一律不动
    if (state.modal) {
      const scroll = state.scroll
      if (!scroll) return
      // 超过 6px 才算拖动：小于这个量的抖动当过点击，不滚动
      if (Math.abs(scroll.startY - y) > 6) scroll.moved = true
      if (scroll.moved) {
        state.modalScroll = Math.max(
          0,
          Math.min(state.modalScrollMax, scroll.startScroll + (scroll.startY - y)),
        )
      }
      return
    }
    const drag = state.dragItem
    if (!drag) {
      // 小程序没有 hover，这里只在手指按下移动时才会走到，顺带更新检查器
      const hoverCat = hitTestCat(x, y)
      if (hoverCat && hoverCat !== inspected) showInspector(hoverCat)
      return
    }
    drag.ref.x = x - drag.offsetX
    drag.ref.y = y - drag.offsetY
    if (drag.kind === 'cat') {
      const cs = state.cellSize
      const col = Math.round((drag.ref.x - state.boardX) / cs)
      const row = Math.round((drag.ref.y - state.boardY) / cs)
      state.hoverCell = { row, col }
    }
  }

  const pointerUp = () => {
    if (disposed) return

    // 弹窗打开：手指抬起时才知道是「拖动滚动」还是「点了一下」
    if (state.modal) {
      const press = state.scroll
      const id = state.pendingHit
      state.scroll = null
      state.pendingHit = null
      if (press && !press.moved) {
        if (id) activateHit(id)
        // 点在遮罩上（没命中任何按钮，也不在面板里）：关掉；胜利弹窗只能按键，不点遮罩关
        else if (state.modal !== 'win' && !insidePanel(pressX, pressY)) closeModal()
      }
      return
    }

    const drag = state.dragItem
    if (!drag) return
    const cs = state.cellSize
    const lvl = state.level
    state.dragItem = null
    state.hoverCell = null
    if (!lvl) return

    if (drag.kind === 'clutter') {
      const cl = drag.ref as GameClutter
      const col = Math.floor((cl.x - state.boardX) / cs)
      const row = Math.floor((cl.y - state.boardY) / cs)
      if (isPlayableCell(row, col)) {
        cl.placedOnBoard = true
        cl.row = row
        cl.col = col
      } else {
        cl.placedOnBoard = false
        feedback(`已移开${cl.label}，格子腾出来了！`, 1400)
      }
      syncPositions()
      audio.playPop(340)
      return
    }

    if (drag.kind === 'expansion') {
      const ex = drag.ref as GameBasket
      const targetX = state.boardX + ex.cells[0][1] * cs
      const targetY = state.boardY + ex.cells[0][0] * cs
      if (Math.hypot(ex.x - targetX, ex.y - targetY) < cs * 1.1) {
        ex.placed = true
        audio.playPurrChord()
        spawnParticles(targetX + cs, targetY + cs * 0.5, '✨', 8)
        feedback('棋盘已成功扩展 2 个舒适猫窝格！', 1800)
        // 猫窝落位会让 basket 猫的需求重新可满足
        evaluateAllDemands()
        checkWin()
      }
      syncPositions()
      return
    }

    // 放猫
    const cat = drag.ref as GameCat
    const col = Math.round((cat.x - state.boardX) / cs)
    const row = Math.round((cat.y - state.boardY) / cs)
    const check = canPlaceCat(cat, row, col)

    if (check.ok) {
      cat.gridRow = row
      cat.gridCol = col
      cat.squishX = 0.84
      cat.squishY = 1.18
      evaluateAllDemands()

      // 暴躁猫 / 吵闹猫相邻：当场弹飞（预告片同款判定）
      if (!cat.demandMet && (cat.trait === 'grumpy' || cat.trait === 'noisy')) {
        const conflictCat = state.cats.find(
          (o) =>
            o !== cat &&
            o.gridRow !== null &&
            !o.demandMet &&
            ((cat.trait === 'grumpy' && o.trait === 'noisy') ||
              (cat.trait === 'noisy' && o.trait === 'grumpy')) &&
            areCatsAdjacent(cat, o),
        )
        if (conflictCat) {
          cat.angryTimer = 1.0
          conflictCat.angryTimer = 1.0
          cat.gridRow = null
          cat.gridCol = null
          cat.squishX = 1.25
          cat.squishY = 0.78
          audio.playReject()
          spawnParticles(state.boardX + col * cs + cs * 0.5, state.boardY + row * cs + cs * 0.5, '💢', 6)
          feedback(
            `💢 ${cat.name.split(' ')[0]} 被 ${conflictCat.name.split(' ')[0]} 嫌弃弹飞了！`,
            2200,
          )
          evaluateAllDemands()
          syncPositions()
          notifyHud()
          return
        }
      }

      audio.playPop(420)
      if (cat.demandMet) {
        spawnParticles(state.boardX + col * cs + cs * 0.5, state.boardY + row * cs + cs * 0.5, '💛', 4)
      } else {
        feedback(`⚠️ ${cat.name.split(' ')[0]}：${cat.conflictMsg}`, 2100)
      }
    } else {
      if (check.reason === 'hazard') {
        audio.playReject()
        cat.angryTimer = 0.9
        spawnParticles(
          state.boardX + col * cs + cs * 0.5,
          state.boardY + row * cs + cs * 0.5,
          lvl.hazardIcon || '🦀',
          5,
        )
        feedback(lvl.hazardMsg || '🦀 哎呀！被小螃蟹夹到吓跑了！', 1800)
      } else if (check.reason === 'clutter') {
        audio.playReject()
        feedback('🩴 格子里有杂物，请先把拖鞋/杂物拖走！', 1800)
      } else if (check.reason === 'overlap') {
        audio.playReject()
      }
      cat.gridRow = null
      cat.gridCol = null
    }

    syncPositions()
    notifyHud()
    showInspector(cat)
    checkWin()
  }

  const rotateCurrentCat = () => {
    if (disposed || !state.level) return
    // 弹窗打开时不许隔着弹窗改棋盘（否则会和弹窗里的内容叠在一起）
    if (state.modal) return
    const dragging = state.dragItem && state.dragItem.kind === 'cat' ? (state.dragItem.ref as GameCat) : null
    const cat = dragging || state.selectedCat
    if (!cat) {
      feedback('先点击或拖起一只猫咪，再按「↻ 旋转」', 1500)
      return
    }
    cat.shape = rotateShapeCW(cat.shape)
    cat.squishX = 1.2
    cat.squishY = 0.82
    audio.playPop(500)
    if (cat.gridRow !== null && cat.gridCol !== null) {
      const check = canPlaceCat(cat, cat.gridRow, cat.gridCol)
      if (!check.ok) {
        cat.gridRow = null
        cat.gridCol = null
        syncPositions()
      }
    }
    evaluateAllDemands()
    notifyHud()
    checkWin()
  }

  const showHint = () => {
    const lvl = state.level
    if (!lvl) return
    // 弹窗打开时不弹提示条（会被弹窗压住，看着像没反应）
    if (state.modal) return
    feedback(`💡 ${lvl.hint}`, 5200)
  }

  // ---------------------------------------------------------------------------
  // 渲染
  // ---------------------------------------------------------------------------
  const roundRect = (
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
    fill: boolean,
    stroke: boolean,
  ) => {
    ctx.beginPath()
    ctx.moveTo(x + r, y)
    ctx.arcTo(x + w, y, x + w, y + h, r)
    ctx.arcTo(x + w, y + h, x, y + h, r)
    ctx.arcTo(x, y + h, x, y, r)
    ctx.arcTo(x, y, x + w, y, r)
    ctx.closePath()
    if (fill) ctx.fill()
    if (stroke) ctx.stroke()
  }

  /**
   * 填充椭圆：用 arc + 非等比缩放实现，不依赖 ctx.ellipse。
   * 新 Canvas 2D 一般都有 ellipse，但仓库里没有先例，而渲染循环一旦抛错就会停掉，
   * 所以这里用最保险的写法。调用方的 fillStyle 不受影响。
   */
  const fillEllipse = (cx: number, cy: number, rx: number, ry: number, rotation = 0) => {
    if (rx <= 0 || ry <= 0) return
    ctx.save()
    ctx.translate(cx, cy)
    if (rotation) ctx.rotate(rotation)
    ctx.scale(1, ry / rx)
    ctx.beginPath()
    ctx.arc(0, 0, rx, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  const drawBackground = () => {
    const lvl = state.level
    if (!lvl) return
    const isBeach = lvl.theme === 'beach'

    ctx.fillStyle = isBeach ? '#f2d399' : '#df9f62'
    ctx.fillRect(0, 0, width, height)

    if (!isBeach) {
      // 硬木地板
      const plankH = 52
      ctx.strokeStyle = 'rgba(130, 74, 30, 0.22)'
      ctx.lineWidth = 2
      for (let y = 0; y < height; y += plankH) {
        ctx.fillStyle =
          Math.floor(y / plankH) % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(120,60,20,0.04)'
        ctx.fillRect(0, y, width, plankH)
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(width, y)
        ctx.stroke()
      }
    } else {
      // 沙滩波纹
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)'
      for (let i = 0; i < 6; i++) {
        fillEllipse(width * (0.15 + i * 0.16), height * 0.2, 80, 18, 0.15)
      }
    }

    if (!isBeach) {
      // 右上角绿植
      ctx.save()
      ctx.translate(width - 48, 56)
      ctx.fillStyle = '#c2410c'
      ctx.beginPath()
      ctx.arc(0, 0, 24, 0, Math.PI * 2)
      ctx.fill()
      const leaves = ['#15803d', '#16a34a', '#22c55e']
      leaves.forEach((color, i) => {
        ctx.fillStyle = color
        fillEllipse(Math.cos(i * 2.1) * 18, Math.sin(i * 2.1) * 18, 18, 9, i * 1.1)
      })
      ctx.restore()

      // 左下角尤克里里
      ctx.save()
      ctx.translate(58, height - 55)
      ctx.rotate(-0.55)
      ctx.fillStyle = '#92400e'
      fillEllipse(0, 0, 26, 20)
      ctx.fillStyle = '#451a03'
      ctx.beginPath()
      ctx.arc(5, 0, 7, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#78350f'
      ctx.fillRect(22, -4, 34, 8)
      ctx.restore()
    }
  }

  const drawRugAndGrid = () => {
    const lvl = state.level
    if (!lvl) return
    const cs = state.cellSize
    const bw = lvl.cols * cs
    const bh = lvl.rows * cs
    const pad = Math.round(cs * 0.55)
    const isBeach = lvl.theme === 'beach'

    // 地毯阴影
    ctx.fillStyle = 'rgba(58, 38, 29, 0.18)'
    roundRect(ctx.boardX - pad + 6, state.boardY - pad + 10, bw + pad * 2, bh + pad * 2, 22, true, false)

    // 粉色人字纹地毯（沙滩关换成条纹浴巾）
    ctx.save()
    roundRect(state.boardX - pad, state.boardY - pad, bw + pad * 2, bh + pad * 2, 22, false, false)
    ctx.clip()
    ctx.fillStyle = isBeach ? '#38bdf8' : '#f4979c'
    ctx.fillRect(state.boardX - pad, state.boardY - pad, bw + pad * 2, bh + pad * 2)
    ctx.fillStyle = isBeach ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.14)'
    for (let x = state.boardX - pad - 40; x < state.boardX + bw + pad + 40; x += 48) {
      ctx.fillRect(x, state.boardY - pad, 22, bh + pad * 2)
    }
    ctx.restore()

    // 地毯描边
    ctx.strokeStyle = 'rgba(255,255,255,0.6)'
    ctx.lineWidth = 3
    roundRect(state.boardX - pad, state.boardY - pad, bw + pad * 2, bh + pad * 2, 22, false, true)

    // 猫窝扩展槽（虚线）
    const ex = state.expansion
    if (lvl.expansion && ex) {
      const exX = state.boardX + ex.cells[0][1] * cs
      const exY = state.boardY + ex.cells[0][0] * cs
      if (!ex.placed) {
        ctx.save()
        ctx.setLineDash([7, 6])
        ctx.strokeStyle = 'rgba(255,255,255,0.85)'
        ctx.lineWidth = 2.5
        roundRect(exX + 2, exY + 2, cs * 2 - 4, cs - 4, 12, false, true)
        ctx.fillStyle = 'rgba(255,255,255,0.22)'
        roundRect(exX + 2, exY + 2, cs * 2 - 4, cs - 4, 12, true, false)
        ctx.restore()
      }
    }

    // 可玩格
    const rowsToDraw = lvl.rows + (ex && ex.placed ? 1 : 0)
    for (let r = 0; r < rowsToDraw; r++) {
      for (let c = 0; c < lvl.cols; c++) {
        if (!isPlayableCell(r, c)) continue
        const x = state.boardX + c * cs
        const y = state.boardY + r * cs

        // 猫窝格底色
        if (r >= lvl.rows) {
          ctx.fillStyle = '#fde68a'
          roundRect(x + 2, y + 2, cs - 4, cs - 4, 10, true, false)
        }

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)'
        ctx.lineWidth = 2.2
        roundRect(x + 3, y + 3, cs - 6, cs - 6, 8, false, true)

        // 阳光格
        if (lvl.sunCells.some(([sr, sc]) => sr === r && sc === c)) {
          ctx.fillStyle = 'rgba(254, 240, 138, 0.42)'
          roundRect(x + 4, y + 4, cs - 8, cs - 8, 7, true, false)
          ctx.font = `${Math.round(cs * 0.3)}px sans-serif`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText('☀️', x + cs * 0.5, y + cs * 0.5)
        }

        // 小鱼干
        if (lvl.foodCells.some(([fr, fc]) => fr === r && fc === c)) {
          ctx.font = `${Math.round(cs * 0.42)}px sans-serif`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText('🐟', x + cs * 0.5, y + cs * 0.5)
        }

        // 玩具球
        if (lvl.toyCells.some(([tr, tc]) => tr === r && tc === c)) {
          ctx.font = `${Math.round(cs * 0.42)}px sans-serif`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText('🏐', x + cs * 0.5, y + cs * 0.5)
        }

        // 障碍（螃蟹 / 扫地机器人 / 水渍）
        if (lvl.hazardCells.some(([hr, hc]) => hr === r && hc === c)) {
          ctx.fillStyle = 'rgba(239, 68, 68, 0.28)'
          roundRect(x + 4, y + 4, cs - 8, cs - 8, 7, true, false)
          ctx.font = `${Math.round(cs * 0.46)}px sans-serif`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          const wiggle = Math.sin(state.time * 5) * 3
          ctx.fillText(lvl.hazardIcon || '🦀', x + cs * 0.5 + wiggle, y + cs * 0.5)
        }
      }
    }
  }

  const drawSunbeamsOverlay = () => {
    const lvl = state.level
    if (!lvl || lvl.theme === 'beach') return
    ctx.save()
    ctx.globalCompositeOperation = 'screen'
    const grad = ctx.createLinearGradient(0, 0, width * 0.7, height * 0.7)
    grad.addColorStop(0, 'rgba(255, 245, 195, 0.22)')
    grad.addColorStop(1, 'rgba(255, 245, 195, 0)')
    ctx.fillStyle = grad
    for (let i = 0; i < 3; i++) {
      ctx.beginPath()
      const sx = width * 0.15 + i * 190
      ctx.moveTo(sx, 0)
      ctx.lineTo(sx + 110, 0)
      ctx.lineTo(sx - 180, height)
      ctx.lineTo(sx - 290, height)
      ctx.closePath()
      ctx.fill()
    }
    ctx.restore()
  }

  const drawDragPreview = () => {
    const drag = state.dragItem
    if (!drag || drag.kind !== 'cat' || !state.hoverCell) return
    const cat = drag.ref as GameCat
    const { row, col } = state.hoverCell
    const check = canPlaceCat(cat, row, col)
    const cs = state.cellSize
    const cells = getCatCells(cat, row, col)

    ctx.save()
    cells.forEach(([r, c]) => {
      const x = state.boardX + c * cs
      const y = state.boardY + r * cs
      if (check.ok) {
        // 绿色可放
        ctx.fillStyle = 'rgba(34, 197, 94, 0.28)'
        ctx.strokeStyle = '#16a34a'
        ctx.lineWidth = 2.5
        roundRect(x + 3, y + 3, cs - 6, cs - 6, 8, true, true)
      } else {
        // 红色冲突
        ctx.fillStyle = 'rgba(239, 68, 68, 0.36)'
        roundRect(x + 3, y + 3, cs - 6, cs - 6, 8, true, false)
        ctx.strokeStyle = '#dc2626'
        ctx.lineWidth = 2.5
        roundRect(x + 3, y + 3, cs - 6, cs - 6, 8, false, true)
      }
    })
    ctx.restore()
  }

  const drawSquishyCat = (cat: GameCat, step: number) => {
    const cs = state.cellSize
    const isDragging = !!state.dragItem && state.dragItem.ref === cat
    const isSelected = state.selectedCat === cat

    // 果冻回弹 + 位置追随
    cat.squishX += (1 - cat.squishX) * (0.18 * step)
    cat.squishY += (1 - cat.squishY) * (0.18 * step)
    if (!isDragging) {
      cat.x += (cat.targetX - cat.x) * (0.24 * step)
      cat.y += (cat.targetY - cat.y) * (0.24 * step)
    }
    if (cat.angryTimer > 0) cat.angryTimer = Math.max(0, cat.angryTimer - 0.025 * step)

    const bounds = getBounds(cat.shape)
    const cx = cat.x + (bounds.cols * cs) / 2
    const cy = cat.y + (bounds.rows * cs) / 2

    const breath = 1 + Math.sin(state.time * 2.5 + cat.wobblePhase) * 0.022

    ctx.save()
    ctx.translate(cx, cy)
    ctx.scale(cat.squishX * breath, cat.squishY / breath)
    ctx.translate(-cx, -cy)

    const pad = 4
    const rRad = Math.round(cs * 0.26)

    // 1. 白色贴纸描边
    ctx.fillStyle = isSelected || isDragging ? '#ffffff' : 'rgba(255,255,255,0.92)'
    ctx.shadowColor = isDragging ? 'rgba(58,38,29,0.34)' : 'rgba(58,38,29,0.18)'
    ctx.shadowBlur = isDragging ? 16 : 6
    ctx.shadowOffsetY = isDragging ? 10 : 4
    cat.shape.forEach(([dr, dc]) => {
      roundRect(
        cat.x + dc * cs + pad - 3,
        cat.y + dr * cs + pad - 3,
        cs - pad * 2 + 6,
        cs - pad * 2 + 6,
        rRad + 2,
        true,
        false,
      )
    })
    ctx.shadowBlur = 0
    ctx.shadowOffsetY = 0

    // 贴纸描边的接缝填平
    cat.shape.forEach(([dr, dc]) => {
      const hasR = cat.shape.some(([rr, cc]) => rr === dr && cc === dc + 1)
      const hasD = cat.shape.some(([rr, cc]) => rr === dr + 1 && cc === dc)
      if (hasR) ctx.fillRect(cat.x + dc * cs + cs * 0.5, cat.y + dr * cs + pad - 3, cs, cs - pad * 2 + 6)
      if (hasD) ctx.fillRect(cat.x + dc * cs + pad - 3, cat.y + dr * cs + cs * 0.5, cs - pad * 2 + 6, cs)
    })

    // 2. 身体
    ctx.fillStyle = cat.coat
    cat.shape.forEach(([dr, dc]) => {
      roundRect(cat.x + dc * cs + pad, cat.y + dr * cs + pad, cs - pad * 2, cs - pad * 2, rRad, true, false)
    })
    cat.shape.forEach(([dr, dc]) => {
      const hasR = cat.shape.some(([rr, cc]) => rr === dr && cc === dc + 1)
      const hasD = cat.shape.some(([rr, cc]) => rr === dr + 1 && cc === dc)
      if (hasR) ctx.fillRect(cat.x + dc * cs + cs * 0.5, cat.y + dr * cs + pad, cs, cs - pad * 2)
      if (hasD) ctx.fillRect(cat.x + dc * cs + pad, cat.y + dr * cs + cs * 0.5, cs - pad * 2, cs)
    })

    // 三花斑点 / 虎斑纹
    if (cat.calico) {
      ctx.fillStyle = cat.calico[0]
      ctx.beginPath()
      ctx.arc(
        cat.x + cat.shape[0][1] * cs + cs * 0.7,
        cat.y + cat.shape[0][0] * cs + cs * 0.4,
        cs * 0.18,
        0,
        Math.PI * 2,
      )
      ctx.fill()
      if (cat.shape[1]) {
        ctx.fillStyle = cat.calico[1]
        ctx.beginPath()
        ctx.arc(
          cat.x + cat.shape[1][1] * cs + cs * 0.35,
          cat.y + cat.shape[1][0] * cs + cs * 0.65,
          cs * 0.2,
          0,
          Math.PI * 2,
        )
        ctx.fill()
      }
    } else if (cat.stripe) {
      ctx.fillStyle = cat.stripe
      cat.shape.forEach(([dr, dc], idx) => {
        if (idx > 0) {
          ctx.fillRect(cat.x + dc * cs + cs * 0.28, cat.y + dr * cs + cs * 0.22, cs * 0.44, 4)
          ctx.fillRect(cat.x + dc * cs + cs * 0.28, cat.y + dr * cs + cs * 0.45, cs * 0.44, 4)
        }
      })
    }

    // 3. 脑袋（第一格）
    const [hr, hc] = cat.shape[0]
    const hx = cat.x + hc * cs + cs * 0.5
    const hy = cat.y + hr * cs + cs * 0.5

    // 耳朵
    ctx.fillStyle = cat.coat
    ;[-1, 1].forEach((side) => {
      ctx.beginPath()
      ctx.moveTo(hx + side * cs * 0.12, hy - cs * 0.36)
      ctx.lineTo(hx + side * cs * 0.34, hy - cs * 0.52)
      ctx.lineTo(hx + side * cs * 0.38, hy - cs * 0.24)
      ctx.closePath()
      ctx.fill()
      ctx.fillStyle = '#fda4af'
      ctx.beginPath()
      ctx.moveTo(hx + side * cs * 0.18, hy - cs * 0.35)
      ctx.lineTo(hx + side * cs * 0.31, hy - cs * 0.45)
      ctx.lineTo(hx + side * cs * 0.33, hy - cs * 0.28)
      ctx.closePath()
      ctx.fill()
      ctx.fillStyle = cat.coat
    })

    // 围巾
    if (cat.scarf) {
      ctx.fillStyle = cat.scarf
      roundRect(hx - cs * 0.32, hy + cs * 0.18, cs * 0.64, cs * 0.14, 6, true, false)
    }

    // 眼睛：睡着 / 清醒 / 暴躁
    const isSleeping = cat.gridRow !== null && cat.demandMet && !isDragging
    if (isSleeping) {
      ctx.strokeStyle = cat.coat === '#1e1b24' || cat.coat === '#1f2937' ? '#fbbf24' : '#3a261d'
      ctx.lineWidth = 2.2
      ;[-1, 1].forEach((side) => {
        ctx.beginPath()
        ctx.arc(hx + side * cs * 0.16, hy - cs * 0.02, cs * 0.08, 0.1 * Math.PI, 0.9 * Math.PI)
        ctx.stroke()
      })
    } else {
      ;[-1, 1].forEach((side) => {
        ctx.fillStyle = cat.eyes
        ctx.beginPath()
        ctx.arc(hx + side * cs * 0.16, hy - cs * 0.04, cs * 0.095, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = '#111827'
        ctx.beginPath()
        ctx.arc(hx + side * cs * 0.16, hy - cs * 0.04, cs * 0.045, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = '#ffffff'
        ctx.beginPath()
        ctx.arc(hx + side * cs * 0.14, hy - cs * 0.07, cs * 0.025, 0, Math.PI * 2)
        ctx.fill()
      })
    }

    // 生气眉毛
    if (cat.trait === 'grumpy' || cat.angryTimer > 0) {
      ctx.strokeStyle = '#ef4444'
      ctx.lineWidth = 2.6
      ctx.beginPath()
      ctx.moveTo(hx - cs * 0.25, hy - cs * 0.18)
      ctx.lineTo(hx - cs * 0.06, hy - cs * 0.11)
      ctx.moveTo(hx + cs * 0.25, hy - cs * 0.18)
      ctx.lineTo(hx + cs * 0.06, hy - cs * 0.11)
      ctx.stroke()
    }

    // 粉鼻子
    ctx.fillStyle = '#fb7185'
    ctx.beginPath()
    ctx.arc(hx, hy + cs * 0.06, cs * 0.045, 0, Math.PI * 2)
    ctx.fill()

    // 状态角标
    if (cat.gridRow !== null && !cat.demandMet && !isDragging) {
      ctx.fillStyle = '#ef4444'
      ctx.beginPath()
      ctx.arc(hx + cs * 0.34, hy - cs * 0.34, 11, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#ffffff'
      ctx.font = 'bold 13px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('!', hx + cs * 0.34, hy - cs * 0.34)
    } else if (isSleeping) {
      const floatY = Math.sin(state.time * 2 + cat.wobblePhase) * 3
      ctx.fillStyle = '#38bdf8'
      ctx.font = 'bold 12px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('Zzz', hx + cs * 0.34, hy - cs * 0.36 + floatY)
    } else {
      ctx.font = '13px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(TRAIT_META[cat.trait].icon, hx + cs * 0.34, hy - cs * 0.36)
    }

    ctx.restore()
  }

  const drawClutterAndExpansion = () => {
    const cs = state.cellSize

    // 未落位的猫窝
    const ex = state.expansion
    if (ex && !ex.placed) {
      ctx.save()
      ctx.fillStyle = '#fef3c7'
      ctx.strokeStyle = '#d97706'
      ctx.lineWidth = 3
      roundRect(ex.x + 2, ex.y + 2, cs * 2 - 4, cs - 4, 14, true, true)
      ctx.fillStyle = '#92400e'
      ctx.font = 'bold 12px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(`🧺 ${ex.label} (+2格)`, ex.x + cs, ex.y + cs * 0.5)
      ctx.restore()
    }

    // 杂物
    state.clutter.forEach((cl) => {
      ctx.save()
      ctx.fillStyle = '#ffffff'
      ctx.shadowColor = 'rgba(0,0,0,0.2)'
      ctx.shadowBlur = 6
      ctx.beginPath()
      ctx.arc(cl.x, cl.y, cs * 0.34, 0, Math.PI * 2)
      ctx.fill()
      ctx.shadowBlur = 0
      ctx.font = `${Math.round(cs * 0.44)}px sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(cl.icon, cl.x, cl.y)
      ctx.restore()
    })
  }

  const drawParticles = (step: number) => {
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i]
      p.x += p.vx * step
      p.y += p.vy * step
      p.life -= 0.024 * step
      if (p.life <= 0) {
        state.particles.splice(i, 1)
        continue
      }
      ctx.save()
      ctx.globalAlpha = p.life
      ctx.font = '18px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(p.emoji, p.x, p.y)
      ctx.restore()
    }
  }

  // ---------------------------------------------------------------------------
  // 画布内 UI：反馈条 / 猫咪检查器 / 三个弹窗（胜利 / 关卡选择 / 图鉴）
  //
  // 为什么不用 View：真机上 2D canvas 是原生组件，压在 canvas 上面的 View 会被整个
  // 盖住（用户实测弹窗完全看不见）。所以这些界面全部画进画布，绘制时顺手登记命中
  // 矩形（CSS px），触摸先走 hitAt：命中 UI 就交给 UI，否则才交给棋盘。
  // 思路同 packages/room/engine/hud.ts，只是这里的画布本身就是游戏渲染循环，
  // 直接把 UI 画在最后一层，不用离屏贴图。
  // ---------------------------------------------------------------------------

  const MODAL_PAD = 24
  const MODAL_INK = '#3a261d'
  const MODAL_CREAM = '#fffaf2'
  const SHEET_PAD = 16
  const SHEET_HEAD = 32

  const setFont = (size: number, weight: number | string = 400) => {
    ctx.font = `${weight} ${size}px sans-serif`
  }

  const textWidth = (str: string) => Number(ctx.measureText(str).width) || 0

  const text = (
    str: string,
    x: number,
    y: number,
    size: number,
    color: string,
    weight: number | string = 400,
    align: 'left' | 'center' | 'right' = 'left',
  ) => {
    setFont(size, weight)
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.textBaseline = 'middle'
    ctx.fillText(str, x, y)
  }

  /** 按字符折行（中文友好，英文可能从单词中间断，可接受）；超过 maxLines 补省略号 */
  const wrap = (str: string, maxW: number, maxLines = 99): string[] => {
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
    if (lines.length <= maxLines) return lines
    const kept = lines.slice(0, maxLines)
    let last = kept[maxLines - 1]
    while (last.length > 1 && textWidth(`${last}…`) > maxW) last = last.slice(0, -1)
    kept[maxLines - 1] = `${last}…`
    return kept
  }

  /** 单行截断：超出宽度补省略号（名字 / 副标题 / 按钮文案用） */
  const ellipsis = (str: string, maxW: number): string => {
    if (maxW <= 0) return ''
    if (textWidth(str) <= maxW) return str
    let s = str
    while (s.length > 1 && textWidth(`${s}…`) > maxW) s = s.slice(0, -1)
    return `${s}…`
  }

  /** 白底深棕描边的卡片：面板 / 列表行 / 按钮共用一个 */
  const card = (x: number, y: number, w: number, h: number, r: number, bg: string, lineW = 2.5) => {
    ctx.fillStyle = bg
    ctx.strokeStyle = MODAL_INK
    ctx.lineWidth = lineW
    roundRect(x, y, w, h, r, true, true)
  }

  /** 面板宽度：左右各留 24px */
  const panelWidth = () => Math.max(180, width - MODAL_PAD * 2)

  /** 面板最高只能占画布高度的 82%，且底部要避开 Home 指示条 */
  const panelMaxHeight = () => Math.max(140, Math.min(height * 0.82, height - safeBottom - 24))

  /** 居中面板：内容比上限矮就按内容高，否则吃满上限 */
  const panelGeometry = (contentH: number): HitRect => {
    const w = panelWidth()
    const h = Math.min(contentH, panelMaxHeight())
    const y = Math.max(12, Math.min((height - h) / 2, height - safeBottom - 12 - h))
    return { id: 'panel', x: (width - w) / 2, y, w, h }
  }

  const drawMask = () => {
    ctx.fillStyle = 'rgba(34, 21, 15, 0.58)'
    ctx.fillRect(0, 0, width, height)
  }

  /** 弹窗标题行 + ✕；标题行高度固定 SHEET_HEAD */
  const drawSheetHead = (panel: HitRect, title: string, closeId: string | null) => {
    text(title, panel.x + SHEET_PAD, panel.y + SHEET_PAD + SHEET_HEAD / 2, 17, MODAL_INK, 700)
    if (!closeId) return
    const size = 28
    const cx = panel.x + panel.w - SHEET_PAD - size
    const cy = panel.y + SHEET_PAD + (SHEET_HEAD - size) / 2
    card(cx, cy, size, size, size / 2, '#ffffff', 2)
    text('✕', cx + size / 2, cy + size / 2 + 0.5, 13, MODAL_INK, 700, 'center')
    hit(closeId, cx - 6, cy - 6, size + 12, size + 12)
  }

  const drawButton = (
    x: number,
    y: number,
    w: number,
    h: number,
    bg: string,
    label: string,
    id: string,
  ) => {
    card(x, y, w, h, 14, bg)
    text(ellipsis(label, w - 16), x + w / 2, y + h / 2 + 0.5, 15, MODAL_INK, 700, 'center')
    hit(id, x, y, w, h)
  }

  /** 顶部反馈条：深棕胶囊 + 白字，超长折行（最多 3 行），到点自己消失 */
  const drawFeedback = () => {
    const fb = state.feedback
    if (!fb) return
    if (fb.until <= Date.now()) {
      state.feedback = null
      return
    }
    const maxW = Math.min(width - 32, 340)
    const padX = 18
    const padY = 10
    const lineH = 21
    setFont(15, 600)
    const lines = wrap(fb.text, maxW - padX * 2, 3)
    let textW = 0
    lines.forEach((line) => {
      textW = Math.max(textW, textWidth(line))
    })
    const bw = Math.min(maxW, textW + padX * 2)
    const bh = lines.length * lineH + padY * 2
    const x = (width - bw) / 2
    const y = 12
    ctx.fillStyle = 'rgba(58, 38, 29, 0.94)'
    roundRect(x, y, bw, bh, Math.min(bh / 2, 20), true, false)
    lines.forEach((line, i) => {
      text(line, width / 2, y + padY + lineH / 2 + i * lineH, 15, '#fff9f0', 600, 'center')
    })
  }

  /** 左下角猫咪检查器：猫色圆点 + 名字 + 性格标签 + 需求文案 */
  const drawInspector = () => {
    const cat = inspected
    if (!cat) return
    const tm = TRAIT_META[cat.trait]
    const padX = 12
    const padY = 10
    const cardW = Math.min(width - 32, 300)
    const innerW = cardW - padX * 2
    const msg = cat.conflictMsg || tm.desc
    setFont(13, 400)
    const lines = wrap(msg, innerW, 3)
    const h = padY * 2 + 20 + 6 + lines.length * 19
    const x = 12
    const y = height - safeBottom - 12 - h

    ctx.fillStyle = 'rgba(255, 250, 242, 0.96)'
    ctx.strokeStyle = MODAL_INK
    ctx.lineWidth = 2.5
    roundRect(x, y, cardW, h, 16, true, true)

    // 猫色圆点
    ctx.fillStyle = cat.coat
    ctx.strokeStyle = MODAL_INK
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.arc(x + padX + 6, y + padY + 10, 6, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()

    // 名字 + 性格标签
    const tagText = `${tm.icon} ${tm.label}`
    setFont(11.5, 700)
    const tagW = Math.max(40, Math.min(textWidth(tagText) + 14, innerW - 60))
    setFont(14, 700)
    text(ellipsis(cat.name, innerW - tagW - 24), x + padX + 16, y + padY + 10, 14, MODAL_INK, 700)
    const tagX = x + cardW - padX - tagW
    ctx.fillStyle = tm.bg
    roundRect(tagX, y + padY + 1, tagW, 18, 9, true, false)
    text(ellipsis(tagText, tagW - 10), tagX + tagW / 2, y + padY + 10.5, 11.5, tm.color, 700, 'center')

    // 需求文案：没满足就显示冲突原因
    lines.forEach((line, i) => {
      text(line, x + padX, y + padY + 26 + i * 19, 13, '#5c3d2e', 400)
    })
  }

  /** 关卡选择：20 行「第 N 关 · 标题」，超出一屏可以上下拖动滚动 */
  const drawLevelsModal = () => {
    const rowH = 60
    const rowGap = 8
    const contentH = LEVELS.length * rowH + Math.max(0, LEVELS.length - 1) * rowGap
    const chromeH = SHEET_PAD * 2 + SHEET_HEAD + 12
    const maxListH = Math.max(rowH * 2, panelMaxHeight() - chromeH)
    const listH = Math.min(contentH, maxListH)
    const panel = panelGeometry(chromeH + listH)
    panelRect = panel

    drawMask()
    card(panel.x, panel.y, panel.w, panel.h, 20, MODAL_CREAM, 3)
    drawSheetHead(panel, '🗺️ 选择场景关卡', 'levels-close')

    const vx = panel.x + SHEET_PAD
    const vy = panel.y + SHEET_PAD + SHEET_HEAD + 12
    const vw = panel.w - SHEET_PAD * 2
    state.modalScrollMax = Math.max(0, contentH - listH)
    if (state.modalScroll > state.modalScrollMax) state.modalScroll = state.modalScrollMax

    ctx.save()
    ctx.beginPath()
    ctx.rect(vx, vy, vw, listH)
    ctx.clip()

    LEVELS.forEach((level, index) => {
      const rowY = vy + index * (rowH + rowGap) - state.modalScroll
      if (rowY + rowH <= vy || rowY >= vy + listH) return
      const active = index === currentLevelIdx
      const done = completed.has(level.id)
      card(vx, rowY, vw, rowH, 14, active ? '#ffe5d0' : '#ffffff')

      const labelW = vw - 32 - 26
      setFont(14, 700)
      text(
        ellipsis(`第 ${level.id} 关 · ${level.title}`, labelW),
        vx + 12,
        rowY + 21,
        14,
        MODAL_INK,
        700,
      )
      setFont(12, 400)
      text(ellipsis(level.subtitle, labelW), vx + 12, rowY + 41, 12, '#735242', 400)
      text(done ? '⭐' : active ? '👉' : '⬜', vx + vw - 22, rowY + rowH / 2, 15, MODAL_INK, 400, 'center')

      // 命中区裁进可视区：滚出视口的行不该还留着可点区域
      const hitTop = Math.max(vy, rowY)
      const hitBottom = Math.min(vy + listH, rowY + rowH)
      if (hitBottom > hitTop) hit(`level:${index}`, vx, hitTop, vw, hitBottom - hitTop)
    })
    ctx.restore()
  }

  /** 性格图鉴：8 张卡（icon + 名字 + 需求说明折行），超出一屏可以上下拖动滚动 */
  const drawAlmanacModal = () => {
    const cardPad = 12
    const cardGap = 10
    const listW = panelWidth() - SHEET_PAD * 2
    const descW = Math.max(80, listW - cardPad * 2)
    const cards = (Object.keys(TRAIT_META) as Trait[]).map((key) => {
      const tm = TRAIT_META[key]
      setFont(12.5, 400)
      const lines = wrap(tm.desc, descW, 4)
      return { key, tm, lines, h: cardPad * 2 + 24 + 6 + lines.length * 18 }
    })
    const contentH =
      cards.reduce((sum, item) => sum + item.h, 0) + Math.max(0, cards.length - 1) * cardGap
    const chromeH = SHEET_PAD * 2 + SHEET_HEAD + 12
    const maxListH = Math.max(96, panelMaxHeight() - chromeH)
    const listH = Math.min(contentH, maxListH)
    const panel = panelGeometry(chromeH + listH)
    panelRect = panel

    drawMask()
    card(panel.x, panel.y, panel.w, panel.h, 20, MODAL_CREAM, 3)
    drawSheetHead(panel, '🐾 猫咪性格与需求图鉴', 'almanac-close')

    const vx = panel.x + SHEET_PAD
    const vy = panel.y + SHEET_PAD + SHEET_HEAD + 12
    state.modalScrollMax = Math.max(0, contentH - listH)
    if (state.modalScroll > state.modalScrollMax) state.modalScroll = state.modalScrollMax

    ctx.save()
    ctx.beginPath()
    ctx.rect(vx, vy, listW, listH)
    ctx.clip()

    let y = vy - state.modalScroll
    cards.forEach((item) => {
      if (y + item.h > vy && y < vy + listH) {
        card(vx, y, listW, item.h, 14, '#ffffff')
        text(item.tm.icon, vx + cardPad, y + cardPad + 11, 16, item.tm.color, 400)
        text(item.tm.label, vx + cardPad + 24, y + cardPad + 11, 15, item.tm.color, 700)
        item.lines.forEach((line, i) => {
          text(line, vx + cardPad, y + cardPad + 34 + i * 18, 12.5, '#5c3d2e', 400)
        })
      }
      y += item.h + cardGap
    })
    ctx.restore()
  }

  /** 胜利弹窗：清单最多 6 行可见（更多就滚动），两个按钮避开底部安全区 */
  const drawWinModal = () => {
    const pad = SHEET_PAD
    const innerW = panelWidth() - pad * 2
    const rowH = 30
    const btnH = 44
    const iconH = 42
    const titleH = 28
    const subLineH = 17
    const cats = state.cats
    const hasNext = currentLevelIdx < LEVELS.length - 1

    setFont(12.5, 400)
    const subLines = wrap(
      `所有 ${cats.length} 只挑剔猫咪都安稳入睡，获得 ★ 1-Star Purrfection 评价！`,
      innerW - 8,
      3,
    )

    const fixedH = pad * 2 + iconH + titleH + subLines.length * subLineH + 10 + 14 + btnH
    const listWanted = Math.max(rowH, Math.min(6, cats.length) * rowH)
    const panelH = Math.min(fixedH + listWanted, panelMaxHeight())
    const listH = Math.max(rowH, panelH - fixedH)
    const panel = panelGeometry(fixedH + listH)
    panelRect = panel

    drawMask()
    card(panel.x, panel.y, panel.w, panel.h, 20, MODAL_CREAM, 3)

    let y = panel.y + pad
    text('🌟', panel.x + panel.w / 2, y + iconH / 2, 30, MODAL_INK, 400, 'center')
    y += iconH
    text('完美呼噜达成！', panel.x + panel.w / 2, y + titleH / 2, 19, MODAL_INK, 700, 'center')
    y += titleH
    subLines.forEach((line, i) => {
      text(
        line,
        panel.x + panel.w / 2,
        y + subLineH / 2 + i * subLineH,
        12.5,
        '#6b4b3b',
        400,
        'center',
      )
    })
    y += subLines.length * subLineH + 10

    // 每只猫的满足清单
    const vx = panel.x + pad
    const listContentH = cats.length * rowH
    state.modalScrollMax = Math.max(0, listContentH - listH)
    if (state.modalScroll > state.modalScrollMax) state.modalScroll = state.modalScrollMax

    card(vx, y, innerW, listH, 14, '#fdf1de', 2)
    ctx.save()
    ctx.beginPath()
    ctx.rect(vx + 2, y + 2, innerW - 4, listH - 4)
    ctx.clip()
    cats.forEach((cat, i) => {
      const rowY = y + i * rowH - state.modalScroll
      if (rowY + rowH <= y || rowY >= y + listH) return
      const tm = TRAIT_META[cat.trait]
      const tagText = `${tm.icon} ${tm.label}已满足`
      setFont(11, 700)
      const tagW = Math.max(48, Math.min(textWidth(tagText) + 14, innerW - 80))
      setFont(12.5, 700)
      text(ellipsis(`✅ ${cat.name}`, innerW - tagW - 24), vx + 8, rowY + rowH / 2, 12.5, MODAL_INK, 700)
      const tagX = vx + innerW - 8 - tagW
      const tagY = rowY + (rowH - 20) / 2
      ctx.fillStyle = tm.bg
      roundRect(tagX, tagY, tagW, 20, 10, true, false)
      text(ellipsis(tagText, tagW - 10), tagX + tagW / 2, tagY + 10.5, 11, tm.color, 700, 'center')
    })
    ctx.restore()
    y += listH + 14

    const btnW = (innerW - 12) / 2
    drawButton(panel.x + pad, y, btnW, btnH, '#ffffff', '再玩一次', 'win-replay')
    drawButton(
      panel.x + pad + btnW + 12,
      y,
      btnW,
      btnH,
      '#ff9b54',
      hasNext ? '下一关 →' : '回到第 1 关 ↻',
      'win-next',
    )
  }

  /** 画布内 UI 总入口：只有这里会写 panelRect / hits */
  const drawModal = () => {
    panelRect = null
    if (state.modal === 'levels') drawLevelsModal()
    else if (state.modal === 'almanac') drawAlmanacModal()
    else if (state.modal === 'win') drawWinModal()
  }

  const draw = (dt: number) => {
    if (!state.level) return
    const step = Math.min(3, Math.max(0.2, dt * 60))
    state.time += dt

    if (ctx.setTransform) ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    else ctx.scale(dpr, dpr)

    drawBackground()
    drawRugAndGrid()
    drawDragPreview()
    drawClutterAndExpansion()
    state.cats.forEach((cat) => drawSquishyCat(cat, step))
    drawSunbeamsOverlay()
    drawParticles(step)

    // UI 最后画，压在棋盘 / 猫咪上面：真机上只有画布内的东西不会被原生 canvas 盖住。
    // hits 每帧按绘制顺序重建，触摸时倒着找，后画的（更靠上的）先命中。
    hits.length = 0
    if (!state.modal) drawInspector()
    drawModal()
    drawFeedback()
  }

  // ---------------------------------------------------------------------------
  // 尺寸与生命周期
  // ---------------------------------------------------------------------------
  const resize = (
    nextWidth: number,
    nextHeight: number,
    nextDpr?: number,
    nextSafeBottom?: number,
  ) => {
    if (disposed || !nextWidth || !nextHeight) return
    width = nextWidth
    height = nextHeight
    if (nextDpr && nextDpr > 0) dpr = nextDpr
    if (typeof nextSafeBottom === 'number' && nextSafeBottom >= 0) safeBottom = nextSafeBottom
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    if (ctx.setTransform) ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    computeBoardLayout()
    syncPositions()
    // 暂停状态下也要有一帧，否则旋转屏幕后画布是空的
    if (!running) draw(1 / 60)
  }

  const frame = () => {
    if (!running || disposed) return
    const now = Date.now()
    const dt = lastTime ? Math.min(0.05, (now - lastTime) / 1000) : 1 / 60
    lastTime = now
    try {
      draw(dt)
    } catch (error) {
      // 单帧异常不能把整条链带走（画布会永久停在最后一帧）
      console.error('[catomino] 渲染循环异常，已停止', error)
      stop()
      return
    }
    rafId = scheduleFrame(frame)
  }

  function start() {
    if (disposed || running) return
    running = true
    lastTime = 0
    rafId = scheduleFrame(frame)
  }

  function stop() {
    running = false
    cancelFrame(rafId)
    rafId = 0
    lastTime = 0
  }

  function dispose() {
    if (disposed) return
    stop()
    disposed = true
    state.dragItem = null
    state.particles = []
    state.modal = null
    state.modalScroll = 0
    state.modalScrollMax = 0
    state.feedback = null
    state.pendingHit = null
    state.scroll = null
    hits.length = 0
    panelRect = null
    inspected = null
  }

  const getProgress = (): ProgressState => ({
    completedLevels: [...completed].sort((a, b) => a - b),
    starStreak,
  })

  const getSnapshot = (): GameSnapshot => ({
    levelIndex: currentLevelIdx,
    levelId: state.level ? state.level.id : 0,
    cellSize: state.cellSize,
    boardX: state.boardX,
    boardY: state.boardY,
    won: state.won,
    basket: state.expansion
      ? { x: state.expansion.x, y: state.expansion.y, placed: state.expansion.placed }
      : null,
    cats: state.cats.map((cat) => ({
      id: cat.id,
      x: cat.x,
      y: cat.y,
      gridRow: cat.gridRow,
      gridCol: cat.gridCol,
      shape: cat.shape.map((cell) => [...cell]),
      demandMet: cat.demandMet,
      conflictMsg: cat.conflictMsg,
    })),
  })

  // 建实例时就把像素缓冲设成 CSS 尺寸 × dpr，否则第一帧会按默认 300×150 拉伸
  resize(width, height, dpr)

  return {
    loadLevel,
    getLevelIndex: () => currentLevelIdx,
    getProgress,
    getSnapshot,
    resize,
    rotateCurrentCat,
    showHint,
    openLevels: () => openModal('levels'),
    openAlmanac: () => openModal('almanac'),
    pointerDown,
    pointerMove,
    pointerUp,
    start,
    stop,
    dispose,
  }
}
