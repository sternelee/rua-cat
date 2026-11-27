/**
 * Sweet Potato Cat 小程序主页面。
 * 逻辑移植自网页版 public/js/main.js:摸猫、偷红薯、从篮子拖红薯喂食、
 * 排行榜/事件轮询、背景与主题。
 *
 * 渲染架构:猫 + 所有需要浮在猫上方的元素(手/红薯/气泡/飘字/彩带/碎屑)
 * 全部由 cat/engine 在同一个 WebGL 上下文里绘制 —— webgl canvas 在部分
 * 环境(开发者工具/部分安卓)会置顶于所有 View,cover-view 也压不住,
 * 单 GL 上下文渲染从架构上消除层级问题。普通 View 只承载不与猫重叠的 UI。
 */
import { useEffect, useRef, useState } from 'react'
import { View, Text, Image, Canvas } from '@tarojs/components'
import Taro, { useDidShow } from '@tarojs/taro'
import { endpoints, Me, Rules, Stats } from '../../spcat/api'
import { asset } from '../../spcat/config'
import * as audio from '../../spcat/audio'
import * as say from '../../spcat/phrases'
import { pick, formatCountdown } from '../../spcat/phrases'
import { createCatEngine, CatEngine, HandPose } from '../../spcat/cat/engine'
import {
  AuthSheet, AccountSheet, HelpSheet, BgSheet, BoardSheet, BACKGROUNDS, bgStyle,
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
  const [stats, setStats] = useState<Stats | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [sheet, setSheet] = useState<SheetName>(null)
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const [bg, setBg] = useState('sakura')
  const [muted, setMuted] = useState(true)
  const [hintDismissed, setHintDismissed] = useState(false)
  const [holding, setHolding] = useState(false)
  const [basketHot, setBasketHot] = useState(false)
  const [myFeeds, setMyFeeds] = useState(0)
  const [, setTick] = useState(0)

  // --- 可变引用(引擎回调 / 定时器读取最新值) ----------------------------------
  const engineRef = useRef<CatEngine | null>(null)
  const meRef = useRef<Me | null>(null)
  const rulesRef = useRef<Rules | null>(null)
  const moodRef = useRef('idle')
  const bubbleRef = useRef<string>(say.IDLE[0])
  const clockSkew = useRef(0)
  const statsSeq = useRef<number | null>(null)
  const pendingCount = useRef(0)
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
  const feed = () => {
    const m = meRef.current
    if (!m || !canFeed(m)) return
    pendingCount.current += 1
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
    endpoints
      .feed()
      .then((data) => {
        pendingCount.current = Math.max(0, pendingCount.current - 1)
        setMyFeeds(data.feeds)
        if (data.me) setMe(data.me)
        setStats((s) => (s ? { ...s, totalFeeds: s.totalFeeds + 1 } : s))
      })
      .catch(() => {
        pendingCount.current = Math.max(0, pendingCount.current - 1)
        refreshMe()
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
      if (!m) {
        setBubble('log in to feed me? 🥺')
        setSheet('auth')
        return
      }
      if (!canFeed(m)) {
        setBubble(
          m.freeLeft === 0
            ? 'no more today… zzz'
            : nextFreeIn(m)
              ? `next potato in ${formatCountdown(nextFreeIn(m))}…`
              : 'the basket is empty…',
        )
        addToast(
          m.freeLeft === 0
            ? 'No free potatoes left today. Come back tomorrow.'
            : `The next free potato is ready in ${formatCountdown(nextFreeIn(m))}.`,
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
      setBubble(pick(['the basket! 🧺', 'potato is in the basket…']))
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
  const refreshMe = async () => {
    try {
      const data = await endpoints.me()
      clockSkew.current = data.now - Date.now()
      setRules(data.rules)
      setMe(data.me)
      return data.me
    } catch {
      return null
    }
  }

  const pollStats = async () => {
    try {
      const data = await endpoints.stats(statsSeq.current)
      setStats(data)
      if (statsSeq.current != null) handleEvents(data.events ?? [])
      statsSeq.current = data.seq
      if (data.me && pendingCount.current === 0) setMyFeeds(data.me.feeds)
    } catch {}
  }

  const handleEvents = (events: Stats['events']) => {
    const counts = new Map<string, number>()
    let flights = 0
    for (const ev of events.filter((e) => !e.mine)) {
      if (ev.type === 'join') {
        addToast(`${ev.name} came by to say hi`)
      } else {
        counts.set(ev.name, (counts.get(ev.name) ?? 0) + (ev.count ?? 1))
        for (let i = 0; i < Math.min(ev.count ?? 1, 2) && flights < 4; i++) {
          schedulePotatoFlight(320 * flights++)
        }
      }
    }
    counts.forEach((count, name) =>
      addToast(`${name} shared ${count} potato${count > 1 ? 'es' : ''}`))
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

  const onAuthDone = async () => {
    statsSeq.current = null
    await refreshMe()
    setSheet(null)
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
      engineRef.current?.destroy()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useDidShow(() => {
    pollStats()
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
        ? '🍠 ready!'
        : me.freeLeft === 0
          ? 'back tomorrow'
          : `next in ${formatCountdown(wait)}`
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
                  <Text>free {me.freeLeft}/{rules?.freePerDay ?? 6} today</Text>
                </View>
              </>
            ) : (
              <View className='buyBtn' onClick={() => setSheet('auth')}>
                <Text>Log in to feed</Text>
              </View>
            )}
          </View>
        )}

        {showHint && (
          <View className='hint'>
            <Text>grab a potato from the basket 🧺 and bring it to the cat's mouth</Text>
          </View>
        )}

        <View className='toasts'>
          {toasts.map((t) => (
            <View key={t.id} className='toast'><Text>{t.text}</Text></View>
          ))}
        </View>
      </View>

      <View className='bar'>
        <Text className='barHint'>stroke the cat to pet · hold its potato to take it · feed from the basket</Text>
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
            <View className='pillBtn' onClick={() => setSheet('account')}>
              <Text className='pillText'>{me.name}</Text>
            </View>
          ) : (
            ready && (
              <View className='pillBtn' onClick={() => setSheet('auth')}>
                <Text className='pillText'>Log in</Text>
              </View>
            )
          )}
          <View className='pillBtn mini' onClick={() => setSheet('board')}>
            <Text className='pillText'>🏆 Top</Text>
          </View>
          <View
            className='iconBtn'
            onClick={() => setMuted(audio.setMuted(!muted))}
          >
            <Text className='toolGlyph'>{muted ? '🔇' : '🔊'}</Text>
          </View>
          <View className='pillBtn mini' onClick={() => setSheet('help')}>
            <Text className='pillText'>? Help</Text>
          </View>
        </View>
      </View>

      {sheet === 'auth' && <AuthSheet onDone={onAuthDone} onClose={() => setSheet(null)} />}
      {sheet === 'account' && me && rules && (
        <AccountSheet me={me} rules={rules} now={now()} onLogout={() => {
          setMe(null)
          setMyFeeds(0)
          refreshMe()
          setSheet(null)
        }} onClose={() => setSheet(null)} />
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
        <BoardSheet stats={stats} me={me} myFeeds={myFeeds + pendingCount.current} onClose={() => setSheet(null)} />
      )}
    </View>
  )
}
