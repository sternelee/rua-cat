/** Canvas painters: dust motes and fur particles. */

export function createDustPainter(canvas) {
  const ctx = canvas.getContext("2d");
  return {
    resize(width, height, dpr) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    },
    draw(motes, width, height, time) {
      ctx.clearRect(0, 0, width, height);
      for (const m of motes) {
        ctx.globalAlpha = m.alpha * (0.5 + 0.5 * Math.sin(1.2 * time + m.phase));
        ctx.fillStyle = "#e8d4b0";
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    },
  };
}

export function createFurPainter(canvas) {
  const ctx = canvas.getContext("2d");
  return {
    resize(width, height, dpr) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    },
    draw(parts, width, height) {
      ctx.clearRect(0, 0, width, height);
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
    },
  };
}
