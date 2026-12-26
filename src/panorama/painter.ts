/**
 * Peinture de la perspective : le relief vu « à plusieurs perspectives » (voir projection.ts),
 * peint comme une carte alpine classique à la gouache et à l'aérographe :
 * - neige ensoleillée lumineuse, ombres bleues nettes (ombres portées comprises) ;
 * - parois rocheuses texturées (strates, couloirs, vires enneigées) là où c'est raide ;
 * - forêts de sapins peints un par un, avec leur ombre sur la neige ;
 * - montagnes du fond boisées, brume dans les vallées, plans qui s'éclaircissent, ciel et nuages ;
 * - pistes, remontées et leurs noms par-dessus (cachés derrière les crêtes) ;
 * - autour, la feuille : marge, bandeau, légende, logos et textes libres.
 *
 * Le relief est dessiné par la carte graphique (engine.ts) ; le reste sur un canevas 2D.
 */
import type { Position } from 'geojson';
import { ATTRIBUTION } from '../flatten/compose';
import { tiles } from '../flatten/pdf';
import { PanoramaEngine, type Setup, type Stage } from './engine';
import { type Box, overlaps, type PanoramaLabel } from './labels';
import { drawLandmarks } from './landmarkLayer';
import type { Landmarks } from './landmarks';
import { legendOf } from './legendOf';
import { FONTS, type TextFamily } from './looks';
import { drawItem, drawLegend, type ItemBox, type PageLayout, pageLayout, paperSize } from './pageItems';
import { drawPlan, drawTitle } from './planLayer';
import { rng } from './random';
import { depthOf, displayHeight, type PanoramaSettings, projectDisplay } from './projection';
import { type Bbox, mercX, mercY, type PanoramaTerrain, sample } from './terrain';

export interface PanoramaWay {
  name: string;
  kind: string;
  lines: Position[][];
}

/** Ce que l'on peint en plus du relief (coordonnées en longitude, latitude). */
export interface PanoramaScene {
  /** La zone peinte. */
  area: Bbox;
  pistes: PanoramaWay[];
  lifts: PanoramaWay[];
  /** Zones de forêt dessinées sur le plan (utilisées si la hauteur des arbres manque). */
  forests: Position[][][];
  /** Zones où la forêt est effacée. */
  clearings: Position[][][];
  /** Secteurs du domaine : nom et point central (pour « SECTEUR LAC »…). */
  sectors?: { name: string; at: Position }[];
  /** La station elle-même (cartouche avec son altitude). */
  resort?: { name: string; at: Position };
  /** Sommets et villages autour (OpenStreetMap). */
  landmarks?: Landmarks;
  /** Bâtiments : contour (longitude, latitude) et hauteur en mètres si elle est connue. */
  buildings?: { ring: Position[]; height?: number }[];
  /** Services (restaurant, parking…) : catégorie et position. */
  pois?: { kind: string; at: Position }[];
  /** Routes (lignes). */
  roads?: Position[][];
  /** Pylônes des remontées dessinés sur le plan. */
  pylons?: Position[];
  /** Style des pistes du thème choisi dans l'éditeur : couleur du liseré, épaisseur (1 = normale). */
  style?: { casing: string; width: number };
}

/** Ce que l'aperçu doit savoir de l'image peinte (pour toucher et déplacer ce qui y est). */
export interface PanoramaFrame {
  /** Taille du cadre peint par rapport au cadre automatique (pour déplacer la caméra au doigt). */
  fx: number;
  fy: number;
  /** Place de l'image sur la feuille, en pixels : gauche, haut, largeur, hauteur. */
  pic?: PageLayout['pic'];
  /** Les noms posés, dans le repère de la feuille. */
  labels?: PanoramaLabel[];
  /** Légende, logos et textes libres, du plus en arrière au plus en avant. */
  items?: ItemBox[];
  /** Les sommets que l'on voit sur l'image (du plus haut au plus bas), nommés ou non. */
  peaks?: { name: string; ele: number }[];
  /** Les villages que l'on voit sur l'image. */
  places?: string[];
  /** Noms de pistes et remontées qui n'ont pas trouvé de place libre. */
  missing?: { id: string; family: TextFamily; text: string }[];
  /** Place des pistes dans l'image, en fractions (0 à 1, ou au-delà si elles débordent). */
  runs?: Box;
}

