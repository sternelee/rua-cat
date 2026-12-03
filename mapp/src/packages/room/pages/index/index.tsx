/**
 * 喵喵小屋：写实 3D 猫咪房间（小程序分包页面）。
 *
 * 逻辑移植自单文件网页版 cat_room_3d.html（Three.js r128 + 一大堆 DOM HUD），
 * Three 换成 three-platformize（r133），界面**全部画进画布**（engine/hud.ts）：
 *
 * 为什么不用 DOM 覆盖层：webgl canvas 是原生组件，真机上压在一切 webview 内容之上，
 * View / Text 做的 HUD 会被整个盖住；cover-view 在部分机型 / 基础库上同样不出图。
 * 所以状态卡 / 工具栏 / 底部交互坞 / 气泡 / toast / 爱心 / 帮助弹层都在 canvas 里画，
 * 页面只负责：把状态推给引擎、把触摸点先交给 HUD 命中测试、再转给 3D 交互。
 *
 * 文字输入是唯一例外：键盘必须靠原生 Input 拉起，所以留了一个透明的原生 Input
 * 盖在画布上「输入框」的位置（位置由 engine.getInputRect() 给），输入的内容由 HUD 画。
 *
 * 平台降级：GLB 导入删除（无文件选择器 / URL.createObjectURL）；语音识别不可用
 * （麦克风按钮只弹提示，快捷短语与文字输入保留）。
 *
 * 生命周期：useDidHide 暂停渲染 + 音频挂起，useDidShow 恢复，useUnload / 卸载 dispose
 * （停 rAF、关 AudioContext、释放几何 / 材质 / 贴图、销毁 renderer 与 THREE.PLATFORM），
 * 离开页面后不留声音和定时器。
 */
import { useEffect, useRef, useState } from 'react'
import { Canvas, Input, View } from '@tarojs/components'
import Taro, { useDidHide, useDidShow, useUnload } from '@tarojs/taro'
import { css, goHome, safeInset } from '../../../../utils/inset'
import { createRoomGame, RoomAction, RoomGame, RoomStats } from '../../engine/game'
import { PHRASES, RoomUiState, defaultUi } from '../../engine/hud'
import { createRoomSetup } from '../../engine/setup'
import { Coat } from '../../engine/textures'
import './index.scss'

/** HUD 的第一版数据（引擎起来之前先渲染一份，避免闪空白） */
const INITIAL_STATS: RoomStats = defaultUi().stats


interface Bubble {
  emoji: string
  text: string
}

interface Heart {
  id: number
  x: number
  y: number
  glyph: string
  bornAt: number
}

interface Lick {
  id: number
  x: number
  y: number
  bornAt: number
}

interface Rect {
  left: number
  top: number
  width: number
  height: number
}

interface WindowInfo {
  width: number
  height: number
  /** 底部安全区（Home 指示条）高度 */
  safeBottom: number
}

/** 读一次窗口信息：宽高 + 底部安全区（都拿不到就给保守默认值） */
function windowInfo(): WindowInfo {
  const fallback: WindowInfo = { width: 375, height: 667, safeBottom: 0 }
  try {
    const info: any = (Taro as any).getWindowInfo ? (Taro as any).getWindowInfo() : Taro.getSystemInfoSync()
    const width = typeof info.windowWidth === 'number' ? info.windowWidth : fallback.width
    const height = typeof info.windowHeight === 'number' ? info.windowHeight : fallback.height
    const screenH = typeof info.screenHeight === 'number' ? info.screenHeight : height
    const safe = info.safeArea
    const safeBottom = safe && typeof safe.bottom === 'number' ? Math.max(0, screenH - safe.bottom) : 0
    return { width, height, safeBottom }
  } catch {
    return fallback
  }
}

/** 从 canvas 的触摸事件里取出相对画布的点（小程序的 touches[i] 自带 x / y） */
function touchPoints(event: any): Array<{ x: number; y: number }> {
  const list = event?.touches ?? event?.changedTouches ?? []
  const points: Array<{ x: number; y: number }> = []
  for (let i = 0; i < list.length; i++) {
    const t = list[i]
    if (!t) continue
    const x = typeof t.x === 'number' ? t.x : t.clientX
    const y = typeof t.y === 'number' ? t.y : t.clientY
    if (typeof x === 'number' && typeof y === 'number') points.push({ x, y })
  }
  return points
}

