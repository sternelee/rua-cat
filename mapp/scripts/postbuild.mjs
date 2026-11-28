/**
 * 把 src/assets 复制到 dist/assets。
 * Taro 的 copy 配置在小程序端可用，H5 端不生效，统一在构建后自己复制一次。
 */
import { cp, mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const from = join(root, "src", "assets");
const to = join(root, "dist", "assets");
await mkdir(to, { recursive: true });
await cp(from, to, { recursive: true });
console.log("assets → dist/assets");

// 刷猫分包：素材必须落在 dist/packages/brush/assets，页面按分包路径引用
const brushFrom = join(root, "src", "packages", "brush", "assets");
const brushTo = join(root, "dist", "packages", "brush", "assets");
await mkdir(brushTo, { recursive: true });
await cp(brushFrom, brushTo, { recursive: true });
console.log("brush assets → dist/packages/brush/assets");

// Rust 后端静态目录：小程序会向 localhost:3000 请求 /cat/*、/props/*、/bg/*。
// 每次构建都从 src/spcat/public 重新镜像，先清空避免已删除的旧素材残留。
const repoRoot = join(root, "..");
const backendPublicFrom = join(repoRoot, "src", "spcat", "public");
const backendPublicTo = join(repoRoot, "backend", "public");
await rm(backendPublicTo, { recursive: true, force: true });
await mkdir(backendPublicTo, { recursive: true });
await cp(backendPublicFrom, backendPublicTo, { recursive: true });
console.log("spcat public → backend/public");
