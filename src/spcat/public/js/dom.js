/*
 * Tiny DOM helpers — the vanilla replacement for JSX.
 */

/**
 * h('div', { class: 'x', onClick: fn, style: {...}, ...attrs }, ...children)
 * Children may be nodes, strings/numbers, arrays, or null/undefined/false.
 * Numeric style values get a `px` unit unless the property is unitless.
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'style' && typeof value === 'object') setStyle(el, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, value);
  }
  append(el, children);
  return el;
}

// CSS properties that take a bare number (no unit).
const UNITLESS = new Set([
  'opacity', 'zIndex', 'lineHeight', 'fontWeight', 'flexGrow', 'flexShrink',
  'order', 'zoom', 'fillOpacity', 'strokeOpacity', 'strokeWidth', 'aspectRatio',
]);

/**
 * Apply a style object, converting numbers to px. `Object.assign(el.style, ...)`
 * would drop bare numbers silently, which used to collapse the hand element.
 */
function setStyle(el, styles) {
  for (const [prop, value] of Object.entries(styles)) {
    if (value == null || value === false) continue;
    if (typeof value === 'number' && !UNITLESS.has(prop) && value !== 0) {
      el.style.setProperty(kebab(prop), `${value}px`);
    } else if (prop.startsWith('--')) {
      el.style.setProperty(prop, String(value));
    } else {
      el.style.setProperty(kebab(prop), String(value));
    }
  }
}

const kebab = (prop) => prop.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

function append(el, children) {
  for (const child of children) {
    if (child == null || child === false) continue;
    if (Array.isArray(child)) append(el, child);
    else el.append(child.nodeType ? child : String(child));
  }
}

/** Line-icon SVG, same look as the original `es` component. */
export function icon(d, label = '') {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({
    viewBox: '0 0 24 24', width: '22', height: '22', fill: 'none',
    stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round',
    'stroke-linejoin': 'round', 'aria-label': label, role: 'img',
  })) svg.setAttribute(k, v);
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

export const ICONS = {
  close: 'M6 6l12 12M18 6 6 18',
  account: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0V4Zm0 2H5a3 3 0 0 0 3 4m8-4h3a3 3 0 0 1-3 4M12 13v4m-4 3h8m-6-3h4',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-2.5-11.5a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1.9-1.1 1.8M12 17h.01',
  sun: 'M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z',
  image: 'M4 5h16v14H4V5Zm0 11 5-5 4 4 3-3 4 4M15.5 9.5h.01',
  soundOff: 'M4 9v6h4l5 4V5L8 9H4Zm12 1 5 5m0-5-5 5',
  soundOn: 'M4 9v6h4l5 4V5L8 9H4Zm12.5-1.5a5 5 0 0 1 0 9M19 5a9 9 0 0 1 0 14',
  fullscreen: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
};

/** Round icon button with an aria label. */
export function iconButton(d, label, onClick, className = 'iconBtn') {
  return h('button', { class: className, onClick, 'aria-label': label }, icon(d, ''));
}

/** Sheet corner close button. */
export function closeButton(onClose) {
  return h('button', { type: 'button', class: 'iconBtn', onClick: onClose, 'aria-label': 'Close' }, icon(ICONS.close));
}

const POTATO_RATIO = 352 / 526;

/** The little potato image used across the UI. */
export function potatoImg(size = 64, className = '') {
  return h('img', {
    class: `potato ${className}`,
    src: '/props/potato.webp',
    width: size,
    height: Math.round(size * POTATO_RATIO),
    alt: '',
    draggable: 'false',
    'aria-hidden': 'true',
  });
}

export const compactNumber = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

/** mm:ss countdown text. */
export function formatCountdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
