# rua-cat

一个仓库装了两只猫的三个端：

| 目录 | 内容 | 运行 |
| --- | --- | --- |
| `index.html` + `src/*.js`、`src/cats/`、`src/hands/` | **撸猫模拟器网页版**（@zubububu 的复刻，纯静态、零依赖） | 任意静态服务器指向仓库根目录，如 `python3 -m http.server 8000` |
| `mapp/` | **微信小程序版**（Taro 4 + React），主页两个入口：撸猫模拟器 / 红薯猫 | 见 [mapp/README.md](mapp/README.md) |
| `src/spcat/` | **红薯猫网页版 + 后端**（spcat.xyz 复刻，零依赖 Node），小程序里的红薯猫也连它 | 仓库根目录 `npm start` → http://localhost:3000 ，详见 [src/spcat/README.md](src/spcat/README.md) |
```
rua-cat/
├── index.html  src/        撸猫网页版（猫咪贴图、毛发形变、手、呼噜声都在这里）
├── src/spcat/              红薯猫：server.js（/api/*）+ server/ 后端模块 + public/ 网页版
├── architecture.test.mjs   网页版的模块边界 / 资源完整性测试：node --test
├── source.test.mjs
├── package.json            npm start（红薯猫后端）/ npm test
└── mapp/                   小程序（两个入口）
    └── src/engine/         撸猫渲染内核，从网页版逐行移植
```

撸猫网页版与小程序版共用同一套素材（`mapp/scripts/build-assets.mjs` 从 `src/assets.js`
转码出小程序用的 WebP），网页版改了素材后记得在小程序里跑一次 `pnpm assets`。
