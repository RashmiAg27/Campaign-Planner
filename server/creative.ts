import type { DesignId } from "../shared/types.ts";

interface ArtInput { design: DesignId; round: number; headline: string; detail: string; cta: string; width: number; height: number; seed: number }
interface Palette { base: string; ink: string; a: string; b: string; c: string; button: string; buttonInk: string }
interface Box { x: number; y: number; w: number; h: number }
type Draw = (box: Box, p: Palette, r: () => number) => string;

const n = (v: number) => Math.round(v * 10) / 10;
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pal = (base: string, ink: string, a: string, b: string, c: string, button = a, buttonInk = "#1E1A33"): Palette => ({ base, ink, a, b, c, button, buttonInk });

function random(seed: number) {
  let t = (seed * 2654435761) >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** A row of campus buildings with arched doorways under a low sun. */
const campus: Draw = ({ x, y, w, h }, p, r) => {
  const parts = [`<circle cx="${n(x + w * (0.25 + r() * 0.5))}" cy="${n(y + h * 0.32)}" r="${n(Math.min(w, h) * 0.25)}" fill="${p.a}"/>`];
  const count = Math.max(3, Math.round(w / (h * 0.36)));
  const bw = w / count;
  for (let i = 0; i < count; i++) {
    const bh = h * (0.36 + r() * 0.3);
    const bx = x + i * bw;
    const top = y + h - bh;
    const [wall, roof] = i % 2 ? [p.b, p.a] : [p.c, p.b];
    parts.push(`<rect x="${n(bx)}" y="${n(top)}" width="${n(bw + 1)}" height="${n(bh)}" fill="${wall}"/>`);
    if (r() > 0.5) parts.push(`<path d="M${n(bx)} ${n(top)}L${n(bx + bw / 2)} ${n(top - bw * 0.4)}L${n(bx + bw)} ${n(top)}Z" fill="${roof}"/>`);
    const a = Math.min(bw * 0.26, bh * 0.28);
    const cx = bx + bw / 2;
    parts.push(`<path d="M${n(cx - a)} ${n(y + h)}V${n(y + h - a)}A${n(a)} ${n(a)} 0 0 1 ${n(cx + a)} ${n(y + h - a)}V${n(y + h)}Z" fill="${p.base}"/>`);
  }
  return parts.join("");
};

/** College pennants flying in from both sides. */
const pennant: Draw = ({ x, y, w, h }, p, r) => {
  const rows = Math.max(2, Math.round(h / (w * 0.2)));
  const rh = h / rows;
  const colors = [p.a, p.b, p.c];
  const start = Math.floor(r() * 3);
  return Array.from({ length: rows }, (_, i) => {
    const cy = y + rh * (i + 0.5);
    const len = w * (0.62 + r() * 0.34);
    const half = rh * 0.4;
    const flip = r() > 0.5;
    const x0 = flip ? x + w : x;
    const band = w * 0.06;
    return `<path d="M${n(x0)} ${n(cy - half)}L${n(x0 + (flip ? -len : len))} ${n(cy)}L${n(x0)} ${n(cy + half)}Z" fill="${colors[(i + start) % 3]}"/>`
      + `<rect x="${n(flip ? x0 - band : x0)}" y="${n(cy - half)}" width="${n(band)}" height="${n(half * 2)}" fill="${colors[(i + start + 1) % 3]}"/>`;
  }).join("");
};

/** People as points, joined up: the "Connected" in Connected University. */
const network: Draw = ({ x, y, w, h }, p, r) => {
  const unit = Math.min(w, h);
  const nodes = Array.from({ length: 14 }, () => ({ x: x + w * (0.1 + r() * 0.8), y: y + h * (0.1 + r() * 0.8), s: unit * (0.025 + r() * 0.07) }));
  const links = nodes.flatMap((a, i) => nodes.map((b, j) => ({ a, b, j, d: Math.hypot(a.x - b.x, a.y - b.y) })).filter((l) => l.j !== i).sort((m, o) => m.d - o.d).slice(0, 3));
  return links.map(({ a, b }) => `<path d="M${n(a.x)} ${n(a.y)}L${n(b.x)} ${n(b.y)}" stroke="${p.b}" stroke-opacity=".5" stroke-width="${n(unit * 0.009)}"/>`).join("")
    + nodes.map((v, i) => `<circle cx="${n(v.x)}" cy="${n(v.y)}" r="${n(v.s)}" fill="${[p.a, p.b, p.c][i % 3]}"/>`).join("");
};

/** Ruled paper with marker doodles: a star, a spiral, an arrow, an underline. */
const notebook: Draw = ({ x, y, w, h }, p, r) => {
  const unit = Math.min(w, h);
  const gap = unit * 0.1;
  const rules = Array.from({ length: Math.floor(h / gap) }, (_, i) => `<path d="M${n(x)} ${n(y + gap * (i + 0.8))}H${n(x + w)}" stroke="${p.c}" stroke-width="2" opacity=".55"/>`).join("");
  const star = (cx: number, cy: number, s: number) => `<path d="M${Array.from({ length: 5 }, (_, i) => { const t = -Math.PI / 2 + (i * 4 * Math.PI) / 5; return `${n(cx + s * Math.cos(t))} ${n(cy + s * Math.sin(t))}`; }).join("L")}Z"/>`;
  const spiral = (cx: number, cy: number, s: number) => `<path d="M${Array.from({ length: 46 }, (_, i) => `${n(cx + s * (i / 45) * Math.cos(i / 2.4))} ${n(cy + s * (i / 45) * Math.sin(i / 2.4))}`).join("L")}"/>`;
  const cap = (cx: number, cy: number, s: number) => `<path d="M${n(cx - s)} ${n(cy)}L${n(cx)} ${n(cy - s * 0.45)}L${n(cx + s)} ${n(cy)}L${n(cx)} ${n(cy + s * 0.45)}ZM${n(cx - s * 0.55)} ${n(cy + s * 0.22)}V${n(cy + s * 0.7)}Q${n(cx)} ${n(cy + s)} ${n(cx + s * 0.55)} ${n(cy + s * 0.7)}V${n(cy + s * 0.22)}M${n(cx + s)} ${n(cy)}V${n(cy + s * 0.75)}"/>`;
  const wide = w > h;
  const spot = (i: number) => wide ? [x + w * (0.18 + 0.32 * i), y + h * (0.35 + r() * 0.3)] : [x + w * (0.3 + r() * 0.4), y + h * (0.2 + 0.3 * i)];
  const order = r() > 0.5 ? [cap, star, spiral] : [star, cap, spiral];
  return rules + `<g fill="none" stroke-width="${n(unit * 0.022)}" stroke-linejoin="round" stroke-linecap="round">${order.map((shape, i) => { const [cx, cy] = spot(i); return `<g stroke="${[p.a, p.b, p.a][i]}">${shape(cx, cy, unit * (0.17 + r() * 0.04))}</g>`; }).join("")}</g>`;
};

/** Wide concentric arcs rising from one edge. */
const sunrise: Draw = ({ x, y, w, h }, p, r) => {
  const cx = x + w * (0.35 + r() * 0.3);
  const reach = Math.hypot(w, h) * 0.78;
  const rings = 7;
  return Array.from({ length: rings }, (_, i) => `<circle cx="${n(cx)}" cy="${n(y + h)}" r="${n(reach * (1 - i / rings))}" fill="${[p.c, p.b, p.a, p.base][i % 4]}"/>`).join("");
};

/** Quarter circles, triangles and dots on a grid. */
const mosaic: Draw = ({ x, y, w, h }, p, r) => {
  const cell = Math.min(w, h) / (w > h * 1.6 || h > w * 1.6 ? 2 : 3);
  const cols = Math.ceil(w / cell), rows = Math.ceil(h / cell);
  const colors = [p.a, p.b, p.c, p.base];
  const out: string[] = [];
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
    const cx = x + i * cell, cy = y + j * cell;
    const back = Math.floor(r() * 4), front = (back + 1 + Math.floor(r() * 3)) % 4;
    const turn = Math.floor(r() * 4) * 90, kind = r();
    const shape = kind < 0.5 ? `<path d="M0 0H${n(cell)}A${n(cell)} ${n(cell)} 0 0 1 0 ${n(cell)}Z"/>` : kind < 0.8 ? `<path d="M0 0H${n(cell)}L0 ${n(cell)}Z"/>` : `<circle cx="${n(cell / 2)}" cy="${n(cell / 2)}" r="${n(cell * 0.32)}"/>`;
    out.push(`<rect x="${n(cx)}" y="${n(cy)}" width="${n(cell + 1)}" height="${n(cell + 1)}" fill="${colors[back]}"/><g transform="translate(${n(cx)} ${n(cy)}) rotate(${turn} ${n(cell / 2)} ${n(cell / 2)})" fill="${colors[front]}">${shape}</g>`);
  }
  return out.join("");
};

