/**
 * three-platformize 平台注入 + 渲染器 / 场景 / 相机 / 灯光。
 *
 * 小程序没有 document / window，three 内部要用的 rAF、createElement('canvas')、
 * URL、Blob 全部由 three-platformize 的 WechatPlatform 用 canvas 节点包一层最小实现，
 * 所以必须先 `THREE.PLATFORM.set(platform)`，再 new WebGLRenderer。
 *
 * 两个坑：
 * 1. `src/WechatPlatform` 里只有**命名导出** `export class WechatPlatform`，
 *    网上示例的 `import WechatPlatform from '...'` 在当前版本会拿到 undefined，
 *    这里用命名导入。（`three-platformize` 主入口走 package.json 的 module 字段
 *    build/three.module.js，子路径走 src/ 下的 ESM 源码，小程序构建能正常解析。）
 * 2. 退出页面一定要 `THREE.PLATFORM.dispose()`：它会把注入的 window/document 置空，
 *    并且把 canvas 宽高清零（缓解 iOS 内存泄漏）。之后再进页面重新 set 一次即可。
 */
import * as THREE from 'three-platformize'
// eslint-disable-next-line import/no-unresolved
import { WechatPlatform } from 'three-platformize/src/WechatPlatform'
import { pixelRatio } from '../../../utils/system'

export interface RoomSetup {
  /** 微信 canvas 节点（原样保留，rAF 走它） */
  canvas: any
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  /** 画布 CSS 尺寸（逻辑像素），触摸坐标就是相对它的 */
  width: number
  height: number
  dpr: number
  resize: (width: number, height: number) => void
  dispose: () => void
}

/** 阴影贴图：原版 2048，mini 端降到 1024，地面投影仍然清楚 */
const SHADOW_MAP = 1024

export function createRoomSetup(canvas: any, width: number, height: number): RoomSetup {
  const platform = new WechatPlatform(canvas, width, height)
  THREE.PLATFORM.set(platform)

  // 设备像素比封顶 2：3x 屏上用 2 已经看不出锯齿，但帧率差很多
  const dpr = Math.min(2, pixelRatio(2))
  let renderer: THREE.WebGLRenderer
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
    renderer.setPixelRatio(dpr)
    renderer.setSize(width, height)
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.outputEncoding = THREE.sRGBEncoding
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.06
  } catch (e) {
    // 拿不到 WebGL 上下文：把平台拆掉，页面那边会提示重进
    THREE.PLATFORM.dispose?.()
    throw e
  }

  // --- 场景与相机 -----------------------------------------------------------------
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0xf6ebe0)
  scene.fog = new THREE.Fog(0xf6ebe0, 14, 28)

  const camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 60)
  camera.position.set(0, 3, 4.8)
  camera.lookAt(0, 0.52, 0)

  // --- 三点光 ---------------------------------------------------------------------
  const hemiLight = new THREE.HemisphereLight(0xfff6eb, 0xd4b598, 0.78)
  scene.add(hemiLight)

  const sunLight = new THREE.DirectionalLight(0xfff0d4, 1.45)
  sunLight.position.set(4.5, 7.5, -2.5)
  sunLight.castShadow = true
  sunLight.shadow.mapSize.width = SHADOW_MAP
  sunLight.shadow.mapSize.height = SHADOW_MAP
  sunLight.shadow.camera.near = 1
  sunLight.shadow.camera.far = 20
  const shadowRadius = 6
  sunLight.shadow.camera.left = -shadowRadius
  sunLight.shadow.camera.right = shadowRadius
  sunLight.shadow.camera.top = shadowRadius
  sunLight.shadow.camera.bottom = -shadowRadius
  sunLight.shadow.bias = -0.0005
  scene.add(sunLight)

  const rimLight = new THREE.DirectionalLight(0xffeedd, 0.45)
  rimLight.position.set(-4, 3.5, 4)
  scene.add(rimLight)

  let disposed = false

  return {
    canvas,
    renderer,
    scene,
    camera,
    width,
    height,
    dpr,
    // 横竖屏切换：只改相机比例和渲染尺寸，不动画布以外的任何状态
    resize: (nextWidth: number, nextHeight: number) => {
      if (disposed || nextWidth <= 0 || nextHeight <= 0) return
      camera.aspect = nextWidth / nextHeight
      camera.updateProjectionMatrix()
      renderer.setSize(nextWidth, nextHeight)
    },
    dispose: () => {
      if (disposed) return
      disposed = true
      try {
        renderer.dispose()
      } catch {}
      // 顺序很重要：先放掉 renderer，再让平台清空注入的 window/document
      THREE.PLATFORM.dispose?.()
    },
  }
}
