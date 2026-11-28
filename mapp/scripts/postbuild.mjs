/** 构建后把后端托管的静态资源同步到 backend/public。 */
import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// Rust 后端静态目录：小程序通过 API_BASE 请求 /cat/*、/props/*、/bg/*。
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
