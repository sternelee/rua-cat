/**
 * 小程序画布适配层。
 *
 * 引擎（engine/cats、engine/hands）原本直接操作 DOM canvas：
 *   document.createElement("canvas") / new Image() / ctx.filter = "blur(..)"
 * 这里把这三件事换成都由 Taro 提供的等价能力：
 *   - 离屏画布：Taro.createOffscreenCanvas({ type: "2d" | "webgl" })
 *   - 图片：node.createImage() + 代码包内路径（构建期已转成 WebP）
 *   - 模糊：blur.js 里的纯 JS 盒式模糊
 *
 * 猫毛形变（CoatSurface）在网页版走 WebGL；这里让 MiniCanvas 按需创建
 * webgl 类型的离屏节点，再把 WebGL 画布贴回 2D 图层，和网页版同样的管线。
 */
import Taro from "@tarojs/taro";
import { blurPixels } from "./blur.js";

let allowWebgl = true;
/** 关掉后 getContext("webgl") 返回 null，引擎自动走 CPU 通道。 */
export function setWebgl(enabled) {
  allowWebgl = Boolean(enabled);
}

const offscreen = (type, width, height) => {
  if (!Taro.createOffscreenCanvas)
    throw new Error("当前基础库缺少 createOffscreenCanvas（需 2.16.1+）");
  return Taro.createOffscreenCanvas({
    type,
    width: Math.max(1, width),
    height: Math.max(1, height),
  });
};

/** 把 2d context 补齐成引擎期待的样子。 */
export function prepareContext(ctx, canvas) {
  if (!ctx || ctx.__ruaPatched) return ctx;
  ctx.__ruaPatched = true;

  if (typeof ctx.reset !== "function") {
    ctx.reset = function reset() {
      this.setTransform(1, 0, 0, 1, 0, 0);
      this.globalAlpha = 1;
      this.globalCompositeOperation = "source-over";
      this.lineWidth = 1;
      this.lineCap = "butt";
      this.lineJoin = "miter";
      this.fillStyle = "#000000";
      this.strokeStyle = "#000000";
      this.clearRect(0, 0, canvas.width, canvas.height);
    };
  }

  if (typeof ctx.createImageData !== "function") {
    ctx.createImageData = (width, height) => {
      const scratch = createCanvas(width, height, "2d");
      return scratch.getContext("2d").getImageData(0, 0, width, height);
    };
  }

  const drawImage = ctx.drawImage.bind(ctx);
  ctx.drawImage = function (image, ...rest) {
    return drawImage(unwrap(image), ...rest);
  };
  return ctx;
}

/**
 * 引擎里的“canvas 对象”：第一次 getContext 时才决定离屏节点类型，
 * 这样同一个工厂既能给 2D 图层用，也能给 WebGL 的毛发层用。
 */
export class MiniCanvas {
  constructor(width, height, type = null) {
    this.node = null;
    this.type = type;
    this.ctx = null;
    this._width = Math.max(1, Math.round(width));
    this._height = Math.max(1, Math.round(height));
  }
  get width() {
    return this.node ? this.node.width : this._width;
  }
  set width(value) {
    this._width = Math.max(1, Math.round(value));
    if (this.node) this.node.width = this._width;
  }
  get height() {
    return this.node ? this.node.height : this._height;
  }
  set height(value) {
    this._height = Math.max(1, Math.round(value));
    if (this.node) this.node.height = this._height;
  }
  getContext(type, attributes) {
    const kind = type === "webgl" || type === "experimental-webgl" ? "webgl" : "2d";
    if (kind === "webgl" && !allowWebgl) return null;
    if (!this.node) {
      this.type = kind;
      this.node = offscreen(kind, this._width, this._height);
    }
    if (this.type !== kind) return null;
    if (kind === "webgl") return this.node.getContext("webgl", attributes);
    if (!this.ctx) this.ctx = prepareContext(this.node.getContext("2d"), this);
    return this.ctx;
  }
  addEventListener(type, ...rest) {
    if (typeof this.node?.addEventListener === "function")
      this.node.addEventListener(type, ...rest);
  }
  removeEventListener(type, ...rest) {
    if (typeof this.node?.removeEventListener === "function")
      this.node.removeEventListener(type, ...rest);
  }
}

