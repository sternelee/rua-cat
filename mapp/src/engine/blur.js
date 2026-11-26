/**
 * 纯 JS 的高斯近似模糊：小程序 Canvas 2D 不支持 ctx.filter，
 * 所以用「三次盒式模糊」在 ImageData 上近似 blur(radius)。
 *
 * 颜色按 alpha 预乘后再模糊，避免透明边缘出现黑边。
 */
export function blurPixels(data, width, height, radius, passes = 3) {
  const r = Math.max(1, Math.round(radius * 0.9));
  for (let i = 0, n = width * height * 4; i < n; i += 4) {
    const a = data[i + 3];
    if (a === 255) continue;
    if (a === 0) {
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      continue;
    }
    data[i] = (data[i] * a) / 255;
    data[i + 1] = (data[i + 1] * a) / 255;
    data[i + 2] = (data[i + 2] * a) / 255;
  }
  const temp = new Uint8ClampedArray(data.length);
  // 多次小半径更接近高斯，单次大半径更便宜。
  const count = radius > 2 ? passes : 2;
  for (let p = 0; p < count; p++) {
    boxPass(data, temp, width, height, r, true);
    boxPass(temp, data, width, height, r, false);
  }
  for (let i = 0, n = width * height * 4; i < n; i += 4) {
    const a = data[i + 3];
    if (a === 255 || a === 0) continue;
    data[i] = (data[i] * 255) / a;
    data[i + 1] = (data[i + 1] * 255) / a;
    data[i + 2] = (data[i + 2] * 255) / a;
  }
  return data;
}

function boxPass(src, dst, width, height, r, horizontal) {
  const span = 2 * r + 1;
  const lines = horizontal ? height : width;
  const length = horizontal ? width : height;
  const step = horizontal ? 4 : width * 4;
  const lineStep = horizontal ? width * 4 : 4;
  for (let line = 0; line < lines; line++) {
    const base = line * lineStep;
    let s0 = 0,
      s1 = 0,
      s2 = 0,
      s3 = 0;
    for (let k = 0; k <= r; k++) {
      const i = base + Math.min(k, length - 1) * step;
      s0 += src[i];
      s1 += src[i + 1];
      s2 += src[i + 2];
      s3 += src[i + 3];
    }
    for (let x = 0; x < length; x++) {
      const o = base + x * step;
      dst[o] = s0 / span;
      dst[o + 1] = s1 / span;
      dst[o + 2] = s2 / span;
      dst[o + 3] = s3 / span;
      const add = Math.min(x + r + 1, length - 1);
      const remove = Math.max(x - r, 0);
      const a = base + add * step;
      s0 += src[a];
      s1 += src[a + 1];
      s2 += src[a + 2];
      s3 += src[a + 3];
      const b = base + remove * step;
      s0 -= src[b];
      s1 -= src[b + 1];
      s2 -= src[b + 2];
      s3 -= src[b + 3];
    }
  }
}