/** Ce qu'il faut pour peindre une image. */
export interface PaintRequest {
  terrain: PanoramaTerrain;
  scene: PanoramaScene;
  S: PanoramaSettings;
  /** Largeur de la feuille, en pixels. */
  width: number;
  /** Image posée sur une page qui a déjà sa ligne de sources (Composer) : ne pas l'écrire ici. */
  bare?: boolean;
}

/** Une image prête : reste à la dessiner (en une fois, ou morceau par morceau). */
export interface Prepared extends PaintRequest {
  setup: Setup;
  layout: PageLayout;
  stage: Stage;
  /** Format naturel de l'image (largeur / hauteur), quand aucun n'est choisi. */
  auto: number;
}

/** Les réglages qui changent la peinture du relief. */
const PAINTED = ['bearing', 'near', 'far', 'exaggeration', 'peaks', 'converge', 'sun', 'trees', 'haze', 'colors', 'frost', 'forest', 'backdrop', 'surroundings'] as const;

const tick = () => new Promise((r) => setTimeout(r, 0));

export class PanoramaPainter {
  private engine = new PanoramaEngine();
  /** Le dernier relief peint : gardé tant que seuls les textes et les tracés changent. */
  private base?: { key: string; canvas: HTMLCanvasElement };

  /** Peut-on peindre en entier tout de suite (rien à reprojeter) ? */
  ready(r: PaintRequest): boolean {
    return this.engine.fineReady(r.terrain, r.scene, r.S);
  }

  /** Tout ce qui déplace ou recadre le relief : inchangé, seuls les textes et les tracés sont à redessiner. */
  private reliefKey(r: PaintRequest): string {
    const { S } = r;
    const { paper, landscape, margin, band, bandSize } = S.page;
    return JSON.stringify([...PAINTED.map((k) => S[k]), S.zoom, S.panX, S.panY, S.ratio, paper, landscape, margin, band, bandSize, S.peakLabels, r.width]);
  }
  private painted?: { key: string; scene: PanoramaScene; terrain: PanoramaTerrain };
  /** Le relief déjà peint (en entier) convient-il encore ? */
  unchanged(r: PaintRequest): boolean {
    const p = this.painted;
    return !!p && p.scene === r.scene && p.terrain === r.terrain && p.key === this.reliefKey(r);
  }

  /** Prépare l'image. `draft` : relief allégé, pour suivre le doigt. Les étapes longues sont annoncées. */
  *steps(r: PaintRequest, draft: boolean): Generator<string, Prepared> {
    const { S, terrain, scene } = r;
    const { auto, ...plan } = yield* this.engine.plan(terrain, scene, S, draft);
    const mm = paperSize(S.page);
    const layout = pageLayout(S.page, Math.round(r.width), mm ? mm[0] / mm[1] : S.ratio, auto.w / auto.h);
    const [, , W, H] = layout.pic;
    const frame = this.engine.frame(auto, S, W, H);
    const setup: Setup = { ...plan, frame, top: 0 };
    const d = this.engine.depth(setup, draft ? 480 : 1200);
    // Ligne des sommets : le premier pixel de relief en partant du haut.
    let top = d.h;
    for (let i = 0; i < d.data.length; i += 3)
      if (d.data[i] < 2) {
        top = Math.floor(i / d.w);
        break;
      }
    setup.top = (top / d.h) * H;
    const [kx, ky] = [d.w / W, d.h / H];
    const stage: Stage = {
      view: setup.view,
      local: setup.base.local,
      main: setup.base.main,
      back: setup.base.back,
      toPx: (x, y) => [W / 2 + (x - frame.xc) * frame.s, H / 2 + (y - frame.yc) * frame.s],
      zOf: (t) => Math.min(1, Math.max(-1, ((t - setup.t0) / setup.dt) * 2 - 1)),
      depthAt: (px, py) => d.data[Math.min(d.h - 1, Math.max(0, Math.floor(py * ky))) * d.w + Math.min(d.w - 1, Math.max(0, Math.floor(px * kx)))],
      W,
      H,
      sun: setup.sun,
    };
    return { ...r, setup, layout, stage, auto: auto.w / auto.h };
  }

