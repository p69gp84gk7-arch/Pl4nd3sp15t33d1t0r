/**
 * Dessin de la page composée : fond, vues (de l'arrière vers l'avant), titre
 * et mentions obligatoires. Sert à l'écran, à l'image PNG, à l'impression et
 * au PDF (où la page est dessinée morceau par morceau).
 */
import { drawGlyph } from '../ui/glyphs';
import { pageAspect, pieceHeight, type ComposeSettings, type Piece } from './page';

/** Une ligne de la légende dessinée sur la page. */
export interface LegendEntry {
  label: string;
  color?: string;
  /** Symbole d'une icône ronde (emoji ou lettre) ; sinon un trait de couleur. */
  icon?: string;
  dashed?: boolean;
}

export const ATTRIBUTION = 'Relief et arbres : LiDAR HD © IGN — Données des pistes : © contributeurs OpenStreetMap';

export interface DrawOptions {
  /** Pixels pour une largeur de page de 1. */
  scale: number;
  /** Décalage en pixels (pour dessiner un morceau de la page seulement). */
  offsetX?: number;
  offsetY?: number;
  /** L'image déformée de chaque vue (absente si la photo n'est pas prête). */
  imageOf: (p: Piece) => CanvasImageSource | null | undefined;
  /** Écrire le titre et les mentions (non pendant le réglage à l'écran si on préfère). */
  texts?: boolean;
  date?: Date;
  /** Lignes de la légende (si la page en affiche une). */
  legend?: LegendEntry[];
}

export function drawPage(ctx: CanvasRenderingContext2D, s: ComposeSettings, o: DrawOptions): void {
  const k = o.scale;
  const ox = o.offsetX ?? 0;
  const oy = o.offsetY ?? 0;
  const W = k;
  const H = k * pageAspect(s);
  ctx.save();
  ctx.fillStyle = s.background;
  ctx.fillRect(-ox, -oy, W, H);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  for (const p of s.pieces) {
    const img = o.imageOf(p);
    if (!img) continue;
    const w = p.width * k;
    const h = pieceHeight(p) * k;
    ctx.save();
    ctx.translate(p.x * k - ox, p.y * k - oy);
    ctx.rotate((p.rotation * Math.PI) / 180);
    if (p.frame) {
      drawInset(ctx, p, img, w, h, W);
    } else {
      ctx.drawImage(img, -w / 2, -h / 2, w, h);
    }
    ctx.restore();
  }
  if (o.texts !== false) {
    // Les lignes décochées dans « Lignes de la légende » ne sont pas écrites.
    const legend = o.legend?.filter((e) => !s.legendHidden.includes(e.label));
    if (s.legend !== 'none' && legend?.length) drawLegend(ctx, s, legend, W, H, ox, oy);
    drawTexts(ctx, s, W, H, ox, oy, o.date ?? new Date());
  }
  ctx.restore();
}

/** Contour d'un encart, dans le repère de la vue (centre en 0, 0). */
function insetPath(ctx: CanvasRenderingContext2D, p: Piece, w: number, h: number): void {
  const [top, right, bottom, left] = p.crop;
  const x0 = -w / 2 + left * w;
  const y0 = -h / 2 + top * h;
  const x1 = w / 2 - right * w;
  const y1 = h / 2 - bottom * h;
  ctx.beginPath();
  if (p.frame?.shape === 'circle') {
    ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2, 0, 0, Math.PI * 2);
  } else if (p.frame?.shape === 'round') {
    ctx.roundRect(x0, y0, x1 - x0, y1 - y0, Math.min(x1 - x0, y1 - y0) * 0.08);
  } else {
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
  }
}

/** Encart : la vue découpée dans sa forme, son cadre et son étiquette. */
function drawInset(ctx: CanvasRenderingContext2D, p: Piece, img: CanvasImageSource, w: number, h: number, W: number): void {
  const f = p.frame!;
  ctx.save();
  // Ombre légère sous l'encart, pour qu'il se détache du plan.
  insetPath(ctx, p, w, h);
  ctx.shadowColor = 'rgba(0,0,0,0.3)';
  ctx.shadowBlur = W * 0.006;
  ctx.shadowOffsetY = W * 0.002;
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.restore();
  ctx.save();
  insetPath(ctx, p, w, h);
  ctx.clip();
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  ctx.restore();
  if (f.width > 0) {
    insetPath(ctx, p, w, h);
    ctx.lineWidth = f.width * W;
    ctx.strokeStyle = f.color;
    ctx.stroke();
  }
  const label = f.label.trim();
  if (!label) return;
  // Étiquette en bas de l'encart, sur un bandeau de la couleur du cadre.
  const size = W * 0.012;
  ctx.font = `600 ${size}px ${FONT}`;
  const tw = Math.min(ctx.measureText(label).width, w * 0.9);
  const ph = size * 1.6;
  const by = h / 2 - p.crop[2] * h;
  ctx.beginPath();
  ctx.roundRect(-tw / 2 - size * 0.6, by - ph / 2, tw + size * 1.2, ph, ph / 2);
  ctx.fillStyle = f.color;
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 0, by + size * 0.05, w * 0.9);
}

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/**
 * Taille de la boîte de légende, en pixels : assez de colonnes pour tenir dans la
 * hauteur de la page, et plus petite si elle devient trop large.
 */
