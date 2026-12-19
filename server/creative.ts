import type { StyleId, ThemeId } from "../shared/types.ts";

interface ArtInput { style: StyleId; theme: ThemeId; headline: string; detail: string; cta: string; width: number; height: number; seed: number }
interface Palette { base: string; mid: string; pop: string; light: string }
interface Box { x: number; y: number; w: number; h: number }

/** Each message angle has its own colours, so a campaign looks like one set across every channel. */
const PALETTES: Record<ThemeId, Palette> = {
  stories: { base: "#3B2A8C", mid: "#6B4FD8", pop: "#FFC53D", light: "#EEEAFB" },
  affordability: { base: "#0B5440", mid: "#1FA06E", pop: "#FFC53D", light: "#E3F3EB" },
  belonging: { base: "#9C2350", mid: "#E0608D", pop: "#FFD166", light: "#FBE6EE" },
  careers: { base: "#0F4777", mid: "#3D93D6", pop: "#FFB02E", light: "#E2EFFA" },
};

const esc = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const n = (v: number) => Math.round(v * 10) / 10;

function random(seed: number) {
  let t = (seed * 2654435761) >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  };
}

function wrap(text: string, perLine: number): string[] {
  const lines = [""];
  for (const word of text.split(/\s+/)) {
    const line = lines.at(-1)!;
    if (line && line.length + word.length + 1 > perLine) lines.push(word);
    else lines[lines.length - 1] = line ? `${line} ${word}` : word;
  }
  return lines;
}

/** Largest type size at which the headline fits its box. */
function fitHeadline(text: string, width: number, height: number) {
  for (let size = Math.min(height / 2, width / 6); size > 18; size *= 0.94) {
    const lines = wrap(text, Math.floor(width / (size * 0.56)));
    if (lines.length * size * 1.08 <= height && lines.every((l) => l.length * size * 0.56 <= width)) return { size, lines };
  }
  return { size: 18, lines: wrap(text, Math.floor(width / 10)).slice(0, Math.max(1, Math.floor(height / 20))) };
}

/** A row of campus buildings with arched doorways under a low sun. */
function campus({ x, y, w, h }: Box, p: Palette, r: () => number) {
  const parts = [`<circle cx="${n(x + w * (0.25 + r() * 0.5))}" cy="${n(y + h * 0.32)}" r="${n(Math.min(w, h) * 0.25)}" fill="${p.pop}"/>`];
  const count = Math.max(3, Math.round(w / (h * 0.36)));
  const bw = w / count;
  for (let i = 0; i < count; i++) {
    const bh = h * (0.36 + r() * 0.3);
    const bx = x + i * bw;
    const top = y + h - bh;
    const [wall, roof] = i % 2 ? [p.light, p.pop] : [p.mid, p.light];
    parts.push(`<rect x="${n(bx)}" y="${n(top)}" width="${n(bw + 1)}" height="${n(bh)}" fill="${wall}"/>`);
    if (r() > 0.5) parts.push(`<path d="M${n(bx)} ${n(top)}L${n(bx + bw / 2)} ${n(top - bw * 0.4)}L${n(bx + bw)} ${n(top)}Z" fill="${roof}"/>`);
    const a = Math.min(bw * 0.26, bh * 0.28);
    const cx = bx + bw / 2;
    parts.push(`<path d="M${n(cx - a)} ${n(y + h)}V${n(y + h - a)}A${n(a)} ${n(a)} 0 0 1 ${n(cx + a)} ${n(y + h - a)}V${n(y + h)}Z" fill="${p.base}"/>`);
  }
  return parts.join("");
}

/** College pennants flying in from both sides. */
function pennant({ x, y, w, h }: Box, p: Palette, r: () => number) {
  const rows = Math.max(2, Math.round(h / (w * 0.28)));
  const rh = h / rows;
  const colors = [p.pop, p.light, p.mid];
  const start = Math.floor(r() * 3);
  return Array.from({ length: rows }, (_, i) => {
    const cy = y + rh * (i + 0.5);
    const len = w * (0.62 + r() * 0.34);
    const half = rh * 0.38;
    const flip = r() > 0.5;
    const x0 = flip ? x + w : x;
    const tip = x0 + (flip ? -len : len);
    const band = w * 0.06;
    return `<path d="M${n(x0)} ${n(cy - half)}L${n(tip)} ${n(cy)}L${n(x0)} ${n(cy + half)}Z" fill="${colors[(i + start) % 3]}"/>`
      + `<rect x="${n(flip ? x0 - band : x0)}" y="${n(cy - half)}" width="${n(band)}" height="${n(half * 2)}" fill="${colors[(i + start + 1) % 3]}"/>`;
  }).join("");
}

