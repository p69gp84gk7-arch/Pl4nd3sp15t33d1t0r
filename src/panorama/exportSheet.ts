/** Sortir la feuille : PDF à la taille exacte du papier, image, ou impression directe. */
import { buildPdf, MM_TO_PT, type PdfImage, pdfPixels, safeDpi, tiles } from '../flatten/pdf';
import type { PaintRequest, PanoramaPainter, Prepared } from './painter';
import { paperSize } from './pageItems';
import type { PanoramaSettings } from './projection';

/** Au-delà, un canevas ne tient pas dans la mémoire d'une tablette ou d'un téléphone. */
const MAX_CANVAS = 16_000_000;

/** Taille du papier en millimètres ; sans papier choisi, l'image à son format, grand côté comme un A3. */
export function sheetMm(S: PanoramaSettings, ratio: number): [number, number] {
  const p = paperSize(S.page);
  if (p) return p;
  return ratio >= 1 ? [420, 420 / ratio] : [420 * ratio, 420];
}

const blobOf = (c: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('mémoire insuffisante'))), type, quality));
const tick = () => new Promise((r) => setTimeout(r, 0));

async function ready(painter: PanoramaPainter, r: PaintRequest, say: (m: string) => void): Promise<Prepared> {
  await document.fonts?.ready;
  return (await painter.prepareSlowly(r, say))!;
}

/** Le PDF : la feuille est peinte par morceaux à la finesse choisie, aussi grande que soit l'affiche. */
export async function sheetPdf(painter: PanoramaPainter, r: PaintRequest, ratio: number, say: (m: string) => void): Promise<Blob> {
  const mm = sheetMm(r.S, ratio);
  const [width] = pdfPixels(mm, safeDpi(mm, r.S.page.dpi));
  const p = await ready(painter, { ...r, width }, say);
  const { W, H } = p.layout;
  const parts = tiles(W, H);
  const cv = document.createElement('canvas');
  const images: PdfImage[] = [];
  const [ptW, ptH] = [mm[0] * MM_TO_PT, mm[1] * MM_TO_PT];
  for (const [i, t] of parts.entries()) {
    say(`PDF : morceau ${i + 1} sur ${parts.length}…`);
    await tick();
    // Un pixel de plus à droite et en bas : pas de fine ligne blanche entre deux morceaux.
    cv.width = Math.min(t.w + 1, W - t.x);
    cv.height = Math.min(t.h + 1, H - t.y);
    painter.tile(cv, p, t.x, t.y);
    const jpeg = new Uint8Array(await (await blobOf(cv, 'image/jpeg', 0.92)).arrayBuffer());
    images.push({ jpeg, width: cv.width, height: cv.height, x: (t.x / W) * ptW, y: (t.y / H) * ptH, w: (cv.width / W) * ptW, h: (cv.height / H) * ptH });
  }
  cv.width = cv.height = 0;
  say('PDF : assemblage…');
  await tick();
  const bytes = buildPdf(ptW, ptH, images, { title: r.S.title.trim() || 'Plan des pistes' });
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
}

/** L'image PNG de la feuille, à la largeur demandée. */
export async function sheetPng(painter: PanoramaPainter, r: PaintRequest, say: (m: string) => void): Promise<{ blob: Blob; width: number; height: number }> {
  const c = await painter.whole(await ready(painter, r, say), say);
  const out = { blob: await blobOf(c, 'image/png'), width: c.width, height: c.height };
  c.width = c.height = 0;
  return out;
}

/** Largeur de l'image à imprimer : la finesse du papier, sans dépasser la mémoire d'un appareil. */
export function printWidth(mm: [number, number], dpi: number): number {
  const [w, h] = pdfPixels(mm, dpi);
  return Math.round(w * Math.min(1, Math.sqrt(MAX_CANVAS / (w * h))));
}

export function saveBlob(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
