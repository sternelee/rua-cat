/**
 * 小程序统一后端地址。
 *
 * - 微信开发者工具：保持 http://localhost:3000，并勾选「不校验合法域名」
 * - 真机调试：改成电脑的局域网 IP，例如 http://192.168.1.10:3000
 * - 生产：必须是 HTTPS，并加入 request/downloadFile 合法域名
 */
export const API_BASE = 'http://localhost:3000'

/** 撸猫模拟器素材命名空间，避免和红薯猫的 /cat/* 冲突。 */
export const CAT_ASSET_BASE = `${API_BASE}/cat-sim`

/** 首页入口图也统一由后端提供。 */
export const ENTRY_ASSET_BASE = `${API_BASE}/entry`
