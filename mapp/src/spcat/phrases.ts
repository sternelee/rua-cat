/** 猫咪台词(与网页版一致)。 */
export const IDLE = ['mrrp?', 'is that a potato…', 'purrr…', '*sniff sniff*', 'hungry…']
export const WIDE = ['!!', 'ooh…', '*stares*']
export const EATING = ['nom nom', 'purrrr', 'so warm…', 'more please', 'mmm']
export const NOM = ['nom', 'nom nom', 'munch', 'mmm']
export const PET_FX = ['♡', '♡', 'mofu~', 'purr~', 'fuwa…', '♡']
export const PET_BUBBLE = ['purrr~', 'mofu mofu…', 'nyaa~ ♡', 'more pats pls', '*melts*', 'do not stop.']
export const STEAL_TAKEN = ['m-my potato…', 'give it back… 🥺', 'nooo…', '*sniffle*']
export const STEAL_GIVEN = ['uwu ♡', 'potato!! ♡', 'never again pls']

export const pick = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)]

export const compactNumber = (n: number): string => {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K`
  return String(n)
}

export const formatCountdown = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
