import { useCallback, useEffect, useRef, useState } from 'react'
import { Canvas, Image, ScrollView, Slider, Text, View } from '@tarojs/components'
import Taro, {
  useDidHide,
  useDidShow,
  useShareAppMessage,
  useShareTimeline,
} from '@tarojs/taro'
import { createScene } from '../../engine/scene'
import { probeCompositing } from '../../engine/platform'
import { CATS, iconPath, thumbPath } from '../../engine/manifest'
import { safeInset, goHome, css } from '../../utils/inset'
import { pixelRatio } from '../../utils/system'
import './index.scss'

/** 与网页版 proportions.js 一致的档位 */
const SIZES = [65, 72, 79, 86, 93, 100, 103, 106, 108, 111, 114]
const WIDTHS = [80, 84, 88, 92, 96, 100, 108, 116, 124, 132, 140]
const STORAGE_KEY = 'rua-cat.settings'

type Scene = ReturnType<typeof createScene>
type Status = 'loading' | 'ready' | 'failed'
type AutoMode = 'idle' | 'back' | 'tail'

type Saved = {
  cat?: string
  size?: number
  width?: number
  moonlit?: boolean
}

function restore(): Saved {
  try {
    const value = Taro.getStorageSync(STORAGE_KEY)
    if (value && typeof value === 'object') return value as Saved
  } catch {}
  return {}
}

