/**
 * 底部弹层面板：微信登录、账户、帮助、背景。
 * 排行榜用共享组件 components/Leaderboard；钱包/购买/签到小程序里不展示。
 * 账户页顶部显示微信头像和昵称，「编辑资料」打开共享的 components/ProfileSheet。
 * 登录态全部走 src/auth/weapp.ts 的微信 Bearer 接口。
 */
import { useState } from 'react'
import { View, Text, Button, Image } from '@tarojs/components'
import {
  SpcatBest, SpcatPublicMe, SpcatRules, ensureWeappLogin, errText,
} from '../../auth/weapp'
import { asset } from '../config'
import { compactNumber, formatCountdown } from '../phrases'
import { rankText } from '../../utils/format'
import { avatarSrc } from '../../utils/avatar'

const Close = ({ onClose }: { onClose: () => void }) => (
  <View className='iconBtn sheetClose' onClick={onClose}>
    <Text className='closeGlyph'>✕</Text>
  </View>
)

const Sheet = ({ label, sub, leading, aside, onClose, children }: {
  label: string
  sub?: string
  /** 标题左侧的内容（账户页放头像） */
  leading?: React.ReactNode
  /** 副标题下方的附加内容（账户页放「编辑资料」入口） */
  aside?: React.ReactNode
  onClose: () => void
  children: React.ReactNode
}) => (
  <View className='sheetBackdrop' onClick={onClose}>
    <View className='sheet panel' onClick={(e) => e.stopPropagation()}>
      <View className='sheetHeader'>
        {leading}
        <View className='sheetTitleWrap'>
          <Text className='sheetTitle'>{label}</Text>
          {sub ? <Text className='sheetSub'>{sub}</Text> : null}
          {aside}
        </View>
        <Close onClose={onClose} />
      </View>
      {children}
    </View>
  </View>
)

// --- 微信登录 ---------------------------------------------------------------------

export function WeappAuthSheet({ onDone, onClose, initialError = '' }: {
  onDone: () => void
  onClose: () => void
  /** 页面自动登录失败时带进来的原因 */
  initialError?: string
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(initialError)

  const login = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await ensureWeappLogin()
      onDone()
      return
    } catch (e) {
      setError(errText(e))
    }
    setBusy(false)
  }

  return (
    <View className='sheetBackdrop' onClick={busy ? undefined : onClose}>
      <View className='sheet nameCard' onClick={(e) => e.stopPropagation()}>
        <View className='nameClose'><Close onClose={onClose} /></View>
        <View className='nameCat'>
          <Image src={asset('/cat/still.webp')} mode='aspectFit' className='nameCatImg' />
        </View>
        <Text className='nameTitle'>微信登录</Text>
        <Text className='nameLead'>
          用微信账号登录后就能喂我、把红薯存下来，还能上排行榜。不用注册，也不用输密码。
        </Text>
        <View className='wxPoints'>
          <Text className='wxPoint'>只用到你的微信身份</Text>
          <Text className='wxPoint'>红薯和排名跟着微信号走</Text>
          <Text className='wxPoint'>随时可以在账户里退出</Text>
        </View>
        {!!error && <Text className='err'>{error}</Text>}
        <Button className='primary' disabled={busy} onClick={login}>
          {busy ? '正在登录…' : '微信登录'}
        </Button>
      </View>
    </View>
  )
}

// --- 账户 ------------------------------------------------------------------------