export default function Room() {
  const [inset, setInset] = useState(() => safeInset())
  const [loading, setLoading] = useState(true)
  const [stats, setStats] = useState<RoomStats>(INITIAL_STATS)
  const [bubble, setBubble] = useState<Bubble | null>(null)
  const [anchor, setAnchor] = useState(() => {
    const info = windowInfo()
    return { x: info.width / 2, y: info.height * 0.42 }
  })
  const [hearts, setHearts] = useState<Heart[]>([])
  const [licks, setLicks] = useState<Lick[]>([])
  const [toast, setToast] = useState('')
  const [help, setHelp] = useState(false)
  const [muted, setMuted] = useState(false)
  const [laserOn, setLaserOn] = useState(false)
  const [text, setText] = useState('')
  const [inputFocused, setInputFocused] = useState(false)
  const [inputRect, setInputRect] = useState<Rect>({ left: 0, top: 0, width: 0, height: 0 })

  const gameRef = useRef<RoomGame | null>(null)
  /** 页面是否还活着：选择器回调 / 定时器回来时可能已经卸载了 */
  const aliveRef = useRef(true)
  /** 气泡锚点最新值（10Hz 更新） */
  const anchorRef = useRef({ x: anchor.x, y: anchor.y })
  /** 气泡是否可见：不可见时锚点只存 ref，不触发 setState */
  const bubbleVisible = useRef(false)
  const idSeq = useRef(0)
  /** 本页派生的所有定时器，卸载时一起清掉 */
  const timers = useRef<Array<ReturnType<typeof setTimeout>>>([])
  /** 底部安全区，布局和 HUD 都要用 */
  const safeBottom = useRef(0)
  /** 这一轮触摸是不是点在 UI 上（是的话就不转给 3D 交互） */
  const uiTouch = useRef(false)
  /** 最新一份 HUD 状态：游戏异步创建完成后要用它补推一次 */
  const uiRef = useRef<RoomUiState>(defaultUi())

  const later = (fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timers.current = timers.current.filter((item) => item !== id)
      if (aliveRef.current) fn()
    }, ms)
    timers.current.push(id)
  }

  const addToast = (message: string) => {
    if (!aliveRef.current) return
    setToast(message)
    later(() => setToast(''), 2400)
  }

  const spawnHearts = (x: number, y: number) => {
    if (!aliveRef.current) return
    const id = ++idSeq.current
    const glyph = Math.random() > 0.35 ? '💖' : '✨'
    setHearts((list) => [...list.slice(-11), { id, x, y, glyph, bornAt: Date.now() }])
    later(() => setHearts((list) => list.filter((item) => item.id !== id)), 1800)
  }

  const spawnLick = () => {
    if (!aliveRef.current) return
    const id = ++idSeq.current
    const info = windowInfo()
    const x = info.width * (0.4 + Math.random() * 0.2)
    const y = info.height * (0.42 + Math.random() * 0.16)
    setLicks((list) => [...list.slice(-2), { id, x, y, bornAt: Date.now() }])
    later(() => setLicks((list) => list.filter((item) => item.id !== id)), 3400)
  }

  // --- 引擎 ----------------------------------------------------------------------
  const destroy = () => {
    aliveRef.current = false
    timers.current.forEach((id) => clearTimeout(id))
    timers.current = []
    const game = gameRef.current
    gameRef.current = null
    game?.dispose()
  }

  useEffect(() => {
    aliveRef.current = true
    safeBottom.current = windowInfo().safeBottom

    const query = Taro.createSelectorQuery()
    query.select('#roomgl').node()
    query.select('#roomgl').boundingClientRect()
    query.exec((res) => {
      const node = res?.[0]?.node
      const rect = res?.[1]
      if (!aliveRef.current) return
      if (!node || !rect || !rect.width || !rect.height) {
        setLoading(false)
        addToast('画布初始化失败，请退出页面重进')
        return
      }
      try {
        const setup = createRoomSetup(node, rect.width, rect.height)
        const game = createRoomGame(setup, {
          onStats: (next) => {
            if (aliveRef.current) setStats(next)
          },
          onBubble: (next) => {
            bubbleVisible.current = !!next
            if (!aliveRef.current) return
            setBubble(next)
            // 气泡刚出现时把锚点对齐到最新位置
            if (next) setAnchor({ ...anchorRef.current })
          },
          onAnchor: (x, y) => {
            anchorRef.current = { x, y }
            if (bubbleVisible.current && aliveRef.current) setAnchor({ x, y })
          },
          onToast: addToast,
          onLaser: (active) => {
            if (aliveRef.current) setLaserOn(active)
          },
          onHearts: spawnHearts,
          onLick: spawnLick,
        })
        gameRef.current = game
        uiRef.current = { ...uiRef.current, insetTop: inset.top, safeBottom: safeBottom.current }
        game.setUi(uiRef.current)
        setInputRect(game.getInputRect())
        game.start()
        setLoading(false)
      } catch (e) {
        console.error('房间初始化失败', e)
        setLoading(false)
        addToast('3D 初始化失败，请退出页面重进')
      }
    })

    // 横竖屏 / 键盘弹出都会触发 resize：以画布真实矩形为准
    const onResize = () => {
      const nextInset = safeInset()
      setInset(nextInset)
      safeBottom.current = windowInfo().safeBottom
      const again = Taro.createSelectorQuery()
      again.select('#roomgl').boundingClientRect()
      again.exec((res) => {
        const rect = res?.[0]
        if (!rect || !rect.width || !rect.height) return
        gameRef.current?.resize(rect.width, rect.height)
        setInputRect(gameRef.current?.getInputRect() ?? { left: 0, top: 0, width: 0, height: 0 })
      })
    }
    Taro.onWindowResize(onResize)

    return () => {
      Taro.offWindowResize(onResize)
      destroy()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 状态变化 -> 推给画布内 HUD
  useEffect(() => {
    const ui: RoomUiState = {
      insetTop: inset.top,
      safeBottom: safeBottom.current,
      stats,
      bubble,
      anchor,
      hearts,
      licks,
      toast,
      help,
      loading,
      muted,
      laserOn,
      text,
      inputFocused,
    }
    uiRef.current = ui
    const game = gameRef.current
    if (!game) return
    game.setUi(ui)
    const rect = game.getInputRect()
    setInputRect((prev) =>
      prev.left === rect.left && prev.top === rect.top && prev.width === rect.width && prev.height === rect.height
        ? prev
        : rect,
    )
  }, [inset, stats, bubble, anchor, hearts, licks, toast, help, loading, muted, laserOn, text, inputFocused])

  useDidShow(() => {
    gameRef.current?.resume()
  })

  useDidHide(() => {
    gameRef.current?.pause()
  })

  useUnload(() => {
    destroy()
  })

  // --- 交互 ----------------------------------------------------------------------
  const runAction = (id: RoomAction) => gameRef.current?.action(id)

  const sendText = () => {
    const value = text.trim()
    if (!value) return
    gameRef.current?.speak(value)
    setText('')
    setInputFocused(false)
    Taro.hideKeyboard?.()
  }

  const pickCoat = (next: Coat) => {
    // 毛色状态由引擎 emitStats 带回（stats.coat），页面不用自己记
    gameRef.current?.setCoat(next)
  }

  const toggleMute = () => {
    const next = gameRef.current?.toggleMute()
    if (typeof next === 'boolean') setMuted(next)
  }

  const onMic = () => {
    addToast('小程序暂不支持语音识别，点下面的快捷语音或输入文字')
  }

  /** HUD 命中：把画布内按钮的 id 映射到页面动作 */
  const onUiHit = (id: string) => {
    if (id === 'back') {
      goHome()
      return
    }
    if (id === 'sound') {
      toggleMute()
      return
    }
    if (id === 'cam') {
      gameRef.current?.resetCamera()
      return
    }
    if (id === 'help') {
      setHelp(true)
      return
    }
    if (id === 'help-close' || id === 'help-mask') {
      setHelp(false)
      return
    }
    if (id === 'input') {
      setInputFocused(true)
      return
    }
    if (id === 'send') {
      sendText()
      return
    }
    if (id === 'mic') {
      onMic()
      return
    }
    if (id.startsWith('coat:')) {
      pickCoat(id.slice(5) as Coat)
      return
    }
    if (id.startsWith('chip:')) {
      const phrase = PHRASES[Number(id.slice(5))]
      if (phrase) gameRef.current?.speak(phrase)
      return
    }
    if (id.startsWith('action:')) {
      runAction(id.slice(7) as RoomAction)
    }
  }

  const onTouchStart = (e: any) => {
    const points = touchPoints(e)
    // 单指先看是不是点在 HUD 上
    if (points.length === 1) {
      const hit = gameRef.current?.hitTest(points[0].x, points[0].y) ?? null
      if (hit) {
        uiTouch.current = true
        onUiHit(hit)
        return
      }
    }
    uiTouch.current = false
    if (inputFocused) setInputFocused(false)
    gameRef.current?.touchStart(points)
  }

  const onTouchMove = (e: any) => {
    if (uiTouch.current) return
    gameRef.current?.touchMove(touchPoints(e))
  }

  const onTouchEnd = (e: any) => {
    if (uiTouch.current) {
      uiTouch.current = false
      return
    }
    gameRef.current?.touchEnd(touchPoints(e))
  }

  // --- 渲染 ----------------------------------------------------------------------
  // 画面只有一个 webgl 画布（HUD 画在里面）+ 一个透明的原生 Input（只用来拉起键盘）
  return (
    <View className='room'>
      <View
        className='stage'
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <Canvas id='roomgl' type='webgl' className='room-canvas' disableScroll />
      </View>

      <Input
        className='type-box'
        style={css({
          left: `${inputRect.left}px`,
          top: `${inputRect.top}px`,
          width: `${inputRect.width}px`,
          height: `${inputRect.height}px`,
        })}
        value={text}
        focus={inputFocused}
        confirmType='send'
        onInput={(e) => setText(e.detail.value)}
        onConfirm={sendText}
        onFocus={() => setInputFocused(true)}
        onBlur={() => setInputFocused(false)}
      />
    </View>
  )
}
