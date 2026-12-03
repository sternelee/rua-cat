/**
 * 喵喵小屋主循环：状态 / 行为状态机 / 触摸 / 相机轨道 / raycast / 语音意图。
 *
 * 从网页版第 6~11 节整体搬过来，替换掉的只有「平台相关」的部分：
 * - requestAnimationFrame -> canvas.requestAnimationFrame（页面里没有全局 rAF）
 * - performance.now() / THREE.Clock -> Date.now()（小程序没有 performance）
 * - 直接改 DOM（HUD / 气泡 / toast / 爱心）-> 回调给页面，由 React 渲染
 * - window.addEventListener('resize') -> 页面调 resize()
 * - wheel 缩放 -> 双指捏合
 * - SpeechRecognition -> 删除（小程序不支持），只留文字 / 快捷短语意图
 *
 * 生命周期三件套（页面必须在 useDidHide / useDidShow / useUnload 里调）：
 *   pause()  停 rAF + 音频静音挂起
 *   resume() 重新 rAF + 音频恢复
 *   dispose() 彻底收尾：停 rAF、清定时器、拆猫和房间、释放贴图、销毁渲染器与平台
 * 只要 dispose 跑过，后续任何回调都不会再创建定时器或音源。
 */
import * as THREE from 'three-platformize'
import { CatAudioEngine } from './audio'
import { COAT_NAMES, RealisticCatController } from './cat'
import { buildRoom, InteractType, RoomBuild } from './room'
import { RoomSetup } from './setup'
import { createHud, defaultUi, HudInputRect, RoomHud, RoomUiState } from './hud'
import { Coat, disposeTextures } from './textures'

export type MoodKey = 'hungry' | 'thirsty' | 'sleepy' | 'happy' | 'playful' | 'grumpy'

export type Behavior =
  | 'idle'
  | 'walk'
  | 'eat'
  | 'drink'
  | 'playBall'
  | 'chaseLaser'
  | 'bellyRoll'
  | 'lickScreen'
  | 'wagTail'
  | 'meowGreet'
  | 'nap'

/** 页面 HUD 需要的一切（0.4s 推一次，别每次 setState） */
export interface RoomStats {
  hunger: number
  thirst: number
  energy: number
  mood: number
  moodKey: MoodKey
  moodLabel: string
  status: string
  name: string
  coat: Coat
}

export interface BubblePayload {
  emoji: string
  text: string
}

/** 相对画布左上角的触摸点（小程序 canvas 的 e.touches[i].x / y 就是这个坐标系） */
export interface TouchPoint {
  x: number
  y: number
}

export type RoomAction = 'feed' | 'water' | 'ball' | 'laser' | 'belly' | 'nap' | 'wag'

export interface RoomCallbacks {
  onStats?: (stats: RoomStats) => void
  /** null 表示气泡该收起来了 */
  onBubble?: (bubble: BubblePayload | null) => void
  /** 气泡锚点（画布坐标，已节流到 100ms 一次） */
  onAnchor?: (x: number, y: number) => void
  onToast?: (text: string) => void
  onLaser?: (active: boolean) => void
  /** 抚摸时的爱心特效（画布坐标） */
  onHearts?: (x: number, y: number) => void
  /** 舔屏特效（每次舔一下触发一次） */
  onLick?: () => void
}

export interface RoomGame {
  start: () => void
  resize: (width: number, height: number) => void
  touchStart: (points: TouchPoint[]) => void
  touchMove: (points: TouchPoint[]) => void
  touchEnd: (points: TouchPoint[]) => void
  /** 底部按钮 / 点击道具都走这里 */
  action: (action: RoomAction) => void
  /** 语音（文字）互动 */
  speak: (text: string) => void
  setCoat: (coat: Coat) => void
  resetCamera: () => void
  /** 返回切换后的静音状态 */
  toggleMute: () => boolean
  pause: () => void
  resume: () => void
  dispose: () => void
  /** 页面推 HUD 状态（只在状态变化时调，不要每帧调） */
  setUi: (ui: RoomUiState) => void
  /** 触摸点是否落在 HUD 上：返回 UI id，否则 null */
  hitTest: (x: number, y: number) => string | null
  /** 输入框位置（CSS px），页面用来摆透明的原生 Input */
  getInputRect: () => HudInputRect
}

interface GameState {
  hunger: number
  thirst: number
  energy: number
  mood: number
  behavior: Behavior
  pendingBehavior: Behavior
  pendingDuration: number
  targetPos: THREE.Vector3
  behaviorTimer: number
  laserActive: boolean
  laserPos: THREE.Vector3
  isPetting: boolean
  petHeat: number
  blinkTimer: number
  isBlinking: boolean
  earTwitchTimer: number
  tongueOut: number
  screenZoomBoost: number
  lastLickSound: number
  nextAutoActionTimer: number
  status: string
  coat: Coat
}

interface CamState {
  theta: number
  phi: number
  radius: number
  target: THREE.Vector3
  dragging: boolean
  lastX: number
  lastY: number
}

