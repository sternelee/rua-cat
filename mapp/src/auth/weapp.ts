/**
 * 微信登录与 Bearer 会话（红薯猫 / 刷猫挑战共用）。
 *
 * 登录流程：Taro.login() 取一次性 code → POST /api/weapp/login 换 token →
 * token / user / expiresAt 存 Taro storage。之后所有登录态接口统一走
 * weappRequest()，自动带 Authorization: Bearer；收到 401 就清掉本地会话并抛
 * WeappUnauthorizedError，由调用方决定何时重新登录。
 *
 * 并发：ensureWeappLogin() 复用同一个进行中的 Promise —— code 是一次性的，
 * 两个入口同时触发登录时绝不能换两次 code。
 *
 * H5：没有 wx.login，Taro.login 在 H5 只是「暂不支持」的空实现，生产模式下
 * 甚至会 resolve 一个没有 code 的对象。所以非小程序环境直接拒绝并给出中文
 * 错误，绝不伪造登录成功。
 */
import Taro from '@tarojs/taro'
import { API_BASE } from '../config'

const SESSION_KEY = 'rua_weapp_session'
/** 本地 token 离过期不足这么久时视为过期，避免拿着临界 token 发请求。 */
const EXPIRY_MARGIN_MS = 60_000
const REQUEST_TIMEOUT = 15000
/** 上传头像可能比普通请求慢，单独放宽超时。 */
const UPLOAD_TIMEOUT = 30000
const SUBMISSION_ID_RE = /^[A-Za-z0-9_-]{8,64}$/

// --- 接口数据类型（与后端 camelCase 字段一一对应） --------------------------------

export interface WeappUser {
  id: string
  nickname: string
  /** 头像：后端返回相对路径（/avatars/<uuid>.webp），空串表示还没设置；展示用 utils/avatar 的 avatarSrc() 拼完整地址。 */
  avatarUrl: string
  createdAt: number
  lastLoginAt: number
}

export interface WeappSession {
  token: string
  user: WeappUser
  /** 服务端时间戳（ms），到此为止 token 有效。 */
  expiresAt: number
}

export interface WeappLoginResponse extends WeappSession {
  isNew: boolean
}

/** `/api/weapp/spcat/*` 返回的 Player 公开字段。 */
export interface SpcatPublicMe {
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

export interface SpcatRules {
  freePerDay: number
  freeEveryMs: number
  potatoUsd: number
  holdUsd: number
  holdBonus: number
  rewardRanks: number
  tokenReady: boolean
  mint: string | null
}

export interface SpcatBest {
  score: number
  rank: number
}

export interface SpcatMeResponse {
  me: SpcatPublicMe
  feeds: number
  rules: SpcatRules
  now: number
  best: SpcatBest | null
}

export interface SpcatFeedResponse {
  feeds: number
  kind: string
  me: SpcatPublicMe
  best: SpcatBest
}

export type GameId = 'cat' | 'spcat' | 'brush' | 'catomino'

export interface LeaderboardRow {
  rank: number
  nickname: string
  /** 头像相对路径，没设置过头像时为空串 */
  avatarUrl: string
  score: number
  achievedAt: number
  me?: boolean
}

export interface LeaderboardMe {
  best: { score: number; recordId: string; achievedAt: number }
  rank: number
}

export interface LeaderboardData {
  game: string
  top: LeaderboardRow[]
  me: LeaderboardMe | null
  notice: string
}

export interface ScoreSubmission {
  score: number
  durationMs?: number
  clientTs?: number
  submissionId: string
}

export interface ScoreSubmissionResponse {
  recordId: string
  best: { score: number; recordId: string; achievedAt: number }
  isNewBest: boolean
  rank: number
  deduplicated: boolean
}

// --- 错误 -----------------------------------------------------------------------

/** 接口返回非 2xx（status 为 HTTP 状态码）或网络失败（status 为 0）。 */
export class WeappApiError extends Error {
  readonly status: number

