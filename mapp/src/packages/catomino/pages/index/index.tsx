/**
 * 猫咪拼拼乐（Catomino）小程序分包页面。
 *
 * 移植自单文件网页版 index.html：棋盘 / 猫咪 / 动画全部画在一张 2D canvas 上
 * （engine/game.ts）。反馈条、猫咪检查器、关卡选择 / 图鉴 / 胜利弹窗也都在画布里画 ——
 * 真机上 2D canvas 是原生组件，压在它上面的 View 会被整个盖住（弹窗会完全看不见），
 * 所以页面里只剩：顶部 HUD 条（普通 View，在 canvas 上方）+ canvas + 初始化失败提示。
 *
 * 平台差异：
 * - 没有键盘 / 右键：旋转改成 HUD 上的「↻ 旋转」按钮，作用对象＝正在拖的猫或选中的猫；
 * - 没有 hover：点一下猫就显示检查器，点空白处收起；
 * - 弹窗里的长列表靠手指上下拖动滚动，触摸先走引擎的命中测试，不会穿透到棋盘；
 * - 进度用 Taro 存储（key = catomino_progress）保存通关关卡与星级连胜；
 * - 排行榜（components/Leaderboard）：分数 = 累计通关数（猫窝）。每通一关，若刷新
 *   个人纪录就后台 POST /api/games/catomino/scores，失败不阻塞游戏，下次破纪录自然重试；
 * - 生命周期：useDidHide 停 rAF + 挂起音频，useDidShow 恢复，useUnload 停 rAF / 关
 *   AudioContext / 清定时器 —— 离开页面不留声音和定时器。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Canvas, Text, View } from '@tarojs/components'
import Taro, { useDidHide, useDidShow, useShareAppMessage, useUnload } from '@tarojs/taro'
import { LEVELS } from '../../engine/data'
import { createCatominoGame } from '../../engine/game'
import type { CatominoGame, HudState, ProgressState } from '../../engine/game'
import { CatAudio } from '../../engine/audio'
import { css, goHome, safeInset } from '../../../../utils/inset'
import { pixelRatio, windowInfo } from '../../../../utils/system'
import {
  WeappUser,
  ensureWeappLogin,
  fetchGameLeaderboard,
  getStoredWeappUser,
  newSubmissionId,
  submitGameScore,
} from '../../../../auth/weapp'
import { LeaderboardSheet } from '../../../../components/Leaderboard'
import { ProfileSheet, needsProfile } from '../../../../components/ProfileSheet'
import './index.scss'

const PROGRESS_KEY = 'catomino_progress'
const CANVAS_ID = 'catominoCanvas'
/** 设备像素比封顶 2：3x 屏上 2 已经看不出锯齿，但填充率差很多 */
const DPR_CAP = 2

const FIRST_LEVEL = LEVELS[0]

function loadProgress(): ProgressState {
  const fallback: ProgressState = { completedLevels: [], starStreak: 0 }
  try {
    const raw = Taro.getStorageSync(PROGRESS_KEY)
    if (!raw) return fallback
    const data: any = typeof raw === 'string' ? JSON.parse(raw) : raw
    const completedLevels: number[] = Array.isArray(data?.completedLevels)
      ? data.completedLevels.filter((id: any) => typeof id === 'number')
      : []
    const starStreak = typeof data?.starStreak === 'number' ? data.starStreak : 0
    return { completedLevels, starStreak }
  } catch {
    return fallback
  }
}

/** 底部安全区（Home 指示条）高度：棋盘下方的待放区和画布内的弹窗都要避开它 */
function safeBottomInset(): number {
  try {
    const info: any = windowInfo()
    const screenHeight =
      typeof info.screenHeight === 'number' ? info.screenHeight : info.windowHeight
    const safe = info.safeArea
    if (safe && typeof safe.bottom === 'number' && typeof screenHeight === 'number') {
      return Math.max(0, screenHeight - safe.bottom)
    }
  } catch {
    /* 拿不到就算 0 */
  }
  return 0
}

function saveProgress(progress: ProgressState) {
  try {
    Taro.setStorageSync(PROGRESS_KEY, JSON.stringify(progress))
  } catch {
    /* 存储不可用时忽略：进度只影响星标，不影响本局 */
  }
}

