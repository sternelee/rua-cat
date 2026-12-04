/**
 * 首页：手持抽卡式的游戏入口。
 *
 * 入口越来越多之后竖排列表太长，改成一叠「手牌」：中间一张大卡，左右各露出
 * 半张并带一点扇形旋转，左右滑动切换；点旁边那张先抽过来，点中间这张进入游戏。
 * 用原生 Swiper（previousMargin / nextMargin 露出两侧），circular 循环抽牌。
 */
import { useState } from 'react'
import { Image, Swiper, SwiperItem, Text, View } from '@tarojs/components'
import Taro, { useShareAppMessage } from '@tarojs/taro'
import { safeInset, css } from '../../utils/inset'
import { CAT_ASSET_BASE, ENTRY_ASSET_BASE } from '../../config'
import './index.scss'

type Entry = {
  id: 'rua' | 'spcat' | 'brush' | 'room' | 'catomino' | 'videos'
  title: string
  subtitle: string
  image: string
  /** 卡片右上角的角标表情 */
  emoji: string
}

const ENTRIES: Entry[] = [
  {
    id: 'rua',
    title: '撸猫模拟器',
    subtitle: '抚摸 13 只猫，拽尾巴，听呼噜声',
    image: `${CAT_ASSET_BASE}/thumb/kuro.webp`,
    emoji: '🐾',
  },
  {
    id: 'spcat',
    title: '红薯猫',
    subtitle: '摸猫、偷红薯、拖拽喂食、排行榜',
    image: `${ENTRY_ASSET_BASE}/spcat.webp`,
    emoji: '🍠',
  },
  {
    id: 'brush',
    title: '刷猫挑战',
    subtitle: '刷睡着的橘猫，它一睁眼就快住手',
    image: `${ENTRY_ASSET_BASE}/brush.webp`,
    emoji: '🖌️',
  },
  // 审核期暂时隐藏：猫视频过不了审，喵喵小屋一起下掉。恢复时取消注释。
  // {
  //   id: 'room',
  //   title: '喵喵小屋',
  //   subtitle: '写实 3D 猫咪房间，摸猫、喂食、逗猫',
  //   image: `${CAT_ASSET_BASE}/thumb/ragdoll.webp`,
  //   emoji: '🏠',
  // },
  {
    id: 'catomino',
    title: '猫咪拼拼乐',
    subtitle: '拖放拼图，安顿 20 关挑剔猫咪',
    image: `${CAT_ASSET_BASE}/thumb/saba.webp`,
    emoji: '🧩',
  },
  // {
  //   id: 'videos',
  //   title: '猫视频',
  //   subtitle: '随机看猫咪视频，上下滑动切换',
  //   image: `${CAT_ASSET_BASE}/thumb/mugi.webp`,
  //   emoji: '🎬',
  // },
]

const URLS: Record<Entry['id'], string> = {
  rua: '/pages/index/index',
  spcat: '/pages/spcat/index',
  brush: '/packages/brush/pages/index/index',
  room: '/packages/room/pages/index/index',
  catomino: '/packages/catomino/pages/index/index',
  videos: '/pages/videos/index',
}

export default function Home() {
  const [inset] = useState(() => safeInset())
  const [index, setIndex] = useState(0)
  const [busy, setBusy] = useState<Entry['id'] | null>(null)

  useShareAppMessage(() => ({
    title: '今天想撸哪只猫？',
    path: '/pages/home/index',
  }))

  const count = ENTRIES.length

  /**
   * 环形距离：0 = 当前，-1 = 左边那张，+1 = 右边那张。
   * circular 循环时首尾相邻，所以用环形差而不是直接 i - index。
   */
  const offsetOf = (i: number) => {
    const raw = (i - index + count) % count
    if (raw === 0) return 0
    return raw <= count / 2 ? raw : raw - count
  }

  const enter = async (entry: Entry) => {
    if (busy) return
    setBusy(entry.id)
    try {
      await Taro.navigateTo({ url: URLS[entry.id] })
    } finally {
      setTimeout(() => setBusy(null), 400)
    }
  }

  /** 点中间这张进入游戏；点旁边的先抽到手心 */
  const onCardTap = (entry: Entry, i: number) => {
    if (i === index) enter(entry)
    else setIndex(i)
  }

  return (
    <View className='home' style={css({ paddingTop: `${inset.top + 8}px` })}>
      <View className='home-header'>
        <Text className='home-title'>今天想撸哪只猫？</Text>
        <Text className='home-hint'>左右滑动抽一张</Text>
      </View>

      <Swiper
        className='fan'
        current={index}
        circular
        previousMargin='52rpx'
        nextMargin='52rpx'
        duration={260}
        onChange={(e) => setIndex(e.detail.current)}
      >
        {ENTRIES.map((entry, i) => {
          const off = offsetOf(i)
          const pose = off === 0 ? 'is-active' : off < 0 ? 'is-left' : 'is-right'
          return (
            <SwiperItem key={entry.id} className='fan-item'>
              <View className={`fan-card ${pose}`} onClick={() => onCardTap(entry, i)}>
                <View className={`fan-art home-card-${entry.id}`}>
                  <Image className='fan-image' src={entry.image} mode='aspectFill' />
                  <View className='fan-emoji'>
                    <Text>{entry.emoji}</Text>
                  </View>
                </View>
                <View className='fan-body'>
                  <Text className='fan-name'>{entry.title}</Text>
                  <Text className='fan-desc'>{entry.subtitle}</Text>
                  <View className='fan-cta'>
                    <Text>{busy === entry.id ? '进入中…' : '开始 →'}</Text>
                  </View>
                </View>
              </View>
            </SwiperItem>
          )
        })}
      </Swiper>

      <View className='dots'>
        {ENTRIES.map((entry, i) => (
          <View
            key={entry.id}
            className={`dot ${i === index ? 'dot-on' : ''}`}
            onClick={() => setIndex(i)}
          />
        ))}
      </View>
    </View>
  )
}