  constructor(message: string, status = 0) {
    super(message)
    this.name = 'WeappApiError'
    this.status = status
  }
}

/** 登录态失效（401）：本地会话已清理，调用方可重新触发 ensureWeappLogin。 */
export class WeappUnauthorizedError extends WeappApiError {
  constructor(message = '登录已过期，请重新登录。') {
    super(message, 401)
    this.name = 'WeappUnauthorizedError'
  }
}

/** 当前环境无法微信登录（H5 等），或微信没有返回 code。 */
export class WeappLoginUnavailableError extends Error {
  constructor(message = '当前环境不支持微信登录，请在微信小程序里打开。') {
    super(message)
    this.name = 'WeappLoginUnavailableError'
  }
}

const named = (e: unknown, name: string) => e instanceof Error && e.name === name

export const isWeappUnauthorized = (e: unknown): e is WeappUnauthorizedError =>
  named(e, 'WeappUnauthorizedError')

export const isWeappLoginUnavailable = (e: unknown): e is WeappLoginUnavailableError =>
  named(e, 'WeappLoginUnavailableError')

/** 统一把异常转成可展示的中文文案。 */
export const errText = (e: unknown): string => {
  if (e instanceof Error && e.message) return e.message
  if (typeof e === 'string' && e) return e
  return '出了点问题，请稍后重试。'
}

// --- 本地会话 -------------------------------------------------------------------

function readSession(): WeappSession | null {
  try {
    const raw = Taro.getStorageSync(SESSION_KEY)
    if (!raw) return null
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    const token = parsed?.token
    const user = parsed?.user
    if (typeof token !== 'string' || !token || !user || typeof user.id !== 'string') {
      clearWeappSession()
      return null
    }
    const expiresAt = Number(parsed.expiresAt)
    if (!(expiresAt > Date.now() + EXPIRY_MARGIN_MS)) {
      clearWeappSession()
      return null
    }
    return { token, user: normalizeUser(user as WeappUser), expiresAt }
  } catch {
    return null
  }
}

/**
 * 补齐 avatarUrl：旧版本后端或旧本地会话里可能没有这个字段。
 */
function normalizeUser(raw: WeappUser): WeappUser {
  return { ...raw, avatarUrl: typeof raw.avatarUrl === 'string' ? raw.avatarUrl : '' }
}

function writeSession(session: WeappSession) {
  try {
    Taro.setStorageSync(SESSION_KEY, JSON.stringify(session))
  } catch {
    /* 存储不可用时本次登录仅在内存中有效，下次会重新登录 */
  }
}

export function clearWeappSession() {
  try {
    Taro.removeStorageSync(SESSION_KEY)
  } catch {}
}

export function getStoredSession(): WeappSession | null {
  return readSession()
}

/** 当前已登录的微信用户；没有或已过期返回 null。 */
export function getStoredWeappUser(): WeappUser | null {
  return readSession()?.user ?? null
}

/**
 * 用最新的 user 覆盖本地会话里的 user（token / 过期时间不变）。
 * 改完昵称、传完头像后调用，排行榜「我的排名」、账户页这些读本地会话的地方才会同步。
 * 没有有效会话时什么也不做。
 */
export function updateStoredUser(user: WeappUser): void {
  const session = readSession()
  if (!session) return
  writeSession({ ...session, user: normalizeUser(user) })
}

// --- 请求封装 -------------------------------------------------------------------

type AuthMode = 'none' | 'optional' | 'required'

export interface WeappRequestOptions {
  method?: 'GET' | 'POST'
  data?: unknown
  /** 默认 required：没有有效会话直接抛 WeappUnauthorizedError。 */
  auth?: AuthMode
}

function responseMessage(res: { data?: unknown }): string {
  let data = res?.data
  if (typeof data === 'string') {
    // 赋值会让 data 退回 unknown，所以原文先存一份再尝试解析
    const text = data
    try {
      data = JSON.parse(text)
    } catch {
      return text.trim()
    }
  }
  const msg = (data as { error?: unknown } | null)?.error
  return typeof msg === 'string' && msg.trim() ? msg.trim() : ''
}

async function send<T>(
  path: string,
  opts: WeappRequestOptions,
  token: string | null,
  retryAnonymous: boolean,
): Promise<T> {
  let res: { statusCode: number; data?: unknown }
  try {
    res = await Taro.request({
      url: `${API_BASE}${path}`,
      method: opts.method ?? (opts.data !== undefined ? 'POST' : 'GET'),
      data: opts.data as any,
      timeout: REQUEST_TIMEOUT,
      header: {
        'content-type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    })
  } catch {
    throw new WeappApiError('网络不太顺畅，请稍后重试。')
  }

  if (res.statusCode === 401) {
    if (token) clearWeappSession()
    // 公共接口（排行榜）带着过期 token 时退回匿名再取一次，
    // 别让本地失效会话挡住公开数据。
    if (retryAnonymous && token) return send<T>(path, opts, null, false)
    throw new WeappUnauthorizedError(responseMessage(res) || undefined)
  }
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new WeappApiError(responseMessage(res) || '出了点问题，请稍后重试。', res.statusCode)
  }
  return res.data as T
}

/** 带 Bearer 的请求：401 清本地会话并抛 WeappUnauthorizedError。 */
export async function weappRequest<T = any>(path: string, opts: WeappRequestOptions = {}): Promise<T> {
  const auth = opts.auth ?? 'required'
  const session = auth === 'none' ? null : readSession()
  if (auth === 'required' && !session) throw new WeappUnauthorizedError('请先登录。')
  return send<T>(path, opts, session?.token ?? null, auth === 'optional')
}

// --- 登录 / 退出 ----------------------------------------------------------------

/** 只有微信小程序环境才有 wx.login。 */
export function canWeappLogin(): boolean {
  return process.env.TARO_ENV === 'weapp' && typeof Taro.login === 'function'
}

async function fetchLoginCode(): Promise<string> {
  if (!canWeappLogin()) throw new WeappLoginUnavailableError()
  let code = ''
  try {
    const res = await Taro.login()
    code = typeof res?.code === 'string' ? res.code : ''
  } catch {
    code = ''
  }
  if (!code) throw new WeappLoginUnavailableError('没有拿到微信登录凭证，请稍后重试。')
  return code
}

let inflightLogin: Promise<WeappSession> | null = null

/**
 * 确保已登录：有有效会话直接返回；否则 Taro.login → /api/weapp/login。
 * 并发调用共享同一个 Promise，只会消耗一个 code。
 */
export function ensureWeappLogin(nickname?: string): Promise<WeappSession> {
  const stored = readSession()
  if (stored) return Promise.resolve(stored)
  if (inflightLogin) return inflightLogin

  const task = (async () => {
    const code = await fetchLoginCode()
    const data = await weappRequest<WeappLoginResponse>('/api/weapp/login', {
      method: 'POST',
      auth: 'none',
      data: nickname ? { code, nickname } : { code },
    })
    if (!data || typeof data.token !== 'string' || !data.token || !data.user) {
      throw new WeappApiError('微信登录返回了异常数据，请稍后重试。')
    }
    const session: WeappSession = {
      token: data.token,
      user: normalizeUser(data.user),
      expiresAt: Number(data.expiresAt) || 0,
    }
    writeSession(session)
    return session
  })()

  inflightLogin = task
  const settle = () => {
    if (inflightLogin === task) inflightLogin = null
  }
  task.then(settle, settle)
  return task
}

/** 退出：先清本地会话，再尽力通知服务端作废 token。 */
export async function logout(): Promise<void> {
  const session = readSession()
  clearWeappSession()
  if (!session) return
  try {
    await send('/api/weapp/logout', { method: 'POST', data: {} }, session.token, false)
  } catch {
    /* 服务端作废失败不影响本地退出 */
  }
}

// --- 业务接口 -------------------------------------------------------------------

/** 排行榜：有本地 token 就带上，顺带拿到「我的排名」；token 失效时自动匿名重取。 */
export function fetchGameLeaderboard(game: GameId, limit = 50): Promise<LeaderboardData> {
  return weappRequest<LeaderboardData>(`/api/games/${game}/leaderboard?limit=${limit}`, { auth: 'optional' })
}

/** 提交一局成绩；同一 submissionId 重试会返回原结果（deduplicated=true）。 */
export function submitGameScore(game: GameId, body: ScoreSubmission): Promise<ScoreSubmissionResponse> {
  return weappRequest<ScoreSubmissionResponse>(`/api/games/${game}/scores`, { method: 'POST', data: body })
}

export function spcatMe(): Promise<SpcatMeResponse> {
  return weappRequest<SpcatMeResponse>('/api/weapp/spcat/me')
}

export function spcatFeed(): Promise<SpcatFeedResponse> {
  return weappRequest<SpcatFeedResponse>('/api/weapp/spcat/feed', { method: 'POST', data: {} })
}

// --- 资料 -----------------------------------------------------------------------

/** 保存昵称；服务端返回完整 user，成功后同步写回本地会话。 */
export async function updateProfile(nickname: string): Promise<WeappUser> {
  const data = await weappRequest<{ user?: WeappUser }>('/api/weapp/profile', {
    method: 'POST',
    data: { nickname: nickname.trim() },
  })
  const saved = data?.user
  if (!saved || typeof saved.id !== 'string') {
    throw new WeappApiError('保存资料返回了异常数据，请稍后重试。')
  }
  const user = normalizeUser(saved)
  updateStoredUser(user)
  return user
}

/** uploadFile 返回的响应体是文本，这里解析成对象；不是 JSON 时返回 null。 */
function parseBody(data: unknown): Record<string, unknown> | null {
  if (data && typeof data === 'object') return data as Record<string, unknown>
  if (typeof data !== 'string' || !data.trim()) return null
  try {
    const parsed = JSON.parse(data)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * 上传头像（multipart，字段名 avatar），返回服务端的相对路径（如 /avatars/xxx.webp）。
 *
 * 上传是 multipart，不能走 weappRequest（JSON），单独带 Bearer；
 * 401 同样清掉本地会话并抛 WeappUnauthorizedError。
 */
export async function uploadAvatar(filePath: string): Promise<string> {
  const session = readSession()
  if (!session) throw new WeappUnauthorizedError('请先登录。')
  let res: { statusCode: number; data?: unknown }
  try {
    res = await Taro.uploadFile({
      url: `${API_BASE}/api/weapp/avatar`,
      filePath,
      name: 'avatar',
      header: { Authorization: `Bearer ${session.token}` },
      timeout: UPLOAD_TIMEOUT,
    })
  } catch {
    throw new WeappApiError('网络不太顺畅，请稍后重试。')
  }
  if (res.statusCode === 401) {
    clearWeappSession()
    throw new WeappUnauthorizedError(responseMessage(res) || undefined)
  }
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new WeappApiError(responseMessage(res) || '头像上传失败，请稍后重试。', res.statusCode)
  }
  const avatarUrl = parseBody(res.data)?.avatarUrl
  if (typeof avatarUrl !== 'string' || !avatarUrl) {
    throw new WeappApiError('头像上传返回了异常数据，请稍后重试。', res.statusCode)
  }
  return avatarUrl
}

// --- 提交标识 -------------------------------------------------------------------

/** 后端要求：8–64 位字母、数字、下划线或连字符。 */
export const isSubmissionId = (value: unknown): value is string =>
  typeof value === 'string' && SUBMISSION_ID_RE.test(value)

/** 每局一个新 id：时间戳 + 随机数，失败重试时沿用同一个 id 做幂等。 */
export function newSubmissionId(prefix = 's'): string {
  const time = Date.now().toString(36)
  let rand = ''
  for (let i = 0; i < 3; i++) rand += Math.floor(Math.random() * 0xffffffff).toString(36)
  const id = `${prefix}-${time}-${rand}`.slice(0, 64)
  return SUBMISSION_ID_RE.test(id) ? id : `${prefix}-${time}-fallback`
}
