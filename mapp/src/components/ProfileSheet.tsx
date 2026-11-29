/**
 * 微信头像昵称资料弹层（红薯猫 / 刷猫挑战共用）。
 *
 * 头像：<Button openType='chooseAvatar'> 让微信弹出头像选择，拿到临时文件后立刻
 * POST /api/weapp/avatar 上传，成功就显示服务端返回的头像并同步进本地会话。
 * 昵称：<Input type='nickname'> 微信昵称键盘，点「保存」POST /api/weapp/profile。
 * 保存成功回调 onDone(服务端返回的最新 user)；本地会话由 weapp.updateProfile 同步。
 *
 * 不强制：右上角 ✕ / 点遮罩 / 「暂不设置」都能直接关掉，没保存的修改丢弃。
 */
import { useState } from 'react'
import type { CommonEvent } from '@tarojs/components'
import { View, Text, Image, Button, Input } from '@tarojs/components'
import {
  WeappUser, errText, getStoredWeappUser, updateProfile, updateStoredUser, uploadAvatar,
} from '../auth/weapp'
import { avatarSrc } from '../utils/avatar'
import './ProfileSheet.scss'

export interface ProfileSheetProps {
  /** 当前登录用户，提供头像 / 昵称的初始值 */
  user: WeappUser
  /** 保存成功：user 是服务端返回的最新资料（本地会话已同步） */
  onDone: (user: WeappUser) => void
  /** 关闭：右上角 ✕、点遮罩或「暂不设置」；未保存的修改直接丢弃 */
  onClose: () => void
}

/** 后端给新用户的默认昵称前缀（weapp_auth：玩家-xxxxxx） */
const DEFAULT_NICKNAME_PREFIX = '玩家-'
/** 与 <Input maxlength> 一致 */
const NICKNAME_MAX = 24

/** 资料是否还没完善：没头像，或还在用系统默认昵称。没登录视为不需要。 */
export function needsProfile(user: WeappUser | null | undefined): boolean {
  if (!user) return false
  return !user.avatarUrl || user.nickname.startsWith(DEFAULT_NICKNAME_PREFIX)
}

export function ProfileSheet({ user, onDone, onClose }: ProfileSheetProps) {
  /** 服务端已保存的头像（相对路径） */
  const [avatarUrl, setAvatarUrl] = useState(user.avatarUrl)
  /** 刚选好、还在上传的本地临时头像，先给用户看着 */
  const [localAvatar, setLocalAvatar] = useState('')
  const [uploading, setUploading] = useState(false)
  // 默认昵称不预填，免得用户随手把一串随机字符存下来
  const [nickname, setNickname] = useState(() =>
    user.nickname.startsWith(DEFAULT_NICKNAME_PREFIX) ? '' : user.nickname)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const busy = uploading || saving

  const onChooseAvatar = async (e: CommonEvent<{ avatarUrl?: string }>) => {
    const path = e?.detail?.avatarUrl
    if (!path || uploading) return
    setLocalAvatar(path)
    setError('')
    setUploading(true)
    try {
      const saved = await uploadAvatar(path)
      // 换成服务端返回的头像地址，确认上传真的成功了
      setLocalAvatar('')
      setAvatarUrl(saved)
      // 头像在上传那一刻就已经存到服务端了，用户不点保存直接关掉也应该记得
      const stored = getStoredWeappUser()
      if (stored) updateStoredUser({ ...stored, avatarUrl: saved })
    } catch (err) {
      setLocalAvatar('')
      setError(errText(err))
    } finally {
      setUploading(false)
    }
  }

  const save = async () => {
    const name = nickname.trim()
    if (saving || uploading) return
    if (!name) {
      setError('先填一个昵称吧。')
      return
    }
    setSaving(true)
    setError('')
    try {
      onDone(await updateProfile(name))
    } catch (err) {
      setError(errText(err))
      setSaving(false)
    }
  }

  const shownAvatar = localAvatar || avatarSrc(avatarUrl)

  return (
    <View className='profileBackdrop' onClick={busy ? undefined : onClose}>
      <View className='profileSheet' onClick={(e) => e.stopPropagation()}>
        <View className='profileHeader'>
          <View className='profileTitleWrap'>
            <Text className='profileTitle'>完善资料</Text>
            <Text className='profileSub'>头像和昵称会显示在排行榜上</Text>
          </View>
          <View className='profileClose' onClick={busy ? undefined : onClose}>
            <Text className='profileCloseGlyph'>✕</Text>
          </View>
        </View>

        <View className='profileAvatarArea'>
          <Button className='profileAvatarBtn' openType='chooseAvatar' onChooseAvatar={onChooseAvatar}>
            <Image className='profileAvatar' src={shownAvatar} mode='aspectFill' />
            <View className='profileAvatarBadge'>
              <Text>{uploading ? '…' : '✎'}</Text>
            </View>
          </Button>
          <Text className='profileAvatarHint'>{uploading ? '正在上传头像…' : '点击更换头像'}</Text>
        </View>

        <View className='profileField'>
          <Text className='profileLabel'>昵称</Text>
          <Input
            className='profileInput'
            type='nickname'
            value={nickname}
            maxlength={NICKNAME_MAX}
            placeholder='请输入昵称'
            placeholderClass='profilePh'
            onInput={(e) => setNickname(e.detail.value)}
            // 微信昵称键盘里直接选微信昵称时，部分基础库只触发 blur 不触发 input
            onBlur={(e) => setNickname(e.detail.value)}
          />
          <Text className='profileCount'>{nickname.length}/{NICKNAME_MAX}</Text>
        </View>

        {!!error && <Text className='profileError'>{error}</Text>}

        <View className='profileActions'>
          <Button className='profileSave' disabled={busy} onClick={save}>
            {saving ? '正在保存…' : '保存'}
          </Button>
          <View className='profileSkip' onClick={busy ? undefined : onClose}>
            <Text>暂不设置</Text>
          </View>
        </View>
      </View>
    </View>
  )
}
