import Taro from '@tarojs/taro'

/**
 * 窗口/设备信息统一入口。
 *
 * 新基础库优先用 getWindowInfo，避免 getSystemInfoSync 的弃用警告；
 * 只有在 H5 或老基础库没有新 API 时才回退。
 */
export function windowInfo(): {
  pixelRatio?: number
  windowWidth?: number
  windowHeight?: number
  statusBarHeight?: number
} {
  if (typeof Taro.getWindowInfo === 'function') {
    try {
      return Taro.getWindowInfo()
    } catch {}
  }
  try {
    return Taro.getSystemInfoSync() || {}
  } catch {
    return {}
  }
}

/** 设备像素比，带默认值和上限，避免高分屏把画布撑爆。 */
export function pixelRatio(cap = 3): number {
  return Math.min(windowInfo().pixelRatio || 2, cap)
}
