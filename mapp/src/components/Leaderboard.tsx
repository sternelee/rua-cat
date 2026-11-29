/**
 * 共享排行榜弹层（红薯猫 / 刷猫挑战共用）。
 *
 * 数据来自 GET /api/games/:game/leaderboard：本地有微信 token 就带上，
 * 顺边拿到「我的排名」；没登录时展示公开榜单，并给出微信登录入口。
 * 登录态失效（401）会由 weapp.ts 自动清掉本地会话并退回匿名榜单。
 * 每行排名后面是圆形头像（没设置过用占位图），底部「我的排名」行同样显示。
 */
import { useCallback, useEffect, useState } from 'react'
import { View, Text, Image, ScrollView } from '@tarojs/components'
import {
  GameId, LeaderboardData, ensureWeappLogin, errText, fetchGameLeaderboard, getStoredWeappUser,
} from '../auth/weapp'
import { compactNumber } from '../utils/format'
import { avatarSrc } from '../utils/avatar'
import './Leaderboard.scss'

export interface LeaderboardSheetProps {
  game: GameId
  title: string
  /** 分数列的单位，如「红薯」「分」。 */
  scoreLabel: string
  /** 榜单为空时的文案。 */
  emptyText: string
  /** 已登录但还没有成绩时的文案。 */
  noRankText: string
  /** 分数后面的小图标（可选，如红薯）。 */
  scoreIcon?: string
  onClose: () => void
  /** 用户在弹层里完成微信登录后回调，页面可借此刷新登录态。 */
  onLoggedIn?: () => void
  /** 已登录用户点「编辑资料」打开头像昵称弹层；不传则不显示入口。 */
  onEditProfile?: () => void
}

type BoardState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: LeaderboardData; loggedIn: boolean }

const RankText = ({ rank }: { rank: number }) => (
  <Text className={`lbRank ${rank <= 3 ? 'podium' : ''}`}>{rank}</Text>
)

const Avatar = ({ path }: { path?: string }) => (
  <Image className='lbAvatar' src={avatarSrc(path)} mode='aspectFill' />
)

const ScoreCell = ({ score, icon }: { score: number; icon?: string }) => (
  <View className='lbScore'>
    <Text>{compactNumber(score)}</Text>
    {icon ? <Image className='lbScoreIcon' src={icon} mode='aspectFit' /> : null}
  </View>
)

export function LeaderboardSheet({
  game, title, scoreLabel, emptyText, noRankText, scoreIcon, onClose, onLoggedIn, onEditProfile,
}: LeaderboardSheetProps) {
  const [state, setState] = useState<BoardState>({ status: 'loading' })
  const [busy, setBusy] = useState(false)
  const [loginError, setLoginError] = useState('')

  const load = useCallback(async () => {
    setState({ status: 'loading' })
    try {
      const data = await fetchGameLeaderboard(game)
      setState({ status: 'ready', data, loggedIn: !!getStoredWeappUser() })
    } catch (e) {
      setState({ status: 'error', message: errText(e) })
    }
  }, [game])

  useEffect(() => {
    load()
  }, [load])

  const login = async () => {
    if (busy) return
    setBusy(true)
    setLoginError('')
    try {
      await ensureWeappLogin()
      onLoggedIn?.()
      await load()
    } catch (e) {
      setLoginError(errText(e))
    }
    setBusy(false)
  }

  const data = state.status === 'ready' ? state.data : null
  const me = data?.me ?? null
  const loggedIn = state.status === 'ready' ? state.loggedIn : !!getStoredWeappUser()
  const meInTop = !!data?.top.some((row) => row.me)
  /** 本地会话里的当前用户：底部「我的排名」行的头像 / 昵称 */
  const meUser = getStoredWeappUser()

  return (
    <View className='lbBackdrop' onClick={onClose}>
      <View className='lbSheet' onClick={(e) => e.stopPropagation()}>
        <View className='lbHeader'>
          <View className='lbTitleWrap'>
            <Text className='lbTitle'>{title}</Text>
            <Text className='lbSub'>微信登录后参与排名</Text>
          </View>
          <View className='lbActions'>
            {state.status !== 'loading' && (
              <View className='lbRefresh' onClick={load}><Text>刷新</Text></View>
            )}
            <View className='lbClose' onClick={onClose}>
              <Text className='lbCloseGlyph'>✕</Text>
            </View>
          </View>
        </View>

        <View className='lbRowsHead'>
          <Text className='lbRank'>#</Text>
          {/* 头像列：表头留空，和下面的行对齐 */}
          <View />
          <Text>玩家</Text>
          <Text className='lbScoreLabel'>{scoreLabel}</Text>
        </View>

        {state.status === 'loading' && <View className='lbStatus'>正在加载排行榜…</View>}
        {state.status === 'error' && (
          <View className='lbStatus'>
            <Text>{state.message}</Text>
            <View className='lbLinkBtn' onClick={load}><Text>重试</Text></View>
          </View>
        )}
        {data && (
          <ScrollView scrollY className='lbRows'>
            {data.top.length === 0 && <View className='lbStatus'>{emptyText}</View>}
            {data.top.map((row) => (
              <View key={`${row.rank}-${row.nickname}`} className={`lbRow ${row.me ? 'me' : ''}`}>
                <RankText rank={row.rank} />
                <Avatar path={row.avatarUrl} />
                <Text className='lbName'>
                  {row.nickname}{row.me ? <Text className='lbYou'>（我）</Text> : null}
                </Text>
                <ScoreCell score={row.score} icon={scoreIcon} />
              </View>
            ))}
          </ScrollView>
        )}

        <View className='lbFooter'>
          {me && !meInTop && (
            <View className='lbRow me lbMyRow'>
              <RankText rank={me.rank} />
              <Avatar path={meUser?.avatarUrl} />
              <Text className='lbName'>
                {meUser?.nickname ?? '我'}<Text className='lbYou'>（我）</Text>
              </Text>
              <ScoreCell score={me.best.score} icon={scoreIcon} />
            </View>
          )}
          <View className='lbMyRank'>
            {state.status === 'loading' && <Text className='lbMyText'>我的排名：加载中…</Text>}
            {state.status === 'error' && <Text className='lbMyText'>我的排名：暂不可用</Text>}
            {state.status === 'ready' && me && (
              <Text className='lbMyText'>
                我的排名：<Text className='lbMyStrong'>第 {me.rank} 名</Text>
                <Text className='lbMyMuted'> · {compactNumber(me.best.score)} {scoreLabel}</Text>
              </Text>
            )}
            {state.status === 'ready' && !me && loggedIn && <Text className='lbMyText'>{noRankText}</Text>}
            {state.status === 'ready' && !me && !loggedIn && (
              <>
                <Text className='lbMyText'>微信登录后显示我的排名</Text>
                <View className='lbLoginBtn' onClick={login}>
                  <Text>{busy ? '正在登录…' : '微信登录'}</Text>
                </View>
              </>
            )}
            {state.status === 'ready' && loggedIn && onEditProfile && (
              <View className='lbLinkBtn' onClick={onEditProfile}><Text>编辑资料</Text></View>
            )}
            {!!loginError && <Text className='lbError'>{loginError}</Text>}
          </View>
          {data?.notice ? <Text className='lbNotice'>{data.notice}</Text> : null}
        </View>
      </View>
    </View>
  )
}