  prepare(r: PaintRequest, draft: boolean): Prepared {
    const it = this.steps(r, draft);
    for (;;) {
      const s = it.next();
      if (s.done) return s.value;
    }
  }

  /** Pareil, en rendant la main au navigateur entre deux étapes ; `alive` : faux pour abandonner. */
  async prepareSlowly(r: PaintRequest, say: (m: string) => void, alive: () => boolean = () => true): Promise<Prepared | undefined> {
    const it = this.steps(r, false);
    for (;;) {
      const s = it.next();
      if (s.done) return s.value;
      say(s.value);
      await tick();
      if (!alive()) return undefined;
    }
  }

  /** Tout ce qui change le relief peint (et rien d'autre). */
  private baseKey(p: Prepared, w: number, h: number): string {
    const { S, setup } = p;
    const f = setup.frame;
    return JSON.stringify([...PAINTED.map((k) => S[k]), setup.step, f.s, f.xc, f.yc, w, h]);
  }

  /** Dessine toute la feuille. `detail` : finesse du relief (1 = pixel pour pixel, moins pour aller vite). */
  draw(canvas: HTMLCanvasElement, p: Prepared, detail = 1): PanoramaFrame {
    const { layout } = p;
    if (canvas.width !== layout.W || canvas.height !== layout.H) {
      canvas.width = layout.W;
      canvas.height = layout.H;
    }
    const ctx = canvas.getContext('2d')!;
    const [, , W, H] = layout.pic;
    const w = Math.max(16, Math.round(W * detail));
    const h = Math.max(16, Math.round(H * detail));
    const key = this.baseKey(p, w, h);
    if (this.base?.key !== key || this.scene !== p.scene) {
      const b = this.base?.canvas ?? document.createElement('canvas');
      if (b.width !== w || b.height !== h) {
        b.width = w;
        b.height = h;
      }
      const c2 = b.getContext('2d')!;
      c2.drawImage(this.engine.paint(p.setup, w, h, w / W), 0, 0);
      drawPaper(c2, w, h);
      this.base = { key, canvas: b };
      this.scene = p.scene;
      this.painted = detail === 1 && p.setup.step === 1 ? { key: this.reliefKey(p), scene: p.scene, terrain: p.terrain } : undefined;
    }
    return drawSheet(ctx, p, this.base.canvas, 0, 0);
  }
  private scene?: PanoramaScene;

  /** Un morceau de la feuille (coin `x`, `y`, en pixels) : pour les très grandes images et le PDF. */
  tile(canvas: HTMLCanvasElement, p: Prepared, x: number, y: number): void {
    const [px, py, W, H] = p.layout.pic;
    const ctx = canvas.getContext('2d')!;
    // La partie de l'image peinte qui tombe dans ce morceau, avec un bord de quelques pixels :
    // les traits de crête regardent autour d'eux.
    const pad = 8;
    const x0 = Math.max(x - pad, px);
    const y0 = Math.max(y - pad, py);
    const w = Math.min(x + canvas.width + pad, px + W) - x0;
    const h = Math.min(y + canvas.height + pad, py + H) - y0;
    let part: HTMLCanvasElement | undefined;
    if (w > 0 && h > 0) {
      part = document.createElement('canvas');
      part.width = w;
      part.height = h;
      const c2 = part.getContext('2d')!;
      c2.drawImage(this.engine.paint(p.setup, w, h, 1, x0 - px, y0 - py), 0, 0);
      drawPaper(c2, w, h, x0 - px, y0 - py);
    }
    drawSheet(ctx, p, part, x, y, [x0 - px, y0 - py]);
    if (part) part.width = part.height = 0;
  }

