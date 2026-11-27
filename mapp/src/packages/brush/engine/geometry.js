/**
 * Layout maths for the stage. Pure functions of (width, height) so the
 * renderer never has to recompute ratios inline.
 */

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * @param {number} width  stage width in CSS pixels
 * @param {number} height stage height in CSS pixels
 */
export function createMetrics(width, height) {
  const w = Math.max(1, width);
  const h = Math.max(1, height);

  const catW = 0.86 * w;
  const catH = 0.78 * h;
  const brushW = clamp(0.34 * w, 88, 150);

  return {
    width: w,
    height: h,

    cat: {
      left: w / 2 - catW / 2,
      top: h / 2 - catH / 2,
      width: catW,
      height: catH,
    },

    shadow: {
      left: w / 2 - 0.22 * catW,
      top: h / 2 + 0.38 * catH,
      width: 0.44 * catW,
      height: 0.09 * catH,
    },

    brush: {
      width: brushW,
      height: (148 / 88) * brushW,
    },

    font: {
      score: clamp(0.14 * w, 36, 64),
      hint: clamp(0.045 * w, 14, 18),
      warning: clamp(0.05 * w, 15, 19),
      aggressive: clamp(0.055 * w, 16, 22),
    },
  };
}

/**
 * Hit test for the brushable area: an ellipse over the cat's body.
 * @returns {boolean} true when the point is on the cat
 */
export function inCat(x, y, metrics) {
  const nx = (x - metrics.width / 2) / (0.36 * metrics.width);
  const ny = (y - 0.48 * metrics.height) / (0.3 * metrics.height);
  return nx * nx + ny * ny <= 1;
}
