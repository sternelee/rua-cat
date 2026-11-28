import { useCallback, useEffect, useState } from 'react'
import { Image, Swiper, SwiperItem, Text, Video, View } from '@tarojs/components'
import Taro, { useDidHide, useDidShow, useShareAppMessage } from '@tarojs/taro'
import { API_BASE } from '../../config'
import { goHome, safeInset, css } from '../../utils/inset'
import './index.scss'

type CatVideo = {
  id: string
  title: string
  url: string
  poster?: string | null
}

type Status = 'loading' | 'ready' | 'empty' | 'failed'

const absolute = (path: string) => (/^https?:\/\//.test(path) ? path : `${API_BASE}${path}`)
const displayTitle = (title: string) => (/[\u4e00-\u9fff]/.test(title) ? title : '猫咪视频')

export default function Videos() {
  const [inset] = useState(safeInset)
  const [videos, setVideos] = useState<CatVideo[]>([])
  const [current, setCurrent] = useState(0)
  const [status, setStatus] = useState<Status>('loading')
  const [visible, setVisible] = useState(true)

  const load = useCallback(async () => {
    setStatus('loading')
    try {
      const response = await Taro.request<{ videos?: CatVideo[] }>({
        url: `${API_BASE}/api/videos`,
        method: 'GET',
      })
      if (response.statusCode >= 400) throw new Error('视频清单加载失败')
      const list = response.data.videos ?? []
      setVideos(list)
      if (!list.length) {
        setStatus('empty')
        return
      }
      // 后端已经随机排序；这里再随机选一个作为开场视频。
      setCurrent(Math.floor(Math.random() * list.length))
      setStatus('ready')
    } catch (error) {
      console.error('[视频] 清单加载失败', error)
      setStatus('failed')
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  useDidShow(() => setVisible(true))
  useDidHide(() => setVisible(false))

  useShareAppMessage(() => ({
    title: '来随机看一只猫 🐱',
    path: '/pages/videos/index',
  }))

  const active = videos[current]

  return (
    <View className="cat-videos">
      <View
        className="video-topbar"
        style={css({ paddingTop: `${inset.top + 8}px` })}
      >
        <View className="video-back" onClick={goHome} ariaLabel="返回">
          <Text>‹</Text>
        </View>
        <View className="video-heading">
          <Text className="video-heading-title">猫视频</Text>
          <Text className="video-heading-sub">上下滑动换一只</Text>
        </View>
        <View className="video-shuffle" onClick={load}>
          <Text>换一批</Text>
        </View>
      </View>

      {status === 'loading' && (
        <View className="video-state">
          <Text>正在找猫…</Text>
        </View>
      )}

      {status === 'empty' && (
        <View className="video-state">
          <Text>还没有猫视频</Text>
          <Text className="video-state-sub">
            稍后再来看看吧
          </Text>
          <View className="video-retry" onClick={load}>
            <Text>重试</Text>
          </View>
        </View>
      )}

      {status === 'failed' && (
        <View className="video-state">
          <Text>视频加载失败</Text>
          <Text className="video-state-sub">请确认后端已启动，再重试一次</Text>
          <View className="video-retry" onClick={load}>
            <Text>重试</Text>
          </View>
        </View>
      )}

      {status === 'ready' && (
        <Swiper
          className="video-swiper"
          vertical
          circular
          current={current}
          duration={240}
          easingFunction="easeOutCubic"
          onChange={(event: any) => setCurrent(Number(event?.detail?.current ?? 0))}
        >
          {videos.map((video, index) => (
            <SwiperItem key={video.id} className="video-slide">
              {index === current ? (
                <Video
                  className="video-player"
                  src={absolute(video.url)}
                  poster={video.poster ? absolute(video.poster) : undefined}
                  autoplay={visible}
                  loop
                  controls
                  showCenterPlayBtn
                  showPlayBtn={false}
                  showFullscreenBtn={false}
                  showProgress={false}
                  showBottomProgress={false}
                  showMuteBtn={false}
                  enablePlayGesture
                  enableProgressGesture
                  objectFit="contain"
                  autoPauseIfNavigate
                  autoPauseIfOpenNative
                  nativeProps={{ playsInline: true, 'webkit-playsinline': true }}
                  onError={() => Taro.showToast({ title: '这个视频加载失败', icon: 'none' })}
                />
              ) : (
                <View className="video-placeholder">
                  {video.poster && (
                    <Image className="video-poster" src={absolute(video.poster)} mode="aspectFit" />
                  )}
                </View>
              )}
            </SwiperItem>
          ))}
        </Swiper>
      )}

      {active && status === 'ready' && (
        <View className="video-caption">
          <Text className="video-caption-title">{displayTitle(active.title)}</Text>
          <Text className="video-caption-meta">
            {current + 1} / {videos.length} · 上下滑动切换
          </Text>
        </View>
      )}
    </View>
  )
}
