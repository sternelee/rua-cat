/**
 * 底部弹层面板:登录/注册、账户、帮助、背景、排行榜。
 * 小程序无法使用 Solana 钱包,钱包/购买/签到相关入口不展示。
 */
import { useState } from 'react'
import { View, Text, Input, Button, Image, ScrollView } from '@tarojs/components'
import { endpoints, errText, Me, Rules, Stats } from '../api'
import { asset } from '../config'
import { compactNumber, formatCountdown } from '../phrases'

const Close = ({ onClose }: { onClose: () => void }) => (
  <View className='iconBtn sheetClose' onClick={onClose}>
    <Text className='closeGlyph'>✕</Text>
  </View>
)

const Sheet = ({ label, onClose, children, tall }: {
  label: string
  onClose: () => void
  children: React.ReactNode
  tall?: boolean
}) => (
  <View className='sheetBackdrop' onClick={onClose}>
    <View className={`sheet panel ${tall ? 'tall' : ''}`} onClick={(e) => e.stopPropagation()}>
      <View className='sheetHeader'>
        <Text className='sheetTitle'>{label}</Text>
        <Close onClose={onClose} />
      </View>
      {children}
    </View>
  </View>
)

// --- 登录 / 注册 ---------------------------------------------------------------

export function AuthSheet({ onDone, onClose }: {
  onDone: (registered: boolean) => void
  onClose: () => void
}) {
  const [mode, setMode] = useState<'register' | 'login'>('register')
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (mode === 'register') {
        await endpoints.register({ username, email, password, claim: null })
      } else {
        await endpoints.login({ username, password })
      }
      onDone(mode === 'register')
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
        <Text className='nameTitle'>{mode === 'register' ? '你好呀' : '欢迎回来'}</Text>
        <Text className='nameLead'>
          {mode === 'register'
            ? '撸猫不需要登录。注册后可以加入排行榜，并在不同设备上保留红薯。'
            : '小猫还记着你呢。'}
        </Text>
        <View className='tabs'>
          <View
            className={`tab ${mode === 'register' ? 'on' : ''}`}
            onClick={() => { setMode('register'); setError('') }}
          >注册</View>
          <View
            className={`tab ${mode === 'login' ? 'on' : ''}`}
            onClick={() => { setMode('login'); setError('') }}
          >登录</View>
        </View>
        <Input
          className='nameInput'
          placeholder={mode === 'register' ? '用户名' : '用户名或邮箱'}
          maxlength={mode === 'register' ? 20 : 254}
          value={username}
          onInput={(e) => setUsername(e.detail.value)}
        />
        {mode === 'register' && (
          <Input
            className='nameInput'
            placeholder='邮箱'
            maxlength={254}
            value={email}
            onInput={(e) => setEmail(e.detail.value)}
          />
        )}
        <Input
          className='nameInput'
          password
          placeholder={mode === 'register' ? '密码（至少 8 位）' : '密码'}
          maxlength={200}
          value={password}
          onInput={(e) => setPassword(e.detail.value)}
        />
        {!!error && <Text className='err'>{error}</Text>}
        <Button className='primary' disabled={busy} onClick={submit}>
          {busy ? '请稍候…' : mode === 'register' ? '创建账号' : '登录'}
        </Button>
      </View>
    </View>
  )
}

// --- 账户 ------------------------------------------------------------------------

export function AccountSheet({ me, rules, now, onLogout, onClose }: {
  me: Me
  rules: Rules
  now: number
  onLogout: () => void
  onClose: () => void
}) {
  const wait = me.nextFreeAt && me.nextFreeAt > now ? me.nextFreeAt - now : 0
  const logout = async () => {
    await endpoints.logout().catch(() => {})
    onLogout()
  }
  return (
    <Sheet label={me.name} onClose={onClose}>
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
      </View>
      <View className='ghostBtn' onClick={logout}>退出登录</View>
    </Sheet>
  )
}

// --- 帮助 -------------------------------------------------------------------------

export function HelpSheet({ rules, onClose }: { rules: Rules | null; onClose: () => void }) {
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
            喂食会记入排行榜。登录后，红薯可以在不同设备间保留。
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

// --- 排行榜 -------------------------------------------------------------------------

export function BoardSheet({ stats, me, myFeeds, onClose }: {
  stats: Stats | null
  me: Me | null
  myFeeds: number
  onClose: () => void
}) {
  const board = stats?.leaderboard ?? []
  return (
    <Sheet label='喂食排行榜' tall onClose={onClose}>
      <Text className='meta'>
        看看谁喂得最多 · 共 {compactNumber(stats?.totalFeeders ?? 0)} 位铲屎官
      </Text>
      <View className='rowsHead'>
        <Text className='rank'>#</Text>
        <Text className='nm'>玩家</Text>
        <Text className='sc'>红薯</Text>
      </View>
      <ScrollView scrollY className='rows'>
        {board.length === 0 && (
          <View className='rowEmpty'>还没有人喂过猫，快来抢第一。</View>
        )}
        {board.map((entry, i) => (
          <View key={`${entry.name}-${i}`} className={`row ${entry.me ? 'me' : ''}`}>
            <Text className='rank'>{i + 1}</Text>
            <Text className='nm'>
              {entry.name}{entry.me ? <Text className='you'>（我）</Text> : null}
            </Text>
            <View className='sc'>
              <Text>{compactNumber(entry.feeds)}</Text>
              <Image className='rowPotato' src={asset('/props/potato.webp')} mode='aspectFit' />
            </View>
          </View>
        ))}
      </ScrollView>
      {me && stats?.me && !board.some((e) => e.me) && (
        <View className='row me myRow'>
          <Text className='rank'>{stats.me.rank ?? '–'}</Text>
          <Text className='nm'>{stats.me.name}<Text className='you'>（我）</Text></Text>
          <View className='sc'>
            <Text>{compactNumber(myFeeds)}</Text>
            <Image className='rowPotato' src={asset('/props/potato.webp')} mode='aspectFit' />
          </View>
        </View>
      )}
      <Text className='meta foot'>{compactNumber(stats?.totalVisits ?? 0)} 次到访</Text>
    </Sheet>
  )
}