/** 气泡跟随猫头：位置刷新节流，避免每帧 setState */
const ANCHOR_INTERVAL = 100
/** HUD 刷新间隔 */
const HUD_INTERVAL = 0.4

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
const lerp = (a: number, b: number, t: number) => a + (b - a) * Math.min(1, t)

export function createRoomGame(setup: RoomSetup, callbacks: RoomCallbacks): RoomGame {
  const { scene, camera, renderer, canvas } = setup
  const audio = new CatAudioEngine()
  // 所有 HUD 都画在画布内（见 hud.ts 头部注释），这里先建好，页面通过 setUi 推状态
  const hud: RoomHud = createHud(setup, defaultUi())

  // --- 场景内容 ------------------------------------------------------------------
  const room: RoomBuild = buildRoom(scene)
  const cat = new RealisticCatController('orange')
  scene.add(cat.root)

  const state: GameState = {
    hunger: 78,
    thirst: 82,
    energy: 85,
    mood: 80,
    behavior: 'idle',
    pendingBehavior: 'idle',
    pendingDuration: 0,
    targetPos: new THREE.Vector3(0, 0, 0.4),
    behaviorTimer: 0,
    laserActive: false,
    laserPos: new THREE.Vector3(0, 0.032, 0.8),
    isPetting: false,
    petHeat: 0,
    blinkTimer: 2.5,
    isBlinking: false,
    earTwitchTimer: 3,
    tongueOut: 0,
    screenZoomBoost: 0,
    lastLickSound: 0,
    nextAutoActionTimer: 4.5,
    status: '正在房间里悠闲散步',
    coat: 'orange',
  }

  const camState: CamState = {
    theta: 0.28,
    phi: 1.12,
    radius: 4.8,
    target: new THREE.Vector3(0, 0.52, 0),
    dragging: false,
    lastX: 0,
    lastY: 0,
  }

  const raycaster = new THREE.Raycaster()
  const pointer = new THREE.Vector2()

  // 视口尺寸（触摸坐标就是相对它的，横竖屏切换要跟着变）
  let viewWidth = setup.width
  let viewHeight = setup.height

  // --- 运行状态 ------------------------------------------------------------------
  let started = false
  let paused = false
  let disposed = false
  let rafId: number | null = null
  let lastTickMs = 0
  let clock = 0 // 累计时间（秒）
  let hudAccumulator = 0
  let anchorAt = 0
  let lastPetFx = 0
  let pinch: { dist: number; radius: number } | null = null
  let bubbleTimer: ReturnType<typeof setTimeout> | null = null

  // --- 对外回调（节流用） --------------------------------------------------------
  const emitStats = () => {
    if (disposed || !callbacks.onStats) return
    const mood = getMoodLabel()
    callbacks.onStats({
      hunger: clamp(Math.round(state.hunger), 0, 100),
      thirst: clamp(Math.round(state.thirst), 0, 100),
      energy: clamp(Math.round(state.energy), 0, 100),
      mood: clamp(Math.round(state.mood), 0, 100),
      moodKey: mood.key,
      moodLabel: mood.label,
      status: state.status,
      name: COAT_NAMES[state.coat],
      coat: state.coat,
    })
  }

  const setStatus = (text: string) => {
    state.status = text
  }

  const showBubble = (emoji: string, text: string, duration = 2600) => {
    if (disposed) return
    callbacks.onBubble?.({ emoji, text })
    if (bubbleTimer) clearTimeout(bubbleTimer)
    bubbleTimer = setTimeout(() => {
      bubbleTimer = null
      if (!disposed) callbacks.onBubble?.(null)
    }, duration)
  }

  const showToast = (text: string) => {
    if (disposed) return
    callbacks.onToast?.(text)
  }

  function getMoodLabel(): { key: MoodKey; label: string } {
    if (state.hunger < 30) return { key: 'hungry', label: '饿肚子了' }
    if (state.thirst < 30) return { key: 'thirsty', label: '口渴想喝水' }
    if (state.energy < 25) return { key: 'sleepy', label: '困倦想睡' }
    if (state.mood >= 72) return { key: 'happy', label: '开心黏人' }
    if (state.mood >= 45) return { key: 'playful', label: '悠闲活泼' }
    return { key: 'grumpy', label: '有点小脾气' }
  }

  // --- 相机 ----------------------------------------------------------------------
  const updateCameraPosition = () => {
    const radius = camState.radius - state.screenZoomBoost
    const sinPhi = Math.sin(camState.phi)
    camera.position.x = camState.target.x + radius * sinPhi * Math.sin(camState.theta)
    camera.position.y = Math.max(0.42, camState.target.y + radius * Math.cos(camState.phi))
    camera.position.z = camState.target.z + radius * sinPhi * Math.cos(camState.theta)
    camera.lookAt(camState.target)
  }
  updateCameraPosition()

  // --- 行为触发 ------------------------------------------------------------------
  const startWalkTo = (pos: THREE.Vector3, nextBehavior: Behavior, duration = 4) => {
    state.targetPos.copy(pos)
    state.behavior = 'walk'
    state.pendingBehavior = nextBehavior
    state.pendingDuration = duration
  }

  const stopLaser = () => {
    if (!state.laserActive) return
    state.laserActive = false
    room.setLaserVisible(false)
    callbacks.onLaser?.(false)
  }

  const triggerFeed = () => {
    stopLaser()
    const fill = room.foodBowl.userData.fillMesh as THREE.Object3D
    fill.visible = true
    fill.scale.y = 0.38
    audio.playMeow('happy')
    showBubble('🍖', '开饭啦！喵~')
    setStatus('正小跑去食盆吃猫粮')
    startWalkTo(new THREE.Vector3(-2.45, 0, 0.85), 'eat', 4.2)
    emitStats()
  }

  const triggerWater = () => {
    stopLaser()
    const fill = room.waterBowl.userData.fillMesh as THREE.Object3D
    fill.visible = true
    audio.playMeow('trill')
    showBubble('💧', '去喝点水~')
    setStatus('正走向水盆喝水')
    startWalkTo(new THREE.Vector3(-1.75, 0, 0.85), 'drink', 3.8)
    emitStats()
  }

  const triggerPlayBall = () => {
    stopLaser()
    const vel = room.yarnBall.userData.vel as THREE.Vector3
    vel.set((Math.random() - 0.5) * 3.2, 0, (Math.random() - 0.5) * 3.2)
    audio.playBell()
    audio.playMeow('happy')
    showBubble('🧶', '冲呀！抓毛线球！')
    setStatus('正在追逐毛线球')
    state.behavior = 'playBall'
    state.behaviorTimer = 6
    emitStats()
  }

  const triggerBellyRoll = () => {
    stopLaser()
    audio.playMeow('trill')
    showBubble('🙃', '露肚皮求摸摸~')
    setStatus('在软垫上翻滚求抚摸（用手指轻抚肚皮！）')
    startWalkTo(new THREE.Vector3(0, 0, 0.3), 'bellyRoll', 8)
    emitStats()
  }

  const triggerLickScreen = () => {
    stopLaser()
    audio.playMeow('happy')
    showBubble('💕', '跑过来亲亲主人！')
    setStatus('正飞奔到屏幕前舔你！')
    const frontPos = new THREE.Vector3(camera.position.x * 0.55, 0, camera.position.z * 0.55)
    frontPos.x = clamp(frontPos.x, -2.5, 2.5)
    frontPos.z = clamp(frontPos.z, 0.8, 2.6)
    startWalkTo(frontPos, 'lickScreen', 4)
    emitStats()
  }

  const triggerWagTail = () => {
    audio.playMeow('trill')
    showBubble('✨', '摇摇尾巴回应你~')
    setStatus('正开心地摇着尾巴')
    state.behavior = 'wagTail'
    state.behaviorTimer = 3.5
    state.mood = Math.min(100, state.mood + 6)
    emitStats()
  }

  const triggerNap = () => {
    stopLaser()
    audio.playMeow('sleepy')
    showBubble('😴', '去窝里眯一会儿...')
    setStatus('正走向猫窝准备小憩')
    startWalkTo(new THREE.Vector3(-2.4, 0, -1.5), 'nap', 8)
    emitStats()
  }

  const toggleLaser = () => {
    state.laserActive = !state.laserActive
    room.setLaserVisible(state.laserActive)
    callbacks.onLaser?.(state.laserActive)
    if (state.laserActive) {
      audio.playMeow('happy')
      showBubble('👀', '小红点！别跑！')
      showToast('激光笔已开启：在地面上滑动手指逗猫玩吧！')
      state.behavior = 'chaseLaser'
      setStatus('正紧盯激光点飞奔追逐！')
    } else {
      state.behavior = 'idle'
      setStatus('激光笔已收起')
    }
    emitStats()
  }

  // --- 语音（文字）意图 ----------------------------------------------------------
  const handleOwnerSpeech = (rawText: string) => {
    const text = (rawText || '').trim()
    if (!text || disposed) return
    audio.init()
    const mood = getMoodLabel()

    if (/饿|吃|饭|粮|鱼干|肉/.test(text)) {
      if (state.hunger > 92) {
        audio.playMeow('trill')
        showBubble('😋', '肚皮圆滚滚啦，摇尾巴谢谢主人~')
        triggerWagTail()
      } else triggerFeed()
      return
    }
    if (/水|渴|喝/.test(text)) {
      triggerWater()
      return
    }
    if (/球|玩|抓|逗|跑/.test(text)) {
      if (state.energy < 20) {
        audio.playMeow('sleepy')
        showBubble('🥱', '太累啦，想先歇一会~')
        triggerNap()
      } else triggerPlayBall()
      return
    }
    if (/睡|困|觉|歇|晚安/.test(text)) {
      triggerNap()
      return
    }
    if (/肚皮|打滚|翻|摸|抱/.test(text)) {
      if (mood.key === 'grumpy' && Math.random() < 0.5) {
        audio.playMeow('grumpy')
        showBubble('😾', '哼，先夸夸我才给摸肚皮~')
        state.behavior = 'wagTail'
        state.behaviorTimer = 2
      } else triggerBellyRoll()
      return
    }
    if (/舔|亲|屏幕|贴贴|mua/i.test(text)) {
      if (state.mood < 35) {
        audio.playMeow('grumpy')
        showBubble('😿', '心情不太好，摇摇尾巴算啦...')
        triggerWagTail()
      } else triggerLickScreen()
      return
    }
    if (/尾|摇/.test(text)) {
      triggerWagTail()
      return
    }

    // 没命中具体意图：按当前心情随机回应
    state.mood = Math.min(100, state.mood + 8)

    if (mood.key === 'hungry') {
      audio.playMeow('hungry')
      showBubble('😿', '喵呜~（其实我有点饿了...）')
      setStatus('正可怜巴巴地看着你叫')
      state.behavior = 'meowGreet'
      state.behaviorTimer = 2.5
    } else if (mood.key === 'sleepy') {
      audio.playMeow('sleepy')
      showBubble('😪', '喵~（懒洋洋地摇了摇尾巴）')
      triggerWagTail()
    } else if (mood.key === 'happy') {
      const r = Math.random()
      if (r < 0.38) triggerLickScreen()
      else if (r < 0.72) triggerBellyRoll()
      else {
        audio.playMeow('happy')
        audio.startPurr(1400)
        showBubble('😻', '喵呜！最喜欢主人啦！')
        triggerWagTail()
      }
    } else {
      const r = Math.random()
      if (r < 0.4) {
        audio.playMeow('happy')
        showBubble('😺', '喵~ 在呢在呢！')
        triggerWagTail()
      } else if (r < 0.72) triggerBellyRoll()
      else triggerLickScreen()
    }
    emitStats()
  }

  const action = (name: RoomAction) => {
    if (disposed) return
    audio.init()
    switch (name) {
      case 'feed':
        triggerFeed()
        break
      case 'water':
        triggerWater()
        break
      case 'ball':
        triggerPlayBall()
        break
      case 'laser':
        toggleLaser()
        break
      case 'belly':
        triggerBellyRoll()
        break
      case 'nap':
        triggerNap()
        break
      case 'wag':
        triggerWagTail()
        break
    }
  }

  // --- raycast -------------------------------------------------------------------
  const setPointer = (x: number, y: number) => {
    pointer.x = (x / viewWidth) * 2 - 1
    pointer.y = -(y / viewHeight) * 2 + 1
    raycaster.setFromCamera(pointer, camera)
  }

  const hitCat = () => raycaster.intersectObjects(cat.catMeshes, false)

  /** 命中可交互道具就返回它的 interactType，顺便处理点击效果 */
  const pickInteractable = (): InteractType | null => {
    const hits = raycaster.intersectObjects(room.interactables, true)
    if (hits.length === 0) return null
    let obj: THREE.Object3D | null = hits[0].object
    while (obj && !obj.userData.interactType) obj = obj.parent
    return (obj?.userData.interactType as InteractType) ?? null
  }

  const pinchDistance = (points: TouchPoint[]) => {
    const [a, b] = points
    return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
  }

  // --- 触摸 ----------------------------------------------------------------------
  const touchStart = (points: TouchPoint[]) => {
    if (disposed) return
    audio.init()

    if (points.length >= 2) {
      // 双指：进入捏合缩放，同时取消抚摸与拖拽
      camState.dragging = false
      state.isPetting = false
      pinch = { dist: pinchDistance(points), radius: camState.radius }
      return
    }

    const p = points[0]
    if (!p) return
    setPointer(p.x, p.y)

    // 点在猫身上 = 开始抚摸（不拖相机）
    if (hitCat().length > 0) {
      state.isPetting = true
      camState.dragging = false
      audio.startPurr(1200)
      return
    }

    // 点在道具上 = 等价于点对应按钮
    const interact = pickInteractable()
    if (interact === 'food') triggerFeed()
    else if (interact === 'water') triggerWater()
    else if (interact === 'ball') triggerPlayBall()
    else if (interact === 'bed') triggerNap()
    if (interact) return

    camState.dragging = true
    camState.lastX = p.x
    camState.lastY = p.y
  }

  const touchMove = (points: TouchPoint[]) => {
    if (disposed) return

    if (points.length >= 2) {
      if (!pinch) {
        pinch = { dist: pinchDistance(points), radius: camState.radius }
        return
      }
      const dist = pinchDistance(points)
      camState.radius = clamp((pinch.radius * pinch.dist) / dist, 2.3, 8.2)
      return
    }

    const p = points[0]
    if (!p) return
    setPointer(p.x, p.y)

    // 激光笔：手指在地面移动 -> 红点跟着走
    if (state.laserActive) {
      const floorHit = raycaster.intersectObject(room.floor)
      if (floorHit.length > 0) {
        const point = floorHit[0].point
        state.laserPos.set(clamp(point.x, -4.5, 4.5), 0.032, clamp(point.z, -4, 4.2))
        room.laserDot.position.copy(state.laserPos)
        room.laserGlow.position.set(state.laserPos.x, 0.16, state.laserPos.z)
        if (state.behavior !== 'chaseLaser') {
          state.behavior = 'chaseLaser'
          setStatus('正紧盯激光点飞奔追逐！')
        }
      }
    }

    // 抚摸：手指在猫身上来回滑动
    const catHits = hitCat()
    if (catHits.length > 0 && (state.isPetting || state.behavior === 'bellyRoll')) {
      const part = catHits[0].object.userData.catPart as string
      const nowMs = Date.now()
      state.petHeat = Math.min(1, state.petHeat + 0.18)
      state.mood = Math.min(100, state.mood + 0.25)

      if (nowMs - lastPetFx > 260) {
        lastPetFx = nowMs
        // 爱心从手指位置飘出（原版按 clientX/clientY 换算成百分比）
        callbacks.onHearts?.(p.x, p.y)
        if (Math.random() < 0.35) audio.startPurr(1100)
        if (part === 'belly' && state.behavior === 'bellyRoll') showBubble('🥰', '呼噜呼噜~ 摸肚皮好舒服！', 1600)
        else if (part === 'head') showBubble('😽', '蹭蹭主人的手~', 1500)
      }
      return
    }

    if (camState.dragging) {
      const dx = p.x - camState.lastX
      const dy = p.y - camState.lastY
      camState.lastX = p.x
      camState.lastY = p.y
      camState.theta -= dx * 0.007
      camState.phi = clamp(camState.phi - dy * 0.006, 0.42, 1.42)
    }
  }

  const touchEnd = (points: TouchPoint[]) => {
    if (disposed) return
    if (points.length >= 2) return
    if (points.length === 1) {
      // 从双指变单指：以剩下的手指为新起点继续拖相机
      pinch = null
      state.isPetting = false
      camState.dragging = true
      camState.lastX = points[0].x
      camState.lastY = points[0].y
      return
    }
    pinch = null
    camState.dragging = false
    state.isPetting = false
  }

  // --- 每帧 ----------------------------------------------------------------------
  const frame = () => {
    const nowMs = Date.now()
    // 第一帧 / 从后台回来时没有上一帧时间，给一个 60fps 的默认值，避免 dt 爆掉
    const dt = lastTickMs ? Math.min((nowMs - lastTickMs) / 1000, 0.05) : 0.016
    lastTickMs = nowMs
    const t = (clock += dt)

    room.update(dt, t)

    // 四维状态衰减
    state.hunger = Math.max(0, state.hunger - dt * 0.22)
    state.thirst = Math.max(0, state.thirst - dt * 0.25)
    state.energy = Math.max(0, state.energy - dt * (state.behavior === 'nap' ? -4.5 : 0.14))
    state.petHeat = Math.max(0, state.petHeat - dt * 0.45)
    if (state.hunger < 25 || state.thirst < 25) state.mood = Math.max(0, state.mood - dt * 0.35)

    hudAccumulator += dt
    if (hudAccumulator > HUD_INTERVAL) {
      hudAccumulator = 0
      emitStats()
    }

    let isMoving = false
    let moveSpeed = 1.65
    let targetBodyRotZ = 0
    let targetBodyY = 0.43
    let targetHeadPitch = 0
    let targetHeadRoll = 0
    let targetHeadYaw = 0
    let tailWagSpeed = 2.2
    let tailWagAmp = 0.28
    let tailLift = 0.35
    let desiredZoom = 0
    let pupilSlitX = 0.24 // 默认竖瞳

    /** 朝目标点走一步（转向 + 位移） */
    const walkToward = (tx: number, tz: number, speed: number, turnRate: number) => {
      const dx = tx - cat.root.position.x
      const dz = tz - cat.root.position.z
      const dist = Math.hypot(dx, dz)
      if (dist <= 0.0001) return
      const angle = Math.atan2(dx, dz)
      let diff = angle - cat.root.rotation.y
      while (diff > Math.PI) diff -= Math.PI * 2
      while (diff < -Math.PI) diff += Math.PI * 2
      cat.root.rotation.y += diff * Math.min(1, dt * turnRate)
      cat.root.position.x += (dx / dist) * speed * dt
      cat.root.position.z += (dz / dist) * speed * dt
    }

    if (state.behavior === 'walk') {
      const dist = Math.hypot(state.targetPos.x - cat.root.position.x, state.targetPos.z - cat.root.position.z)
      if (dist > 0.14) {
        isMoving = true
        walkToward(state.targetPos.x, state.targetPos.z, moveSpeed, 7)
      } else {
        state.behavior = state.pendingBehavior || 'idle'
        state.behaviorTimer = state.pendingDuration || 4
        if (state.behavior === 'eat') setStatus('正在津津有味地吃猫粮')
        if (state.behavior === 'drink') setStatus('正在咕咚咕咚喝水')
        if (state.behavior === 'nap') setStatus('正蜷缩在窝里打盹')
        if (state.behavior === 'bellyRoll') setStatus('翻滚露肚皮中，快用手指抚摸吧！')
        if (state.behavior === 'lickScreen') {
          setStatus('凑到屏幕前亲亲舔你！')
          audio.playLick()
          callbacks.onLick?.()
        }
      }
    } else if (state.behavior === 'chaseLaser') {
      const dx = state.laserPos.x - cat.root.position.x
      const dz = state.laserPos.z - cat.root.position.z
      const dist = Math.hypot(dx, dz)
      pupilSlitX = 0.88 // 追逐时瞳孔放大
      tailWagSpeed = 5.5
      tailWagAmp = 0.45
      if (dist > 0.35) {
        isMoving = true
        moveSpeed = 2.6
        walkToward(state.laserPos.x, state.laserPos.z, moveSpeed, 10)
        state.mood = Math.min(100, state.mood + dt * 2.5)
      } else {
        targetBodyY = 0.34
        targetHeadPitch = 0.35
      }
      if (!state.laserActive) state.behavior = 'idle'
    } else if (state.behavior === 'playBall') {
      state.behaviorTimer -= dt
      const dx = room.yarnBall.position.x - cat.root.position.x
      const dz = room.yarnBall.position.z - cat.root.position.z
      const dist = Math.hypot(dx, dz)
      pupilSlitX = 0.85
      if (dist > 0.45) {
        isMoving = true
        moveSpeed = 2.3
        walkToward(room.yarnBall.position.x, room.yarnBall.position.z, moveSpeed, 8)
      } else {
        const vel = room.yarnBall.userData.vel as THREE.Vector3
        vel.set((Math.random() - 0.5) * 3.8, 0, (Math.random() - 0.5) * 3.8)
        audio.playBell()
        state.mood = Math.min(100, state.mood + 3)
      }
      if (state.behaviorTimer <= 0) {
        state.behavior = 'idle'
        setStatus('玩累了，在房间里散步')
      }
    } else if (state.behavior === 'eat') {
      state.behaviorTimer -= dt
      targetBodyY = 0.36
      targetHeadPitch = 0.55 + Math.sin(t * 10) * 0.14
      state.hunger = Math.min(100, state.hunger + dt * 12)
      state.mood = Math.min(100, state.mood + dt * 3)
      if (Math.random() < dt * 2.5) audio.playCrunch()
      if (state.behaviorTimer <= 0) {
        state.behavior = 'idle'
        showBubble('😋', '吃饱啦，满足！')
        setStatus('吃饱喝足，心情美美哒')
      }
    } else if (state.behavior === 'drink') {
      state.behaviorTimer -= dt
      targetBodyY = 0.37
      targetHeadPitch = 0.52 + Math.sin(t * 9) * 0.12
      state.tongueOut = 0.5 + Math.sin(t * 14) * 0.5
      state.thirst = Math.min(100, state.thirst + dt * 14)
      state.mood = Math.min(100, state.mood + dt * 2.5)
      if (Math.random() < dt * 2.2) audio.playLick()
      if (state.behaviorTimer <= 0) {
        state.tongueOut = 0
        state.behavior = 'idle'
        showBubble('💧', '水真甜~')
        setStatus('喝完水在客厅溜达')
      }
    } else if (state.behavior === 'bellyRoll') {
      state.behaviorTimer -= dt
      targetBodyRotZ = Math.PI * 0.92
      targetBodyY = 0.25
      targetHeadPitch = -0.25
      targetHeadRoll = Math.sin(t * 3.2) * 0.18 + (state.petHeat > 0.1 ? Math.sin(t * 9) * 0.15 : 0)
      pupilSlitX = 0.78
      tailWagSpeed = 3.5
      tailWagAmp = 0.4
      if (state.behaviorTimer <= 0 && !state.isPetting) {
        state.behavior = 'idle'
        setStatus('翻身起来啦')
      }
    } else if (state.behavior === 'lickScreen') {
      state.behaviorTimer -= dt
      const angToCam = Math.atan2(camera.position.x - cat.root.position.x, camera.position.z - cat.root.position.z)
      let diff = angToCam - cat.root.rotation.y
      while (diff > Math.PI) diff -= Math.PI * 2
      while (diff < -Math.PI) diff += Math.PI * 2
      cat.root.rotation.y += diff * Math.min(1, dt * 8)
      desiredZoom = 1.95
      pupilSlitX = 0.92
      targetHeadPitch = -0.22 + Math.sin(t * 12) * 0.12
      state.tongueOut = 0.55 + Math.sin(t * 12) * 0.45
      tailWagSpeed = 4.5
      if (t - state.lastLickSound > 0.95) {
        state.lastLickSound = t
        audio.playLick()
      }
      if (state.behaviorTimer <= 0) {
        state.tongueOut = 0
        state.behavior = 'idle'
        setStatus('舔完屏幕开心摇尾巴~')
      }
    } else if (state.behavior === 'wagTail' || state.behavior === 'meowGreet') {
      state.behaviorTimer -= dt
      const angToCam = Math.atan2(camera.position.x - cat.root.position.x, camera.position.z - cat.root.position.z)
      let diff = angToCam - cat.root.rotation.y
      while (diff > Math.PI) diff -= Math.PI * 2
      while (diff < -Math.PI) diff += Math.PI * 2
      cat.root.rotation.y += diff * Math.min(1, dt * 6)
      tailWagSpeed = 5.2
      tailWagAmp = 0.55
      tailLift = 0.55
      targetHeadRoll = Math.sin(t * 3) * 0.12
      if (state.behaviorTimer <= 0) {
        state.behavior = 'idle'
        setStatus('正在房间里悠闲散步')
      }
    } else if (state.behavior === 'nap') {
      state.behaviorTimer -= dt
      targetBodyY = 0.24
      targetHeadPitch = 0.28
      targetHeadYaw = 0.35
      tailWagSpeed = 0.8
      tailWagAmp = 0.08
      if (state.behaviorTimer <= 0) {
        state.behavior = 'idle'
        showBubble('😺', '睡醒啦，精力满满！')
        setStatus('睡醒伸了个懒腰')
      }
    } else {
      // idle：过一会儿自己找点事做
      state.nextAutoActionTimer -= dt
      if (state.nextAutoActionTimer <= 0) {
        state.nextAutoActionTimer = 5 + Math.random() * 6
        if (state.hunger < 28) triggerFeed()
        else if (state.thirst < 28) triggerWater()
        else
          startWalkTo(
            new THREE.Vector3((Math.random() - 0.5) * 3.6, 0, -0.8 + Math.random() * 2.6),
            'idle',
            3,
          )
      }
    }

    // 身体姿态
    cat.bodyPivot.rotation.z = lerp(cat.bodyPivot.rotation.z, targetBodyRotZ, dt * 6)
    const walkBob = isMoving ? Math.abs(Math.sin(t * 11)) * 0.032 : Math.sin(t * 2.2) * 0.006
    cat.bodyPivot.position.y = lerp(cat.bodyPivot.position.y, targetBodyY + walkBob, dt * 8)

    state.screenZoomBoost = lerp(state.screenZoomBoost, desiredZoom, dt * 4.5)
    updateCameraPosition()

    // 头部 / 舌头 / 腿 / 尾巴 / 眼睛 / 耳朵
    if (state.petHeat > 0.1 && state.behavior !== 'bellyRoll') {
      targetHeadRoll = Math.sin(t * 5) * 0.15
      targetHeadPitch = -0.15
    }
    cat.headGroup.rotation.x = lerp(cat.headGroup.rotation.x, targetHeadPitch, dt * 8)
    cat.headGroup.rotation.z = lerp(cat.headGroup.rotation.z, targetHeadRoll, dt * 8)
    cat.headGroup.rotation.y = lerp(cat.headGroup.rotation.y, targetHeadYaw, dt * 6)

    if (state.tongueOut > 0.05) {
      cat.tongue.visible = true
      cat.tongue.position.z = 0.17 + state.tongueOut * 0.06
      cat.tongue.rotation.x = 0.25 + state.tongueOut * 0.35
    } else {
      cat.tongue.visible = false
    }

    const legs = cat.legs
    if (isMoving) {
      const spd = moveSpeed * 6.2
      legs.FL.rotation.x = Math.sin(t * spd) * 0.52
      legs.BR.rotation.x = Math.sin(t * spd) * 0.52
      legs.FR.rotation.x = -Math.sin(t * spd) * 0.52
      legs.BL.rotation.x = -Math.sin(t * spd) * 0.52
    } else if (state.behavior === 'bellyRoll') {
      legs.FL.rotation.x = -0.65 + Math.sin(t * 4) * 0.15
      legs.FR.rotation.x = -0.65 - Math.sin(t * 4) * 0.15
      legs.BL.rotation.x = -0.45 + Math.sin(t * 5) * 0.2
      legs.BR.rotation.x = -0.45 - Math.sin(t * 5) * 0.2
    } else if (state.behavior === 'nap') {
      Object.keys(legs).forEach((key) => {
        legs[key].rotation.x = lerp(legs[key].rotation.x, 0.9, dt * 5)
      })
    } else {
      Object.keys(legs).forEach((key) => {
        legs[key].rotation.x = lerp(legs[key].rotation.x, 0, dt * 8)
      })
    }

    cat.tailSegments.forEach((seg, i) => {
      seg.rotation.z = Math.sin(t * tailWagSpeed - i * 0.45) * tailWagAmp * (0.35 + i * 0.1)
      seg.rotation.x = i === 0 ? -0.9 + tailLift * 0.35 : 0.15 - tailLift * 0.06
    })

    state.blinkTimer -= dt
    if (state.blinkTimer <= 0) {
      state.isBlinking = !state.isBlinking
      state.blinkTimer = state.isBlinking ? 0.14 : 2.4 + Math.random() * 3.2
    }
    // 被摸舒服 / 打盹时眯眼
    const squint = state.petHeat > 0.2 || state.behavior === 'nap' ? -0.1 : -Math.PI * 0.58
    const lidTarget = state.isBlinking ? 0.05 : squint
    cat.eyes.forEach((eye) => {
      eye.eyelid.rotation.x = lerp(eye.eyelid.rotation.x, lidTarget, dt * 18)
      eye.pupil.scale.x = lerp(eye.pupil.scale.x, pupilSlitX, dt * 6)
    })

    state.earTwitchTimer -= dt
    const twitch = state.earTwitchTimer < 0.16 && state.earTwitchTimer > 0 ? Math.sin(t * 45) * 0.18 : 0
    if (state.earTwitchTimer <= 0) state.earTwitchTimer = 2.5 + Math.random() * 4
    const grumpyFlat = getMoodLabel().key === 'grumpy' ? 0.42 : 0
    cat.ears.forEach((ear, idx) => {
      ear.earPivot.rotation.z = lerp(
        ear.earPivot.rotation.z,
        ear.baseRotZ - ear.side * grumpyFlat + (idx === 0 ? twitch : 0),
        dt * 10,
      )
    })

    // 气泡跟随猫头（节流到 100ms，页面那边只在气泡可见时才 setState）
    if (nowMs - anchorAt > ANCHOR_INTERVAL) {
      anchorAt = nowMs
      const headWorld = new THREE.Vector3()
      cat.headGroup.getWorldPosition(headWorld)
      headWorld.y += 0.34
      headWorld.project(camera)
      const bx = (headWorld.x * 0.5 + 0.5) * viewWidth
      const by = (-headWorld.y * 0.5 + 0.5) * viewHeight
      callbacks.onAnchor?.(clamp(bx, 60, viewWidth - 60), clamp(by, 60, viewHeight - 80))
    }

    renderer.render(scene, camera)
    // HUD 是画布内的一层，叠在场景之后
    hud.tick(dt)
    hud.render(renderer)
  }

  /**
   * 帧调度：小程序里 canvas 节点自带 requestAnimationFrame，优先用它；
   * 万一某个环境没挂这两个方法（H5 的 Taro canvas 节点），退回 setTimeout，
   * 这样 pause / dispose 仍然能把循环停得干净。
   */
  const requestFrame = (fn: () => void): any =>
    typeof canvas.requestAnimationFrame === 'function'
      ? canvas.requestAnimationFrame(fn)
      : setTimeout(fn, 16)

  const cancelFrame = (id: any) => {
    if (id === null || id === undefined) return
    if (typeof canvas.cancelAnimationFrame === 'function') canvas.cancelAnimationFrame(id)
    else clearTimeout(id)
  }

  const loop = () => {
    if (paused || disposed) return
    rafId = requestFrame(loop)
    try {
      frame()
    } catch (e) {
      // 渲染层出错（上下文丢失 / 驱动异常）就停下来，不要在 rAF 里反复刷错误
      console.error('喵喵小屋渲染中断', e)
      cancelFrame(rafId)
      rafId = null
      paused = true
    }
  }

  // --- 对外接口 ------------------------------------------------------------------
  const game: RoomGame = {
    start: () => {
      if (disposed || started) return
      started = true
      paused = false
      lastTickMs = 0
      emitStats()
      showBubble('🐾', '喵呜~ 主人来陪我玩啦！', 2800)
      loop()
    },
    resize: (width: number, height: number) => {
      if (disposed || width <= 0 || height <= 0) return
      viewWidth = width
      viewHeight = height
      setup.resize(width, height)
      hud.resize(width, height)
    },
    setUi: (ui: RoomUiState) => {
      if (disposed) return
      hud.set(ui)
    },
    hitTest: (x: number, y: number) => (disposed ? null : hud.hitTest(x, y)),
    getInputRect: () => hud.getInputRect(),
    touchStart,
    touchMove,
    touchEnd,
    action,
    speak: handleOwnerSpeech,
    setCoat: (coat: Coat) => {
      if (disposed || coat === state.coat) return
      state.coat = coat
      cat.setCoat(coat)
      audio.playMeow('trill')
      showToast(`换成${COAT_NAMES[coat]}啦`)
      emitStats()
    },
    resetCamera: () => {
      camState.theta = 0.28
      camState.phi = 1.12
      camState.radius = 4.8
      camState.target.set(0, 0.52, 0)
      state.screenZoomBoost = 0
      pinch = null
    },
    toggleMute: () => {
      const next = !audio.getMuted()
      audio.setMuted(next)
      return next
    },
    pause: () => {
      if (disposed) return
      paused = true
      cancelFrame(rafId)
      rafId = null
      audio.pause()
    },
    resume: () => {
      if (disposed) return
      // 还在构建（没 start 过）时不要抢跑
      if (!started) return
      if (!paused && rafId !== null) return
      paused = false
      lastTickMs = 0
      audio.resume()
      if (rafId === null) loop()
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      paused = true
      cancelFrame(rafId)
      rafId = null
      if (bubbleTimer) {
        clearTimeout(bubbleTimer)
        bubbleTimer = null
      }
      // 顺序：先静音关掉音频，再拆场景资源，最后销毁渲染器与平台
      audio.close()
      cat.dispose()
      room.dispose()
      hud.dispose()
      disposeTextures()
      setup.dispose()
    },
  }

  return game
}
