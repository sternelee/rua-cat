/**
 * Brush Nooli 小程序页面。
 *
 * 逻辑移植自网页版 src/main.js：引擎（engine/）原样复用，
 * 网页版的 DOM 视图（img 猫 + 两层 canvas + 一堆 div HUD）在这里换成
 * 「一张 canvas 画完所有图层 + 少量原生 View 承载文字」。
 *
 * 分包：微信主包已 1.69MB，逼近 2MB 上限，所以整页连素材一起放进
 * packages/brush 分包（见 app.config.ts 的 subPackages）。
 *
 * ⚠️ 层级：canvas 是原生组件，同层渲染没生效时会盖在所有 View 之上。
 *    所以引导 / 结算期间干脆不渲染 canvas，换成静态图 —— 遮罩才能压住猫。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Canvas, Image, Text, View } from '@tarojs/components'
import Taro, { useDidHide, useDidShow, useShareAppMessage } from '@tarojs/taro'
import { createGame } from '../../engine/engine'
import { ASSETS, PHASE, TUNING, assetCandidates } from '../../engine/config'
import { createRenderer } from '../../render'
import { measureCanvas, nextFrame, cancelFrame, loadImage } from '../../platform'
import * as audio from '../../audio'
import { goHome, safeInset, css } from '../../../../utils/inset'
import { pixelRatio, windowInfo } from '../../../../utils/system'
import './index.scss'

type Overlay = 'intro' | 'over' | null

const STAGE_RATIO = 820 / 480

function loadBest(): number {
  try {
    return Number(Taro.getStorageSync(TUNING.storageKey)) || 0
  } catch {
    return 0
  }
}

function saveBest(score: number) {
  try {
    Taro.setStorageSync(TUNING.storageKey, String(score))
  } catch {
    /* 存储不可用时忽略 */
  }
}

/**
 * 舞台尺寸：竖屏时按 480:820 的比例占满可用空间。
 * 不用 CSS 的 aspect-ratio，老基础库不一定支持，直接算好内联进去。
 */
function measureStage() {
  const inset = safeInset()
  let windowWidth = 375
  let windowHeight = 667
  try {
    const info = windowInfo()
    if (info.windowWidth) windowWidth = info.windowWidth
    if (info.windowHeight) windowHeight = info.windowHeight
  } catch {}
  const pad = 14
  const head = 92
  const avail = windowHeight - inset.top - head - pad * 2
  const width = Math.max(200, Math.min(windowWidth - pad * 2, 480, avail / STAGE_RATIO))
  return { width, height: width * STAGE_RATIO, inset, pad }
}

