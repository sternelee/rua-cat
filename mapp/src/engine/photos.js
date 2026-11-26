import { assetPath } from "./manifest.js";
import { loadImage } from "./platform.js";
import { silverTabby } from "./cats/silver-tabby.js";

/**
 * 图片来源：构建期已经把 AVIF 切片按网页版 photos.js 的坐标渲染好，
 * 并存成代码包内的 WebP，所以这里只需要按名字载入。
 */
const originals = new Map();

function original(name) {
  if (!originals.has(name)) {
    originals.set(
      name,
      loadImage(assetPath(name)).catch((error) => {
        originals.delete(name);
        throw error;
      }),
    );
  }
  return originals.get(name);
}

export async function readPhoto(name) {
  if (name === "saba" || name === "saba-tail") {
    const tail = name.endsWith("-tail");
    return silverTabby(await original(tail ? "mugi-tail" : "mugi"), tail);
  }
  return original(name);
}