/** Each design is a full look: its own drawing, typeface and colours. "More designs" moves to the next palette. */
const LOOKS: Record<DesignId, { draw: Draw; font: string; /** For the small print, when the headline face is too heavy for it. */ smallFont?: string; weight: number; width: number; palettes: Palette[] }> = {
  campus: { draw: campus, font: "'Trebuchet MS','Segoe UI',sans-serif", weight: 700, width: 0.57, palettes: [pal("#3B2A8C", "#fff", "#FFC53D", "#EEEAFB", "#6B4FD8"), pal("#0F4777", "#fff", "#FFB02E", "#E2EFFA", "#3D93D6"), pal("#7A2E1D", "#fff", "#FFD27A", "#FBEADF", "#D9694A")] },
  pennant: { draw: pennant, font: "Impact,'Arial Narrow Bold','Arial Black',sans-serif", smallFont: "'Segoe UI',Arial,sans-serif", weight: 400, width: 0.5, palettes: [pal("#0B5440", "#fff", "#FFC53D", "#E3F3EB", "#1FA06E"), pal("#9C2350", "#fff", "#FFD166", "#FBE6EE", "#E0608D"), pal("#1F2A5A", "#fff", "#FF8A5B", "#E7EAF8", "#5E74D6")] },
  network: { draw: network, font: "'Segoe UI','Helvetica Neue',Arial,sans-serif", weight: 600, width: 0.56, palettes: [pal("#0C2D48", "#fff", "#5FD3BC", "#D7ECF7", "#2E8BC0"), pal("#2B1B4D", "#fff", "#FF9EC4", "#EDE4FA", "#8C63D9"), pal("#12332B", "#fff", "#F3C969", "#DCEFE6", "#3FA37F")] },
  notebook: { draw: notebook, font: "'Comic Sans MS','Segoe Print','Bradley Hand',cursive", weight: 700, width: 0.6, palettes: [pal("#FFFFFF", "#1D2B64", "#E5383B", "#2353C4", "#B9CDF2", "#1D2B64", "#fff"), pal("#FFF6C9", "#27321F", "#D6336C", "#2B8A3E", "#E3CF78", "#27321F", "#fff"), pal("#EEF7F1", "#173B2E", "#E8590C", "#1971C2", "#A9D5BC", "#173B2E", "#fff")] },
  sunrise: { draw: sunrise, font: "Georgia,'Times New Roman',serif", weight: 700, width: 0.55, palettes: [pal("#FFE3C2", "#4A1D3F", "#F26B5B", "#F9A15A", "#FFCB77", "#4A1D3F", "#fff"), pal("#DDEBFF", "#16305C", "#4C7BD9", "#8FB4F5", "#B9D2FB", "#16305C", "#fff"), pal("#FBE0EC", "#51163A", "#D44B88", "#F08DB5", "#F8B9D2", "#51163A", "#fff")] },
  mosaic: { draw: mosaic, font: "Verdana,'DejaVu Sans',sans-serif", weight: 700, width: 0.67, palettes: [pal("#F4F1FF", "#231A4F", "#5B3CC4", "#FF7A59", "#FFC53D", "#231A4F", "#fff"), pal("#EAF6F6", "#0E3B43", "#14808A", "#F2A541", "#E4572E", "#0E3B43", "#fff"), pal("#F3F4F7", "#1B1F3B", "#E0457B", "#1B87D6", "#2FB57C", "#1B1F3B", "#fff")] },
};

