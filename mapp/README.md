# rua-cat 小程序版（Taro + React）

网页版 `../index.html` 的微信小程序移植。渲染算法与交互手感尽量与网页版逐行一致，
差异都在平台边界上：画布、图片、音频、指针事件。

## 运行

```bash
pnpm install
pnpm assets          # 把 ../src/assets.js 里的 AVIF 转成 WebP（产物在 src/assets/）
pnpm dev:weapp       # 输出到 dist/，用微信开发者工具导入 mapp/dist
pnpm build:h5        # 浏览器版，方便快速验证渲染（dist/index.html）
```

微信开发者工具：导入项目选中 `mapp/dist`，AppID 可用测试号。
`dist/assets/` 由构建自动拷贝，无需手动处理。

## 结构

```
src/
├── engine/                  # 从网页版 src/ 移植来的渲染内核
│   ├── scene.js             # 场景编排（原 main.js）：输入路由、物理、渲染循环
│   ├── platform.js          # 小程序适配：离屏画布、图片、模糊、启动自检（platform.h5.js 为浏览器版）
│   ├── blur.js              # 纯 JS 盒式模糊（小程序没有 ctx.filter）
│   ├── photos.js            # 按名载入猫/房间/手的贴图
│   ├── audio.js             # 呼噜声：同一套 DSP，小程序端出 WAV 交给 InnerAudioContext
│   ├── moonlight.js         # 月光
│   ├── manifest.js          # 由 scripts/build-assets.mjs 生成
│   ├── cats/                # 毛发形变、尾巴、胡须层（几乎原样复制）
│   └── hands/               # 手部姿态、接触阴影（几乎原样复制）
├── assets/                  # 27 张 WebP + 13 张头像（构建产物，约 1 MB）
└── pages/index/             # 页面：Canvas + 猫咪选择 + 体型滑杆 + 声音/月光/自动抚摸 + 横屏布局
scripts/build-assets.mjs     # AVIF 切片 → WebP，并生成 manifest
```

## 移植时改了什么

| 网页版 | 小程序版 |
| --- | --- |
| `document.createElement("canvas")` | `platform.createCanvas()` → `Taro.createOffscreenCanvas({type:'2d'})` |
| `new Image()` + Blob/AVIF | 构建期转 WebP，`canvas.createImage()` 读代码包路径 |
| `ctx.filter = "blur(npx)"` | `softBlur()`：`blur.js` 的预乘 alpha 盒式模糊 |
| `AudioContext` 合成 9s 缓冲 | 同参数生成 WAV，写进 `USER_DATA_PATH`，`InnerAudioContext` 循环 + 音量跟随 |
| Pointer Events（含笔压、鼠标悬停） | 触摸事件，取 `touch.x/y`（画布内 CSS px） |
| 键盘 Space/T、全屏、URL 主题参数、aria | 换成一键「なでる / しっぽ」自动抚摸与页面内开关（React 承担） |
| `ResizeObserver` | `Taro.onWindowResize` → `scene.resize()` |

`scene.js` 里的 `route / tailPickup / move / paint` 等函数是网页版逐行搬过来的，
包括毛发阻尼、尾巴抓取状态机、手的混合过渡，没有重写手感。

## 页面功能对照（网页版 → 小程序版）

| 网页版 | 小程序版 |
| --- | --- |
| 13 只猫切换（圆形毛色色块，日文名） | 横向滑动的头像选择器（真实猫头裁切，`assets/thumb/`，中文名） |
| 猫の体格（大きさ / 胴の太さ） | 「体格」按钮（原 adjust 图标）上方弹出同样的面板：两端是小/大猫、细/胖猫图标，11 档滑杆，中点刻度；点面板外关闭，滑动中实时生效、松手保存 |
| 月明かり（亮/暗主题，记忆） | 月亮 / 太阳图标开关，`Taro.setStorageSync` 记忆 |
| ゴロゴロ音（默认关） | 喇叭图标开关（静音 / 带声波两态） |
| 全画面 / 横画面 | `pageOrientation: 'auto'`：手机横过来页面跟着转，舞台变 2:1，控制区收成右侧一列（尺寸按 1vh 内联计算，不受 rpx 基准影响） |
| 键盘 Space / T 自动抚摸 | 「なでる」「しっぽ」按钮（同一套 `autoPet` 轨迹） |
| 载入失败时的「読み込み直す」 | 失败遮罩里的同名按钮，重新走一遍启动流程 |
| aria-live 播报「〇〇を選択」 | 底部一行状态文字 |
| `visibilitychange` 暂停 | `useDidShow / useDidHide` 暂停、呼噜声立即归零、保存设置；回前台恢复播放 |
| 按主题改写 `<meta name="theme-color">` | `setNavigationBarColor` / `setBackgroundColor`：状态栏文字与页面背景跟随亮暗 |
| 横屏舞台顶部裁 10%（`--top-crop`） | `scene.resize({ topCrop: 0.1 })`，画面同样上移 |
| 触摸/笔压力（`e.pressure`） | 读 `touch.force`，设备支持时有同样的「用力按」手感 |
| `@zubububu` 作者链接 | 页脚文字（小程序不能开外链） |
| — | 分享给好友 / 朋友圈（`useShareAppMessage`） |
| — | 自定义导航栏：按胶囊按钮位置避开刘海；竖屏时整块内容垂直居中 |
| 日文 UI | 全部改为中文（猫名、按钮、提示、页面标题、分享标题） |

## 已知限制

- **离屏画布是硬前提**：猫毛、手、阴影都画在离屏层上，再合成到主画布。
  启动时会自检（`probeCompositing`），不支持就直接给出提示，不会白屏。
  需要基础库 2.16.1+。
- **毛发形变走 CPU 通道**（与网页版在没有 WebGL 时的回退路径完全相同）：
  `CoatSurface` 按瓦片做逆映射 + 重采样，输出分辨率跟画布一致。
  `scene.js` 里 `rasterWidth()` 控制贴图采样宽度（默认按画布宽度 420–960 px 自适应），
  低端机可以调小。网页版的 WebGL 通道代码保留在 `coat-surface.js` 里，
  但小程序的 WebGL 离屏层贴不回 2D 图层（真机表现不一致），所以 `createScene({ webgl: false })` 默认关闭。
- AVIF 在小程序端解码不稳，因此全部转 WebP（`ASSET_QUALITY` 可调）。
  主包体积因此接近 1.7 MB，接近 2 MB 上限；继续加猫要改用分包。
- 与网页版一致：触摸时命中点上移约 90px（`touchLift`），手指落在手掌位置、指尖才是命中点，
  所以抓尾巴要摸在尾巴**下方**一点；从背上往右划到尾巴上也能直接抓住。
- 触摸坐标统一用 `clientX/Y - 画布 boundingClientRect` 换算，不依赖 canvas 事件自带的 `x/y`。
- 横屏依赖系统旋转（`pageOrientation: auto`），不能像网页版那样在竖屏下强制旋转 90°。

## 界面图标

网页版的按钮图标是 `index.html` 里的内联 SVG symbol；小程序没有 `<use>`，
`scripts/build-assets.mjs` 在构建期把同一份 SVG 路径栅格化成 PNG（`src/assets/icons/`），
并按主题输出三种颜色：`dark`（浅色主题）、`light`（夜间）、`paper`（按钮按下时的浅色图标）。

## 素材来源

图片裁切坐标、手部贴图、呼噜声参数均来自仓库根目录的网页版 `src/`，
`scripts/build-assets.mjs` 复现了 `src/photos.js` 的贴图合成坐标。
