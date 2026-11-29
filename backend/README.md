# rua-cat backend

`rua-cat` 小程序的统一后端服务，Rust + axum 实现。

它同时承载两部分能力：

1. **红薯猫（spcat）原版 API**：从 `../src/spcat/server.js` 逐模块移植，接口契约、JSON 结构、状态码一致，可直接替换 Node 服务。
2. **三个小游戏的统一服务**：微信小程序登录、用户身份、游戏记录、个人最佳、排行榜。

微信登录依赖远程仓库 [`wechat-rs`](https://github.com/sternelee/wechat-rs) 的 `wechat_weapp` 模块：

```toml
wechat_weapp = { git = "ssh://git@github.com/sternelee/wechat-rs.git", branch = "main" }
```

## 运行

```bash
cd backend
cargo run --release                      # 默认 http://localhost:3000
PORT=8080 cargo run --release            # 换端口
```

微信小程序登录需要注入 appid / secret（**只进环境变量，不进库、不进日志**）：

```bash
cd backend
SPCAT_WEAPP_APPID=wx... \
SPCAT_WEAPP_SECRET=... \
cargo run --release
```

> 红薯猫相关环境变量沿用 `SPCAT_*` 前缀，保持和 Node 参考实现一致。

可选环境变量：

| 变量 | 默认 | 含义 |
| --- | --- | --- |
| `PORT` | `3000` | HTTP 端口 |
| `SPCAT_DATA_DIR` | `./data` | `db.json` 所在目录 |
| `SPCAT_PUBLIC_DIR` | `<crate>/public` | 网页版静态资源目录（不存在则只提供 API） |
| `SPCAT_WEAPP_APPID` | — | 微信小程序 appid |
| `SPCAT_WEAPP_SECRET` | — | 微信小程序 secret |
| `SPCAT_WEAPP_TOKEN_TTL_MS` | 30 天 | 登录 token 有效期 |
| `SPCAT_GAME_RATE_PER_MIN` | `10` | 每用户每游戏每分钟最多提交次数 |
| `SPCAT_VIDEO_DIR` | `backend/videos` | 猫视频文件目录 |
| `SPCAT_AVATAR_DIR` | `<public_dir>/avatars` | 微信用户头像保存目录（默认即静态服务的 `/avatars/*`） |
| `SPCAT_FREE_EVERY_MS` | `0` | 红薯猫免费红薯冷却（0 = 不限制） |
| `SPCAT_TOKEN_READY` | 关 | 置 `1` 表示 $SPCat 已上线 |
| `SPCAT_MINT` | — | $SPCat mint 地址 |
| `SPCAT_TZ_OFFSET_MIN` | `420` | 红薯猫每日重置时区（UTC+7） |

静态资源由小程序构建自动同步：

```bash
cd mapp
pnpm build:weapp
```

构建会把 `../src/spcat/public` 镜像到 `backend/public`，并把撸猫素材生成到 `backend/public/cat-sim`。后端默认提供 `/cat/*`、`/props/*`、`/bg/*`、`/cat-sim/*`、`/brush/*`、`/entry/*` 和网页版。需要改用其他目录时再设置 `SPCAT_PUBLIC_DIR`。

## 模块结构

| 文件 | 职责 |
| --- | --- |
| `config.rs` | 环境变量 + 红薯猫游戏规则 |
| `model.rs` | 红薯猫玩家、微信用户、token、游戏记录 |
| `store.rs` | JSON 持久化、事件环、过期清理 |
| `players.rs` | 红薯猫游客、日切、排行榜、进度合并 |
| `auth.rs` | scrypt 密码、cookie、会话 |
| `solana.rs` | base58 + ed25519 钱包验签 |
| `api.rs` | 红薯猫 `/api/*` 处理器 |
| `static_files.rs` | 静态资源 + 缓存头 |
| `weapp_auth.rs` | 微信登录、Bearer token、昵称 / 头像修改 |
| `games.rs` | 三游戏提交、历史、排行榜 |
| `spcat_weapp.rs` | 微信端红薯猫：绑定 Player、喂食、累计分数同步到 spcat 排行榜 |
| `state.rs` | 共享状态、限流、code2Session 注入 |

## 微信小程序登录

小程序端先调用 `wx.login()` 拿临时 `code`，再交给后端：

```ts
const { code } = await Taro.login()
const res = await Taro.request({
  url: `${API_BASE}/api/weapp/login`,
  method: 'POST',
  data: { code, nickname: '可选昵称' },
})
// res.data = { token, user, isNew, expiresAt }
```

之后请求统一带：

```http
Authorization: Bearer <token>
```

服务端流程：`code2Session → openid → upsert user → 签发自有 token`。
微信返回的 `session_key` **不落库、不返回、不记日志**；数据库只保存 token 的 SHA-256 哈希。

登录接口：

```
POST /api/weapp/login    { code, nickname? } → { token, user, isNew, expiresAt }
GET  /api/weapp/me       Bearer              → { user }
POST /api/weapp/logout   Bearer              → { ok: true }
```
```

### 昵称与头像

```
POST /api/weapp/profile  Bearer  { nickname }            → { user: { id, nickname, avatarUrl, createdAt, lastLoginAt } }
POST /api/weapp/avatar   Bearer  multipart 字段 `avatar`  → { avatarUrl: "/avatars/<uuid>.<ext>" }
```

- 昵称去掉首尾空白后需为 1–24 个字符，否则 `400`；每用户每分钟最多改 5 次，超限 `429`（带 `retry-after`）。改名会同步到已绑定的红薯猫 Player。
- 头像只接受 PNG / JPG / WebP，按**文件头**判断类型（不看扩展名和 Content-Type），最大 2MB，超限 `413`；文件名用 uuid + 检测到的扩展名，保存在 `SPCAT_AVATAR_DIR`（默认 `<public_dir>/avatars`，由静态服务以 `/avatars/*` 提供，属运行时数据，不进 git）。
- 每个用户只保留最新一张：新头像落盘后删除旧的本地文件。`avatarUrl` 是相对路径，前端拼 `API_BASE` 展示；没上传过时为空字符串 `""`。
- `GET /api/weapp/login`、`/api/weapp/me`、`/api/weapp/profile` 的 `user` 以及排行榜 `top[]` 行都带 `avatarUrl`。

小程序端上传用 `Taro.uploadFile`：

```ts
const res = await Taro.uploadFile({
  url: `${API_BASE}/api/weapp/avatar`,
  filePath: tempFilePath,
  name: 'avatar',
  header: { Authorization: `Bearer ${token}` },
})
// JSON.parse(res.data) = { avatarUrl: '/avatars/xxxx.png' }
// 展示：<Image src={`${API_BASE}${avatarUrl}`} />
```

## 猫视频

把视频放进 `backend/videos/`（推荐 H.264 + AAC 的 MP4），可选放同名封面：

```text
backend/videos/
├── 可爱小猫.mp4
├── 猫咪打滚.mp4
└── 猫咪打滚.webp
```

```
GET /api/videos       → { videos: [{ id, title, url, poster? }], notice }  随机顺序
GET /videos/:file     → 视频/封面，支持 Range，可拖动进度
```

目录和文件名会自动生成清单；文件名即标题，`_` 和 `-` 显示为空格。
视频文件默认不提交 git（`backend/videos/*` 已忽略），目录说明会保留。

## 三游戏记录 API

游戏 id：`cat`（撸猫模拟器）、`spcat`（红薯猫）、`brush`（Brush Nooli）。

```
GET  /api/games                              → 三游戏元信息与边界
POST /api/games/:game/scores                 Bearer；提交一次成绩
GET  /api/games/:game/records/me?limit=20    Bearer；我的最近记录
GET  /api/games/:game/leaderboard?limit=50   可匿名；排行榜
```

提交示例：

```json
{
  "score": 128,
  "durationMs": 45000,
  "clientTs": 1795826210400,
  "submissionId": "9f1c2d3e-4a5b-6c7d-8e9f-0123456789ab"
}
```

响应：

```json
{
  "recordId": "...",
  "best": { "score": 128, "recordId": "...", "achievedAt": 1795826211000 },
  "isNewBest": true,
  "rank": 1,
  "deduplicated": false
}
```

规则：

- `score` 必须是整数，范围 `0..=10_000_000`
- `durationMs` 可选，范围 `0..=86_400_000`
- `submissionId` 必填，同一用户同一游戏重复提交会返回首次结果（安全重试）
- 每用户每游戏只保留最近 20 条记录；个人最佳单独长期保存
- 每用户每游戏默认每分钟最多提交 10 次，超限返回 `429 + Retry-After`

## 重要：分数信任边界

**客户端上传的分数不可信。这个服务不承诺、也不暗示能识别伪造分数。**

目前只做：

- 微信登录身份绑定（违规可封禁）
- 分数/时长硬边界校验
- 提交限流
- `submissionId` 幂等去重
- 服务端时间戳与原始字段留痕

如果要真正防作弊，后续只能做「服务端权威计算」或「完整回放 + 服务端重放验证」；客户端签名之类的方案没有实际意义。

## 红薯猫原版 API

```
GET    /api/me             → { me, now, rules }      (自动创建游客)
POST   /api/auth/register  → { id, name }            (继承游客进度)
POST   /api/auth/login     → { id, name }
POST   /api/auth/logout    → { ok: true }
POST   /api/visit          → { ok: true }
GET    /api/stats?since=N  → { totals…, leaderboard, me, events, seq }
POST   /api/feed           → { feeds, kind, me }     (游客可喂)
GET    /api/wallet         → { message }             (签名用 nonce)
POST   /api/wallet         → { me }                  (绑定，校验 ed25519 签名)
DELETE /api/wallet         → { me }                  (解绑)
POST   /api/checkin        → { me, usd, readyAt }
POST   /api/buy/quote      → tokenReady 为假时 400
POST   /api/buy/confirm    → tokenReady 为假时 400
GET    /api/health         → { ok: true }
```

## 微信端红薯猫接口

微信用户通过 Bearer token 使用红薯猫，与网页版 Cookie 会话完全独立。首次访问会把用户绑定到一个 `guest: false` 的红薯猫 Player（昵称未提供时自动生成，`name_lower` 固定为唯一的 `weapp_<user.id>`），绑定关系保存在用户的 `spcatPlayerId` 字段（`serde(default)`，旧 `db.json` 可直接加载）。

```
GET  /api/weapp/spcat/me    Bearer → { me, feeds, rules, now, best }   首次调用自动创建并绑定 Player
POST /api/weapp/spcat/feed  Bearer → { feeds, kind, me, best }         沿用 /api/feed 的免费额度/库存规则；无红薯 429
```

- `me` 与旧 `/api/me` 的 `me` 结构一致（`guest` 恒为 `false`）；`feeds` 是累计喂食次数，`best` 是 `{ score, rank }` 或 `null`。
- 每次喂食先按日切重置免费额度，再按「免费额度 → 库存」顺序扣减；累计 `feeds` 写入 `game_bests["spcat:<userId>"]` 并追加一条 `GameRecord`（每用户保留最近 20 条），所以 `GET /api/games/spcat/leaderboard` 无需改动即可展示累计分数，并返回当前用户的 `me.rank`。
- 喂食事件同样进入事件环（`/api/stats?since=` 可见）；绑定后的 Player 是非游客，会计入 `/api/stats` 的 `totalPlayers` 与喂食排行榜。
- 红薯猫禁止通过 `/api/games/spcat/scores` 手动写高分，只允许服务端按实际喂食累计；刷猫挑战仍走该提交接口并做幂等、限流和合理性校验。

## 测试

```bash
cd backend
cargo test
```

- **单元测试**：配置、日切、排行榜、事件环、base58、ed25519、cookie、路径穿越、登录限流、游戏白名单、bests 排序、Player 绑定、记录裁剪等。
- **Node 契约集成测试**：照搬 `smoke-test.js`，覆盖游客、喂食、注册继承、校验、钱包守卫、登出、访问计数。
- **微信/三游戏集成测试**：用 fake code2Session 覆盖登录、token 哈希、过期 token、三游戏提交、幂等、限流、榜单、记录裁剪，不访问外网。
- **微信端红薯猫集成测试**：首次 `me` 创建并持久化绑定、重复 `me` 不重复建 Player、喂食累计与 spcat 排行榜排名、免费额度/冷却/库存扣减、记录裁剪、未授权与封禁拒绝、旧 Cookie 接口共存。

## 持久化与部署约束

数据仍是单文档 JSON（tmp + rename 原子写，200ms 防抖 flush）：

- 用户、token 哈希、游戏记录、个人最佳都会持久化
- 限流窗口只在内存，重启清零
- **不要多实例共用同一个 data 目录**；需要多实例或更大查询量时迁 SQLite
- 新字段全部 `serde(default)`，旧 `db.json` 可以无损加载

## 与 Node 红薯猫版的兼容性

**可以直接替换**，包括已有数据：

- scrypt 参数与输出和 Node `crypto.scryptSync` 逐字节一致（有测试锁定）
- `db.json` 原字段结构不变，新增字段均为可选默认
- 原 `/api/me`、`/api/feed` 等响应结构不变
