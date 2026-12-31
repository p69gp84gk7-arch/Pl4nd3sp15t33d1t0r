/**
 * Le plan du domaine vu de dessus, le nord en haut : relief ombré, pistes, forêts, remontées,
 * canons, snowparks et bâtiments. Il sert au petit plan en jeu et à la carte des départs.
 */
import { moduleLength, placed } from './park';
import { pisteColor } from './scene';
import { cellCenter, FOREST, heightAt, trueAltitude, YARD_KIND, type World } from './world';

/** L'image du sol (relief, pistes, forêts) ; `scale` : pixels par case de la grille. */
export interface PlanImage {
  w: World;
  canvas: HTMLCanvasElement;
  scale: number;
}

type ToScreen = (x: number, y: number) => [number, number];

const LONG_SIDE = 1100;

/** Peint le relief ombré, les pistes et les forêts. */
export function groundImage(w: World): PlanImage {
  const scale = Math.min(1, LONG_SIDE / Math.max(w.cols, w.rows));
  const W = Math.max(1, Math.round(w.cols * scale));
  const H = Math.max(1, Math.round(w.rows * scale));
  const img = new ImageData(W, H);
  const tints = w.pistes.map((p) => {
    const n = parseInt(pisteColor(p.kind).slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  });
  for (let py = 0; py < H; py++)
    for (let px = 0; px < W; px++) {
      const c = Math.min(w.cols - 2, Math.floor(px / scale));
      const r = Math.min(w.rows - 2, Math.floor(py / scale));
      const i = r * w.cols + c;
      // Ombrage : lumière du nord-ouest.
      const dx = (w.h[i + 1] - w.h[i]) / w.cell;
      const dy = (w.h[i + w.cols] - w.h[i]) / w.cell;
      const light = Math.max(0.55, Math.min(1.08, 0.9 - dx * 0.9 + dy * 0.9));
      let col = [238, 243, 250];
      if (w.piste[i]) {
        const t = tints[w.piste[i] - 1];
        col = [t[0] * 0.55 + 255 * 0.45, t[1] * 0.55 + 255 * 0.45, t[2] * 0.55 + 255 * 0.45];
      } else if (w.surf[i] === FOREST) col = [150, 178, 160];
      else {
        // La neige à l'ombre est bleue : grise, elle passerait pour du rocher.
        const shade = Math.max(0, 1 - light) / 0.45;
        col = [(246 - 54 * shade) / light, (249 - 45 * shade) / light, (253 - 32 * shade) / light];
      }
      const k = (py * W + px) * 4;
      img.data[k] = Math.min(255, col[0] * light);
      img.data[k + 1] = Math.min(255, col[1] * light);
      img.data[k + 2] = Math.min(255, col[2] * light);
      img.data[k + 3] = 255;
    }
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  canvas.getContext('2d')?.putImageData(img, 0, 0);
  return { w, canvas, scale };
}

const trace = (ctx: CanvasRenderingContext2D, pts: readonly (readonly number[])[], to: ToScreen) => {
  ctx.beginPath();
  pts.forEach(([x, y], k) => (k ? ctx.lineTo(...to(x, y)) : ctx.moveTo(...to(x, y))));
};

/**
 * Dessine par-dessus l'image du sol ce qui a une forme nette. `unit` : épaisseur d'un trait fin
 * (pixels) ; `perMeter` : pixels par mètre. `edges` : aussi le bord des pistes (vue agrandie).
 */
export function drawPlan(ctx: CanvasRenderingContext2D, w: World, lifts: { pts: readonly (readonly number[])[] }[], to: ToScreen, unit: number, perMeter: number, edges = false): void {
  if (edges) {
    ctx.lineWidth = unit * 1.6;
    ctx.lineJoin = 'round';
    for (const b of w.borders) {
      ctx.strokeStyle = pisteColor(w.pistes[b.piste - 1]?.kind ?? '');
      trace(ctx, b.ring, to);
      if (!b.open) ctx.closePath();
      ctx.stroke();
    }
  }
  ctx.strokeStyle = '#2a2e33';
  ctx.lineWidth = unit * 1.5;
  for (const l of lifts) {
    trace(ctx, l.pts, to);
    ctx.stroke();
  }
  // Les canons à neige : de petits points bleus.
  ctx.fillStyle = '#0288d1';
  for (const c of w.cannons) {
    const [px, py] = to(c.x, c.y);
    ctx.fillRect(px - unit * 0.8, py - unit * 0.8, unit * 1.8, unit * 1.8);
  }
  // Les snowparks : l'axe en orange, les kicks en travers et les box en long.
  for (const p of w.parks) {
    ctx.strokeStyle = 'rgba(255, 111, 0, 0.45)';
    ctx.lineWidth = p.half * 2 * perMeter;
    trace(ctx, p.path, to);
    ctx.stroke();
    ctx.strokeStyle = '#b34700';
    ctx.lineWidth = unit * 1.4;
    for (const m of p.modules) {
      trace(ctx, m.type === 'kick' ? [placed(m, m.ramp, -5), placed(m, m.ramp, 5)] : [placed(m, 0, 0), placed(m, moduleLength(m), 0)], to);
      ctx.stroke();
    }
  }
  // Les bâtiments.
  ctx.fillStyle = '#8d7b6a';
  for (const b of w.buildings) {
    trace(ctx, b.ring, to);
    ctx.fill();
  }
}

/** Le plan entier en une image : le sol et ce qui a une forme nette. */
export function wholePlan({ w, canvas: ground, scale }: PlanImage, lifts: { pts: readonly (readonly number[])[] }[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = ground.width;
  canvas.height = ground.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.drawImage(ground, 0, 0);
  drawPlan(ctx, w, lifts, (x, y) => [((x - w.west) / w.cell) * scale, ((w.north - y) / w.cell) * scale], 1, scale / w.cell);
  return canvas;
}

export interface PlanLabel {
  text: string;
  x: number;
  y: number;
  type: 'lift' | 'piste' | 'park' | 'peak';
  color: string;
  /** Grandeur de ce qui est nommé (m) : les plus grands noms passent d'abord. */
  size: number;
}

/** « violette » → « Violette ». */
export const title = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** Les noms à écrire : sommets, remontées au milieu de leur ligne, pistes au milieu de leur zone, snowparks. */
export function planLabels(w: World, lifts: { name: string; pts: readonly (readonly number[])[]; length: number }[]): PlanLabel[] {
  const out: PlanLabel[] = [];
  for (const l of lifts) {
    if (!l.name) continue;
    const [x, y] = l.pts[l.pts.length >> 1];
    out.push({ text: title(l.name), x, y, type: 'lift', color: '#2a2e33', size: l.length });
  }
  for (const p of w.peaks) {
    const alt = Math.round(p.ele ?? trueAltitude(w, heightAt(w, p.x, p.y)));
    out.push({ text: `${title(p.name)} ${alt}\u00a0m`, x: p.x, y: p.y, type: 'peak', color: '#4a3b2a', size: alt });
  }
  for (const p of w.parks) {
    const [x, y] = p.path[p.path.length >> 1];
    out.push({ text: p.name, x, y, type: 'park', color: '#b34700', size: 1000 });
  }
  // Le milieu de chaque zone, puis la case de la piste la plus proche : le nom tombe sur la piste.
  const n = w.pistes.length;
  const sum = Array.from({ length: n }, () => [0, 0, 0]);
  for (let i = 0; i < w.piste.length; i++) {
    const s = w.piste[i] && sum[w.piste[i] - 1];
    if (!s) continue;
    s[0] += i % w.cols;
    s[1] += Math.floor(i / w.cols);
    s[2]++;
  }
  // Une piste en plusieurs zones n'est nommée qu'une fois, sur la plus grande.
  const main = new Map<string, number>();
  w.pistes.forEach((p, k) => {
    if (!p.name || p.kind === YARD_KIND || !sum[k][2]) return;
    const key = `${p.kind}|${p.name.toLowerCase()}`;
    const was = main.get(key);
    if (was === undefined || sum[k][2] > sum[was][2]) main.set(key, k);
  });
  const kept = new Set(main.values());
  const best = Array.from({ length: n }, () => [Infinity, 0]);
  for (let i = 0; i < w.piste.length; i++) {
    const k = w.piste[i] - 1;
    if (k < 0 || !kept.has(k)) continue;
    const d = Math.hypot((i % w.cols) - sum[k][0] / sum[k][2], Math.floor(i / w.cols) - sum[k][1] / sum[k][2]);
    if (d < best[k][0]) best[k] = [d, i];
  }
  for (const k of kept) {
    const i = best[k][1];
    const [x, y] = cellCenter(w, i % w.cols, Math.floor(i / w.cols));
    out.push({ text: title(w.pistes[k].name), x, y, type: 'piste', color: pisteColor(w.pistes[k].kind), size: Math.sqrt(sum[k][2]) * w.cell });
  }
  const rank = { peak: 0, park: 1, lift: 2, piste: 3 };
  return out.sort((a, b) => rank[a.type] - rank[b.type] || b.size - a.size);
}
