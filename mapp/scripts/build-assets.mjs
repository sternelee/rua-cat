/**
 * 把网页版 src/assets.js 里的 AVIF 切片转成小程序能稳定解码的 WebP。
 *
 * 网页版用 `new Image()` + Blob 直接吃 AVIF；小程序 canvas.createImage() 对
 * AVIF 支持不稳，所以统一在构建期转码，产物放 backend/public/cat-sim/，
 *
 * 切片本身只是「猫的包围盒」区域（还带一点自带缩放），网页版 photos.js 会把
 * 它贴回整张 W×H 的透明画布上。这里复现同一套坐标，保证引擎拿到的归一化
 * 坐标与网页版一致。
 *
 * 用法：node scripts/build-assets.mjs
 */
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import sharp from "sharp";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const source = join(root, "..", "src", "assets.js");
// 撸猫素材不再进小程序主包，直接生成到 Rust 后端的 /cat-sim 静态命名空间。
const outDir = join(root, "..", "backend", "public", "cat-sim");


const quality = Number(process.env.ASSET_QUALITY || 80);

// 增量构建：源 AVIF、生成脚本、质量参数任一变化才重跑。stamp 最后才写，
// 中途失败的生成不会被误判为完成。ASSET_FORCE=1 可强制重转。
const stampPath = join(outDir, ".build-stamp.json");
const stamp = createHash("sha256")
  .update(await readFile(source))
  .update(await readFile(fileURLToPath(import.meta.url)))
  .update(String(quality))
  .digest("hex");
const manifestPath = join(root, "src", "engine", "manifest.js");

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

if (process.env.ASSET_FORCE !== "1") {
  let cached = null;
  try {
    cached = JSON.parse(await readFile(stampPath, "utf8"));
  } catch {}
  const required = [
    join(outDir, "kuro.webp"),
    join(outDir, "thumb", "kuro.webp"),
    join(outDir, "icons", "back-dark.png"),
    manifestPath,
  ];
  const complete = (await Promise.all(required.map(exists))).every(Boolean);
  if (cached?.stamp === stamp && complete) {
    console.log("撸猫素材未变化，跳过转码（ASSET_FORCE=1 可强制重建）");
    process.exit(0);
  }
}

await mkdir(outDir, { recursive: true });

const { directory, photos } = await import(source);

const names = Object.keys(directory).sort();
const manifest = {};
let total = 0;

for (const name of names) {
  const [offset, count, x, y, w, h, W, H] = directory[name];
  const slice = Buffer.from(photos.subarray(offset, offset + count));
  const meta = await sharp(slice).metadata();
  const room = name === "room";
  // 与网页版 photos.js 一致：只有猫身体（名字不含 "-"）按 img.width / w 缩放，
  // 尾巴、手（grip-slim / hand-slim）、房间都保持 1:1 画布坐标。
  const body = !room && !name.includes("-");
  const scale = body ? Math.min(1, meta.width / w) : 1;
  const cw = room ? W : Math.round(W * scale);
  const ch = room ? H : Math.round(H * scale);
  const dx = Math.round(x * scale),
    dy = Math.round(y * scale),
    dw = Math.round(w * scale),
    dh = Math.round(h * scale);

  const patch = await sharp(slice)
    .resize(dw, dh, { fit: "fill" })
    .png()
    .toBuffer();

  const composed = await sharp({
    create: {
      width: cw,
      height: ch,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: patch, left: dx, top: dy }])
    .webp({ quality, alphaQuality: 90, effort: 6 })
    .toBuffer();

  await writeFile(join(outDir, `${name}.webp`), composed);
  manifest[name] = { width: cw, height: ch };
  total += composed.length;
  console.log(
    `${name.padEnd(16)} ${String(cw).padStart(5)}x${String(ch).padEnd(5)} ${(composed.length / 1024).toFixed(0).padStart(5)} KB`,
  );
}

const cats = [
  ["kuro", "黑猫"],
  ["mugi", "橘猫"],
  ["hana", "三花猫"],
  ["shiro", "白猫"],
  ["saba", "银色虎斑"],
  ["hachi", "黑白猫"],
  ["sabi", "玳瑁猫"],
  ["gray", "灰色猫"],
  ["kiji", "狸花猫"],
  ["siam", "暹罗猫"],
  ["ragdoll", "布偶猫"],
  ["siberian", "西伯利亚猫"],
  ["norwegian", "挪威森林猫"],
];

// 猫咪选择器的头像：从身体图里裁出头部（所有猫都是同一个俯卧姿势）。
const thumbs = join(outDir, "thumb");
await mkdir(thumbs, { recursive: true });
const HEAD_CROP = { cx: 0.16, cy: 0.42, side: 0.5 };
for (const [id] of cats) {
  const file = id === "saba" ? "mugi" : id;
  const meta = await sharp(join(outDir, `${file}.webp`)).metadata();
  const side = Math.round(meta.height * HEAD_CROP.side);
  const left = Math.max(
    0,
    Math.min(meta.width - side, Math.round(meta.width * HEAD_CROP.cx - side / 2)),
  );
  const top = Math.max(
    0,
    Math.min(meta.height - side, Math.round(meta.height * HEAD_CROP.cy - side / 2)),
  );
  let image = sharp(join(outDir, `${file}.webp`)).extract({
    left,
    top,
    width: Math.min(side, meta.width - left),
    height: Math.min(side, meta.height - top),
  });
  if (id === "saba") image = image.modulate({ saturation: 0.1, brightness: 1.25 });
  await image
    .resize(200, 200, { fit: "cover" })
    .webp({ quality: 82 })
    .toFile(join(thumbs, `${id}.webp`));
}
console.log("\n头像 → backend/public/cat-sim/thumb/");

