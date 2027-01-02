/** Le dessin de l'éditeur de carte du jeu : ses couleurs, et de quoi tracer par-dessus le plan. */
import type { Point, Ring } from './rings';

/** Couleurs : plats ajoutés, plats des gares, canons, ancrages, ce qui est choisi, le plan d'origine. */
export const INK = { flat: '#0f766e', yard: '#5b6b80', gun: '#0277bd', anchor: '#e06500', on: '#7c2fd6', gone: '#8a94a3', good: '#0a7d3c', bad: '#d84315' };

export function path(ctx: CanvasRenderingContext2D, rings: Ring[], to: (x: number, y: number) => Point): void {
  ctx.beginPath();
  for (const ring of rings) {
    ring.forEach(([x, y], i) => (i ? ctx.lineTo(...to(x, y)) : ctx.moveTo(...to(x, y))));
    ctx.closePath();
  }
}

export function line(ctx: CanvasRenderingContext2D, a: Point, b: Point, color: string, width: number): void {
  ctx.beginPath();
  ctx.moveTo(...a);
  ctx.lineTo(...b);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

/** L'endroit touché, là où l'on propose d'ajouter quelque chose. */
export function cross(ctx: CanvasRenderingContext2D, [x, y]: Point): void {
  for (const [color, width] of [['#fff', 6], [INK.on, 3]] as const) {
    line(ctx, [x - 10, y], [x + 10, y], color, width);
    line(ctx, [x, y - 10], [x, y + 10], color, width);
  }
}

/** Une poignée : un rond blanc, et sa flèche dans le sens où on la tire (sans `way` : elle va partout). */
export function grip(ctx: CanvasRenderingContext2D, [x, y]: Point, way?: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.arc(0, 0, 12, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = INK.on;
  ctx.lineWidth = 2.6;
  ctx.fill();
  ctx.stroke();
  if (way === undefined) {
    ctx.beginPath();
    ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = INK.on;
    ctx.fill();
    ctx.restore();
    return;
  }
  ctx.rotate(way);
  ctx.beginPath();
  ctx.moveTo(-4.5, 1.5);
  ctx.lineTo(0, -4.5);
  ctx.lineTo(4.5, 1.5);
  ctx.moveTo(0, -4);
  ctx.lineTo(0, 6);
  ctx.stroke();
  ctx.restore();
}

/** Une flèche, d'un point à l'autre de l'écran, cernée de blanc. */
export function arrow(ctx: CanvasRenderingContext2D, a: Point, b: Point, color: string, width = 2.6): void {
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (d < 3) return;
  const [ux, uy] = [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
  const h = Math.min(9, d * 0.6);
  const wing = (s: number): Point => [b[0] - ux * h - uy * h * 0.6 * s, b[1] - uy * h + ux * h * 0.6 * s];
  for (const [ink, w] of [['#fff', width + 3], [color, width]] as const) {
    line(ctx, a, b, ink, w);
    line(ctx, wing(1), b, ink, w);
    line(ctx, wing(-1), b, ink, w);
  }
}
