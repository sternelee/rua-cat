# rua-cat 小程序版（Taro + React）

一个包里装了两只猫，主界面两个入口：

| 入口 | 页面 | 来源 |
| --- | --- | --- |
| 撸猫模拟器 | `pages/index` | 本仓库网页版 `../index.html` 的移植，渲染引擎逐行一致 |
| 红薯猫 | `pages/spcat` | spcat.xyz 复刻项目的小程序版，并入前在独立仓库，代码原样迁移，只改了引用路径 |

## 运行

```bash
pnpm install
pnpm assets          # 把 ../src/assets.js 里的 AVIF 转成 WebP，并生成界面图标
pnpm dev:weapp       # 输出到 dist/，用微信开发者工具导入 mapp/dist
pnpm build:h5        # 浏览器版，方便快速验证撸猫页（红薯猫页依赖小程序 canvas，H5 跑不起来）
```

微信开发者工具：导入项目选中 `mapp/dist`，AppID 可用测试号。
`dist/assets/` 由构建脚本自动拷贝（`scripts/postbuild.mjs`），无需手动处理。

**红薯猫需要后端**：猫模型、贴图、排行榜、账号都走仓库 `src/spcat/server.js`
（在仓库根目录 `npm start`，默认 http://localhost:3000）。地址在 `src/spcat/config.ts`
的 `API_BASE` 里改；`project.config.json` 已设 `urlCheck: false`，开发者工具可直接请求 localhost；
真机调试改成电脑的局域网 IP，生产必须是 HTTPS 并配置到 request 合法域名。

## 结构

```
src/
├── pages/
│   ├── home/                # 主界面：两个入口卡片
│   ├── index/               # 撸猫模拟器：Canvas + 猫咪选择 + 体格面板 + 声音/月光/自动抚摸
│   └── spcat/               # 红薯猫主页面（从 spcat/mapp 迁入）
├── engine/                  # 撸猫渲染内核（从网页版 src/ 移植）
│   ├── scene.js             # 场景编排（原 main.js）：输入路由、物理、渲染循环
│   ├── platform.js          # 小程序适配：离屏画布、图片、模糊、启动自检（platform.h5.js 为浏览器版）
│   ├── blur.js              # 纯 JS 盒式模糊（小程序没有 ctx.filter）
│   ├── photos.js / audio.js / moonlight.js
│   ├── manifest.js          # 由 scripts/build-assets.mjs 生成
│   ├── cats/ hands/         # 毛发形变、尾巴、手部姿态（几乎原样复制）
├── spcat/                   # 红薯猫业务代码（从 spcat/mapp/src 迁入，原样）
│   ├── api.ts config.ts audio.ts phrases.ts
│   ├── cat/                 # WebGL 毛发猫引擎、GLSL、弹簧动画
│   └── components/Sheets.tsx
├── utils/inset.ts           # 刘海/胶囊避让、返回主页、内联样式工具
└── assets/                  # 撸猫的 WebP、头像、图标；assets/entry/ 是入口卡片图
scripts/
├── build-assets.mjs         # AVIF 切片 → WebP + 头像 + SVG 图标栅格化，生成 manifest
└── postbuild.mjs            # 把 src/assets 复制到 dist（Taro 的 copy 在 H5 端不生效）
```

两套页面互不干扰：小程序页面样式按页面隔离；撸猫页的类名都带 `rua-` 前缀，
主页用 `home-` 前缀，红薯猫沿用原来的 `.app` 根类名，H5 下同时加载也不会串样式。

内联样式统一用 `utils/inset.ts` 里的 `css()` 转成字符串再传给 `style`：
Taro 在 H5 把组件渲染成自定义元素，React 不会把 style 对象应用到自定义元素上，
小程序端两种写法都行，所以统一用字符串。

## 撸猫页功能对照（网页版 → 小程序版）

| 网页版 | 小程序版 |
| --- | --- |
| 13 只猫切换（圆形毛色色块，日文名） | 横向滑动的头像选择器（真实猫头裁切，`assets/thumb/`，中文名） |
| 猫の体格（大きさ / 胴の太さ） | 「体格」按钮（原 adjust 图标）上方弹出同样的面板：两端是小/大猫、细/胖猫图标，11 档滑杆，中点刻度；点面板外关闭，滑动中实时生效、松手保存 |
| 月明かり（亮/暗主题，记忆） | 月亮 / 太阳图标开关，`Taro.setStorageSync` 记忆 |
| ゴロゴロ音（默认关） | 喇叭图标开关（静音 / 带声波两态） |
| 全画面 / 横画面 | `pageOrientation: 'auto'`：手机横过来页面跟着转，舞台变 2:1，控制区收成右侧一列（尺寸按 1vh 内联计算，不受 rpx 基准影响） |
| 网页地址直达（`index.html`） | 主界面两张入口卡片进入；撸猫页左上角有返回键，从分享直达时返回键会重新打开主页 |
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
- 红薯猫页依赖小程序 canvas（`node.requestAnimationFrame` / `createImage`）与后端服务，
  只能在微信开发者工具 / 真机上运行，H5 预览会报 `requestAnimationFrame is not a function`。

## 界面图标

网页版的按钮图标是 `index.html` 里的内联 SVG symbol；小程序没有 `<use>`，
`scripts/build-assets.mjs` 在构建期把同一份 SVG 路径栅格化成 PNG（`src/assets/icons/`），
并按主题输出三种颜色：`dark`（浅色主题）、`light`（夜间）、`paper`（按钮按下时的浅色图标）。

## 素材来源

图片裁切坐标、手部贴图、呼噜声参数均来自仓库根目录的网页版 `src/`，
`scripts/build-assets.mjs` 复现了 `src/photos.js` 的贴图合成坐标。