// ---------------------------------------------------------------------------
// 界面图标：网页版用内联 SVG symbol（index.html），小程序没有 <use>，
// 这里在构建期把它们栅格化成 PNG，并按主题各出一套颜色。
// ---------------------------------------------------------------------------
const HEAD =
  '<path d="m10 9 .4-6 3.6 2a8 8 0 0 1 4 0l3.6-2 .4 6c0 3-2.7 5.2-6 5.2S10 12 10 9Z"/>';
const TAIL =
  '<path d="M17.5 23c6 5.3 10.2.2 7-3.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';
const catShape = (rx, scale = 1) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><g transform="translate(16 16) scale(${scale}) translate(-16 -16)" fill="currentColor">${TAIL}<ellipse cx="16" cy="18.2" rx="${rx}" ry="9"/>${HEAD}</g></svg>`;
const stroke = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>`;

const icons = {
  "cat-small": { svg: catShape(7.5, 0.65), size: 64 },
  "cat-large": { svg: catShape(7.5, 1.05), size: 64 },
  "body-thin": { svg: catShape(4.9), size: 64 },
  "body-wide": { svg: catShape(10.5), size: 64 },
  moon: {
    svg: stroke('<path d="M19.5 15.5A8.7 8.7 0 0 1 8.5 4.3a8.5 8.5 0 1 0 11 11.2Z"/>'),
    size: 48,
  },
  sun: {
    svg: stroke(
      '<circle cx="12" cy="12" r="3.8"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.5 1.5m11.2 11.2 1.5 1.5M4.9 19.1l1.5-1.5M17.6 6.4l1.5-1.5"/>',
    ),
    size: 48,
  },
  "sound-off": {
    svg: stroke('<path d="M3 9h4l5-4v14l-5-4H3z"/><path d="m16 9 5 6m0-6-5 6"/>'),
    size: 48,
  },
  "sound-on": {
    svg: stroke('<path d="M3 9h4l5-4v14l-5-4H3z"/><path d="M16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>'),
    size: 48,
  },
  adjust: {
    svg: stroke(
      '<path d="M4 7h5m4 0h7M4 17h10m4 0h2"/><circle cx="11" cy="7" r="2.4"/><circle cx="16" cy="17" r="2.4"/>',
    ),
    size: 48,
  },
  rotate: {
    svg: stroke(
      '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M2 12a10 10 0 0 1 3-7M22 12a10 10 0 0 1-3 7"/>',
    ),
    size: 48,
  },
  reload: {
    svg: stroke('<path d="M20 10a8 8 0 1 0-1.5 7M20 4v6h-6"/>'),
    size: 48,
  },
  back: {
    svg: stroke('<path d="M15 5l-7 7 7 7"/>'),
    size: 48,
  },
};
// 网页版的配色：浅色主题 ink / 深色主题 ink / 按钮按下时的 paper
const tones = {
  dark: "#413024",
  light: "#ecdfd0",
  paper: "#fdf8f1",
};
const iconDir = join(outDir, "icons");
await mkdir(iconDir, { recursive: true });
for (const [name, { svg, size }] of Object.entries(icons))
  for (const [tone, color] of Object.entries(tones)) {
    const colored = svg
      .replaceAll("currentColor", color)
      .replace("<svg ", `<svg width="${size}" height="${size}" `);
    await sharp(Buffer.from(colored))
      .png()
      .toFile(join(iconDir, `${name}-${tone}.png`));
  }
console.log("图标 → backend/public/cat-sim/icons/");

const generated = `// 该文件由 scripts/build-assets.mjs 生成，请勿手改。
import { CAT_ASSET_BASE } from "../config";
export const CATS = ${JSON.stringify(
  cats.map(([id, label]) => ({ id, label, tail: `${id}-tail` })),
  null,
  2,
)};

export const ASSETS = ${JSON.stringify(manifest, null, 2)};

export const assetPath = (name) => \`\${CAT_ASSET_BASE}/\${name}.webp\`;

export const ICONS = ${JSON.stringify(Object.keys(icons))};

export const iconPath = (name, tone) => \`\${CAT_ASSET_BASE}/icons/\${name}-\${tone}.png\`;

export const thumbPath = (id) => \`\${CAT_ASSET_BASE}/thumb/\${id}.webp\`;
`;

await mkdir(join(root, "src", "engine"), { recursive: true });
await writeFile(join(root, "src", "engine", "manifest.js"), generated);
await writeFile(stampPath, JSON.stringify({ stamp }), "utf8");

console.log(
  `\n合计 ${names.length} 张，${(total / 1024).toFixed(0)} KB → backend/public/cat-sim/`,
);
console.log("manifest → src/engine/manifest.js");
