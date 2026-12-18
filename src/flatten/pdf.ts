/**
 * Fabrication du PDF, sans bibliothèque : une seule page, à la taille exacte du
 * papier ou du panneau, couverte de morceaux d'image (JPEG). Découper la page en
 * morceaux permet d'aller jusqu'aux très grands formats sans dépasser la mémoire
 * d'une tablette : chaque morceau est dessiné, compressé, puis oublié.
 */

/** Un morceau d'image posé sur la page (positions en points, depuis le coin en haut à gauche). */
export interface PdfImage {
  jpeg: Uint8Array;
  /** Taille de l'image en pixels. */
  width: number;
  height: number;
  /** Place et taille sur la page, en points (1 point = 1/72 de pouce). */
  x: number;
  y: number;
  w: number;
  h: number;
}

export const MM_TO_PT = 72 / 25.4;

const fmt = (n: number) => {
  const s = n.toFixed(3);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
};

/** Texte PDF en UTF-16 (accents compris), écrit en hexadécimal. */
export function pdfText(text: string): string {
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return `<${hex}>`;
}

const pdfDate = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
};

/**
 * Assemble le fichier PDF. `pageW` et `pageH` sont en points.
 * Renvoie les octets du fichier.
 */
export function buildPdf(pageW: number, pageH: number, images: PdfImage[], info: { title?: string; date?: Date } = {}): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let length = 0;
  const offsets: number[] = [];
  const write = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? enc.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (n: number, body: string) => {
    offsets[n] = length;
    write(`${n} 0 obj\n${body}\nendobj\n`);
  };

  // Numéros des objets : 1 catalogue, 2 pages, 3 page, 4 dessin, 5 infos, puis les images.
  const firstImage = 6;
  const count = firstImage + images.length;
  write('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  const xobjects = images.map((_, i) => `/Im${i} ${firstImage + i} 0 R`).join(' ');
  object(
    3,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${fmt(pageW)} ${fmt(pageH)}] /Resources << /XObject << ${xobjects} >> >> /Contents 4 0 R >>`,
  );
  // Chaque image est posée par une matrice : largeur, hauteur, puis position (origine en bas à gauche).
  const content = images
    .map((im, i) => `q ${fmt(im.w)} 0 0 ${fmt(im.h)} ${fmt(im.x)} ${fmt(pageH - im.y - im.h)} cm /Im${i} Do Q`)
    .join('\n');
  object(4, `<< /Length ${enc.encode(content).length} >>\nstream\n${content}\nendstream`);
  const title = info.title?.trim() ? `/Title ${pdfText(info.title.trim())} ` : '';
  object(5, `<< ${title}/Producer ${pdfText('Plan des Pistes Editor')} /CreationDate (${pdfDate(info.date ?? new Date())}) >>`);
  images.forEach((im, i) => {
    const n = firstImage + i;
    offsets[n] = length;
    write(
      `${n} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.jpeg.length} >>\nstream\n`,
    );
    write(im.jpeg);
    write('\nendstream\nendobj\n');
  });

  // Table des positions de chaque objet (20 octets par ligne).
  const xref = length;
  let table = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let n = 1; n < count; n++) table += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  write(table);
  write(`trailer\n<< /Size ${count} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/** Découpage de la page en morceaux d'au plus `tile` pixels de côté. */
export function tiles(width: number, height: number, tile = 2048): { x: number; y: number; w: number; h: number }[] {
  const out: { x: number; y: number; w: number; h: number }[] = [];
  for (let y = 0; y < height; y += tile)
    for (let x = 0; x < width; x += tile) out.push({ x, y, w: Math.min(tile, width - x), h: Math.min(tile, height - y) });
  return out;
}

/** Nombre de pixels de la page pour une finesse donnée (points par pouce). */
export function pdfPixels(mm: [number, number], dpi: number): [number, number] {
  return [Math.max(1, Math.round((mm[0] / 25.4) * dpi)), Math.max(1, Math.round((mm[1] / 25.4) * dpi))];
}

/** Au-delà, le PDF serait trop long à fabriquer et trop lourd : on baisse la finesse. */
export const PDF_MAX_PIXELS = 400_000_000;

/** La finesse la plus proche de celle demandée qui reste sous la limite. */
export function safeDpi(mm: [number, number], dpi: number): number {
  let d = dpi;
  while (d > 30) {
    const [w, h] = pdfPixels(mm, d);
    if (w * h <= PDF_MAX_PIXELS) return d;
    d = Math.floor(d * 0.9);
  }
  return d;
}
