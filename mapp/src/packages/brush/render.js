/**
 * 画布渲染层。
 *
 * 网页版是 DOM 叠三层：灰尘 canvas + <img> 猫 + 毛发 canvas + 刷子 <img>。
 * 小程序里 canvas 2d 是原生组件，与其赌层级，不如把所有东西画进同一张画布：
 *   灰尘 → 影子 → 猫 → 毛发 → 红色警示 → 刷子
 * 绘制顺序就是层级顺序，和网页版的 z-index 一一对应。
 *
 * 注意：网页版灰尘和毛发是两张独立画布，各清各的；这里只有一张，
 * 所以整帧只在 draw() 开头清一次，中间图层绝不能 clearRect。
 */
import { createMetrics } from "./engine/geometry";
import { PHASE, SCARY_PHASES, TUNING } from "./engine/config";

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** 等比缩放到刚好盖住目标框（对应 CSS 的 object-fit: cover）。 */
function drawCover(ctx, image, x, y, w, h) {
  const iw = image.width || 1;
  const ih = image.height || 1;
  const scale = Math.max(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.drawImage(image, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

/** 等比缩放到完整放进目标框（对应 CSS 的 object-fit: contain）。 */
function drawContain(ctx, image, x, y, w, h) {
  const iw = image.width || 1;
  const ih = image.height || 1;
  const scale = Math.min(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.drawImage(image, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

export function createRenderer(ctx) {
  let metrics = createMetrics(480, 820);
  /** { cat, warning, lunge, brush } 由页面在图片载入完成后注入。 */
  let images = {};

  function resize(width, height) {
    metrics = createMetrics(width, height);
  }

  function setImages(next) {
    images = next;
  }

  /** 背景里飘的灰尘（对应网页版的 #dust 画布）。 */
  function drawMotes(motes, time) {
    for (const m of motes) {
      ctx.globalAlpha = m.alpha * (0.5 + 0.5 * Math.sin(1.2 * time + m.phase));
      ctx.fillStyle = "#e8d4b0";
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /** 猫脚下的椭圆投影（对应网页版的 radial-gradient 影子 div）。 */
  function drawShadow() {
    const { shadow } = metrics;
    const cx = shadow.left + shadow.width / 2;
    const cy = shadow.top + shadow.height / 2;
    const rx = shadow.width / 2;
    ctx.save();
    ctx.translate(cx, cy);
    // 用 y 轴缩放把圆压成椭圆
    ctx.scale(1, Math.max(0.02, shadow.height / shadow.width));
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    gradient.addColorStop(0, "rgba(55,25,0,0.32)");
    gradient.addColorStop(0.75, "rgba(55,25,0,0)");
    gradient.addColorStop(1, "rgba(55,25,0,0)");
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /**
   * 猫本体。普通阶段是坐着的猫（warning 时换成竖耳那张），
   * 惊吓阶段整屏铺满扑过来的脸，并按 zoom 放大 + 旋转。
   */
  function drawCat(phase, zoom) {
    const { cat, width, height } = metrics;
    const scary = SCARY_PHASES.includes(phase);

    if (scary) {
      if (!images.lunge) return;
      const scale = Math.max(1, 0.6 * zoom);
      const rotation = zoom < 3 ? -2 : 2 * (zoom < 5 ? 1 : 0);
      ctx.save();
      ctx.translate(width / 2, height / 2);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.scale(scale, scale);
      drawCover(ctx, images.lunge, -width / 2, -height / 2, width, height);
      ctx.restore();
      return;
    }

    const image = phase === PHASE.WARNING ? images.warning : images.cat;
    if (!image) return;
    drawContain(ctx, image, cat.left, cat.top, cat.width, cat.height);
  }

  /** 刷下来的毛：三层描边（阴影 / 本色 / 高光）叠出一根弯毛。 */
  function drawFur(parts) {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (const p of parts) {
      if (p.alpha <= 0) continue;
      const half = p.len / 2;
      const c1x = -0.22 * p.len;
      const c1y = -0.06 * p.len;
      const c2x = 0.22 * p.len;
      const c2y = 0.06 * p.len;

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);

      ctx.globalAlpha = 0.55 * p.alpha;
      ctx.strokeStyle = p.shadow;
      ctx.lineWidth = 2.2 * p.w;
      ctx.beginPath();
      ctx.moveTo(-half, 0);
      ctx.bezierCurveTo(c1x, c1y, c2x, c2y, half, 0);
      ctx.stroke();

      ctx.globalAlpha = p.alpha;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.w;
      ctx.beginPath();
      ctx.moveTo(-half, 0);
      ctx.bezierCurveTo(c1x, c1y, c2x, c2y, half, 0);
      ctx.stroke();

      ctx.globalAlpha = 0.85 * p.alpha;
      ctx.strokeStyle = p.highlight;
      ctx.lineWidth = Math.max(0.35, 0.45 * p.w);
      ctx.beginPath();
      ctx.moveTo(-0.7 * half, -0.35);
      ctx.bezierCurveTo(c1x, c1y - 0.35, c2x, c2y - 0.35, 0.7 * half, -0.35);
      ctx.stroke();

      ctx.restore();
    }
  }

  /** 红色警示罩（网页版是 .redwash，alpha 由阶段驱动）。 */
  function drawRedwash(alpha) {
    if (alpha <= 0) return;
    ctx.fillStyle = `rgba(155,0,0,${alpha})`;
    ctx.fillRect(0, 0, metrics.width, metrics.height);
  }

  /** 跟着手指走的刷子，绕自身中心旋转。 */
  function drawBrush(x, y, angle) {
    if (!images.brush) return;
    const { width, height } = metrics.brush;
    ctx.save();
    ctx.translate(x, y - TUNING.brushAnchorY * height + height / 2);
    ctx.rotate(angle ?? TUNING.brushRestAngle);
    ctx.shadowColor = "rgba(0,0,0,0.35)";
    ctx.shadowBlur = 8;
    ctx.shadowOffsetX = 2;
    ctx.shadowOffsetY = 4;
    ctx.drawImage(images.brush, -width / 2, -height / 2, width, height);
    ctx.restore();
  }

  /**
   * 一帧画完。调用方按引擎状态传参，这里不做任何规则判断。
   * @param {object} frame
   * @param {Array}  frame.motes    灰尘
   * @param {number} frame.time     秒，用于灰尘闪烁
   * @param {Array}  frame.parts    毛发粒子
   * @param {number} frame.mx       刷子 x
   * @param {number} frame.my       刷子 y
   * @param {number} frame.angle    刷子倾角（弧度）
   * @param {number} frame.zoom     惊吓阶段的放大倍数
   * @param {string} frame.phase    当前阶段
   * @param {number} frame.red      红色警示透明度
   */
  function draw(frame) {
    const { motes = [], time = 0, parts = [] } = frame;
    ctx.clearRect(0, 0, metrics.width, metrics.height);
    drawMotes(motes, time);
    drawShadow();
    drawCat(frame.phase, frame.zoom ?? 1);
    drawFur(parts);
    drawRedwash(frame.red ?? 0);
    drawBrush(frame.mx ?? 0, frame.my ?? 0, frame.angle);
  }

  return {
    resize,
    setImages,
    draw,
    get metrics() {
      return metrics;
    },
  };
}

export { clamp };
