/**
 * H5 版画布适配层：直接用浏览器 canvas，方便在浏览器里验证移植结果。
 * 与 platform.js 保持完全相同的导出接口。
 */
let allowWebgl = true;

export function setWebgl(enabled) {
  allowWebgl = Boolean(enabled);
}

export function prepareContext(ctx) {
  return ctx;
}

export function createCanvas(width = 300, height = 150, type = null) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  if (type)
    canvas.getContext = ((original) => (kind, attributes) =>
      kind === "webgl" && !allowWebgl
        ? null
        : kind === "webgl" && type !== "webgl"
          ? null
          : original.call(canvas, kind, attributes))(
      canvas.getContext,
    );
  else
    canvas.getContext = ((original) => (kind, attributes) =>
      kind === "webgl" && !allowWebgl
        ? null
        : original.call(canvas, kind, attributes))(canvas.getContext);
  return canvas;
}

export function unwrap(image) {
  return image;
}

/** 浏览器本来就支持 ctx.filter，直接用 GPU 模糊。 */
export function softBlur(ctx, width, height, radius, draw) {
  ctx.save();
  ctx.filter = `blur(${radius}px)`;
  draw(ctx);
  ctx.restore();
}

export async function loadImage(path) {
  const image = new Image();
  image.decoding = "async";
  // 后端跨域提供素材；否则图片画进 canvas 后画布会被污染。
  if (/^https?:\/\//.test(path)) image.crossOrigin = "anonymous";
  image.src = path;
  await (image.decode
    ? image.decode()
    : new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
      }));
  if (!image.naturalWidth) throw new Error("图片载入失败: " + path);
  return image;
}

async function probe(mainCanvas, type) {
  const probe = createCanvas(4, 4, type);
  if (type === "webgl") {
    const gl = probe.getContext("webgl");
    if (!gl) return false;
    gl.clearColor(1, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
  } else {
    const g = probe.getContext("2d");
    g.fillStyle = "#ff0000";
    g.fillRect(0, 0, 4, 4);
  }
  const out = document.createElement("canvas");
  out.width = out.height = 4;
  out.getContext("2d").drawImage(probe, 0, 0);
  const pixel = out.getContext("2d").getImageData(1, 1, 1, 1).data;
  mainCanvas.getContext("2d").drawImage(probe, 0, 0);
  return pixel[0] > 200 && pixel[1] < 60 && pixel[3] > 200;
}

export async function probeCompositing(mainCanvas) {
  try {
    return await probe(mainCanvas, "2d");
  } catch (error) {
    console.warn("[rua-cat] 2D 离屏合成自检失败", error);
    return false;
  }
}

export async function probeWebgl(mainCanvas) {
  try {
    return await probe(mainCanvas, "webgl");
  } catch (error) {
    console.warn("[rua-cat] WebGL 自检失败", error);
    return false;
  }
}

export const platformName = "h5";