export default function Index() {
  const saved = useRef<Saved>(restore())
  const sceneRef = useRef<Scene | null>(null)
  const rect = useRef({ left: 0, top: 0 })
  const [status, setStatus] = useState<Status>('loading')
  const [notice, setNotice] = useState('')
  const [selected, setSelected] = useState(
    () => CATS.find((cat) => cat.id === saved.current.cat)?.id ?? CATS[0].id,
  )
  const [sizeStep, setSizeStep] = useState(() =>
    Math.max(0, SIZES.findIndex((v) => v === (saved.current.size ?? 100))),
  )
  const [widthStep, setWidthStep] = useState(() =>
    Math.max(0, WIDTHS.findIndex((v) => v === (saved.current.width ?? 100))),
  )
  const [moonlit, setMoonlit] = useState(Boolean(saved.current.moonlit))
  const [sound, setSound] = useState(false)
  const [auto, setAuto] = useState<AutoMode>('idle')
  const [showShape, setShowShape] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [inset, setInset] = useState(() => safeInset())

  const persist = useCallback(() => {
    try {
      Taro.setStorageSync(STORAGE_KEY, {
        cat: selected,
        size: SIZES[sizeStep],
        width: WIDTHS[widthStep],
        moonlit,
      })
    } catch {}
  }, [selected, sizeStep, widthStep, moonlit])

  /**
   * 把触摸点换算成画布内的 CSS px。
   * 统一用视口坐标（clientX/Y）减去画布的 boundingClientRect，
   * 不依赖 canvas 事件里 x/y 的基准（Taro 各端对它们的归一化不一致）。
   */
  const localPoint = useCallback((event: any) => {
    const touch = event.touches?.[0] ?? event.changedTouches?.[0]
    if (!touch) return null
    const clientX = touch.clientX ?? touch.pageX
    const clientY = touch.clientY ?? touch.pageY
    const force =
      typeof touch.force === 'number' && touch.force > 0 ? touch.force : null
    if (typeof clientX === 'number' && typeof clientY === 'number')
      return {
        x: clientX - rect.current.left,
        y: clientY - rect.current.top,
        touch: true as const,
        force,
      }
    if (typeof touch.x === 'number' && typeof touch.y === 'number')
      return { x: touch.x, y: touch.y, touch: true as const, force }
    return null
  }, [])

  /** 量画布：小程序用 selector query 的 size/rect；H5 只返回 node，改量 DOM */
  const measure = useCallback(async () => {
    const field = await new Promise<any>((resolve) => {
      Taro.createSelectorQuery()
        .select('#scene')
        .fields({ node: true, size: true, rect: true })
        .exec((result) => resolve(result?.[0]))
    })
    const element = field?.node
    let width = field?.width,
      height = field?.height,
      left = field?.left,
      top = field?.top
    if ((!width || !height) && typeof element?.getBoundingClientRect === 'function') {
      const box = element.getBoundingClientRect()
      width = box.width
      height = box.height
      left = box.left
      top = box.top
    }
    return { element, width, height, left, top }
  }, [])

  useEffect(() => {
    let disposed = false
    let scene: Scene | null = null
    setStatus('loading')

    const boot = async () => {
      const field = await measure()
      if (disposed) return
      let node = field.element
      if (!node && process.env.TARO_ENV === 'h5')
        node = document.getElementById('scene')
      if (!node) {
        setNotice('画布还未准备好，请重新进入。')
        setStatus('failed')
        return
      }
      const width = field.width || 320
      const height = field.height || 200
      rect.current = { left: field.left ?? 0, top: field.top ?? 0 }
      const dpr = pixelRatio(3)

      const supported = await probeCompositing(node as HTMLCanvasElement)
      if (disposed) return
      if (!supported) {
        setNotice('当前微信版本不支持离屏画布，无法渲染猫毛。请升级微信后再试。')
        setStatus('failed')
        return
      }

      scene = createScene({
        canvas: node as HTMLCanvasElement,
        width,
        height,
        dpr,
        topCrop: inset.landscape ? 0.1 : 0,
        reduced: false,
        onNotice: (text: string) => setNotice(text),
        onReady: () => setStatus('ready'),
        onError: (error: any) => {
          setNotice(String(error?.message ?? error ?? '未知错误，请重试'))
          setStatus((value) => (value === 'ready' ? value : 'failed'))
        },
      })
      sceneRef.current = scene
      scene.setProportions(SIZES[sizeStep] / 100, WIDTHS[widthStep] / 100)
      scene.setMoonlit(moonlit)
      await scene.init()
    }

    boot().catch((error) => {
      if (disposed) return
      setNotice(String(error?.message ?? error))
      setStatus('failed')
    })

    return () => {
      disposed = true
      scene?.destroy()
      sceneRef.current = null
    }
    // attempt 变化（点了重试）时重新走一遍启动流程
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt])

  useShareAppMessage(() => ({
    title: '撸猫模拟器',
    path: '/pages/index/index',
  }))
  useShareTimeline(() => ({ title: '撸猫模拟器' }))

  // 页面整体垂直居中，提示文字换行数变化、面板开合都会让画布上下移动；
  // 触摸坐标用的是缓存的位置，所以这些状态变化后要重新量一次
  useEffect(() => {
    const update = () =>
      measure().then((field) => {
        if (!field.width) return
        rect.current = { left: field.left ?? 0, top: field.top ?? 0 }
      })
    const timer = setTimeout(update, 50)
    return () => clearTimeout(timer)
  }, [measure, status, notice, showShape, moonlit, inset])

  useDidShow(() => {
    sceneRef.current?.setPaused(false)
    measure().then((field) => {
      if (field.width) rect.current = { left: field.left ?? 0, top: field.top ?? 0 }
    })
  })
  useDidHide(() => {
    sceneRef.current?.setPaused(true)
    persist()
  })

  useEffect(() => {
    const handle = () => {
      measure().then((field) => {
        if (!field.width) return
        rect.current = { left: field.left ?? 0, top: field.top ?? 0 }
        sceneRef.current?.resize({
          width: field.width,
          height: field.height,
          dpr: pixelRatio(3),
          // 网页版横屏会裁掉舞台顶部 10%
          topCrop: safeInset().landscape ? 0.1 : 0,
        })
      })
    }
    // 旋转屏幕后布局会先变、再稳定，所以量两次
    const onResize = () => {
      setInset(safeInset())
      handle()
      setTimeout(handle, 160)
    }
    Taro.onWindowResize(onResize)
    return () => Taro.offWindowResize(() => {})
  }, [])

  useEffect(() => {
    sceneRef.current?.setMoonlit(moonlit)
    // 对应网页版按主题改写 <meta name="theme-color">
    try {
      Taro.setNavigationBarColor?.({
        frontColor: moonlit ? '#ffffff' : '#000000',
        backgroundColor: moonlit ? '#101722' : '#fbf5ec',
        animation: { duration: 250, timingFunc: 'easeInOut' },
      })?.catch?.(() => {})
      Taro.setBackgroundColor?.({
        backgroundColor: moonlit ? '#101722' : '#fbf5ec',
        backgroundColorTop: moonlit ? '#101722' : '#fbf5ec',
        backgroundColorBottom: moonlit ? '#101722' : '#fbf5ec',
      })?.catch?.(() => {})
    } catch {}
    persist()
  }, [moonlit, persist])

  const pickCat = (id: string) => {
    if (id === selected) return
    setSelected(id)
    sceneRef.current?.choose(id)
  }

  const changeSize = (index: number) => {
    setSizeStep(index)
    sceneRef.current?.setProportions(SIZES[index] / 100, WIDTHS[widthStep] / 100)
  }

  const changeWidth = (index: number) => {
    setWidthStep(index)
    sceneRef.current?.setProportions(SIZES[sizeStep] / 100, WIDTHS[index] / 100)
  }

  const toggleSound = async () => {
    const scene = sceneRef.current
    if (!scene) return
    try {
      setSound(await scene.toggleSound())
    } catch {
      setNotice('无法播放声音。')
    }
  }

  /**
   * 切换横竖屏：微信小程序没有动态改方向的 API，用两个页面实现。
   * 竖屏页 pages/index ↔ 横屏页 pages/index-landscape，redirectTo 不压栈。
   * 游戏状态（猫/体型/月光）本来就持久化在 storage，跳转不会丢。
   */
  const toggleOrientation = () => {
    const target = inset.landscape ? '/pages/index/index' : '/pages/index-landscape/index'
    Taro.redirectTo({ url: target }).catch(() => {
      Taro.showToast({ title: '切换失败，请重试', icon: 'none' })
    })
  }

  const toggleAuto = (mode: Exclude<AutoMode, 'idle'>) => {
    const scene = sceneRef.current
    if (!scene) return
    if (auto === mode) {
      scene.stopAutoPet()
      setAuto('idle')
      return
    }
    scene.autoPet(mode)
    setAuto(mode)
  }

  // 横屏时右侧一列按 1vh 的像素值定尺寸，不依赖 rpx 基准
  const wide = (...values: Array<[string, number]>): string =>
    css(
      inset.landscape
        ? Object.fromEntries(
            values
              .filter(([, n]) => n > 0)
              .map(([key, n]) => [key, `${n * inset.vh}px`]),
          )
        : {},
    )

  const roundStyle = wide(['width', 7], ['height', 7])
  const iconStyle = wide(['width', 3.7], ['height', 3.7])
  // 横屏时面板宽度跟着高度走，避免盖住整个画布
  const panelStyle = wide(['width', Math.min(inset.vh * 60, 240) / inset.vh])
  const iconBoxStyle = wide(['width', 3.4], ['height', 3.4])
  const tone = moonlit ? 'light' : 'dark'
  // 按钮按下时的底色：浅色主题是深棕，夜间是浅杏色
  const onTone = moonlit ? 'dark' : 'paper'
  const chips = CATS.map((cat) => (
    <View
      key={cat.id}
      className={`chip${cat.id === selected ? ' on' : ''}`}
      style={wide(['width', 10.5], ['height', 10.5], ['padding', 0.8], ['borderRadius', 2])}
      onClick={() => pickCat(cat.id)}
    >
      <Image
        className="chip-image"
        style={wide(['width', 8.9], ['height', 8.9])}
        src={thumbPath(cat.id)}
        mode="aspectFill"
      />
      <Text className="chip-label">{cat.label}</Text>
    </View>
  ))

  return (
    <View
      className={`page${moonlit ? ' night' : ''}${inset.landscape ? ' wide' : ''}`}
      style={css({ paddingTop: `${inset.top + 8}px` })}
    >
      <View
        className="rua-back"
        style={css({ ...(inset.landscape ? { width: `${7 * inset.vh}px`, height: `${7 * inset.vh}px` } : {}), top: `${inset.top + 8}px` })}
        ariaLabel="返回"
        onClick={goHome}
      >
        <Image
          className="icon"
          style={iconStyle}
          src={iconPath('back', tone)}
          mode="aspectFit"
        />
      </View>
      {/* 横屏时：切换按钮固定在返回按钮下方，避开右上角微信胶囊 */}
      {inset.landscape && (
        <View
          className="rua-rotate"
          style={css({
            top: `${inset.top + 8 + 7 * inset.vh + 10}px`,
            width: `${7 * inset.vh}px`,
            height: `${7 * inset.vh}px`,
          })}
          ariaLabel="切换竖屏"
          onClick={toggleOrientation}
        >
          <Image
            className="icon"
            style={iconStyle}
            src={iconPath('rotate', tone)}
            mode="aspectFit"
          />
        </View>
      )}
      <View className="playfield">
        <Canvas
          id="scene"
          canvasId="scene"
          type="2d"
          className="rua-scene"
          disableScroll
          onTouchStart={(event) => {
            const point = localPoint(event)
            if (point) sceneRef.current?.press(point)
          }}
          onTouchMove={(event) => {
            const point = localPoint(event)
            if (point) sceneRef.current?.drag(point)
          }}
          onTouchEnd={() => {
            sceneRef.current?.release()
            if (auto !== 'idle') setAuto('idle')
          }}
          onTouchCancel={() => {
            sceneRef.current?.release()
            if (auto !== 'idle') setAuto('idle')
          }}
        />
        {status !== 'ready' && (
          <View className="veil">
            <Text className="veil-text">
              {status === 'loading'
                ? '正在把猫叫过来…'
                : notice || '加载失败'}
            </Text>
            {status === 'failed' && (
              <View className="retry" onClick={() => setAttempt((value) => value + 1)}>
                <Image className="retry-icon" src={iconPath('reload', 'paper')} mode="aspectFit" />
                <Text>重新加载</Text>
              </View>
            )}
          </View>
        )}
      </View>

      <View className="side" style={wide(['gap', 1.6])}>
      {inset.landscape ? (
        <ScrollView scrollY className="chips-scroll" showScrollbar={false}>
          <View className="chips chips-grid" style={wide(['gap', 1.2])}>
            {chips}
          </View>
        </ScrollView>
      ) : (
        <ScrollView scrollX className="chips" showScrollbar={false}>
          <View className="chips-track">{chips}</View>
        </ScrollView>
      )}

      <View className="actions" style={wide(['gap', 1])}>
        <View
          className={`action${auto === 'back' ? ' on' : ''}`}
          style={wide(['fontSize', 2.4], ['paddingTop', 1.3], ['paddingBottom', 1.3], ['paddingLeft', 2.4], ['paddingRight', 2.4])}
          onClick={() => toggleAuto('back')}
        >
          <Text>抚摸</Text>
        </View>
        <View
          className={`action${auto === 'tail' ? ' on' : ''}`}
          style={wide(['fontSize', 2.4], ['paddingTop', 1.3], ['paddingBottom', 1.3], ['paddingLeft', 2.4], ['paddingRight', 2.4])}
          onClick={() => toggleAuto('tail')}
        >
          <Text>尾巴</Text>
        </View>
        <View className="spacer" />
        <View className="rua-tools" style={wide(['gap', 1.4])}>
          {/* 点面板外面关闭（对应网页版的 closeOutside） */}
          {showShape && (
            <View className="mask" onClick={() => setShowShape(false)} />
          )}
          {showShape && (
            <View className="shape-panel" style={panelStyle}>
              <View className="shape-row">
                <Image
                  className="shape-icon"
                  style={iconBoxStyle}
                  src={iconPath('cat-small', tone)}
                  mode="aspectFit"
                />
                <View className="shape-slider-wrap">
                  <Slider
                    className="shape-slider"
                    min={0}
                    max={10}
                    step={1}
                    value={sizeStep}
                    activeColor="#925b36"
                    backgroundColor="#d9cfc1"
                    blockSize={20}
                    blockColor="#fbf5ec"
                    ariaLabel="体型大小"
                    onChanging={(event) => changeSize(event.detail.value)}
                    onChange={(event) => {
                      changeSize(event.detail.value)
                      persist()
                    }}
                  />
                  <View className="shape-tick" />
                </View>
                <Image
                  className="shape-icon"
                  style={iconBoxStyle}
                  src={iconPath('cat-large', tone)}
                  mode="aspectFit"
                />
              </View>
              <View className="shape-row">
                <Image
                  className="shape-icon"
                  style={iconBoxStyle}
                  src={iconPath('body-thin', tone)}
                  mode="aspectFit"
                />
                <View className="shape-slider-wrap">
                  <Slider
                    className="shape-slider"
                    min={0}
                    max={10}
                    step={1}
                    value={widthStep}
                    activeColor="#925b36"
                    backgroundColor="#d9cfc1"
                    blockSize={20}
                    blockColor="#fbf5ec"
                    ariaLabel="躯干粗细"
                    onChanging={(event) => changeWidth(event.detail.value)}
                    onChange={(event) => {
                      changeWidth(event.detail.value)
                      persist()
                    }}
                  />
                  <View className="shape-tick" />
                </View>
                <Image
                  className="shape-icon"
                  style={iconBoxStyle}
                  src={iconPath('body-wide', tone)}
                  mode="aspectFit"
                />
              </View>
            </View>
          )}
          <View
            className={`round${moonlit ? ' on' : ''}`}
            style={roundStyle}
            ariaLabel="月光"
            onClick={() => setMoonlit((value) => !value)}
          >
            <Image
              className="icon"
              style={iconStyle}
              src={iconPath(moonlit ? 'sun' : 'moon', moonlit ? onTone : 'dark')}
              mode="aspectFit"
            />
          </View>
          <View
            className={`round${sound ? ' on' : ''}`}
            style={roundStyle}
            ariaLabel="呼噜声"
            onClick={toggleSound}
          >
            <Image
              className="icon"
              style={iconStyle}
              src={iconPath(sound ? 'sound-on' : 'sound-off', sound ? onTone : tone)}
              mode="aspectFit"
            />
          </View>
          <View
            className={`round${showShape ? ' on' : ''}`}
            style={roundStyle}
            ariaLabel="猫的体格"
            onClick={() => setShowShape((value) => !value)}
          >
            <Image
              className="icon"
              style={iconStyle}
              src={iconPath('adjust', showShape ? onTone : tone)}
              mode="aspectFit"
            />
          </View>
          {/* 竖屏时：旋转按钮保留在工具栏原位（右下角） */}
          {!inset.landscape && (
            <View
              className="round"
              style={roundStyle}
              ariaLabel="切换横屏"
              onClick={toggleOrientation}
            >
              <Image
                className="icon"
                style={iconStyle}
                src={iconPath('rotate', tone)}
                mode="aspectFit"
              />
            </View>
          )}
        </View>
      </View>
      <Text className="rua-hint">
        {notice || '用手指在猫身上滑动来抚摸，向右拉动可以拽尾巴。'}
      </Text>
      </View>
    </View>
  )
}
