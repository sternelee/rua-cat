import Taro from '@tarojs/taro'
import { windowInfo } from './system'

export type Inset = {
  /** 页面顶部应留出的高度：状态栏 + 导航栏（按胶囊按钮位置算） */
  top: number
  /** 当前是否横屏 */
  landscape: boolean
  /** 胶囊按钮右侧到屏幕右边缘的距离 */
  right: number
  /** 1vh 对应的 px */
  vh: number
}

/** 自定义导航栏：避开胶囊按钮与刘海 */
export function safeInset(): Inset {
  const fallback: Inset = { top: 64, landscape: false, right: 0, vh: 4 }
  try {
    const info = windowInfo()
    const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
    const width = num(info.windowWidth) ?? 375
    const height = num(info.windowHeight) ?? 667
    const status = num(info.statusBarHeight) ?? 20
    // 小程序才有胶囊按钮；H5 / 不支持时返回空对象或 undefined
    const menu = Taro.getMenuButtonBoundingClientRect?.() as
      | { top?: number; bottom?: number; left?: number }
      | undefined
    const menuTop = num(menu?.top)
    const menuBottom = num(menu?.bottom)
    const menuLeft = num(menu?.left)
    const bar = menuTop !== null && menuBottom !== null ? menuBottom + (menuTop - status) : status + 44
    return {
      top: bar,
      landscape: width > height,
      right: menuLeft !== null ? width - menuLeft : 0,
      vh: height / 100,
    }
  } catch {
    return fallback
  }
}

/**
 * 回到主页。从主页进来的直接返回；通过分享/直达打开、栈里没有主页时重新打开主页。
 */
export function goHome() {
  const stack = Taro.getCurrentPages?.() ?? []
  if (stack.length > 1) Taro.navigateBack().catch(() => Taro.reLaunch({ url: '/pages/home/index' }))
  else Taro.reLaunch({ url: '/pages/home/index' })
}

/**
 * 把样式对象转成字符串。
 * Taro 在 H5 下渲染成自定义元素（<taro-view-core>），React 不会把 style 对象
 * 应用到自定义元素上；小程序端两种写法都行，所以统一用字符串。
 */
export function css(style: Record<string, string | number | undefined | null>): string {
  return Object.entries(style)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => {
      const prop = key.startsWith('--') ? key : key.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())
      return `${prop}:${value}`
    })
    .join(';')
}
