/**
 * Logos déposés sur la feuille : lus depuis un fichier, allégés, et gardés dans le projet
 * (une image « data: »), pour qu'ils suivent le plan d'un appareil à l'autre.
 */

/** Côté le plus long gardé, en pixels : net jusqu'à un logo de 12 cm imprimé à 200 ppp. */
const MAX_SIDE = 1000;
/** Poids visé d'un logo (caractères). */
const MAX_CHARS = 220_000;

export interface Logo {
  src: string;
  /** Hauteur / largeur. */
  aspect: number;
}

export const isImage = (f: File): boolean => /^image\/(png|jpeg|webp|gif|bmp|avif|heic|heif|svg\+xml)$/.test(f.type) || /\.(png|jpe?g|webp|gif|svg|heic)$/i.test(f.name);

const load = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image illisible'));
    img.src = src;
  });

const base64 = (text: string) => {
  let bin = '';
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
  return btoa(bin);
};

/** Un dessin SVG léger est gardé tel quel : il reste net à toutes les tailles. */
async function readSvg(text: string): Promise<Logo | undefined> {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.nodeName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) throw new Error('dessin SVG illisible');
  const vb = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  const side = (n: string, i: number) => {
    const v = root.getAttribute(n) ?? '';
    return v.includes('%') || !(parseFloat(v) > 0) ? vb[i] : parseFloat(v);
  };
  const w = side('width', 2);
  const h = side('height', 3);
  if (!(w > 0 && h > 0)) return undefined;
  if (vb.length !== 4) root.setAttribute('viewBox', `0 0 ${w} ${h}`);
  // Des dimensions nettes : sans elles, certains navigateurs ne savent pas le dessiner.
  root.setAttribute('width', String(Math.round((w / Math.max(w, h)) * MAX_SIDE)));
  root.setAttribute('height', String(Math.round((h / Math.max(w, h)) * MAX_SIDE)));
  const src = `data:image/svg+xml;base64,${base64(new XMLSerializer().serializeToString(root))}`;
  await load(src);
  return src.length <= MAX_CHARS ? { src, aspect: h / w } : undefined;
}

const seeThrough = (d: Uint8ClampedArray) => {
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
  return false;
};

/** Écrit une image le plus légèrement possible, en gardant sa transparence. */
function pack(cv: HTMLCanvasElement): Logo {
  let c = cv;
  for (;;) {
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    const clear = seeThrough(ctx.getImageData(0, 0, c.width, c.height).data);
    const tries = [c.toDataURL('image/webp', 0.92), clear ? '' : c.toDataURL('image/jpeg', 0.9), c.toDataURL('image/png')].filter((u) => /^data:image\/(webp|jpeg|png);/.test(u));
    const best = tries.reduce((a, b) => (b.length < a.length ? b : a));
    if (best.length <= MAX_CHARS || Math.max(c.width, c.height) < 200) return { src: best, aspect: c.height / c.width };
    c = shrink(c, 0.8);
  }
}

function shrink(src: HTMLImageElement | HTMLCanvasElement, k: number): HTMLCanvasElement {
  const [w, h] = src instanceof HTMLImageElement ? [src.naturalWidth || 600, src.naturalHeight || 600] : [src.width, src.height];
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

const fitted = (img: HTMLImageElement) => shrink(img, Math.min(1, MAX_SIDE / Math.max(img.naturalWidth || 600, img.naturalHeight || 600)));

/** Lit un fichier image déposé ou choisi. */
export async function readLogo(file: File): Promise<Logo> {
  if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) {
    const kept = await readSvg(await file.text());
    if (kept) return kept;
  }
  const url = URL.createObjectURL(file);
  try {
    return pack(fitted(await load(url)));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Rend transparent le fond uni autour du logo (souvent un carré blanc) : on part des bords
 * et on s'arrête dès que la couleur change. L'intérieur du dessin n'est pas touché.
 */
export function clearBackground(px: Uint8ClampedArray, w: number, h: number, tol = 28): boolean {
  const at = (x: number, y: number) => (y * w + x) * 4;
  // La couleur du fond : celle des coins, s'ils sont d'accord.
  const corners = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)].filter((i) => px[i + 3] > 200);
  if (corners.length < 3) return false;
  const [r, g, b] = [0, 1, 2].map((k) => px[corners[0] + k]);
  const near = (i: number) => px[i + 3] > 0 && Math.max(Math.abs(px[i] - r), Math.abs(px[i + 1] - g), Math.abs(px[i + 2] - b)) <= tol;
  if (corners.some((i) => !near(i))) return false;
  const seen = new Uint8Array(w * h);
  const todo: number[] = [];
  const push = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h || seen[y * w + x] || !near(at(x, y))) return;
    seen[y * w + x] = 1;
    todo.push(y * w + x);
  };
  for (let x = 0; x < w; x++) push(x, 0), push(x, h - 1);
  for (let y = 0; y < h; y++) push(0, y), push(w - 1, y);
  while (todo.length) {
    const i = todo.pop()!;
    const x = i % w;
    const y = (i - x) / w;
    px[i * 4 + 3] = 0;
    push(x + 1, y);
    push(x - 1, y);
    push(x, y + 1);
    push(x, y - 1);
  }
  return true;
}

export async function withoutBackground(src: string): Promise<Logo | undefined> {
  const c = fitted(await load(src));
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const d = ctx.getImageData(0, 0, c.width, c.height);
  if (!clearBackground(d.data, c.width, c.height)) return undefined;
  ctx.putImageData(d, 0, 0);
  return pack(c);
}
