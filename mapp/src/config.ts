/**
 * 小程序统一后端地址。
 *
 * 生产环境使用 HTTPS 域名，并需要加入微信后台的 request / downloadFile / uploadFile 合法域名
 * 本地调试可临时改回 http://localhost:3000。
 */
export const API_BASE = 'https://ruacat.leeapps.cn'

/** 撸猫模拟器素材命名空间，避免和红薯猫的 /cat/* 冲突。 */
export const CAT_ASSET_BASE = `${API_BASE}/cat-sim`

/** 首页入口图也统一由后端提供。 */
export const ENTRY_ASSET_BASE = `${API_BASE}/entry`
