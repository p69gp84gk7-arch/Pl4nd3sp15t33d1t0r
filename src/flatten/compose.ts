/**
 * Dessin de la page composée : fond, vues (de l'arrière vers l'avant), titre
 * et mentions obligatoires. Sert à l'écran, à l'image PNG, à l'impression et
 * au PDF (où la page est dessinée morceau par morceau).
 */
import { pageAspect, pieceHeight, type ComposeSettings, type Piece } from './page';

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
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    ctx.restore();
  }
  if (o.texts !== false) drawTexts(ctx, s, W, H, ox, oy, o.date ?? new Date());
  ctx.restore();
}

/** Titre en haut, mentions des sources en bas à droite. */
function drawTexts(ctx: CanvasRenderingContext2D, s: ComposeSettings, W: number, H: number, ox: number, oy: number, date: Date): void {
  const font = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  if (s.title.trim()) {
    const size = W * 0.034;
    ctx.font = `700 ${size}px ${font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';
    ctx.lineWidth = size * 0.18;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.strokeText(s.title.trim(), W / 2 - ox, H * 0.025 - oy, W * 0.9);
    ctx.fillStyle = '#0d3b66';
    ctx.fillText(s.title.trim(), W / 2 - ox, H * 0.025 - oy, W * 0.9);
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