/** People as points, joined up: the "Connected" in Connected University. */
function network({ x, y, w, h }: Box, p: Palette, r: () => number) {
  const unit = Math.min(w, h);
  const nodes = Array.from({ length: 14 }, () => ({ x: x + w * (0.1 + r() * 0.8), y: y + h * (0.1 + r() * 0.8), s: unit * (0.025 + r() * 0.06) }));
  const links = nodes.flatMap((a, i) => nodes.map((b, j) => ({ a, b, j, d: Math.hypot(a.x - b.x, a.y - b.y) })).filter((l) => l.j !== i).sort((m, o) => m.d - o.d).slice(0, 3));
  return links.map(({ a, b }) => `<path d="M${n(a.x)} ${n(a.y)}L${n(b.x)} ${n(b.y)}" stroke="${p.light}" stroke-opacity=".5" stroke-width="${n(unit * 0.008)}"/>`).join("")
    + nodes.map((v, i) => `<circle cx="${n(v.x)}" cy="${n(v.y)}" r="${n(v.s)}" fill="${[p.pop, p.light, p.mid][i % 3]}"/>`).join("");
}

/** Draws campaign artwork as SVG. It works offline and lays itself out for each placement's size. */
export function renderArt({ style, theme, headline, detail, cta, width, height, seed }: ArtInput): string {
  const p = PALETTES[theme];
  const wide = width > height * 1.2;
  const pad = Math.min(width, height) * 0.075;
  const art: Box = wide ? { x: width * 0.6, y: 0, w: width * 0.4, h: height } : { x: 0, y: 0, w: width, h: height * 0.46 };
  const text: Box = wide ? { x: pad, y: pad, w: width * 0.6 - pad * 2, h: height - pad * 2 } : { x: pad, y: height * 0.46 + pad, w: width - pad * 2, h: height * 0.54 - pad * 2 };
  const small = Math.max(16, Math.min(width, height) * 0.04);
  const { size, lines } = fitHeadline(headline, text.w, text.h - small * 5.4);
  const draw = { campus, pennant, network }[style];
  const buttonWidth = cta.length * small * 0.56 + small * 2;
  const bottom = text.y + text.h;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(headline)}" font-family="'Bricolage Grotesque Variable','Trebuchet MS','Segoe UI',sans-serif">`
    + `<clipPath id="a"><rect x="${n(art.x)}" y="${n(art.y)}" width="${n(art.w)}" height="${n(art.h)}"/></clipPath>`
    + `<rect width="${width}" height="${height}" fill="${p.base}"/><g clip-path="url(#a)">${draw(art, p, random(seed + 1))}</g>`
    + `<g fill="#fff">${lines.map((l, i) => `<text x="${n(text.x)}" y="${n(text.y + size * 0.82 + i * size * 1.08)}" font-size="${n(size)}" font-weight="700">${esc(l)}</text>`).join("")}`
    + `<text x="${n(text.x)}" y="${n(bottom - small * 3.1)}" font-size="${n(small)}">${esc(detail)}</text>`
    + `<text x="${n(text.x + buttonWidth + small)}" y="${n(bottom - small * 0.72)}" font-size="${n(small)}">Connected University</text></g>`
    + `<rect x="${n(text.x)}" y="${n(bottom - small * 2.1)}" width="${n(buttonWidth)}" height="${n(small * 2.1)}" rx="${n(small * 0.3)}" fill="${p.pop}"/>`
    + `<text x="${n(text.x + buttonWidth / 2)}" y="${n(bottom - small * 0.72)}" font-size="${n(small)}" font-weight="700" text-anchor="middle" fill="#1E1A33">${esc(cta)}</text></svg>`;
}
