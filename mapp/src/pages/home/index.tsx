import { useEffect, useState } from 'react'
import { Image, Text, View } from '@tarojs/components'
import Taro, { useShareAppMessage } from '@tarojs/taro'
import { safeInset, css } from '../../utils/inset'
import { CAT_ASSET_BASE, ENTRY_ASSET_BASE } from '../../config'
import './index.scss'

type Entry = {
  id: 'rua' | 'spcat' | 'brush' | 'room' | 'catomino' | 'videos'
  title: string
  subtitle: string
  image: string
  dark?: boolean
}

const ENTRIES: Entry[] = [
  {
    id: 'rua',
    title: '撸猫模拟器',
    subtitle: '抚摸 13 只猫，拽尾巴，听呼噜声',
    image: `${CAT_ASSET_BASE}/thumb/kuro.webp`,
  },
  {
    id: 'spcat',
    title: '红薯猫',
    subtitle: '摸猫、偷红薯、拖拽喂食、排行榜',
    image: `${ENTRY_ASSET_BASE}/spcat.webp`,
  },
  {
    id: 'brush',
    title: '刷猫挑战',
    subtitle: '刷睡着的橘猫，它一睁眼就快住手',
    image: `${ENTRY_ASSET_BASE}/brush.webp`,
  },
  {
    id: 'room',
    title: '喵喵小屋',
    subtitle: '写实 3D 猫咪房间，摸猫、喂食、逗猫',
    image: `${CAT_ASSET_BASE}/thumb/ragdoll.webp`,
  },
  {
    id: 'catomino',
    title: '猫咪拼拼乐',
    subtitle: '拖放拼图，安顿 20 关挑剔猫咪',
    image: `${CAT_ASSET_BASE}/thumb/saba.webp`,
  },
  {
    id: 'videos',
    title: '猫视频',
    subtitle: '随机看猫咪视频，上下滑动切换',
    image: `${CAT_ASSET_BASE}/thumb/mugi.webp`,
  },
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
  const [inset, setInset] = useState(() => safeInset())
  const [busy, setBusy] = useState<Entry['id'] | null>(null)

  useEffect(() => {
    const onResize = () => setInset(safeInset())
    Taro.onWindowResize(onResize)
    // 必须传回同一个引用，否则监听摘不掉
    return () => Taro.offWindowResize(onResize)
  }, [])

  useShareAppMessage(() => ({
    title: '今天想撸哪只猫？',
    path: '/pages/home/index',
  }))

  const enter = async (entry: Entry) => {
    if (busy) return
    setBusy(entry.id)
    try {
      await Taro.navigateTo({ url: URLS[entry.id] })
    } finally {
      setTimeout(() => setBusy(null), 400)
    }
  }

  return (
    <View
      className="home"
      style={css({
        paddingTop: `${inset.top + 12}px`,
        paddingRight: `${Math.max(inset.right, 0) / 2}px`,
      })}
    >
      <View className="home-header">
        <Text className="home-title">今天想撸哪只猫？</Text>
      </View>

      <View className="home-list">
        {ENTRIES.map((entry) => (
          <View
            key={entry.id}
            className={`home-card home-card-${entry.id}`}
            onClick={() => enter(entry)}
          >
            <View className="home-art">
              <Image className="home-image" src={entry.image} mode="aspectFit" />
            </View>
            <View className="home-text">
              <Text className="home-name">{entry.title}</Text>
              <Text className="home-desc">{entry.subtitle}</Text>
            </View>
            <Text className="home-arrow">›</Text>
          </View>
        ))}
      </View>
    </View>
  )
}