export default function Brush() {
  const [stage, setStage] = useState(measureStage)
  const [overlay, setOverlay] = useState<Overlay>('intro')
  const [phase, setPhase] = useState<string>(PHASE.PASSIVE)
  const [hint, setHint] = useState<string | null>(null)
  const [score, setScore] = useState(0)
  const [tier, setTier] = useState(0)
  const [bump, setBump] = useState(0)
  const [finalScore, setFinalScore] = useState(0)
  const [best, setBest] = useState(loadBest)
  const [sound, setSound] = useState(true)
  const [failed, setFailed] = useState('')

  const canvasRef = useRef<any>(null)
  const rendererRef = useRef<ReturnType<typeof createRenderer> | null>(null)
  const gameRef = useRef<ReturnType<typeof createGame> | null>(null)
  const rafRef = useRef(0)
  const runningRef = useRef(false)
  const rectRef = useRef({ left: 0, top: 0 })
  const sizeRef = useRef({ width: stage.width, height: stage.height })
  const lastScoreRef = useRef(-1)
  const bestRef = useRef(0)
  /** 引擎每帧吐出来的中间态，渲染循环直接读，不走 React。 */
  const viewRef = useRef({
    motes: [] as any[],
    time: 0,
    parts: [] as any[],
    zoom: 1,
  })

  /** 只有在「没有遮罩」时才挂载 canvas —— 原生 canvas 会盖住遮罩。 */
  const playing = overlay === null
  /** useDidShow 里要读最新的 overlay，用 ref 镜像一份 */
  const playingRef = useRef(playing)
  playingRef.current = playing

  /**
   * 循环代数。每次 startLoop 自增，旧链发现自己的 token 过期就自行退出。
   *
   * 只用布尔标记不够：onFinish 在 tick 内部调 stopLoop() 之后，当前帧还会再排一次
   * RAF；用户这时手快点「再来一局」会再起一条链，两条链并行跑 → 游戏双倍速、
   * 而且 cancelFrame 只能停掉其中一条，表现就是「卡住」。
   */
  const loopTokenRef = useRef(0)

  const stopLoop = useCallback(() => {
    runningRef.current = false
    loopTokenRef.current += 1
    cancelFrame(canvasRef.current, rafRef.current)
  }, [])

  const startLoop = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas || runningRef.current) return
    runningRef.current = true
    const token = ++loopTokenRef.current
    const step = (now: number) => {
      // 已被更新的循环取代，直接退出
      if (loopTokenRef.current !== token) return
      const game = gameRef.current
      const renderer = rendererRef.current
      if (game && renderer) {
        try {
          game.tick(now)
          const state = game.getState()
          renderer.draw({
            motes: viewRef.current.motes,
            time: viewRef.current.time,
            parts: viewRef.current.parts,
            mx: state.mx,
            my: state.my,
            angle: state.brushAngle,
            zoom: viewRef.current.zoom,
            phase: state.phase,
            red: state.red,
          })
        } catch (error) {
          // 单帧异常不能把整条链带走，否则画布会永久停在最后一帧
          console.error('[brush] 渲染循环异常，已停止', error)
          stopLoop()
          return
        }
      }
      rafRef.current = nextFrame(canvas, step)
    }
    rafRef.current = nextFrame(canvas, step)
  }, [stopLoop])

  /** 把画布的实际尺寸同步到像素缓冲、渲染器和引擎。 */
  const applySize = useCallback(
    (width: number, height: number, left: number, top: number) => {
      const canvas = canvasRef.current
      if (!canvas || !width || !height) return
      // 毛发粒子每帧要画上百条贝塞尔曲线，dpr 3 在低端机上填充率扛不住
      const dpr = pixelRatio(2)
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0)
      rectRef.current = { left, top }
      sizeRef.current = { width, height }
      rendererRef.current?.resize(width, height)
      gameRef.current?.resize(width, height)
    },
    [],
  )

  const refit = useCallback(async () => {
    const found = await measureCanvas('brushCanvas')
    if (!found) return
    canvasRef.current = found.canvas
    applySize(found.width, found.height, found.left, found.top)
  }, [applySize])

  /**
   * 画布随 `playing` 挂载 / 卸载，所以启动流程也跟着它走：
   * 每次进入游戏都重新建一局，离开游戏就停循环、丢引用。
   */
  useEffect(() => {
    if (!playing) return
    let disposed = false

    const hooks = {
      onPhase: (next: string, nextHint: string | null) => {
        setPhase(next)
        setHint(nextHint)
      },
      onScore: (shown: number) => {
        const value = Math.floor(shown)
        if (value !== lastScoreRef.current) {
          lastScoreRef.current = value
          setScore(value)
          setBump((n) => n + 1)
        }
      },
      onTier: (value: number) => setTier(value),
      onBrush: (on: boolean) => audio.setLooping('brush', on),
      onSound: (name: string) => audio.play(name),
      onMotes: (motes: any[], time: number) => {
        viewRef.current.motes = motes
        viewRef.current.time = time
      },
      onParticles: (parts: any[]) => {
        viewRef.current.parts = parts
      },
      onZoom: (zoom: number) => {
        viewRef.current.zoom = zoom
      },
      onFinish: (value: number) => {
        if (value > bestRef.current) {
          bestRef.current = value
          saveBest(value)
          setBest(value)
        }
        setFinalScore(value)
        // 置为 'over' 会让 canvas 卸载，猫换成静态的扑咬图，遮罩才压得住
        setOverlay('over')
        stopLoop()
      },
      onReset: () => {
        audio.stopAll()
        lastScoreRef.current = -1
        setScore(0)
        setTier(0)
        setHint(null)
        setPhase(PHASE.PASSIVE)
        viewRef.current.zoom = 1
      },
    }

    const boot = async () => {
      // H5 下 taro-canvas-core 的 <canvas> 是异步 hydrate 的，measureCanvas 会等
      const found = await measureCanvas('brushCanvas')
      if (disposed) return
      if (!found) {
        setFailed('画布还没准备好，请重新进入。')
        return
      }
      canvasRef.current = found.canvas
      applySize(found.width, found.height, found.left, found.top)
      if (disposed) return

      const renderer = createRenderer(found.canvas.getContext('2d'))
      rendererRef.current = renderer
      renderer.resize(sizeRef.current.width, sizeRef.current.height)

      // 素材预载：猫三态 + 刷子
      const [cat, warning, lunge, brush] = await Promise.all([
        loadImage(found.canvas, assetCandidates(ASSETS.cat.passive)),
        loadImage(found.canvas, assetCandidates(ASSETS.cat.warning)),
        loadImage(found.canvas, assetCandidates(ASSETS.cat.lunge)),
        loadImage(found.canvas, assetCandidates(ASSETS.brush)),
      ])
      if (disposed) return
      renderer.setImages({ cat, warning, lunge, brush })

      bestRef.current = loadBest()
      setBest(bestRef.current)

      gameRef.current = createGame({
        width: sizeRef.current.width,
        height: sizeRef.current.height,
        hooks,
      })
      // reset 会触发 onReset → stopLoop，所以顺序不能反
      gameRef.current.reset(sizeRef.current.width, sizeRef.current.height)
      startLoop()
    }

    boot().catch((error: any) => {
      if (disposed) return
      setFailed(String(error?.message ?? error ?? 'unknown error'))
    })

    return () => {
      disposed = true
      stopLoop()
      // 音效交给 onReset / useDidHide 收，这里不能停 ——
      // 结算时 onFinish 刚触发 gameOver 音乐，卸载就停会让音乐只响一瞬
    }
  }, [playing, applySize, startLoop, stopLoop])

  useEffect(() => {
    const onResize = () => {
      setStage(measureStage())
      // 旋转后布局会先变、再稳定，所以量两次
      setTimeout(refit, 80)
      setTimeout(refit, 240)
    }
    Taro.onWindowResize(onResize)
    // 必须传回同一个引用，否则监听摘不掉
    return () => Taro.offWindowResize(onResize)
  }, [refit])

  useDidShow(() => {
    if (playingRef.current) startLoop()
  })

  useDidHide(() => {
    gameRef.current?.pointerUp()
    stopLoop()
    audio.stopAll()
  })

  useShareAppMessage(() => ({
    title: 'Brush Nooli — 刷睡着的猫，别被咬',
    path: '/packages/brush/pages/index/index',
  }))

  /** 触摸点换算到画布内的 CSS px（统一用视口坐标减去画布 rect）。 */
  const localPoint = (event: any) => {
    const touch = event.touches?.[0] ?? event.changedTouches?.[0]
    if (!touch) return null
    const clientX = touch.clientX ?? touch.pageX
    const clientY = touch.clientY ?? touch.pageY
    if (typeof clientX === 'number' && typeof clientY === 'number')
      return { x: clientX - rectRef.current.left, y: clientY - rectRef.current.top }
    if (typeof touch.x === 'number' && typeof touch.y === 'number')
      return { x: touch.x, y: touch.y }
    return null
  }

  /**
   * 开始 / 再来一局：只要把遮罩收起来，canvas 重新挂载，
   * 上面的 useEffect 就会重新建一局并起循环。
   */
  const play = () => {
    audio.init()
    lastScoreRef.current = -1
    setFinalScore(0)
    setScore(0)
    setTier(0)
    setHint(null)
    setPhase(PHASE.PASSIVE)
    setFailed('')
    setOverlay(null)
  }

  const toggleSound = () => setSound(audio.toggle())

  // 字号跟舞台宽度走，对应网页版 clamp(0.14w, 36, 64) 那一套
  const font = {
    score: Math.max(36, Math.min(64, 0.14 * stage.width)),
    hint: Math.max(14, Math.min(18, 0.045 * stage.width)),
    warning: Math.max(15, Math.min(19, 0.05 * stage.width)),
    aggressive: Math.max(16, Math.min(22, 0.055 * stage.width)),
  }

  const note =
    overlay === 'over'
      ? {
          title: 'Game Over',
          sub: '猫醒了。不怪你，大概。',
          label: '本次得分',
          value: String(finalScore),
          button: '再来一局',
          best: `最高分：${best}`,
        }
      : {
          title: '准备好了吗？',
          sub: '按住猫的毛来回刷，盯着它的耳朵和眼睛。',
          label: '最高分',
          value: String(best),
          button: '开始',
          best: '',
        }

  return (
    <View
      className="brush"
      style={css({ paddingTop: `${stage.inset.top + 8}px` })}
    >
      <View
        className="brush-back"
        style={css({ top: `${stage.inset.top + 6}px` })}
        onClick={goHome}
        ariaLabel="返回"
      >
        <Text>‹</Text>
      </View>

      <View className="brush-brand">
        <Image className="brush-logo" src={ASSETS.logo} mode="aspectFit" />
        <Text className="brush-name">Brush Nooli</Text>
      </View>
      <Text className="brush-tagline">刷睡着的橘猫，它一睁眼就快跑。</Text>

      <View
        className="stage"
        style={css({
          width: `${stage.width}px`,
          height: `${stage.height}px`,
        })}
      >
        {playing ? (
          <Canvas
            id="brushCanvas"
            type="2d"
            className="stage-canvas"
            disableScroll
            onTouchStart={(event) => {
              const point = localPoint(event)
              if (point) gameRef.current?.pointerDown(point.x, point.y)
            }}
            onTouchMove={(event) => {
              const point = localPoint(event)
              if (point) gameRef.current?.pointerMove(point.x, point.y)
            }}
            onTouchEnd={() => gameRef.current?.pointerUp()}
            onTouchCancel={() => gameRef.current?.pointerUp()}
          />
        ) : (
          // 原生 canvas 会盖住遮罩，所以引导 / 结算期间换成静态图
          <Image
            className="stage-still"
            src={overlay === 'over' ? ASSETS.cat.lunge : ASSETS.cat.passive}
            mode={overlay === 'over' ? 'aspectFill' : 'aspectFit'}
            style={
              overlay === 'over'
                ? css({ width: '100%', height: '100%', left: 0, top: 0 })
                : // 和 createMetrics() 的猫身框一致：0.86w × 0.78h 居中
                  css({
                      width: '86%',
                      height: '78%',
                      left: '7%',
                      top: '11%',
                    })
            }
          />
        )}

        {/* ---- HUD：只放文字，不挡触摸；遮罩期间整体隐藏 ---- */}
        {playing && (
          <View
            key={`score-${bump}`}
            className="hud hud-score"
            style={css({ fontSize: `${font.score}px` })}
          >
            {score}
          </View>
        )}
        {playing && tier > 0 && <View className="hud hud-danger">危险等级 {tier}</View>}
        {playing && phase === PHASE.PASSIVE && score < 1 && (
          <View className="hud hud-hint" style={css({ fontSize: `${font.hint}px` })}>
            在猫身上滑动来刷毛！
          </View>
        )}
        {hint === 'warning' && (
          <View className="hud hud-warning" style={css({ fontSize: `${font.warning}px` })}>
            猫好像注意到了…
          </View>
        )}
        {hint === 'aggressive' && (
          <View className="hud hud-aggressive" style={css({ fontSize: `${font.aggressive}px` })}>
            快住手！
          </View>
        )}

        {/* ---- 遮罩：开局说明 / 结算 ---- */}
        {overlay !== null && !failed && (
          <View className="overlay">
            <View className="note">
              <Text className="note-title">{note.title}</Text>
              <Text className="note-sub">{note.sub}</Text>
              <View className="note-line">
                <Text className="note-label">{note.label}</Text>
                <Text className="note-score">{note.value}</Text>
              </View>
              {note.best ? <Text className="note-best">{note.best}</Text> : <View className="note-best" />}
              <View className="note-btn" onClick={play}>
                <Text>{note.button}</Text>
              </View>
            </View>
          </View>
        )}

        {failed && (
          <View className="overlay">
            <View className="note">
              <Text className="note-title">出错了</Text>
              <Text className="note-sub">{failed}</Text>
              <View
                className="note-btn"
                onClick={() => Taro.reLaunch({ url: '/packages/brush/pages/index/index' })}
              >
                <Text>重新进入</Text>
              </View>
            </View>
          </View>
        )}
      </View>

      <View className="brush-sound" onClick={toggleSound}>
        <Text>声音：{sound ? '开' : '关'}</Text>
      </View>
    </View>
  )
}