export function AccountSheet({ nickname, avatarUrl, me, rules, feeds, best, now, onLogout, onEditProfile, onClose }: {
  /** 微信昵称 */
  nickname: string
  /** 微信头像：后端相对路径，空串表示还没设置 */
  avatarUrl: string
  me: SpcatPublicMe
  rules: SpcatRules
  /** 累计喂食 */
  feeds: number
  best: SpcatBest | null
  now: number
  onLogout: () => void
  /** 点头像或「编辑资料」：打开资料弹层改头像 / 昵称 */
  onEditProfile: () => void
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const wait = me.nextFreeAt && me.nextFreeAt > now ? me.nextFreeAt - now : 0

  const logout = async () => {
    if (busy) return
    setBusy(true)
    await onLogout()
    setBusy(false)
  }

  return (
    <Sheet
      leading={(
        <View className='accountAvatarWrap' onClick={onEditProfile}>
          <Image className='accountAvatar' src={avatarSrc(avatarUrl)} mode='aspectFill' />
        </View>
      )}
      label={nickname}
      sub='微信账号 · 已登录'
      aside={<Text className='sheetLink' onClick={onEditProfile}>编辑资料 ›</Text>}
      onClose={onClose}
    >
      <View className='facts'>
        <View className='factRow'>
          <Text>今日免费红薯</Text>
          <Text className='factVal'>剩余 {me.freeLeft}/{rules.freePerDay}</Text>
        </View>
        <View className='factRow'>
          <Text>下一份免费红薯</Text>
          <Text className='factVal'>
            {me.freeLeft === 0 ? '明天' : wait ? formatCountdown(wait) : '可领取'}
          </Text>
        </View>
        <View className='factRow'>
          <Text>篮子里的红薯</Text>
          <Text className='factVal'>{me.stock}</Text>
        </View>
        <View className='factRow'>
          <Text>累计喂食</Text>
          <Text className='factVal'>{compactNumber(feeds)}</Text>
        </View>
        <View className='factRow'>
          <Text>排行榜</Text>
          <Text className='factVal'>{rankText(best?.rank)}</Text>
        </View>
      </View>
      <View className='ghostBtn' onClick={logout}>{busy ? '正在退出…' : '退出登录'}</View>
    </Sheet>
  )
}

// --- 帮助 -------------------------------------------------------------------------

export function HelpSheet({ rules, onClose }: { rules: SpcatRules | null; onClose: () => void }) {
  const freePerDay = rules?.freePerDay ?? 6
  const everyMin = Math.round((rules?.freeEveryMs ?? 0) / 6e4)
  return (
    <Sheet label='玩法说明' onClose={onClose}>
      <View className='helpList'>
        <View className='helpItem'>
          <Text className='helpEmoji'>🍠</Text>
          <Text className='helpText'>
            每天有 <Text className='strong'>{freePerDay} 份免费红薯</Text>
            {everyMin > 0 ? `可以喂猫，每 ${everyMin} 分钟恢复一份。` : '可以喂猫。'}
          </Text>
        </View>
        <View className='helpItem'>
          <Text className='helpEmoji'>🧺</Text>
          <Text className='helpText'>
            把红薯从篮子拖到猫嘴边，也可以直接点猫嘴喂它。
          </Text>
        </View>
        <View className='helpItem'>
          <Text className='helpEmoji'>🖐</Text>
          <Text className='helpText'>
            抚摸猫咪可以陪它玩；按住它的红薯可以抢走，它会哭的。
          </Text>
        </View>
        <View className='helpItem'>
          <Text className='helpEmoji'>🏆</Text>
          <Text className='helpText'>
            喂食会记入排行榜。微信登录后，红薯会跟着你的微信号保留。
          </Text>
        </View>
      </View>
    </Sheet>
  )
}

// --- 背景 --------------------------------------------------------------------------

export const BACKGROUNDS = [
  { id: 'room', name: '暖阳房间' },
  { id: 'sakura', name: '樱花' },
  { id: 'tatami', name: '榻榻米' },
  { id: 'meadow', name: '草地' },
  { id: 'beach', name: '海边' },
  { id: 'night', name: '星空' },
]

export function bgStyle(id: string): React.CSSProperties | undefined {
  if (id === 'room') return undefined
  return { backgroundImage: `url(${asset(`/bg/${id}.png`)})` }
}

export function BgSheet({ value, onPick, onClose }: {
  value: string
  onPick: (id: string) => void
  onClose: () => void
}) {
  return (
    <Sheet label='背景' onClose={onClose}>
      <View className='bgGrid'>
        {BACKGROUNDS.map((b) => (
          <View
            key={b.id}
            className={`bgSwatch ${value === b.id ? 'on' : ''}`}
            onClick={() => onPick(b.id)}
          >
            <View
              className={`bgPreview ${b.id === 'room' ? 'fabric' : 'fabricImg'}`}
              style={bgStyle(b.id)}
            />
            <Text className='bgName'>{b.name}</Text>
          </View>
        ))}
      </View>
    </Sheet>
  )
}
