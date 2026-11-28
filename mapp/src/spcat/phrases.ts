/** 猫咪台词（小程序中文版）。 */
export const IDLE = ['喵呜？', '那是不是红薯…', '呼噜呼噜…', '闻闻…', '有点饿了…']
export const WIDE = ['！！', '哦哦…', '盯——']
export const EATING = ['吧唧吧唧', '呼噜噜', '暖暖的…', '再来一口', '真香']
export const NOM = ['吧唧', '吧唧吧唧', '咀嚼', '真香']
export const PET_FX = ['♡', '♡', '舒服~', '呼噜~', '软乎乎…', '♡']
export const PET_BUBBLE = ['呼噜噜~', '软乎乎…', '喵啊~ ♡', '再摸一会儿嘛', '融化了…', '不要停呀。']
export const STEAL_TAKEN = ['我、我的红薯…', '还给我嘛… 🥺', '不要啊…', '吸鼻子…']
export const STEAL_GIVEN = ['嘿嘿 ♡', '是红薯！！♡', '下次别抢啦']

export const pick = <T,>(list: T[]): T => list[Math.floor(Math.random() * list.length)]

export const compactNumber = (n: number): string => {
  if (n >= 1e8) return `${(n / 1e8).toFixed(1).replace(/\.0$/, '')}亿`
  if (n >= 1e4) return `${(n / 1e4).toFixed(1).replace(/\.0$/, '')}万`
  return String(n)
}

export const formatCountdown = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