export function createCanvas(width = 300, height = 150, type = null) {
  return new MiniCanvas(width, height, type);
}

/** 交给原生 API 之前，把 MiniCanvas 换成真正的离屏节点。 */
export function unwrap(image) {
  return image instanceof MiniCanvas ? image.node : image;
}

const scratch = new Map();
function scratchCanvas(width, height) {
  const key = width + "x" + height;
  let canvas = scratch.get(key);
  if (!canvas) {
    if (scratch.size > 6) scratch.clear();
    canvas = createCanvas(width, height, "2d");
    scratch.set(key, canvas);
  }
  return canvas;
}

/**
 * 在 ctx 上绘制并做模糊：小程序没有 ctx.filter，走 ImageData 盒式模糊。
 */
export function softBlur(ctx, width, height, radius, draw) {
  const w = Math.max(1, Math.round(width)),
    h = Math.max(1, Math.round(height));
  const canvas = scratchCanvas(w, h);
  const g = canvas.getContext("2d");
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = "source-over";
  g.clearRect(0, 0, w, h);
  draw(g);
  const frame = g.getImageData(0, 0, w, h);
  blurPixels(frame.data, w, h, radius);
  g.putImageData(frame, 0, 0);
  ctx.drawImage(canvas, 0, 0, w, h);
}

let loader = null;
function imageLoader() {
  if (!loader) loader = offscreen("2d", 8, 8);
  return loader;
}

/** 远程图片在进程内只下载一次；下载到本地临时文件后再交给 canvas。 */
const remoteImageCache = new Map();

async function resolveImageSource(path) {
  if (!/^https?:\/\//.test(path)) return path;
  if (remoteImageCache.has(path)) return remoteImageCache.get(path);
  const response = await Taro.downloadFile({ url: path });
  if (response.statusCode !== 200 || !response.tempFilePath) {
    throw new Error(`图片下载失败(${response.statusCode}): ${path}`);
  }
  remoteImageCache.set(path, response.tempFilePath);
  return response.tempFilePath;
}

/** 载入后端或代码包内的图片（已由 scripts/build-assets.mjs 生成）。 */
export async function loadImage(path) {
  const source = await resolveImageSource(path);
  const node = imageLoader();
  const image = node.createImage();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = (event) =>
      reject(event?.errMsg ? new Error(event.errMsg) : new Error("无此图片"));
    image.src = source;
  });
  return image;
}

function redPixel(data) {
  return data[0] > 200 && data[1] < 60 && data[3] > 200;
}

/**
 * 自检：2D 离屏画布能否贴到主画布上（阴影、手、猫图层都依赖它）。
 */
export async function probeCompositing(mainCanvas) {
  try {
    const probe = createCanvas(4, 4, "2d");
    const g = probe.getContext("2d");
    g.fillStyle = "#ff0000";
    g.fillRect(0, 0, 4, 4);
    const main = prepareContext(mainCanvas.getContext("2d"), mainCanvas);
    const out = createCanvas(4, 4, "2d").getContext("2d");
    main.drawImage(probe, 0, 0);
    out.drawImage(probe, 0, 0);
    return redPixel(out.getImageData(1, 1, 1, 1).data);
  } catch (error) {
    console.warn("[rua-cat] 2D 离屏合成自检失败", error);
    return false;
  }
}

/**
 * 自检：WebGL 离屏画布能否创建、着色，并贴进 2D 画布。
 * 猫毛形变就是画在 WebGL 离屏层上，再由 2D 图层 drawImage 合成的。
 */
export async function probeWebgl(mainCanvas) {
  try {
    const glCanvas = createCanvas(4, 4, "webgl");
    const gl = glCanvas.getContext("webgl", {
      alpha: true,
      preserveDrawingBuffer: true,
      premultipliedAlpha: true,
    });
    if (!gl) return false;
    gl.clearColor(1, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const out = createCanvas(4, 4, "2d").getContext("2d");
    out.drawImage(glCanvas, 0, 0);
    if (!redPixel(out.getImageData(1, 1, 1, 1).data)) return false;
    const main = prepareContext(mainCanvas.getContext("2d"), mainCanvas);
    main.drawImage(glCanvas, 0, 0);
    return true;
  } catch (error) {
    console.warn("[rua-cat] WebGL 自检失败", error);
    return false;
  }
}

export const platformName = "weapp";
