/**
 * La feuille imprimée autour de la perspective : format du papier, marge, bandeau, légende
 * modifiable, logos et textes libres.
 *
 * Unités : la largeur de la feuille vaut 1 (positions et tailles restent justes du petit
 * aperçu au grand panneau). Un élément est repéré par son coin en haut à gauche.
 */
import type { LegendEntry } from '../flatten/compose';
import { PAPER_LABELS, PAPERS, type PaperId } from '../flatten/page';
import { drawGlyph } from '../ui/glyphs';
import { inkOn } from './labels';
import { bool, FONTS, type FontId, HEX, num, oneOf, record } from './looks';

export type BandSide = 'none' | 'top' | 'bottom' | 'left' | 'right';
export const BAND_SIDES: Record<BandSide, string> = {
  none: 'Pas de bandeau',
  bottom: 'En bas',
  top: 'En haut',
  left: 'À gauche',
  right: 'À droite',
};

export interface PageLook {
  /** Papier choisi (vide : l'image seule, à son format). */
  paper: PaperId | '';
  landscape: boolean;
  /** Marge blanche tout autour, en fraction de la largeur. */
  margin: number;
  /** Bandeau de couleur pour la légende et les logos : côté, épaisseur (fraction de la largeur), couleur. */
  band: BandSide;
  bandSize: number;
  bandColor: string;
  /** Couleur du papier (marge). */
  paperColor: string;
  /** Finesse du PDF, en points par pouce. */
  dpi: number;
}
export const DEFAULT_PAGE: PageLook = { paper: '', landscape: true, margin: 0, band: 'none', bandSize: 0.1, bandColor: '#0d3b66', paperColor: '#ffffff', dpi: 200 };
export const PAGE_DPI = [100, 150, 200, 300] as const;

/** Une ligne de la légende telle qu'on l'a modifiée : `key` = la ligne du plan, ou une ligne ajoutée. */
export interface LegendRow {
  key: string;
  label?: string;
  color?: string;
  hidden?: boolean;
  /** Ligne ajoutée à la main : son dessin. */
  own?: 'line' | 'dash' | 'dot' | 'title';
}

export interface LegendLook {
  on: boolean;
  title: string;
  x: number;
  y: number;
  /** Taille (1 = normale) et nombre de colonnes (0 = automatique). */
  size: number;
  cols: number;
  font: FontId;
  color: string;
  /** Fond : couleur et opacité (0 = sans fond). */
  back: string;
  opacity: number;
  frame: boolean;
  /** Lignes modifiées, dans l'ordre voulu ; celles du plan qui n'y sont pas viennent à la suite. */
  rows: LegendRow[];
}
export const DEFAULT_LEGEND: LegendLook = { on: false, title: 'Légende', x: 0.02, y: 0.45, size: 1, cols: 1, font: 'sans', color: '#1d2a3a', back: '#ffffff', opacity: 0.92, frame: false, rows: [] };

/** Un logo déposé, ou un texte libre. */
export interface PageItem {
  id: string;
  kind: 'logo' | 'text';
  x: number;
  y: number;
  /** Logo : sa largeur. Texte : la hauteur des lettres. */
  size: number;
  turn: number;
  /** Logo : l'image (« data: »), hauteur / largeur, et sa transparence. */
  src?: string;
  aspect?: number;
  opacity: number;
  /** Texte. */
  text?: string;
  font: FontId;
  bold: boolean;
  italic: boolean;
  align: 'left' | 'center' | 'right';
  color: string;
  /** Fond derrière l'élément (vide : aucun). */
  back: string;
  halo: number;
}

/** Au plus : assez pour les partenaires d'une station, sans alourdir le projet. */
export const MAX_ITEMS = 40;
/** Poids total des logos gardés avec le projet (caractères). */
export const MAX_LOGOS = 700_000;

let counter = 0;
export const newItemId = (): string => `e${Date.now().toString(36)}${(counter++).toString(36)}`;

export function newText(text: string, x: number, y: number): PageItem {
  return { id: newItemId(), kind: 'text', x, y, size: 0.02, turn: 0, text, font: 'sans', bold: true, italic: false, align: 'left', color: '#0d3b66', back: '', halo: 1, opacity: 1 };
}

export function newLogo(src: string, aspect: number, x: number, y: number, width = 0.14): PageItem {
  return { ...newText('', x, y), kind: 'logo', text: undefined, src, aspect, size: width, halo: 0 };
}

