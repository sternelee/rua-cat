/**
 * API client: Taro.request 封装。
 * 小程序不会自动持久化 Cookie,这里手动保存 Set-Cookie 里的 spc_sid
 * 并在后续请求带上,会话才能跨启动保持。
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
    throw new Error((res.data as any)?.error ?? 'Something went wrong.')
  }
  return res.data as T
}

export const errText = (e: unknown) =>
  e instanceof Error ? e.message : 'Something went wrong.'

export interface Me {
  id: string
  name: string
  wallet: string | null
  stock: number
  freeLeft: number
  nextFreeAt: number | null
  dayResetAt: number
  checkedIn: boolean
  holdSince: number | null
  guest: boolean
}

export interface Rules {
  freePerDay: number
  freeEveryMs: number
  potatoUsd: number
  holdUsd: number
  holdBonus: number
  rewardRanks: number
  tokenReady: boolean
  mint: string | null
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
  me: () => api<{ me: Me; now: number; rules: Rules }>('/api/me'),
  register: (data: { username: string; email: string; password: string; claim?: string | null }) =>
    api('/api/auth/register', { data }),
  login: (data: { username: string; password: string }) =>
    api('/api/auth/login', { data }),
  logout: () => api('/api/auth/logout', { data: {} }),
  visit: () => api('/api/visit', { data: {} }).catch(() => {}),
  stats: (since: number | null) =>
    api<Stats>(`/api/stats${since != null ? `?since=${since}` : ''}`),
  feed: () => api<{ feeds: number; kind: string; me: Me }>('/api/feed', { data: {} }),
}