  /** Toute la feuille en pleine finesse, peinte par morceaux (aucune limite de la carte graphique). */
  async whole(p: Prepared, say: (m: string) => void = () => {}): Promise<HTMLCanvasElement> {
    const { W, H } = p.layout;
    const out = document.createElement('canvas');
    out.width = W;
    out.height = H;
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error('image trop grande pour cet appareil, choisissez une taille plus petite');
    const parts = tiles(W, H);
    const cv = document.createElement('canvas');
    for (const [i, t] of parts.entries()) {
      say(parts.length > 1 ? `Peinture : morceau ${i + 1} sur ${parts.length}…` : 'Peinture…');
      await tick();
      cv.width = t.w;
      cv.height = t.h;
      this.tile(cv, p, t.x, t.y);
      ctx.drawImage(cv, t.x, t.y);
    }
    cv.width = cv.height = 0;
    return out;
  }

  /** Libère la carte graphique ; l'image suivante la reprendra. */
  release(): void {
    this.engine.release();
    if (this.base) this.base.canvas.width = this.base.canvas.height = 0;
    this.base = undefined;
    this.painted = undefined;
  }
}

/**
 * La feuille : papier, bandeau, image, tracés et noms, puis légende, logos et textes.
 * `ox`, `oy` : coin du morceau dessiné ; `at` : place du relief peint dans l'image (absent : toute l'image).
 */
