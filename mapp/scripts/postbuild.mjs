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