function wrap(text: string, perLine: number): string[] {
  const lines = [""];
  for (const word of text.split(/\s+/)) {
    const line = lines.at(-1)!;
    if (line && line.length + word.length + 1 > perLine) lines.push(word);
    else lines[lines.length - 1] = line ? `${line} ${word}` : word;
  }
  return lines;
}

/** Largest type size at which the headline fits its box. `em` is the typeface's average letter width. */
function fitHeadline(text: string, width: number, height: number, em: number) {
  for (let size = Math.min(height / 2, width / 5.5); size > 18; size *= 0.94) {
    const lines = wrap(text, Math.floor(width / (size * em)));
    if (lines.length * size * 1.12 <= height && lines.every((l) => l.length * size * em <= width)) return { size, lines };
  }
  return { size: 18, lines: wrap(text, Math.floor(width / 10)).slice(0, Math.max(1, Math.floor(height / 20))) };
}

/** Draws campaign artwork as SVG. It works offline and lays itself out for each placement's size. */
export function renderArt({ design, round, headline, detail, cta, width, height, seed }: ArtInput): string {
  const look = LOOKS[design];
  const p = look.palettes[round % look.palettes.length];
  const wide = width > height * 1.2;
  const pad = Math.min(width, height) * 0.075;
  const art: Box = wide ? { x: width * 0.6, y: 0, w: width * 0.4, h: height } : { x: 0, y: 0, w: width, h: height * 0.47 };
  const text: Box = wide ? { x: pad, y: pad, w: width * 0.6 - pad * 2, h: height - pad * 2 } : { x: pad, y: height * 0.47 + pad, w: width - pad * 2, h: height * 0.53 - pad * 2 };
  const small = Math.max(16, Math.min(width, height) * 0.04);
  const { size, lines } = fitHeadline(headline, text.w, text.h - small * 5.4, look.width);
  const face = look.smallFont ? ` font-family="${look.smallFont}"` : "";
  const buttonWidth = cta.length * small * Math.max(look.width, 0.55) + small * 2;
  const bottom = text.y + text.h;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(headline)}" font-family="${look.font}">`
    + `<clipPath id="a"><rect x="${n(art.x)}" y="${n(art.y)}" width="${n(art.w)}" height="${n(art.h)}"/></clipPath>`
    + `<rect width="${width}" height="${height}" fill="${p.base}"/><g clip-path="url(#a)">${look.draw(art, p, random(seed + 1))}</g>`
    + `<g fill="${p.ink}">${lines.map((l, i) => `<text x="${n(text.x)}" y="${n(text.y + size * 0.82 + i * size * 1.12)}" font-size="${n(size)}" font-weight="${look.weight}">${esc(l)}</text>`).join("")}`
    + `<text x="${n(text.x)}" y="${n(bottom - small * 3.1)}" font-size="${n(small)}"${face}>${esc(detail)}</text>`
    + `<text x="${n(text.x + buttonWidth + small)}" y="${n(bottom - small * 0.72)}" font-size="${n(small)}"${face}>Connected University</text></g>`
    + `<rect x="${n(text.x)}" y="${n(bottom - small * 2.1)}" width="${n(buttonWidth)}" height="${n(small * 2.1)}" rx="${n(small * 0.3)}" fill="${p.button}"/>`
    + `<text x="${n(text.x + buttonWidth / 2)}" y="${n(bottom - small * 0.72)}" font-size="${n(small)}"${face} font-weight="${look.smallFont ? 600 : look.weight}" text-anchor="middle" fill="${p.buttonInk}">${esc(cta)}</text></svg>`;
}