export function normalizePage(raw: unknown): PageLook {
  const r = record(raw);
  const d = DEFAULT_PAGE;
  const hex = (v: unknown, def: string) => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : def);
  return {
    paper: typeof r.paper === 'string' && r.paper !== 'custom' && Object.hasOwn(PAPER_LABELS, r.paper) ? (r.paper as PaperId) : '',
    landscape: bool(r.landscape, d.landscape),
    margin: num(r.margin, d.margin, 0, 0.1),
    band: oneOf(r.band, BAND_SIDES, d.band),
    bandSize: num(r.bandSize, d.bandSize, 0.03, 0.4),
    bandColor: hex(r.bandColor, d.bandColor),
    paperColor: hex(r.paperColor, d.paperColor),
    dpi: (PAGE_DPI as readonly number[]).includes(r.dpi as number) ? (r.dpi as number) : d.dpi,
  };
}

export function normalizeLegend(raw: unknown): LegendLook {
  const r = record(raw);
  const d = DEFAULT_LEGEND;
  const hex = (v: unknown, def: string) => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : def);
  const rows: LegendRow[] = [];
  for (const v of Array.isArray(r.rows) ? r.rows.slice(0, 200) : []) {
    const e = record(v);
    if (typeof e.key !== 'string' || !e.key || rows.some((o) => o.key === e.key)) continue;
    const own = e.own === 'line' || e.own === 'dash' || e.own === 'dot' || e.own === 'title' ? e.own : undefined;
    rows.push({
      key: e.key.slice(0, 200),
      ...(typeof e.label === 'string' ? { label: e.label.slice(0, 120) } : {}),
      ...(typeof e.color === 'string' && HEX.test(e.color) ? { color: e.color.toLowerCase() } : {}),
      ...(e.hidden === true ? { hidden: true } : {}),
      ...(own ? { own } : {}),
    });
  }
  return {
    on: bool(r.on, d.on),
    title: typeof r.title === 'string' ? r.title.slice(0, 80) : d.title,
    x: num(r.x, d.x, -0.5, 1),
    y: num(r.y, d.y, -0.5, 2.5),
    size: num(r.size, d.size, 0.4, 4),
    cols: Math.round(num(r.cols, d.cols, 0, 8)),
    font: oneOf(r.font, FONTS, d.font),
    color: hex(r.color, d.color),
    back: hex(r.back, d.back),
    opacity: num(r.opacity, d.opacity, 0, 1),
    frame: bool(r.frame, d.frame),
    rows,
  };
}

/** Une image déposée : seulement des images écrites dans le projet, jamais une adresse extérieure. */
const IMAGE = /^data:image\/(png|jpeg|webp|svg\+xml);/;

export function normalizeItems(raw: unknown): PageItem[] {
  const out: PageItem[] = [];
  let weight = 0;
  for (const v of Array.isArray(raw) ? raw.slice(0, MAX_ITEMS) : []) {
    const r = record(v);
    const kind = r.kind === 'logo' ? 'logo' : 'text';
    const src = typeof r.src === 'string' && IMAGE.test(r.src) ? r.src : undefined;
    const text = typeof r.text === 'string' ? r.text.slice(0, 2000) : '';
    if (kind === 'logo' ? !src : !text.trim()) continue;
    weight += src?.length ?? 0;
    if (weight > MAX_LOGOS) break;
    out.push({
      id: typeof r.id === 'string' && r.id && !out.some((o) => o.id === r.id) ? r.id : newItemId(),
      kind,
      x: num(r.x, 0.4, -1, 1.5),
      y: num(r.y, 0.3, -1, 3),
      size: kind === 'logo' ? num(r.size, 0.14, 0.01, 1.5) : num(r.size, 0.02, 0.003, 0.3),
      turn: num(r.turn, 0, -180, 180),
      ...(kind === 'logo' ? { src, aspect: num(r.aspect, 1, 0.02, 50) } : { text }),
      opacity: num(r.opacity, 1, 0.05, 1),
      font: oneOf(r.font, FONTS, 'sans'),
      bold: bool(r.bold, true),
      italic: bool(r.italic, false),
      align: r.align === 'center' || r.align === 'right' ? r.align : 'left',
      color: typeof r.color === 'string' && HEX.test(r.color) ? r.color.toLowerCase() : '#0d3b66',
      back: typeof r.back === 'string' && HEX.test(r.back) ? r.back.toLowerCase() : '',
      halo: num(r.halo, kind === 'text' ? 1 : 0, 0, 2.5),
    });
  }
  return out;
}

