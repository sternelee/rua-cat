/** 数字 / 时间的小格式化工具（红薯猫与刷猫挑战共用）。 */

export const compactNumber = (n: number): string => {
  const value = Number(n) || 0
  if (value >= 1e8) return `${(value / 1e8).toFixed(1).replace(/\.0$/, '')}亿`
  if (value >= 1e4) return `${(value / 1e4).toFixed(1).replace(/\.0$/, '')}万`
  return String(value)
}

export const formatCountdown = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** 「第 N 名」；没有名次时返回兜底文案。 */
export const rankText = (rank: number | null | undefined, fallback = '还没上榜'): string =>
  typeof rank === 'number' && rank > 0 ? `第 ${rank} 名` : fallback
