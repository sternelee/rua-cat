# rua-cat

一个仓库装了三个猫咪游戏和一个猫视频端：

| 目录 | 内容 | 运行 |
| --- | --- | --- |
| `index.html` + `src/*.js`、`src/cats/`、`src/hands/` | **撸猫模拟器网页版**（@zubububu 的复刻，纯静态、零依赖） | 任意静态服务器指向仓库根目录，如 `python3 -m http.server 8000` |
| `src/brushnooli/` | **Brush Nooli 网页版**（刷猫小游戏，纯静态、零依赖） | 静态服务器指向该目录，如 `python3 -m http.server 8001` |
| `mapp/` | **微信小程序版**（Taro 4 + React），主页四个入口：撸猫模拟器 / 红薯猫 / Brush Nooli / 猫视频 | 见 [mapp/README.md](mapp/README.md) |
| `src/spcat/` | **红薯猫网页版 + Node 参考后端**（spcat.xyz 复刻，零依赖 Node） | 仓库根目录 `npm start` → http://localhost:3000 ，详见 [src/spcat/README.md](src/spcat/README.md) |
| `backend/` | **Rust 统一后端**：微信登录、三游戏记录/排行榜、猫视频清单/流媒体、红薯猫兼容 API；远程依赖 `wechat-rs` 的 code2Session | `cd backend && cargo run --release` → http://localhost:3000 ，详见 [backend/README.md](backend/README.md) |

```
rua-cat/
├── index.html  src/        撸猫网页版（猫咪贴图、毛发形变、手、呼噜声都在这里）
├── src/brushnooli/         Brush Nooli 网页版（刷猫小游戏：引擎 + 画布渲染 + 音效）
├── src/spcat/              红薯猫：Node 参考后端 + public/ 网页版
├── backend/                Rust 统一后端（微信登录 + 三游戏记录 + 红薯猫兼容 API）
├── architecture.test.mjs   网页版的模块边界 / 资源完整性测试：node --test
├── source.test.mjs
└── package.json            npm start（Node 参考后端）/ npm test
└── mapp/                   小程序（三个入口，刷猫走分包）
    ├── src/engine/         撸猫渲染内核，从网页版逐行移植
    └── src/packages/brush/ Brush Nooli 分包：引擎 + 画布渲染 + 素材
```

撸猫网页版与小程序版共用同一套素材（`mapp/scripts/build-assets.mjs` 从 `src/assets.js`
转码出 WebP），产物写到 `backend/public/cat-sim/`，由 Rust 后端通过 `/cat-sim/*` 提供。`pnpm assets` 带哈希缓存，源文件或脚本未变化时自动跳过；需要强制重建时运行 `ASSET_FORCE=1 pnpm assets`。
Brush Nooli 的素材独立放在 `mapp/src/packages/brush/assets/`，随分包一起发布。
