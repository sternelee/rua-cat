/**
 * 画布能力的端差异，全收在这一个文件里。
 *
 * 小程序：canvas 2d 节点自带 createImage / requestAnimationFrame
 * H5：    Taro 的 <Canvas> 是 Stencil 组件（taro-canvas-core），
 *         真正的 <canvas> 是异步 hydrate 出来的，所以要轮询等它挂上。
 */
import Taro from "@tarojs/taro";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 只取 canvas 节点。 */
function queryNode(id) {
  return new Promise((resolve) => {
    Taro.createSelectorQuery()
      .select(`#${id}`)
      .fields({ node: true })
      .exec((result) => resolve(result?.[0]?.node));
  });
}

/**
 * 取元素在视口里的位置和尺寸。
 * 用 boundingClientRect() 而不是 fields({ rect: true })：后者在部分基础库上
 * 拿不到 left/top，触摸坐标会整体偏移，表现就是「怎么刷都没反应」。
 */
function queryRect(id) {
  return new Promise((resolve) => {
    Taro.createSelectorQuery()
      .select(`#${id}`)
      .boundingClientRect((rect) => resolve(rect))
      .exec();
  });
}

function domCanvas(id) {
  if (typeof document === "undefined") return null;
  const el = document.getElementById(id);
  if (!el) return null;
  const inner = typeof el.querySelector === "function" ? el.querySelector("canvas") : null;
  if (inner) return inner;
  return typeof el.getContext === "function" ? el : null;
}

/**
 * 找到真正的画布并量好尺寸。
 * 小程序一次就拿到 node；H5 下 taro-canvas-core 的 <canvas> 是异步渲染的，
 * 所以最多等 attempts × delay 毫秒。
 *
 * @returns {Promise<{canvas: any, width: number, height: number, left: number, top: number} | null>}
 */
export async function measureCanvas(id, attempts = 30, delay = 50) {
  for (let i = 0; i < attempts; i++) {
    const node = await queryNode(id);
    const canvas =
      node && typeof node.getContext === "function" ? node : domCanvas(id);
    if (canvas) {
      const rect = await queryRect(id);
      const width = rect?.width;
      const height = rect?.height;
      if (width && height) {
        return {
          canvas,
          width,
          height,
          left: rect.left ?? 0,
          top: rect.top ?? 0,
        };
      }
    }
    await sleep(delay);
  }
  return null;
}

export function makeImage(canvas) {
  if (typeof canvas?.createImage === "function") return canvas.createImage();
  return new Image();
}

/**
 * 载入代码包内的一张图，失败时抛错（页面会给出重试入口）。
 *
 * `sources` 可以是单个路径，也可以是候选路径数组 —— 分包素材的绝对路径
 * （/packages/brush/assets/x.webp）在部分基础库上解析不到，所以依次尝试，
 * 最后一个失败才抛错。
 */
export function loadImage(canvas, sources) {
  const list = Array.isArray(sources) ? sources : [sources];
  return new Promise((resolve, reject) => {
    let index = 0;
    const attempt = () => {
      if (index >= list.length) {
        reject(new Error(`图片载入失败：${list.join(" | ")}`));
        return;
      }
      const src = list[index++];
      const image = makeImage(canvas);
      image.onload = () => resolve(image);
      image.onerror = () => attempt();
      image.src = src;
    };
    attempt();
  });
}

export function nextFrame(canvas, callback) {
  if (typeof canvas?.requestAnimationFrame === "function")
    return canvas.requestAnimationFrame(callback);
  return requestAnimationFrame(callback);
}

/** 画布可能已经随组件卸载销毁，取消时要吞掉异常。 */
export function cancelFrame(canvas, id) {
  try {
    if (typeof canvas?.cancelAnimationFrame === "function")
      return canvas.cancelAnimationFrame(id);
    return cancelAnimationFrame(id);
  } catch {
    /* canvas 已销毁，忽略 */
  }
}
