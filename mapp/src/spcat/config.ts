/**
 * 红薯猫后端地址与统一后端共用 src/config.ts。
 * - 生产环境使用 https://ruacat.leeapps.cn
 * - 本地调试可临时改回 http://localhost:3000
 */
import { API_BASE } from '../config'

export { API_BASE }

/** 静态资源(猫模型/贴图/手型/背景)统一从后端服务器加载,小程序包保持极小。 */
export const asset = (path: string) => `${API_BASE}${path}`
