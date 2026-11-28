/**
 * 把 src/assets 复制到 dist/assets。
 * Taro 的 copy 配置在小程序端可用，H5 端不生效，统一在构建后自己复制一次。
 */
import { cp, mkdir, readdir, rm } from "node:fs/promises";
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
// 红薯猫素材逐项镜像，保留 assets 阶段已生成的 backend/public/cat-sim。
const repoRoot = join(root, "..");
const backendPublicFrom = join(repoRoot, "src", "spcat", "public");
const backendPublicTo = join(repoRoot, "backend", "public");
await mkdir(backendPublicTo, { recursive: true });
for (const entry of await readdir(backendPublicFrom)) {
  const target = join(backendPublicTo, entry);
  await rm(target, { recursive: true, force: true });
  await cp(join(backendPublicFrom, entry), target, { recursive: true });
}
console.log("spcat public → backend/public (preserving cat-sim)");

// 后端托管的首页入口图：源文件在 backend/assets，生成物进 backend/public。
const backendAssetsFrom = join(repoRoot, "backend", "assets");
await mkdir(backendAssetsFrom, { recursive: true });
for (const entry of await readdir(backendAssetsFrom)) {
  const target = join(backendPublicTo, entry);
  await rm(target, { recursive: true, force: true });
  await cp(join(backendAssetsFrom, entry), target, { recursive: true });
}
console.log("backend assets → backend/public");
