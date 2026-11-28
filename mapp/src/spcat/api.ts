/**
 * 红薯猫匿名接口：到访统计与全站事件流（谁来了、谁投喂了）。
 * 登录 / 喂食 / 排行榜全部走 src/auth/weapp.ts 的微信 Bearer 接口，
 * 这里不再保存 Cookie 登录态，只沿用 spc_sid 让到访计数不被重复记。
 */
import Taro from '@tarojs/taro'
import { API_BASE } from './config'

const SID_KEY = 'spc_sid'

let sid: string = ''
try {
  sid = Taro.getStorageSync(SID_KEY) || ''
} catch {}

function saveCookie(header: Record<string, any>) {
  const raw = header['Set-Cookie'] ?? header['set-cookie']
  if (!raw) return
  const first = Array.isArray(raw) ? raw[0] : String(raw).split(';')[0]
  const m = /spc_sid=([^;]+)/.exec(first)
  if (m && m[1] !== sid) {
    sid = m[1]
    try {
      Taro.setStorageSync(SID_KEY, sid)
    } catch {}
  }
}

export async function api<T = any>(
  path: string,
  opts: { method?: 'GET' | 'POST' | 'DELETE'; data?: any } = {},
): Promise<T> {
  const res = await Taro.request({
    url: `${API_BASE}${path}`,
    method: opts.method ?? (opts.data !== undefined ? 'POST' : 'GET'),
    data: opts.data,
    header: {
      'content-type': 'application/json',
      ...(sid ? { Cookie: `spc_sid=${sid}` } : {}),
    },
  })
  saveCookie(res.header as Record<string, any>)
  if (res.statusCode >= 400) {
    throw new Error((res.data as any)?.error ?? '出了点问题，请稍后重试。')
  }
  return res.data as T
}

export interface StatsEvent {
  type: 'feed' | 'join'
  name: string
  count?: number
  seq: number
  t: number
  mine: boolean
}

export interface Stats {
  totalPlayers: number
  totalFeeders: number
  totalFeeds: number
  totalVisits: number
  leaderboard: { name: string; feeds: number; me?: boolean }[]
  me: { name: string; feeds: number; rank: number | null } | null
  events: StatsEvent[]
  seq: number
}

export const endpoints = {
  visit: () => api('/api/visit', { data: {} }).catch(() => {}),
  stats: (since: number | null) =>
    api<Stats>(`/api/stats${since != null ? `?since=${since}` : ''}`),
}