/** Dimensions de la feuille en millimètres (largeur, hauteur), si un papier est choisi. */
export function paperSize(p: PageLook): [number, number] | undefined {
  if (!p.paper || p.paper === 'custom') return undefined;
  const [a, b] = PAPERS[p.paper];
  return p.landscape ? [b, a] : [a, b];
}

/** Place de l'image peinte sur une feuille de W pixels de large : marge et bandeau retirés. */
export interface PageLayout {
  W: number;
  H: number;
  /** L'image : gauche, haut, largeur, hauteur. */
  pic: [number, number, number, number];
  band?: [number, number, number, number];
}

/** `ratio` : format demandé de la feuille (largeur / hauteur), ou 0 : la feuille s'adapte à l'image (`auto`). */
export function pageLayout(p: PageLook, W: number, ratio: number, auto: number): PageLayout {
  const m = Math.round(p.margin * W);
  const b = p.band === 'none' ? 0 : Math.round(p.bandSize * W);
  const side = p.band === 'left' || p.band === 'right';
  const pw = Math.max(16, W - 2 * m - (side ? b : 0));
  const H = ratio > 0 ? Math.round(W / ratio) : Math.round(pw / auto) + 2 * m + (side ? 0 : b);
  const ph = Math.max(16, H - 2 * m - (side ? 0 : b));
  const x = m + (p.band === 'left' ? b : 0);
  const y = m + (p.band === 'top' ? b : 0);
  const band: PageLayout['band'] =
    p.band === 'none'
      ? undefined
      : side
        ? [p.band === 'left' ? m : W - m - b, m, b, H - 2 * m]
        : [m, p.band === 'top' ? m : H - m - b, W - 2 * m, b];
  return { W, H, pic: [x, y, pw, ph], ...(band ? { band } : {}) };
}

/** Une ligne prête à dessiner. */
export interface LegendLine extends LegendEntry {
  key: string;
  /** Intertitre (sans dessin). */
  title?: boolean;
  dot?: boolean;
  hidden?: boolean;
  own?: LegendRow['own'];
}

/** Les lignes de la légende : celles du plan, changées, rangées et complétées à la main. */
export function legendLines(look: LegendLook, plan: LegendEntry[]): LegendLine[] {
  const left = new Map(plan.map((e) => [e.label, e]));
  const out: LegendLine[] = [];
  for (const r of look.rows) {
    if (r.own) {
      out.push({ key: r.key, own: r.own, label: r.label ?? '', color: r.color ?? '#1d2a3a', dashed: r.own === 'dash', dot: r.own === 'dot', title: r.own === 'title', hidden: r.hidden });
      continue;
    }
    const e = left.get(r.key);
    // Une ligne modifiée dont l'élément n'est plus sur le plan ne s'affiche pas (mais reste enregistrée).
    if (!e) continue;
    left.delete(r.key);
    out.push({ ...e, key: r.key, label: r.label ?? e.label, color: r.color ?? e.color, hidden: r.hidden });
  }
  for (const e of left.values()) out.push({ ...e, key: e.label });
  return out;
}

/** Change les lignes de la légende : toutes sont écrites, dans l'ordre affiché ; celles absentes du plan sont gardées. */
export function editLegend(look: LegendLook, plan: LegendEntry[], change: (rows: LegendRow[]) => LegendRow[]): LegendLook {
  const lines = legendLines(look, plan);
  const old = new Map(look.rows.map((r) => [r.key, r]));
  const away = look.rows.filter((r) => !lines.some((l) => l.key === r.key));
  return { ...look, rows: [...change(lines.map((l) => old.get(l.key) ?? { key: l.key })), ...away] };
}

/** Boîte de la légende, en largeurs de feuille : taille des lettres, colonnes, lignes par colonne. */
export function legendSize(look: LegendLook, lines: LegendLine[], measure: (text: string, bold: boolean) => number): { w: number; h: number; em: number; cols: number; rows: number; colW: number[]; head: number } {
  const em = 0.0125 * look.size;
  const n = Math.max(1, lines.length);
  const cols = Math.min(n, look.cols || Math.max(1, Math.ceil(n / 14)));
  const rows = Math.ceil(n / cols);
  const colW = Array.from({ length: cols }, (_, c) => Math.max(em * 3, ...lines.slice(c * rows, (c + 1) * rows).map((l) => (l.title ? 0 : em * 2.1) + measure(l.label, !!l.title) * em)));
  const title = look.title.trim();
  const head = title ? em * 2.1 : 0;
  const inner = Math.max(colW.reduce((s, w) => s + w, 0) + (cols - 1) * em * 1.6, title ? measure(title, true) * em * 1.25 : 0);
  return { w: inner + em * 1.8, h: head + rows * em * 1.72 + em * 1.3, em, cols, rows, colW, head };
}

