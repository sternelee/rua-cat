# Brush Nooli 🐱🪥

> 本目录（`src/brushnooli/`）是 Brush Nooli 刷猫小游戏的网页版，从独立的
> `brushnooli` 仓库迁入本仓库，代码原样保留。
> 小程序版在 `mapp/src/packages/brush/`（分包页面），引擎逻辑与本目录一致。

## 玩法

按住睡着的橘猫来回刷毛攒分。刷到第 5~10 下（随机）它会察觉：

1. **警觉**（0.5s）——猫竖起耳朵，屏幕提示「猫好像注意到了…」
2. **哈气**（1.8s）——提示「快住手！」
3. 这 1.8 秒内**松手**就没事，回到睡觉状态继续刷
4. 还按着 → **扑咬**（0.78s 的放大镜头）→ Game Over

每 20 分升一级「危险等级」，纯装饰，不影响难度。

## 运行

纯静态、零依赖，Node 18+：

```sh
python3 -m http.server 8001
# 打开 http://localhost:8001
```

（要在仓库根目录起服务的话，访问 `http://localhost:8000/src/brushnooli/`。）

## 结构

```
index.html            页面骨架 + 全部样式（舞台、HUD、便签结算层）
assets/               猫三态、刷子、Logo、四段音效
src/
  main.js             入口：把引擎、视图、音频、输入接起来
  config.js           阶段名、素材路径、所有手感参数（TUNING）
  core/
    engine.js         状态机 + 计分（不碰 DOM，靠 hooks 对外发事件）
    state.js          初始状态
    geometry.js       舞台布局数学 + 猫身命中判定（椭圆）
    particles.js      毛发粒子、背景灰尘
  render/
    canvas.js         灰尘 / 毛发两个画布绘制器
    view.js           DOM 视图：把引擎状态贴到页面上
  input.js            指针 / 触摸事件 → 游戏意图
  audio.js            <audio> 懒加载、开关、一次性音效
  storage.js          最高分（localStorage，失败不致命）
```

依赖方向单向：`config → state/geometry/particles → engine → main`，
`render/` 和 `audio.js` 只被 `main.js` 使用，引擎本身不知道 DOM 的存在。

## 移植到小程序时改了什么

| 网页版 | 小程序版（`mapp/src/packages/brush/`） |
| --- | --- |
| `<img>` 猫 + 灰尘/毛发两张 canvas 叠层 | 全部画进**同一张** 2d canvas，绘制顺序即层级 |
| DOM HUD（分数、提示、危险等级） | 少量 `View`/`Text` 覆盖层，字号按舞台宽度算 |
| `requestAnimationFrame`（window） | `canvas.requestAnimationFrame`（小程序节点自带） |
| `new Image()` | `canvas.createImage()` |
| `<audio>` + autoplay 规则 | `Taro.createInnerAudioContext()`，首次操作时 init |
| `localStorage` 最高分 | `Taro.getStorageSync` / `setStorageSync` |
| 鼠标 + 触摸 | `onTouchStart/Move/End/Cancel`，坐标用 `clientX/Y - 画布 rect` |

`core/` 五个文件（engine / state / geometry / particles / config）**逐行复用**，
只把 `import "../config.js"` 改成了同级的 `./config.js`。
