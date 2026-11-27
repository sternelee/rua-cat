/**
 * 全局配置。
 * API_BASE 指向 replica 后端(仓库 src/spcat/server.js，根目录 `npm start`)。
 * - 微信开发者工具:保持 http://localhost:3000,勾选"不校验合法域名"(project.config.json 已设 urlCheck:false)
 * - 真机调试:改成电脑的局域网 IP,如 http://192.168.1.10:3000
 * - 生产:必须是 HTTPS 域名并配置到小程序 request 合法域名
 */
export const API_BASE = 'http://localhost:3000'

/** 静态资源(猫模型/贴图/手型/背景)统一从后端服务器加载,小程序包保持极小。 */
export const asset = (path: string) => `${API_BASE}${path}`