function drawSheet(ctx: CanvasRenderingContext2D, p: Prepared, base: HTMLCanvasElement | undefined, ox: number, oy: number, at?: [number, number]): PanoramaFrame {
  const { S, layout, scene, stage, setup } = p;
  const [px, py, W, H] = layout.pic;
  ctx.setTransform(1, 0, 0, 1, -ox, -oy);
  ctx.fillStyle = S.page.paperColor;
  ctx.fillRect(0, 0, layout.W, layout.H);
  if (layout.band) {
    ctx.fillStyle = S.page.bandColor;
    ctx.fillRect(...layout.band);
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(px, py, W, H);
  ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  if (base) {
    if (at) ctx.drawImage(base, px + at[0], py + at[1]);
    else ctx.drawImage(base, px, py, W, H);
  }
  ctx.translate(px, py);
  // La légende et les logos, puis les sommets, secteurs et villages réservent leur place (sans rien dessiner) : les autres noms les évitent.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, 0, 0);
  ctx.clip();
  const entries = legendOf(scene, S);
  const covers = [drawLegend(ctx, S.legend, entries, layout.W), ...S.items.filter((it) => it.kind === 'logo').map((it) => drawItem(ctx, it, layout.W))];
  const covered: Box[] = covers.filter((b) => !!b).map(({ box: b }) => [b[0] - px, b[1] - py, b[2] - px, b[3] - py]);
  const boxes: Box[] = [...covered, ...drawLandmarks(ctx, scene, S, stage, covered).labels.map((l) => l.box)];
  ctx.restore();
  const missing: Required<PanoramaFrame>['missing'] = [];
  const ways = drawPlan(ctx, scene, S, stage, boxes, missing);
  const marks = drawLandmarks(ctx, scene, S, stage, covered);
  const title = drawTitle(ctx, S, W);
  ctx.restore();
  // Les boîtes sont rendues dans le repère de la feuille.
  const labels = [...ways, ...marks.labels, ...(title ? [title] : [])].map((l) => ({ ...l, box: [l.box[0] + px, l.box[1] + py, l.box[2] + px, l.box[3] + py] as Box }));
  const items: ItemBox[] = [];
  const legend = drawLegend(ctx, S.legend, entries, layout.W);
  if (legend) items.push(legend);
  for (const it of S.items) items.push(drawItem(ctx, it, layout.W));
  if (!p.bare) drawCredits(ctx, layout, items.map((i) => i.box));
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return { fx: setup.frame.fx, fy: setup.frame.fy, ...runsBox(scene, stage), pic: layout.pic, labels, items, peaks: marks.peaks, places: marks.places, missing };
}

/** Les sources du relief et des pistes, en tout petit au bas de l'image : à garder sur un document diffusé. */
function drawCredits(ctx: CanvasRenderingContext2D, layout: PageLayout, taken: Box[]): void {
  const [px, py, W, H] = layout.pic;
  const fs = layout.W * 0.0055;
  ctx.font = `400 ${fs}px ${FONTS.sans.css}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const tw = ctx.measureText(ATTRIBUTION).width;
  const y = py + H - fs * 0.9;
  // En bas à droite, sinon à gauche ou au milieu, là où ni la légende ni un logo ne la cachent.
  const spots = [px + W - tw - fs, px + fs, px + (W - tw) / 2];
  const x = spots.find((v) => !taken.some((b) => overlaps(b, [v, y - fs, v + tw, y + fs * 0.4]))) ?? spots[0];
  ctx.lineJoin = 'round';
  ctx.lineWidth = fs * 0.35;
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.strokeText(ATTRIBUTION, x, y);
  ctx.fillStyle = '#333333';
  ctx.fillText(ATTRIBUTION, x, y);
}

/** La place des pistes dans l'image (des remontées, s'il n'y a pas de piste), pour cadrer dessus. */
function runsBox(scene: PanoramaScene, g: Stage): Pick<PanoramaFrame, 'runs'> {
  const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const w of scene.pistes.length ? scene.pistes : scene.lifts)
    for (const l of w.lines)
      for (const [lng, lat] of l) {
        const [X, Y] = [mercX(lng), mercY(lat)];
        const h = sample(g.main, X, Y);
        if (!Number.isFinite(h)) continue;
        const [x, y] = g.local(X, Y);
        const q = projectDisplay(g.view, x, y, displayHeight(g.view, h, depthOf(g.view, x, y)));
        const [px, py] = g.toPx(q.x, q.y);
        b[0] = Math.min(b[0], px / g.W);
        b[1] = Math.min(b[1], py / g.H);
        b[2] = Math.max(b[2], px / g.W);
        b[3] = Math.max(b[3], py / g.H);
      }
  return b[2] > b[0] ? { runs: b } : {};
}

/** Peint une image seule (Composer). `say` reçoit des messages d'avancement. */
export async function paintPanorama(r: PaintRequest, say: (msg: string) => void = () => {}): Promise<HTMLCanvasElement> {
  const painter = new PanoramaPainter();
  try {
    const p = (await painter.prepareSlowly(r, say))!;
    return await painter.whole(p, say);
  } finally {
    painter.release();
  }
}

/** Grain du papier, très léger. */
function drawPaper(ctx: CanvasRenderingContext2D, W: number, H: number, ox = 0, oy = 0): void {
  const n = 256;
  const cv = document.createElement('canvas');
  cv.width = n;
  cv.height = n;
  const c2 = cv.getContext('2d')!;
  const img = c2.createImageData(n, n);
  const rand = rng(7);
  for (let i = 0; i < n * n; i++) {
    const v = 110 + rand() * 120;
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  c2.putImageData(img, 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = 'soft-light';
  ctx.globalAlpha = 0.18;
  ctx.fillStyle = ctx.createPattern(cv, 'repeat')!;
  ctx.translate(-(ox % n), -(oy % n));
  ctx.fillRect(0, 0, W + n, H + n);
  ctx.restore();
}
