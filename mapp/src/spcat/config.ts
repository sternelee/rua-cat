/**
 * 红薯猫后端地址与统一后端共用 src/config.ts。
 * - 微信开发者工具:保持 http://localhost:3000,勾选"不校验合法域名"
 * - 真机调试:改成电脑的局域网 IP,如 http://192.168.1.10:3000
 * - 生产:必须是 HTTPS 域名并配置到 request 合法域名
 */
import { API_BASE } from '../config'

export { API_BASE }

/** 静态资源(猫模型/贴图/手型/背景)统一从后端服务器加载,小程序包保持极小。 */
export const asset = (path: string) => `${API_BASE}${path}`