export function legendBox(
  entries: number,
  W: number,
  H: number,
  scale: number,
): { w: number; h: number; cols: number; rows: number; size: number } {
  const fit = (size: number) => {
    const maxRows = Math.max(1, Math.floor((H * 0.8 - size * 3.4) / (size * 1.7)));
    const rows = Math.max(1, Math.min(entries, Math.max(6, Math.ceil(entries / 3)), maxRows));
    const cols = Math.max(1, Math.ceil(entries / rows));
    return { w: cols * size * 13 + size * 1.6, h: rows * size * 1.7 + size * 3.4, cols, rows, size };
  };
  let b = fit(W * 0.0105 * scale);
  for (let i = 0; i < 8 && (b.w > W * 0.9 || b.h > H * 0.9); i++) b = fit(b.size * Math.min((W * 0.9) / b.w, (H * 0.9) / b.h, 0.95));
  return b;
}

/** La légende : les éléments affichés sur le plan, avec leur couleur ou leur icône. */
function drawLegend(ctx: CanvasRenderingContext2D, s: ComposeSettings, entries: LegendEntry[], W: number, H: number, ox: number, oy: number): void {
  const b = legendBox(entries.length, W, H, s.legendScale);
  const m = W * 0.02;
  const x = (s.legend === 'tl' || s.legend === 'bl' ? m : W - m - b.w) - ox;
  const y = (s.legend === 'tl' || s.legend === 'tr' ? m + (s.title.trim() && !s.titleAt ? W * 0.05 * s.titleSize : 0) : H - m - b.h - W * 0.015) - oy;
  const size = b.size;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, b.w, b.h, size * 0.6);
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.shadowColor = 'rgba(0,0,0,0.2)';
  ctx.shadowBlur = size * 0.6;
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = '#0d3b66';
  ctx.font = `700 ${size * 1.15}px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('Légende', x + size * 0.8, y + size * 1.3);
  ctx.font = `400 ${size}px ${FONT}`;
  const colW = (b.w - size * 1.6) / b.cols;
  entries.forEach((e, i) => {
    const col = Math.floor(i / b.rows);
    const row = i % b.rows;
    const ex = x + size * 0.8 + col * colW;
    const ey = y + size * 3 + row * size * 1.7;
    const color = e.color ?? '#888';
    if (e.icon) {
      ctx.beginPath();
      ctx.arc(ex + size * 0.7, ey, size * 0.65, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      drawGlyph(ctx, e.icon, ex + size * 0.7, ey, size * 0.85, '#fff', 2.4);
    } else {
      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex + size * 1.4, ey);
      ctx.lineWidth = size * 0.35;
      ctx.lineCap = 'round';
      ctx.setLineDash(e.dashed ? [size * 0.35, size * 0.35] : []);
      ctx.strokeStyle = color;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = '#222';
    ctx.fillText(e.label, ex + size * 2, ey, colW - size * 2.4);
  });
  ctx.restore();
}

/** Place du titre sur la page (en pixels) : milieu du texte, haut, taille des lettres. */
export function titleLayout(s: ComposeSettings, W: number, H: number): { text: string; x: number; y: number; size: number } | undefined {
  const text = s.title.trim();
  if (!text) return undefined;
  const size = W * 0.034 * s.titleSize;
  const [x, y] = s.titleAt ? [s.titleAt[0] * W, s.titleAt[1] * W] : [W / 2, H * 0.025];
  return { text, x, y, size };
}

/** Le titre (s'il y en a un) est-il sous ce point de la page (en largeurs de page) ? */
export function titleHit(ctx: CanvasRenderingContext2D, s: ComposeSettings, px: number, py: number): boolean {
  const W = 1000;
  const t = titleLayout(s, W, W * pageAspect(s));
  if (!t) return false;
  ctx.save();
  ctx.font = `700 ${t.size}px ${FONT}`;
  const w = Math.min(W * 0.9, ctx.measureText(t.text).width);
  ctx.restore();
  const x = px * W;
  const y = py * W;
  const pad = t.size * 0.3;
  return x >= t.x - w / 2 - pad && x <= t.x + w / 2 + pad && y >= t.y - pad && y <= t.y + t.size * 1.15 + pad;
}

/** Titre (en haut au centre, ou là où on l'a déplacé), mentions des sources en bas à droite. */
function drawTexts(ctx: CanvasRenderingContext2D, s: ComposeSettings, W: number, H: number, ox: number, oy: number, date: Date): void {
  const font = FONT;
  const t = titleLayout(s, W, H);
  if (t) {
    ctx.font = `700 ${t.size}px ${font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';
    ctx.lineWidth = t.size * 0.18;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.strokeText(t.text, t.x - ox, t.y - oy, W * 0.9);
    ctx.fillStyle = '#0d3b66';
    ctx.fillText(t.text, t.x - ox, t.y - oy, W * 0.9);
  }
  const small = Math.max(W * 0.0075, 6);
  ctx.font = `400 ${small}px ${font}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  const text = `${ATTRIBUTION} — ${date.toLocaleDateString('fr-FR')}`;
  ctx.lineWidth = small * 0.3;
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.strokeText(text, W - W * 0.012 - ox, H - W * 0.01 - oy);
  ctx.fillStyle = '#333';
  ctx.fillText(text, W - W * 0.012 - ox, H - W * 0.01 - oy);
}
