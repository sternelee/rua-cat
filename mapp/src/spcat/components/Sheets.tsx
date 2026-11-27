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
        <Text className='nameTitle'>{mode === 'register' ? 'Hello there' : 'Welcome back'}</Text>
        <Text className='nameLead'>
          {mode === 'register'
            ? 'Petting is free. Make an account to join the leaderboard and keep your potatoes.'
            : 'The cat remembers you.'}
        </Text>
        <View className='tabs'>
          <View
            className={`tab ${mode === 'register' ? 'on' : ''}`}
            onClick={() => { setMode('register'); setError('') }}
          >Sign up</View>
          <View
            className={`tab ${mode === 'login' ? 'on' : ''}`}
            onClick={() => { setMode('login'); setError('') }}
          >Log in</View>
        </View>
        <Input
          className='nameInput'
          placeholder={mode === 'register' ? 'Username' : 'Username or email'}
          maxlength={mode === 'register' ? 20 : 254}
          value={username}
          onInput={(e) => setUsername(e.detail.value)}
        />
        {mode === 'register' && (
          <Input
            className='nameInput'
            placeholder='Email'
            maxlength={254}
            value={email}
            onInput={(e) => setEmail(e.detail.value)}
          />
        )}
        <Input
          className='nameInput'
          password
          placeholder={mode === 'register' ? 'Password (8+ characters)' : 'Password'}
          maxlength={200}
          value={password}
          onInput={(e) => setPassword(e.detail.value)}
        />
        {!!error && <Text className='err'>{error}</Text>}
        <Button className='primary' disabled={busy} onClick={submit}>
          {busy ? 'One moment…' : mode === 'register' ? 'Create account' : 'Log in'}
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
          <Text>Free potatoes today</Text>
          <Text className='factVal'>{me.freeLeft} of {rules.freePerDay} left</Text>
        </View>
        <View className='factRow'>
          <Text>Next free potato</Text>
          <Text className='factVal'>
            {me.freeLeft === 0 ? 'tomorrow' : wait ? formatCountdown(wait) : 'ready'}
          </Text>
        </View>
        <View className='factRow'>
          <Text>Potatoes in your basket</Text>
          <Text className='factVal'>{me.stock}</Text>
        </View>
      </View>
      <View className='ghostBtn' onClick={logout}>Log out</View>
    </Sheet>
  )
}

// --- 帮助 -------------------------------------------------------------------------

export function HelpSheet({ rules, onClose }: { rules: Rules | null; onClose: () => void }) {
  const freePerDay = rules?.freePerDay ?? 6
  const everyMin = Math.round((rules?.freeEveryMs ?? 0) / 6e4)
  return (
    <Sheet label='How it works' onClose={onClose}>
      <View className='helpList'>
        <View className='helpItem'>
          <Text className='helpEmoji'>🍠</Text>
          <Text className='helpText'>
            Every day you get <Text className='strong'>{freePerDay} free sweet potatoes</Text>
            {everyMin > 0 ? ` for the cat — one every ${everyMin} minutes.` : ' for the cat.'}
          </Text>
        </View>
        <View className='helpItem'>
          <Text className='helpEmoji'>🧺</Text>
          <Text className='helpText'>
            Drag a potato from the basket to the cat's mouth — or just tap the cat's mouth.
          </Text>
        </View>
        <View className='helpItem'>
          <Text className='helpEmoji'>🖐</Text>
          <Text className='helpText'>
            Stroke the cat to pet it. Hold its potato to take it away (it will cry!).
          </Text>
        </View>
        <View className='helpItem'>
          <Text className='helpEmoji'>🏆</Text>
          <Text className='helpText'>
            Feeding counts on the leaderboard. Log in to keep your potatoes across devices.
          </Text>
        </View>
      </View>
    </Sheet>
  )
}

// --- 背景 --------------------------------------------------------------------------

export const BACKGROUNDS = [
  { id: 'room', name: 'Sunny room' },
  { id: 'sakura', name: 'Sakura' },
  { id: 'tatami', name: 'Tatami' },
  { id: 'meadow', name: 'Meadow' },
  { id: 'beach', name: 'Beach' },
  { id: 'night', name: 'Starry night' },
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
    <Sheet label='Background' onClose={onClose}>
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
    <Sheet label='Top feeders' tall onClose={onClose}>
      <Text className='meta'>
        Who fed the cat the most · top 100 of {compactNumber(stats?.totalFeeders ?? 0)}
      </Text>
      <View className='rowsHead'>
        <Text className='rank'>#</Text>
        <Text className='nm'>Player</Text>
        <Text className='sc'>Potatoes</Text>
      </View>
      <ScrollView scrollY className='rows'>
        {board.length === 0 && (
          <View className='rowEmpty'>No one has fed the cat yet.</View>
        )}
        {board.map((entry, i) => (
          <View key={`${entry.name}-${i}`} className={`row ${entry.me ? 'me' : ''}`}>
            <Text className='rank'>{i + 1}</Text>
            <Text className='nm'>
              {entry.name}{entry.me ? <Text className='you'> (you)</Text> : null}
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
          <Text className='nm'>{stats.me.name}<Text className='you'> (you)</Text></Text>
          <View className='sc'>
            <Text>{compactNumber(myFeeds)}</Text>
            <Image className='rowPotato' src={asset('/props/potato.webp')} mode='aspectFit' />
          </View>
        </View>
      )}
      <Text className='meta foot'>{compactNumber(stats?.totalVisits ?? 0)} visits</Text>
    </Sheet>
  )
}
