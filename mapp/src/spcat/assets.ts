import Taro from '@tarojs/taro'
import { API_BASE } from './config'

/** 后端静态资源完整 URL。 */
export const assetUrl = (path: string): string => `${API_BASE}${path}`

/** 远程图片进程内缓存：key 是完整 URL，value 是 downloadFile 的本地临时路径。 */
const remoteImageCache = new Map<string, string>()

/**
 * 把远程图片下载到本地临时文件，返回可交给 canvas.createImage() 的路径。
 * 小程序真机对网络图片有域名白名单，且 WebGL 纹理必须用本地文件路径，
 * 直接把 img.src 指向 https URL 在真机上通常加载失败。
 */
export async function loadRemoteImage(url: string): Promise<string> {
  if (!/^https?:\/\//.test(url)) return url
  if (remoteImageCache.has(url)) return remoteImageCache.get(url)!
  const response = await Taro.downloadFile({ url })
  if (response.statusCode !== 200 || !response.tempFilePath) {
    throw new Error(`图片下载失败(${response.statusCode}): ${url}`)
  }
  remoteImageCache.set(url, response.tempFilePath)
  return response.tempFilePath
}