/** Largeur des textes de la légende, en hauteurs de lettre. */
export const legendMeasure =
  (ctx: CanvasRenderingContext2D, font: FontId) =>
  (t: string, bold: boolean): number => {
    ctx.font = `${bold ? 700 : 500} 100px ${FONTS[font].css}`;
    return ctx.measureText(t).width / 100;
  };

/** Les colonnes et la taille qui remplissent au mieux une place donnée (largeur, hauteur). */
export function fitLegend(look: LegendLook, lines: LegendLine[], measure: (text: string, bold: boolean) => number, [w, h]: [number, number], max = 1.3): { size: number; cols: number } {
  let best = { size: 0.4, cols: 1 };
  for (let cols = 1; cols <= 8; cols++) {
    // La taille agrandit tout du même facteur : une seule mesure suffit.
    const b = legendSize({ ...look, size: 1, cols }, lines, measure);
    const size = Math.floor(Math.min(max, w / b.w, h / b.h) * 100) / 100;
    if (size > best.size + 0.02) best = { size, cols };
  }
  return best;
}

/** Une boîte sur la feuille (en pixels), avec sa rotation autour de son milieu. */
export interface ItemBox {
  id: string;
  box: [number, number, number, number];
  turn: number;
}

const images = new Map<string, HTMLImageElement>();

/** Prépare les images des logos (à appeler avant de dessiner ; les suivantes sont déjà prêtes). */
export async function loadLogos(items: PageItem[]): Promise<void> {
  await Promise.all(
    items.flatMap((it) => {
      if (!it.src || images.has(it.src)) return [];
      const img = new Image();
      const src = it.src;
      return new Promise<void>((done) => {
        img.onload = () => {
          images.set(src, img);
          done();
        };
        img.onerror = () => done();
        img.src = src;
      });
    }),
  );
}

export const logosReady = (items: PageItem[]): boolean => items.every((it) => !it.src || images.has(it.src));

const box = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
};

