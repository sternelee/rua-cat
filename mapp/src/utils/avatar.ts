/**
 * 头像地址处理（排行榜 / 账户页 / 资料弹层共用）。
 *
 * 后端 /api/weapp/avatar 返回的是相对路径（/avatars/<uuid>.webp），展示时要拼上
 * API_BASE；还没设置头像的用内联的浅灰猫咪占位图，不占网络请求。
 */
import { API_BASE } from '../config'

/** 内联 data URI：浅灰圆底 + 灰猫剪影，64×64 PNG。 */
export const DEFAULT_AVATAR =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABABAMAAABYR2ztAAAAMFBMVEVMaXHk3M/k3M/k3M/m3NDk3M/k3M/j28/k3M/k3M/k3M+3qZXe1ce8r5zFuafSyLiHO+8XAAAACnRSTlMA0O16EKdTKoxgwF1y/AAAAAlwSFlzAAAsSwAALEsBpT2WqQAAAi9JREFUSImNVj1vE0EQHQRRQud0KHVE4SoFNFQIJAqqSHQpEVWq/ATzD6jp7hJb4nE+9wxneiCh90Wkx0HpMYnQ3s7sx93GxzS29z3tvJ1PEwX24vH2MN9+9YbStvkWYg+OUvjzHcWB7FECH3ocyDuM+xEO5Hst/zsxDmSxjtdtHHgY4ltdHBgFhIMUYezxDQDl1xAsfgHYjy6YXoSE60V4xZY5mvKlx894Eao4ND9Krv4oPqvZuMBEYjC0BJ6LjGLJlpDbWNxpTktmFhnXLAQMGsJ7R7AyztgRPhj8ns3CzBwbGbPafLN68qdEdBe3E2BS9iwgXDpnQtgloieecP7jd139/HvqCcdEJIkumOdGvnnMillenBFtavQdznyxVAKOXKYLvlGc+apWwkjCBOCqUW+tutHTAb3Ur0aas3M9PbGZAlAEFzBX6mKir0Tzem821OadWm2rmPBFjscaBkQemCs5zkgapojxIFLDpAQX65wCjfPvS3YfqlIJU2b+jG/sPhZ6g7j42CZ8ShDmoQshZPrMaVukuMg0UGWbICLHYUFF5krqcH2gJi7ddTrUJ65gVulkDVzJlTFBAznyRVtHHnzRunyfpkou842D8Ap3wbFvPdiutuaGza5vXti50JgfV3u+/Y1p60GtaX8ZII3Z5vW/mwHie6trg2CIpUyGGGlzdWyybpRH4/wAWD/NN9KE/f9fB9S7UHpXUv9S667FdzHev1j7V3P/cr/l78E/IcJSrVipoxUAAAAASUVORK5CYII='

/** 已经是完整地址（网络 / data URI / 小程序本地临时文件）时不再拼 API_BASE。 */
const ABSOLUTE_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i

/**
 * 把头像路径拼成可以直接给 <Image src> 的地址。
 * 空值（没设置过头像）返回占位图 DEFAULT_AVATAR。
 */
export function avatarSrc(path: string | null | undefined): string {
  const value = typeof path === 'string' ? path.trim() : ''
  if (!value) return DEFAULT_AVATAR
  if (ABSOLUTE_RE.test(value)) return value
  return `${API_BASE}${value.startsWith('/') ? '' : '/'}${value}`
}
