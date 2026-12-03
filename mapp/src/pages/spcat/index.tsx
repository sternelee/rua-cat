/**
 * 红薯猫小程序主页面。
 * 逻辑移植自网页版 public/js/main.js:摸猫、偷红薯、从篮子拖红薯喂食、
 * 排行榜/事件轮询、背景与主题。
 *
 * 登录态走微信登录（src/auth/weapp.ts）：未登录点篮子会直接触发微信登录，
 * 登录成功后自动喂食；账户 / 喂食 / 排行榜全部用 /api/weapp/* 与 /api/games/*。
 * 资料没完善（没头像 / 默认昵称）时，打开账户或排行榜会自动弹资料层（components/ProfileSheet），可跳过。
 *
 * 渲染架构:猫 + 所有需要浮在猫上方的元素(手/红薯/气泡/飘字/彩带/碎屑)
 * 全部由 cat/engine 在同一个 WebGL 上下文里绘制 —— webgl canvas 在部分
 * 环境(开发者工具/部分安卓)会置顶于所有 View,cover-view 也压不住,
 * 单 GL 上下文渲染从架构上消除层级问题。普通 View 只承载不与猫重叠的 UI。
 */
import { useEffect, useRef, useState } from 'react'
import { View, Text, Image, Canvas } from '@tarojs/components'
import Taro, { useDidHide, useDidShow } from '@tarojs/taro'
import { endpoints, Stats } from '../../spcat/api'
import {
  SpcatBest,
  SpcatPublicMe as Me,
  SpcatRules as Rules,
  WeappUser,
  ensureWeappLogin,
  errText,
  getStoredWeappUser,
  isWeappUnauthorized,
  logout as weappLogout,
  spcatFeed,
  spcatMe,
} from '../../auth/weapp'
import { asset } from '../../spcat/config'
import * as audio from '../../spcat/audio'
import * as say from '../../spcat/phrases'
import { pick, formatCountdown } from '../../spcat/phrases'
import { createCatEngine, CatEngine, HandPose } from '../../spcat/cat/engine'
import { LeaderboardSheet } from '../../components/Leaderboard'
import { ProfileSheet, needsProfile } from '../../components/ProfileSheet'
import {
  WeappAuthSheet, AccountSheet, HelpSheet, BgSheet, BACKGROUNDS, bgStyle,
} from '../../spcat/components/Sheets'
import './index.scss'

const PREFS_KEY = 'spc_prefs'

type SheetName = 'auth' | 'account' | 'help' | 'bg' | 'board' | null
interface Toast { id: number; text: string }