/** La légende sur la feuille ; renvoie sa boîte. */
export function drawLegend(ctx: CanvasRenderingContext2D, look: LegendLook, plan: LegendEntry[], W: number): ItemBox | undefined {
  if (!look.on) return undefined;
  const lines = legendLines(look, plan).filter((l) => !l.hidden);
  if (!lines.length && !look.title.trim()) return undefined;
  const css = FONTS[look.font].css;
  const b = legendSize(look, lines, legendMeasure(ctx, look.font));
  const [x, y, w, h, em] = [look.x * W, look.y * W, b.w * W, b.h * W, b.em * W];
  ctx.save();
  if (look.opacity > 0) {
    box(ctx, x, y, w, h, em * 0.6);
    ctx.globalAlpha = look.opacity;
    ctx.fillStyle = look.back;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  if (look.frame) {
    box(ctx, x, y, w, h, em * 0.6);
    ctx.strokeStyle = look.color;
    ctx.lineWidth = em * 0.12;
    ctx.stroke();
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const title = look.title.trim();
  if (title) {
    ctx.fillStyle = look.color;
    ctx.font = `700 ${em * 1.25}px ${css}`;
    ctx.fillText(title, x + em * 0.9, y + em * 1.55);
  }
  let cx = x + em * 0.9;
  for (let c = 0; c < b.cols; c++) {
    lines.slice(c * b.rows, (c + 1) * b.rows).forEach((l, i) => {
      const ly = y + b.head * W + em * 1.5 + i * em * 1.72;
      const tint = l.color ?? '#888888';
      if (l.title) {
        ctx.fillStyle = look.color;
        ctx.font = `700 ${em}px ${css}`;
        ctx.fillText(l.label, cx, ly);
        return;
      }
      if (l.icon) {
        ctx.beginPath();
        ctx.arc(cx + em * 0.72, ly, em * 0.68, 0, Math.PI * 2);
        ctx.fillStyle = tint;
        ctx.fill();
        drawGlyph(ctx, l.icon, cx + em * 0.72, ly, em * 0.88, '#fff', 2.4);
      } else if (l.dot) {
        ctx.beginPath();
        ctx.arc(cx + em * 0.72, ly, em * 0.5, 0, Math.PI * 2);
        ctx.fillStyle = tint;
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(cx + em * 0.1, ly);
        ctx.lineTo(cx + em * 1.4, ly);
        // Texte clair, donc fond sombre : un liseré pour que les traits foncés (piste noire) se voient.
        if (inkOn(look.color) !== '#ffffff') {
          ctx.lineCap = 'round';
          ctx.lineWidth = em * 0.6;
          ctx.strokeStyle = 'rgba(255,255,255,0.9)';
          ctx.stroke();
        }
        ctx.lineCap = l.dashed ? 'butt' : 'round';
        ctx.setLineDash(l.dashed ? [em * 0.32, em * 0.2] : []);
        ctx.lineWidth = em * 0.36;
        ctx.strokeStyle = tint;
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle = look.color;
      ctx.font = `500 ${em}px ${css}`;
      ctx.fillText(l.label, cx + em * 2, ly);
    });
    cx += b.colW[c] * W + em * 1.6;
  }
  ctx.restore();
  return { id: 'legend', box: [x, y, x + w, y + h], turn: 0 };
}

const LINE_HEIGHT = 1.22;

/** Un logo ou un texte libre ; renvoie sa boîte (avant rotation). */
export function drawItem(ctx: CanvasRenderingContext2D, it: PageItem, W: number): ItemBox {
  const x = it.x * W;
  const y = it.y * W;
  ctx.save();
  let w: number;
  let h: number;
  let lines: string[] = [];
  const em = it.size * W;
  if (it.kind === 'logo') {
    w = em;
    h = em * (it.aspect ?? 1);
  } else {
    lines = (it.text ?? '').split('\n');
    ctx.font = `${it.italic ? 'italic ' : ''}${it.bold ? 700 : 400} ${em}px ${FONTS[it.font].css}`;
    w = Math.max(em * 0.5, ...lines.map((l) => ctx.measureText(l).width));
    h = lines.length * em * LINE_HEIGHT;
  }
  ctx.translate(x + w / 2, y + h / 2);
  ctx.rotate((it.turn * Math.PI) / 180);
  ctx.globalAlpha = it.opacity;
  const pad = it.back ? (it.kind === 'logo' ? w * 0.05 : em * 0.4) : 0;
  if (it.back) {
    box(ctx, -w / 2 - pad, -h / 2 - pad, w + 2 * pad, h + 2 * pad, pad * 0.8);
    ctx.fillStyle = it.back;
    ctx.fill();
  }
  if (it.kind === 'logo') {
    const img = images.get(it.src ?? '');
    if (img) ctx.drawImage(img, -w / 2, -h / 2, w, h);
  } else {
    ctx.textBaseline = 'middle';
    ctx.textAlign = it.align;
    ctx.lineJoin = 'round';
    const tx = it.align === 'left' ? -w / 2 : it.align === 'right' ? w / 2 : 0;
    lines.forEach((l, i) => {
      const ty = -h / 2 + (i + 0.5) * em * LINE_HEIGHT;
      if (it.halo > 0 && !it.back) {
        ctx.lineWidth = em * 0.2 * it.halo;
        ctx.strokeStyle = 'rgba(255,255,255,0.92)';
        ctx.strokeText(l, tx, ty);
      }
      ctx.fillStyle = it.color;
      ctx.fillText(l, tx, ty);
    });
  }
  ctx.restore();
  return { id: `item:${it.id}`, box: [x - pad, y - pad, x + w + pad, y + h + pad], turn: it.turn };
}

/** Le point (px, py) est-il dans cette boîte, tournée comme à l'écran ? */
export function inBox(b: ItemBox, px: number, py: number, pad = 0): boolean {
  const cx = (b.box[0] + b.box[2]) / 2;
  const cy = (b.box[1] + b.box[3]) / 2;
  const a = (-b.turn * Math.PI) / 180;
  const dx = px - cx;
  const dy = py - cy;
  const x = dx * Math.cos(a) - dy * Math.sin(a);
  const y = dx * Math.sin(a) + dy * Math.cos(a);
  return Math.abs(x) <= (b.box[2] - b.box[0]) / 2 + pad && Math.abs(y) <= (b.box[3] - b.box[1]) / 2 + pad;
}