function initialHud(progress: ProgressState): HudState {
  return {
    levelIndex: 0,
    levelId: FIRST_LEVEL.id,
    levelCount: LEVELS.length,
    title: FIRST_LEVEL.title,
    placed: FIRST_LEVEL.cats.filter((cat) => cat.prePlaced).length,
    total: FIRST_LEVEL.cats.length,
    streak: progress.starStreak,
  }
}

/** 落盘进度只用于首屏；之后以引擎上报为准（首次渲染时才读存储） */
let progressCache: ProgressState | null = null
function getInitialProgress(): ProgressState {
  if (!progressCache) progressCache = loadProgress()
  return progressCache
}

export default function Catomino() {
  const [inset, setInset] = useState(() => safeInset())
  const [hud, setHud] = useState<HudState>(() => initialHud(getInitialProgress()))
  const [muted, setMuted] = useState(false)
  const [error, setError] = useState('')
  /** 排行榜：showBoard 控制弹层；boardKey 用于资料保存后强制重拉 */
  const [showBoard, setShowBoard] = useState(false)
  const [boardKey, setBoardKey] = useState(0)
  const [showProfile, setShowProfile] = useState(false)
  const [profileUser, setProfileUser] = useState<WeappUser | null>(null)
  /** 已上传到排行榜的通关数（服务端 best 或本机提交成功的较大者） */
  const uploadedRef = useRef(0)

  const gameRef = useRef<CatominoGame | null>(null)
  const audioRef = useRef<CatAudio | null>(null)
  /** 页面是否还活着：选择器回调 / 定时器回来时可能已经卸载了 */
  const aliveRef = useRef(true)
  const progressRef = useRef<ProgressState>(getInitialProgress())
  /** 画布在视口里的位置，触摸点用 clientX 兜底时要用 */
  const rectRef = useRef({ left: 0, top: 0 })
  /** 本页派生的所有定时器，卸载时一起清掉 */
  const timers = useRef<Array<ReturnType<typeof setTimeout>>>([])
  /** useUnload 里要能拿到 destroy（它定义在 mount effect 内部） */
  const destroyRef = useRef<(() => void) | null>(null)

  const later = (fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timers.current = timers.current.filter((item) => item !== id)
      if (aliveRef.current) fn()
    }, ms)
    timers.current.push(id)
  }

  const clearTimers = () => {
    timers.current.forEach((id) => clearTimeout(id))
    timers.current = []
  }

  useEffect(() => {
    aliveRef.current = true
    const audio = new CatAudio()
    audioRef.current = audio
    let disposed = false
    let attempts = 0

    /** 量画布：node 给 2D 上下文，boundingClientRect 给尺寸 + 位置 */
    const measureAndStart = () => {
      if (disposed || !aliveRef.current) return
      attempts += 1
      const query = Taro.createSelectorQuery()
      query.select(`#${CANVAS_ID}`).node()
      query.select(`#${CANVAS_ID}`).boundingClientRect()
      query.exec((res) => {
        if (disposed || !aliveRef.current) return
        const node = res?.[0]?.node
        const rect = res?.[1]
        if (!node || !rect || !rect.width || !rect.height) {
          // 首帧布局可能还没稳定，重试几次再报错
          if (attempts < 6) later(measureAndStart, 120)
          else if (aliveRef.current) setError('画布初始化失败，请退出页面重进')
          return
        }
        rectRef.current = { left: rect.left ?? 0, top: rect.top ?? 0 }
        try {
          const game = createCatominoGame({
            canvas: node,
            ctx: node.getContext('2d'),
            width: rect.width,
            height: rect.height,
            dpr: Math.min(DPR_CAP, pixelRatio(DPR_CAP)),
            // 首帧就要把底部安全区给引擎，否则待放区会伸到 Home 指示条下面
            safeBottom: safeBottomInset(),
            audio,
            progress: progressRef.current,
            hooks: {
              onHud: (next) => {
                if (aliveRef.current) setHud(next)
              },
              onProgress: (next) => {
                progressRef.current = next
                saveProgress(next)
                // 通关数 = 排行榜分数，破纪录就后台同步（引擎只在通关时回调）
                syncScore(next.completedLevels.length)
              },
            },
          })
          gameRef.current = game
          game.loadLevel(0)
          game.start()
        } catch (e) {
          console.error('[catomino] 初始化失败', e)
          if (aliveRef.current) setError('初始化失败，请退出页面重进')
        }
      })
    }

    /** 屏幕旋转 / 键盘弹出都会触发 resize：以画布真实矩形为准重排棋盘 */
    const remeasure = () => {
      if (disposed) return
      const query = Taro.createSelectorQuery()
      query.select(`#${CANVAS_ID}`).boundingClientRect()
      query.exec((res) => {
        const rect = res?.[0]
        if (!rect || !rect.width || !rect.height) return
        rectRef.current = { left: rect.left ?? 0, top: rect.top ?? 0 }
        gameRef.current?.resize(
          rect.width,
          rect.height,
          Math.min(DPR_CAP, pixelRatio(DPR_CAP)),
          safeBottomInset(),
        )
      })
    }

    const onResize = () => {
      setInset(safeInset())
      remeasure()
      // 布局会先变、再稳定，所以多量两次
      later(remeasure, 80)
      later(remeasure, 240)
    }

    const destroy = () => {
      if (disposed) return
      disposed = true
      aliveRef.current = false
      clearTimers()
      const game = gameRef.current
      gameRef.current = null
      game?.dispose()
      audio.close()
      audioRef.current = null
    }
    destroyRef.current = destroy

    measureAndStart()
    Taro.onWindowResize(onResize)

    return () => {
      Taro.offWindowResize(onResize)
      destroy()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useDidShow(() => {
    aliveRef.current = true
    gameRef.current?.start()
    audioRef.current?.resume()
  })

  useDidHide(() => {
    gameRef.current?.stop()
    audioRef.current?.pause()
  })

  useUnload(() => {
    destroyRef.current?.()
  })

  useShareAppMessage(() => ({
    title: '猫咪拼拼乐——把 20 关挑剔猫咪安顿好',
    path: '/packages/catomino/pages/index/index',
  }))

  // --- 交互 -------------------------------------------------------------------
  /** 触摸点换算到画布内的 CSS px（触摸事件的 x/y 本身就是相对画布的） */
  const localPoint = (event: any) => {
    const touch = event?.touches?.[0] ?? event?.changedTouches?.[0]
    if (!touch) return null
    if (typeof touch.x === 'number' && typeof touch.y === 'number') return { x: touch.x, y: touch.y }
    const clientX = touch.clientX ?? touch.pageX
    const clientY = touch.clientY ?? touch.pageY
    if (typeof clientX === 'number' && typeof clientY === 'number') {
      return { x: clientX - rectRef.current.left, y: clientY - rectRef.current.top }
    }
    return null
  }

  const onTouchStart = (event: any) => {
    const point = localPoint(event)
    if (point) gameRef.current?.pointerDown(point.x, point.y)
  }

  const onTouchMove = (event: any) => {
    const point = localPoint(event)
    if (point) gameRef.current?.pointerMove(point.x, point.y)
  }

  const onTouchEnd = () => {
    gameRef.current?.pointerUp()
  }

  const rotate = () => gameRef.current?.rotateCurrentCat()
  const hint = () => gameRef.current?.showHint()
  const openLevels = () => gameRef.current?.openLevels()
  const openAlmanac = () => gameRef.current?.openAlmanac()

  const resetLevel = () => {
    const game = gameRef.current
    if (game) game.loadLevel(game.getLevelIndex())
  }

  const toggleSound = () => {
    const audio = audioRef.current
    if (!audio) return
    const next = audio.toggle()
    setMuted(next)
    if (!next) audio.playPop(440)
  }

  // --- 排行榜 -------------------------------------------------------------------
  /** 已登录时拉一次服务端最高纪录，作为「是否破纪录」的基准 */
  const loadServerBest = useCallback(async () => {
    if (!getStoredWeappUser()) return
    try {
      const data = await fetchGameLeaderboard('catomino')
      const score = data.me?.best.score ?? 0
      if (score > uploadedRef.current) uploadedRef.current = score
    } catch {
      /* 网络失败不阻塞游戏，按本机纪录继续 */
    }
  }, [])

  useEffect(() => {
    loadServerBest()
  }, [loadServerBest])

  /**
   * 通关后同步成绩：分数 = 累计通关数，只在刷新个人纪录时上传。
   * 失败静默 —— uploadedRef 没更新，下次破纪录会自然重试。
   */
  const syncScore = useCallback(async (cleared: number) => {
    if (cleared <= uploadedRef.current) return
    try {
      await ensureWeappLogin()
      const result = await submitGameScore('catomino', {
        score: cleared,
        clientTs: Date.now(),
        submissionId: newSubmissionId(),
      })
      uploadedRef.current = result.best.score
    } catch {
      /* 登录/网络失败就跳过，不打扰通关 */
    }
  }, [])

  const openProfile = () => {
    const user = getStoredWeappUser()
    if (!user) return
    setProfileUser(user)
    setShowProfile(true)
  }

  /** 打开排行榜；资料没完善时顺带弹资料层，可直接关掉跳过 */
  const openBoard = () => {
    setShowBoard(true)
    if (needsProfile(getStoredWeappUser())) openProfile()
  }

  const onProfileDone = () => {
    setShowProfile(false)
    setBoardKey((k) => k + 1)
  }

  const onBoardLoggedIn = () => {
    loadServerBest()
    if (needsProfile(getStoredWeappUser())) openProfile()
  }

  return (
    <View className='catomino' style={css({ paddingTop: `${inset.top}px` })}>
      {/* ---- 顶部 HUD：唯一压在画布外/上的普通 View（在 canvas 上方的 flex 区，不遮挡） ---- */}
      <View className='bar'>
        <View className='bar-head'>
          <View className='bar-icon'>
            <Text>🐱</Text>
          </View>
          <View className='bar-title'>
            <View className='bar-line'>
              <Text className='bar-name'>Catomino</Text>
              <Text className='bar-badge'>
                第 {hud.levelId}/{hud.levelCount} 关
              </Text>
            </View>
            <Text className='bar-sub'>{hud.title}</Text>
          </View>
          <View className='bar-back' onClick={goHome} ariaLabel='返回'>
            <Text>‹</Text>
          </View>
        </View>

        <View className='bar-stats'>
          <Text className='stat'>
            已安顿 <Text className='stat-strong'>{hud.placed}/{hud.total}</Text>
          </Text>
          <Text className='stat'>
            星级连胜 <Text className='stat-star'>★ {hud.streak}</Text>
          </Text>
          <Text className='stat'>
            已通关卡 <Text className='stat-strong'>{progressRef.current.completedLevels.length}</Text>
          </Text>
        </View>

        <View className='bar-tools'>
          <View className='tool' onClick={rotate}>
            <Text>↻ 旋转</Text>
          </View>
          <View className='tool tool-hint' onClick={hint}>
            <Text>💡 提示</Text>
          </View>
          <View className='tool tool-almanac' onClick={openAlmanac}>
            <Text>🐾 图鉴</Text>
          </View>
          <View className='tool tool-levels' onClick={openLevels}>
            <Text>🗺️ 关卡</Text>
          </View>
          <View className='tool' onClick={resetLevel}>
            <Text>↺ 重置</Text>
          </View>
          <View className='tool' onClick={openBoard}>
            <Text>🏆 排行榜</Text>
          </View>
          <View className='tool' onClick={toggleSound}>
            <Text>{muted ? '🔇' : '🔊'}</Text>
          </View>
        </View>
      </View>

      {/* ---- 画布舞台：棋盘、猫咪、反馈条、检查器、弹窗全在画布内 ---- */}
      <View
        className='stage'
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <Canvas id={CANVAS_ID} type='2d' className='stage-canvas' disableScroll />

        {!!error && (
          <View className='stage-error'>
            <Text>{error}</Text>
          </View>
        )}
      </View>

      {showBoard && (
        <LeaderboardSheet
          key={boardKey}
          game='catomino'
          title='拼拼乐排行榜'
          scoreLabel='关'
          emptyText='还没有人上榜，来当第一只安顿好所有猫的人。'
          noRankText='还没有成绩，先通一关吧。'
          onLoggedIn={onBoardLoggedIn}
          onClose={() => setShowBoard(false)}
          onEditProfile={openProfile}
        />
      )}

      {showProfile && profileUser && (
        <ProfileSheet
          user={profileUser}
          onDone={onProfileDone}
          onClose={() => setShowProfile(false)}
        />
      )}
    </View>
  )
}