export default function Index() {
  // --- React 状态(仅普通 View 承载的 UI) --------------------------------------
  const [me, setMe] = useState<Me | null>(null)
  const [rules, setRules] = useState<Rules | null>(null)
  const [ready, setReady] = useState(false)
  const [catReady, setCatReady] = useState(false)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [sheet, setSheet] = useState<SheetName>(null)
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const [bg, setBg] = useState('sakura')
  const [muted, setMuted] = useState(true)
  const [hintDismissed, setHintDismissed] = useState(false)
  const [holding, setHolding] = useState(false)
  const [basketHot, setBasketHot] = useState(false)
  /** 服务端的累计喂食与排行榜名次 */
  const [feeds, setFeeds] = useState(0)
  const [best, setBest] = useState<SpcatBest | null>(null)
  const [loggingIn, setLoggingIn] = useState(false)
  const [authError, setAuthError] = useState('')
  /** 本地会话里的微信用户：账户页 / 资料弹层用的头像和昵称 */
  const [weappUser, setWeappUser] = useState<WeappUser | null>(() => getStoredWeappUser())
  /** 资料弹层：账户页点「编辑资料」，或资料没完善时打开账户 / 排行榜自动弹出 */
  const [showProfile, setShowProfile] = useState(false)
  /** 资料更新后自增，让排行榜弹层重建并重新拉榜（新头像 / 昵称在榜单里生效） */
  const [boardKey, setBoardKey] = useState(0)
  const [, setTick] = useState(0)

  // --- 可变引用(引擎回调 / 定时器读取最新值) ----------------------------------
  const engineRef = useRef<CatEngine | null>(null)
  const meRef = useRef<Me | null>(null)
  const rulesRef = useRef<Rules | null>(null)
  const moodRef = useRef('idle')
  const bubbleRef = useRef<string>(say.IDLE[0])
  const clockSkew = useRef(0)
  const statsSeq = useRef<number | null>(null)
  const loginBusy = useRef(false)
  const stealActive = useRef(false)
  const holdingRef = useRef(false)
  const handPos = useRef({ x: 0, y: 0 })
  const dragRef = useRef<{ active: boolean; near: boolean }>({ active: false, near: false })
  const lastDown = useRef({ x: 0, y: 0 })
  const stageRect = useRef<{ left: number; top: number; width: number; height: number } | null>(null)
  const basketRect = useRef<{ left: number; top: number; width: number; height: number } | null>(null)
  const eatTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stealMeow = useRef<{ t: any; i: any }>({ t: null, i: null })
  const idSeq = useRef(0)
  const petCount = useRef(0)
  const feedFxCount = useRef(0)
  const feedSeq = useRef(0)

  meRef.current = me
  rulesRef.current = rules
  holdingRef.current = holding

  const now = () => Date.now() + clockSkew.current
  const canFeedFree = (m = meRef.current) =>
    !!m && m.freeLeft > 0 && (m.nextFreeAt ?? 0) <= now()
  const canFeed = (m = meRef.current) => !!m && (canFeedFree(m) || m.stock > 0)
  const nextFreeIn = (m = meRef.current) =>
    m && !canFeed(m) && m.freeLeft > 0 && m.nextFreeAt ? m.nextFreeAt - now() : 0

  // --- 引擎快捷调用(引擎未就绪时静默丢弃) --------------------------------------
  const setBubble = (text: string) => {
    bubbleRef.current = text
    engineRef.current?.setBubble(text)
  }
  const spawnFx = (fx: { kind: 'nom' | 'potato'; x: number; y: number; sx?: number; sy?: number; text?: string }, ttl = 900) => {
    engineRef.current?.spawnFx({ ...fx, ttl })
  }
  const handPose = (): HandPose => (holdingRef.current ? 'hold' : stealActive.current ? 'grip' : 'open')
  const showHand = (visible: boolean, x?: number, y?: number) => {
    if (x !== undefined) handPos.current = { x, y: y ?? handPos.current.y }
    engineRef.current?.setHand(visible, handPos.current.x, handPos.current.y, handPose())
  }

  const addToast = (text: string) => {
    const id = ++idSeq.current
    setToasts((l) => [...l.slice(-2), { id, text }])
    setTimeout(() => setToasts((l) => l.filter((t) => t.id !== id)), 3600)
  }
  const setMood = (m: string) => {
    moodRef.current = m
    engineRef.current?.setMood(m)
  }
  const startEating = (ms = 750) => {
    setMood('eating')
    if (eatTimer.current) clearTimeout(eatTimer.current)
    eatTimer.current = setTimeout(() => setMood('idle'), ms)
  }

  // --- 喂食 ---------------------------------------------------------------------
  const feed = (m = meRef.current) => {
    if (!m || !canFeed(m)) return
    const seq = ++feedSeq.current
    setHintDismissed(true)
    const free = canFeedFree(m)
    const optimistic: Me = free
      ? {
          ...m,
          freeLeft: m.freeLeft - 1,
          nextFreeAt:
            (rulesRef.current?.freeEveryMs ?? 0) > 0 && m.freeLeft > 1
              ? now() + (rulesRef.current?.freeEveryMs ?? 0)
              : null,
        }
      : { ...m, stock: m.stock - 1 }
    setMe(optimistic)
    spcatFeed()
      .then((data) => {
        // 只应用最后一次喂食的响应，避免快速连点时旧响应覆盖新状态
        if (seq !== feedSeq.current) return
        setFeeds(data.feeds)
        if (data.me) setMe(data.me)
        setBest(data.best)
      })
      .catch((e) => {
        if (seq !== feedSeq.current) return
        // 401 时 weapp.ts 已清掉本地会话，这里只需把界面切回未登录
        if (isWeappUnauthorized(e)) {
          setMe(null)
          setWeappUser(null)
        }
        else refreshMe()
      })

    const mouth = engineRef.current?.mouth()
    startEating()
    setBubble(pick(say.EATING))
    audio.munch()
    Taro.vibrateShort?.({ type: 'light' }).catch(() => {})
    if (mouth) {
      feedFxCount.current += 1
      if (feedFxCount.current % 10 === 0) engineRef.current?.mega(mouth.x, mouth.y)
      else engineRef.current?.burst(mouth.x, mouth.y, 1)
      spawnFx({ kind: 'nom', x: mouth.x + 40, y: mouth.y - 40, text: pick(say.NOM) })
    }
  }

  // --- 引擎回调 -------------------------------------------------------------------
  const onPet = (x: number, y: number) => {
    spawnFx({ kind: 'nom', x: x + (Math.random() - 0.5) * 60, y: y - 40, text: pick(say.PET_FX) })
    if (petCount.current++ % 5 === 0) setBubble(pick(say.PET_BUBBLE))
  }
  const onSteal = (taken: boolean) => {
    stealActive.current = taken
    engineRef.current?.setStolen(taken, lastDown.current.x, lastDown.current.y)
    showHand(true)
    setBubble(taken ? pick(say.STEAL_TAKEN) : pick(say.STEAL_GIVEN))
    if (taken) audio.pop()
    // 被抢时持续哀叫
    if (taken && !stealMeow.current.i) {
      stealMeow.current.t = setTimeout(audio.meowTwice, 180)
      stealMeow.current.i = setInterval(audio.meowTwice, 2600)
    } else if (!taken && stealMeow.current.i) {
      clearTimeout(stealMeow.current.t)
      clearInterval(stealMeow.current.i)
      stealMeow.current = { t: null, i: null }
    }
  }

  // --- 触摸处理 -------------------------------------------------------------------
  const overBasket = (x: number, y: number) => {
    const r = basketRect.current
    if (!r) return false
    return x > r.left - 18 && x < r.left + r.width + 18 && y > r.top - 36 && y < r.top + r.height + 18
  }

  const onTouchStart = (e: any) => {
    const t = e.touches[0]
    if (!t) return
    lastDown.current = { x: t.clientX, y: t.clientY }
    const m = meRef.current
    if (overBasket(t.clientX, t.clientY)) {
      // 未登录：点篮子直接触发微信登录，登录成功后喂一次
      if (!m) {
        startLogin(true)
        return
      }
      if (!canFeed(m)) {
        setBubble(
          m.freeLeft === 0
            ? '今天的免费红薯没了… 呼噜噜'
            : nextFreeIn(m)
              ? `下一份红薯还要等 ${formatCountdown(nextFreeIn(m))}…`
              : '篮子空了…',
        )
        addToast(
          m.freeLeft === 0
            ? '今天的免费红薯已经用完，明天再来吧。'
            : `下一份免费红薯将在 ${formatCountdown(nextFreeIn(m))} 后准备好。`,
        )
        return
      }
      // 开始从篮子拖红薯
      setBasketHot(false)
      dragRef.current = { active: true, near: false }
      setHolding(true)
      holdingRef.current = true
      engineRef.current?.setHolding(true)
      showHand(true, t.clientX, t.clientY)
      audio.pop()
      return
    }
    engineRef.current?.touch(t.clientX, t.clientY, 'down')
    if (stealActive.current) return
    if (engineRef.current?.hit(t.clientX, t.clientY)) {
      setBubble(pick(say.PET_BUBBLE))
    } else {
      setBubble(pick(['看这里，红薯在篮子里 🧺', '红薯在篮子里…']))
    }
    showHand(true, t.clientX, t.clientY)
  }

  const onTouchMove = (e: any) => {
    const t = e.touches[0]
    if (!t) return
    engineRef.current?.touch(t.clientX, t.clientY, 'move')
    if (stealActive.current) engineRef.current?.setStolen(true, t.clientX, t.clientY)
    showHand(true, t.clientX, t.clientY)
    if (!dragRef.current.active) {
      setBasketHot(overBasket(t.clientX, t.clientY))
      return
    }
    const mouth = engineRef.current?.mouth()
    const near = !!mouth && Math.hypot(t.clientX - mouth.x, t.clientY - mouth.y) < 2.3 * mouth.r
    if (near !== dragRef.current.near) {
      dragRef.current.near = near
      if (eatTimer.current) clearTimeout(eatTimer.current)
      setMood(near ? 'wide' : 'idle')
      if (near) setBubble(pick(say.WIDE))
    }
  }

  const onTouchEnd = (e: any) => {
    const t = e.changedTouches?.[0]
    engineRef.current?.touch(t?.clientX ?? lastDown.current.x, t?.clientY ?? lastDown.current.y, 'up')
    setBasketHot(false)
    if (!dragRef.current.active) {
      showHand(false)
      return
    }
    dragRef.current.active = false
    setHolding(false)
    holdingRef.current = false
    engineRef.current?.setHolding(false)
    showHand(false)
    const x = t?.clientX ?? 0
    const y = t?.clientY ?? 0
    const mouth = engineRef.current?.mouth()
    if (mouth && Math.hypot(x - mouth.x, y - mouth.y) < 1.35 * mouth.r) {
      feed()
    } else {
      if (moodRef.current !== 'eating') setMood('idle')
      const r = basketRect.current
      if (r) {
        spawnFx(
          { kind: 'potato', x: r.left + r.width / 2, y: r.top + 0.3 * r.height, sx: x, sy: y },
          560,
        )
      }
    }
  }

  // --- 服务器同步 ------------------------------------------------------------------
  /** 拉取微信端的红薯猫玩家（首次调用会创建绑定玩家）；未登录直接返回 null。 */
  const refreshMe = async (): Promise<Me | null> => {
    if (!getStoredWeappUser()) {
      setMe(null)
      setWeappUser(null)
      return null
    }
    try {
      const data = await spcatMe()
      clockSkew.current = data.now - Date.now()
      setRules(data.rules)
      setMe(data.me)
      setFeeds(data.feeds)
      setBest(data.best)
      setWeappUser(getStoredWeappUser())
      return data.me
    } catch (e) {
      // 401：weapp.ts 已清本地会话，界面切回未登录
      if (isWeappUnauthorized(e)) {
        setMe(null)
        setWeappUser(null)
      }
      return null
    }
  }

  const pollStats = async () => {
    try {
      const data = await endpoints.stats(statsSeq.current)
      if (statsSeq.current != null) handleEvents(data.events ?? [])
      statsSeq.current = data.seq
    } catch {}
  }

  const handleEvents = (events: Stats['events']) => {
    const counts = new Map<string, number>()
    let flights = 0
    for (const ev of events.filter((e) => !e.mine && e.name !== meRef.current?.name)) {
      if (ev.type === 'join') {
        addToast(`${ev.name} 来看看猫了`)
      } else {
        counts.set(ev.name, (counts.get(ev.name) ?? 0) + (ev.count ?? 1))
        for (let i = 0; i < Math.min(ev.count ?? 1, 2) && flights < 4; i++) {
          schedulePotatoFlight(320 * flights++)
        }
      }
    }
    counts.forEach((count, name) =>
      addToast(`${name} 投喂了 ${count} 个红薯`))
  }

  const schedulePotatoFlight = (delay: number) => {
    setTimeout(() => {
      const mouth = engineRef.current?.mouth()
      const r = stageRect.current
      if (!mouth || !r) return
      const fromLeft = 0.5 > Math.random()
      spawnFx(
        {
          kind: 'potato',
          x: mouth.x,
          y: mouth.y,
          sx: fromLeft ? r.left - 30 : r.left + r.width + 30,
          sy: r.top + r.height * (0.3 + 0.4 * Math.random()),
        },
        560,
      )
      setTimeout(() => {
        if (!dragRef.current.active) startEating(550)
        engineRef.current?.burst(mouth.x, mouth.y, 0.5)
      }, 520)
    }, delay)
  }

  /** 登录弹层里登录成功后的收尾：拉玩家数据并关弹层。 */
  const onAuthDone = async () => {
    statsSeq.current = null
    await refreshMe()
    setAuthError('')
    setSheet(null)
    setBubble(pick(say.LOGIN_OK))
  }

  /** 排行榜弹层里登录成功：只刷新登录态，不打断看榜；新用户资料没完善时顺手弹资料层。 */
  const onBoardLoggedIn = () => {
    statsSeq.current = null
    refreshMe()
    if (needsProfile(getStoredWeappUser())) setShowProfile(true)
  }

  /**
   * 触发微信登录（Taro.login 静默授权，无需用户确认）。
   * feedAfter：点篮子进来的，登录成功后直接喂一次；失败则弹登录说明层展示原因。
   */
  const startLogin = async (feedAfter: boolean) => {
    if (loginBusy.current) return
    loginBusy.current = true
    setLoggingIn(true)
    setBubble('正在用微信登录…')
    try {
      await ensureWeappLogin()
      const m = await refreshMe()
      if (!m) throw new Error('登录成功了，但没能拿到红薯，请稍后重试。')
      if (feedAfter) feed(m)
      else setBubble(pick(say.LOGIN_OK))
      return
    } catch (e) {
      setAuthError(errText(e))
      setSheet('auth')
      setBubble('登录没成功…再试一次吧')
    } finally {
      loginBusy.current = false
      setLoggingIn(false)
    }
  }

  /** 退出登录：/api/weapp/logout 作废 token 并清本地，页面回到未登录态。 */
  const onLogout = async () => {
    await weappLogout()
    setMe(null)
    setWeappUser(null)
    setFeeds(0)
    setBest(null)
    setSheet(null)
    setShowProfile(false)
    setBubble('下次再来喂我呀')
  }

  /**
   * 打开账户 / 排行榜。登录着但资料还没完善（没头像或还是默认昵称）时顺带弹出资料层；
   * 用户可以直接关掉跳过，不强制。
   */
  const openSheet = (next: 'account' | 'board') => {
    setSheet(next)
    if (needsProfile(weappUser)) setShowProfile(true)
  }

  /** 资料弹层保存成功：更新本地用户、重新拉榜，并让红薯猫玩家名跟上新昵称。 */
  const onProfileDone = (user: WeappUser) => {
    setWeappUser(user)
    setShowProfile(false)
    setBoardKey((k) => k + 1)
    refreshMe()
    addToast('资料已更新')
  }

  // --- 启动 ------------------------------------------------------------------------
  useEffect(() => {
    // 偏好
    try {
      const prefs = Taro.getStorageSync(PREFS_KEY) || {}
      if (prefs.theme === 'dark' || prefs.theme === 'light') setTheme(prefs.theme)
      if (BACKGROUNDS.some((b) => b.id === prefs.bg)) setBg(prefs.bg)
    } catch {}

    // 画布节点与布局
    const q = Taro.createSelectorQuery()
    q.select('#catgl').node()
    q.select('#stage').boundingClientRect()
    q.select('#catbox').boundingClientRect()
    q.select('#basket').boundingClientRect()
    q.exec((res) => {
      const glCanvas = res[0]?.node
      const stage = res[1]
      const catBox = res[2]
      stageRect.current = stage
      basketRect.current = res[3]
      if (!glCanvas || !stage || !catBox) return
      const dpr = Taro.getWindowInfo?.().pixelRatio ?? 2
      // 猫视图 = catBox 横向 170%(与网页版 canvas 布局一致)
      const catRect = {
        left: catBox.left - 0.35 * catBox.width,
        top: catBox.top,
        width: catBox.width * 1.7,
        height: catBox.height,
      }
      engineRef.current = createCatEngine({
        canvas: glCanvas,
        rect: stage,
        catRect,
        dpr,
        onPet,
        onSteal,
        onReady: () => setCatReady(true),
      })
      engineRef.current.setBubble(bubbleRef.current)
    })

    refreshMe().then(() => setReady(true))
    endpoints.visit()
    pollStats()

    const statsTimer = setInterval(pollStats, 4000)
    const tickTimer = setInterval(() => {
      setTick((n) => n + 1)
      const m = meRef.current
      if (m && now() >= m.dayResetAt) refreshMe()
    }, 1000)
    const idleTimer = setInterval(() => {
      if (moodRef.current === 'idle') setBubble(pick(say.IDLE))
    }, 4200)

    return () => {
      clearInterval(statsTimer)
      clearInterval(tickTimer)
      clearInterval(idleTimer)
      // 定时器不随页面卸载销毁：抢夺哀叫的 interval 漏清会在主页一直叫
      if (stealMeow.current.t) clearTimeout(stealMeow.current.t)
      if (stealMeow.current.i) clearInterval(stealMeow.current.i)
      stealMeow.current = { t: null, i: null }
      if (eatTimer.current) clearTimeout(eatTimer.current)
      engineRef.current?.destroy()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useDidShow(() => {
    pollStats()
    // 可能刚在刷猫挑战里登录过：本地有会话但页面还是未登录态时补拉一次
    if (!meRef.current && getStoredWeappUser()) {
      statsSeq.current = null
      refreshMe()
    }
  })

  // 退到后台 / 被其他页面盖住时把呼噜声归零，回来继续摸会重新起
  useDidHide(() => {
    audio.purr(0)
  })

  const savePrefs = (patch: Record<string, string>) => {
    try {
      const prefs = Taro.getStorageSync(PREFS_KEY) || {}
      Taro.setStorageSync(PREFS_KEY, { ...prefs, ...patch })
    } catch {}
  }

  // --- 渲染 ------------------------------------------------------------------------
  const free = me && canFeedFree(me)
  const wait = me ? nextFreeIn(me) : 0
  const basketStateText = !me
    ? ''
    : me.stock > 0
      ? `🍠 × ${me.stock}`
      : free
        ? '可以喂了'
        : me.freeLeft === 0
          ? '明天再来'
          : `还需 ${formatCountdown(wait)}`
  const showHint = !hintDismissed && me && canFeed(me) && !holding

  return (
    <View className={`app ${theme === 'dark' ? 'dark' : ''}`}>
      <View
        id='stage'
        className={`stage ${holding ? 'isHolding' : ''}`}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <View className='scene'>
          <View className='fabric' style={bgStyle(bg)} />
          {bg === 'room' && (
            <>
              <View className='window'><View className='curtain' /></View>
              <View className='sunbeams' />
            </>
          )}
          <View className='cushionEdge' />
        </View>

        {/* 画布铺满整个舞台:猫渲染在原 catBox 子视口里,
            手/红薯/气泡/飘字/彩带可在整屏自由移动,不会被画布边缘裁掉 */}
        <Canvas type='webgl' id='catgl' className='catCanvas' />

        <View className='catSpot'>
          <View className='catBox' id='catbox'>
            <Image
              className={`animeCatStill ${catReady ? 'hidden' : ''}`}
              src={asset('/cat/still.webp')}
              mode='aspectFit'
            />
          </View>
        </View>

        <View id='basket' className={`basket ${basketHot ? 'hot' : ''}`}>
          <Image className='basketImg' src={asset('/props/basket.webp')} mode='aspectFit' />
        </View>

        {ready && (
          <View
            className='basketInfo'
            onTouchStart={(e) => e.stopPropagation()}
          >
            {me ? (
              <>
                <View className={`basketState ${canFeed(me) ? 'ready' : ''}`}>
                  <Text>{basketStateText}</Text>
                </View>
                <View className='basketFree'>
                  <Text>今日免费 {me.freeLeft}/{rules?.freePerDay ?? 6}</Text>
                </View>
              </>
            ) : (
              <View className='buyBtn' onClick={() => startLogin(false)}>
                <Text>{loggingIn ? '正在登录…' : '微信登录后喂食'}</Text>
              </View>
            )}
          </View>
        )}

        {showHint && (
          <View className='hint'>
            <Text>从篮子里拿起红薯 🧺，拖到猫嘴边喂它</Text>
          </View>
        )}

        <View className='toasts'>
          {toasts.map((t) => (
            <View key={t.id} className='toast'><Text>{t.text}</Text></View>
          ))}
        </View>
      </View>

      <View className='bar'>
        <Text className='barHint'>摸摸猫咪 · 按住红薯可以抢走 · 从篮子拖红薯喂食</Text>
        <View className='tools'>
          <View
            className='iconBtn'
            onClick={() => {
              const next = theme === 'dark' ? 'light' : 'dark'
              setTheme(next)
              savePrefs({ theme: next })
            }}
          >
            <Text className='toolGlyph'>{theme === 'dark' ? '☀️' : '🌙'}</Text>
          </View>
          <View className='iconBtn' onClick={() => setSheet('bg')}>
            <Text className='toolGlyph'>🖼</Text>
          </View>
          {me && !me.guest ? (
            <View className='pillBtn' onClick={() => openSheet('account')}>
              <Text className='pillText'>{me.name}</Text>
            </View>
          ) : (
            ready && (
              <View className='pillBtn' onClick={() => setSheet('auth')}>
                <Text className='pillText'>微信登录</Text>
              </View>
            )
          )}
          <View className='pillBtn mini' onClick={() => openSheet('board')}>
            <Text className='pillText'>🏆 排行榜</Text>
          </View>
          <View
            className='iconBtn'
            onClick={() => setMuted(audio.setMuted(!muted))}
          >
            <Text className='toolGlyph'>{muted ? '🔇' : '🔊'}</Text>
          </View>
          <View className='pillBtn mini' onClick={() => setSheet('help')}>
            <Text className='pillText'>帮助</Text>
          </View>
        </View>
      </View>

      {sheet === 'auth' && (
        <WeappAuthSheet
          initialError={authError}
          onDone={onAuthDone}
          onClose={() => { setSheet(null); setAuthError('') }}
        />
      )}
      {sheet === 'account' && me && rules && (
        <AccountSheet
          nickname={weappUser?.nickname ?? me.name}
          avatarUrl={weappUser?.avatarUrl ?? ''}
          me={me}
          rules={rules}
          feeds={feeds}
          best={best}
          now={now()}
          onLogout={onLogout}
          onEditProfile={() => setShowProfile(true)}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'help' && <HelpSheet rules={rules} onClose={() => setSheet(null)} />}
      {sheet === 'bg' && (
        <BgSheet
          value={bg}
          onPick={(id) => {
            setBg(id)
            savePrefs({ bg: id })
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'board' && (
        <LeaderboardSheet
          key={boardKey}
          game='spcat'
          title='喂食排行榜'
          scoreLabel='红薯'
          scoreIcon={asset('/props/potato.webp')}
          emptyText='还没有人喂过猫，快来抢第一。'
          noRankText='还没有喂过猫，喂一次就能上榜。'
          onLoggedIn={onBoardLoggedIn}
          onEditProfile={() => setShowProfile(true)}
          onClose={() => setSheet(null)}
        />
      )}

      {showProfile && weappUser && (
        <ProfileSheet
          user={weappUser}
          onDone={onProfileDone}
          onClose={() => setShowProfile(false)}
        />
      )}
    </View>
  )
}
