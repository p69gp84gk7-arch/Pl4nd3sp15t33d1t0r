/**
 * La carte des départs, en plein écran : on touche un endroit du domaine pour y poser le point de
 * départ, on le fait glisser si besoin, et l'on part de là.
 */
import { el } from '../ui/dom';
import { icon } from '../ui/glyphs';
import { BigMap, toScreen, type BigMapOptions } from './bigMap';
import { title } from './plan';
import type { Point } from './rings';
import { pisteColor, pisteLabel } from './scene';
import { buildingAt, cellIndex, FOREST, heightAt, outsideRing, pisteAt, trueAltitude, worldBbox, type World } from './world';

// ---------- L'endroit choisi ----------

/** Ce qu'il y a sous le point de départ. */
export interface Spot {
  x: number;
  y: number;
  name: string;
  /** Piste rouge, neige non damée, forêt… */
  what: string;
  color: string;
  /** Altitude vraie (m), et pente vraie (0,3 = 30 %). */
  alt: number;
  slope: number;
}

/** À moins de cette distance (m), on est au sommet. */
const TOP = 25;

export function spotAt(w: World, x: number, y: number): Spot {
  const p = pisteAt(w, x, y);
  const d = 6;
  const slope = Math.hypot(heightAt(w, x + d, y) - heightAt(w, x - d, y), heightAt(w, x, y + d) - heightAt(w, x, y - d)) / (2 * d) / w.relief;
  const i = cellIndex(w, x, y);
  const forest = i >= 0 && w.surf[i] === FOREST;
  const label = p ? pisteLabel(p.kind) : '';
  const top = p ? undefined : w.peaks.find((k) => Math.hypot(k.x - x, k.y - y) < TOP);
  return {
    x,
    y,
    name: p ? title(p.name || label) : top ? title(top.name) : 'Hors-piste',
    what: p ? (p.name ? label : 'neige damée') : top ? 'hors-piste' : forest ? 'forêt' : 'neige non damée',
    color: p ? pisteColor(p.kind) : forest ? '#96b2a0' : '#c3d0df',
    alt: trueAltitude(w, heightAt(w, x, y)),
    slope,
  };
}

/**
 * La place libre la plus proche de (x, y) : dans le domaine, hors des bâtiments, et là où rien ne
 * gêne (`taken` : arbres, pylônes, canons…). Rien à moins de 40 m : le point tel quel.
 */
export function freePlace(w: World, x: number, y: number, taken: (x: number, y: number) => boolean): Point {
  const [W, S, E, N] = worldBbox(w);
  const m = w.cell * 3 + 1;
  const into = (px: number, py: number): Point => [Math.max(W + m, Math.min(E - m, px)), Math.max(S + m, Math.min(N - m, py))];
  let from = into(x, y);
  const house = buildingAt(w, ...from);
  if (house) from = into(...outsideRing(house.ring, ...from, 3));
  const ok = ([px, py]: Point) => !taken(px, py) && !buildingAt(w, px, py);
  for (let r = 0; r <= 40; r += 2)
    for (let a = 0, n = r ? Math.max(8, r * 2) : 1; a < n; a++) {
      const p = into(from[0] + Math.sin((a / n) * Math.PI * 2) * r, from[1] + Math.cos((a / n) * Math.PI * 2) * r);
      if (ok(p)) return p;
    }
  return from;
}

/**
 * Vers où regarder en partant de (x, y) : `heading`, ou la direction libre la plus proche si un mur,
 * un canon ou un pylône est à moins de `reach` mètres devant.
 */
export function freeHeading(x: number, y: number, heading: number, blocked: (x: number, y: number) => boolean, reach = 18): number {
  for (let k = 0; k <= 16; k++) {
    const h = heading + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 8);
    let open = true;
    for (let d = 1; d <= reach && open; d++) open = !blocked(x + Math.sin(h) * d, y + Math.cos(h) * d);
    if (open) return h;
  }
  return heading;
}

// ---------- L'écran ----------

export interface StartMapOptions extends BigMapOptions {
  /** Le point déjà posé. */
  point?: Point;
  /** La place libre la plus proche. */
  free(x: number, y: number): Point;
  /** Direction de la descente à cet endroit (radians, 0 = nord). */
  heading(x: number, y: number): number;
  /** Le point vient d'être posé ou déplacé. */
  placed(p: Point): void;
  go(s: Spot): void;
  close(): void;
}

/** Hauteur de l'épingle (px) : sa tête est au-dessus du point. */
const PIN = 34;

export class StartMap extends BigMap {
  private point?: Point;

  constructor(private o: StartMapOptions) {
    const close = el('button', { type: 'button', class: 'game-bigmap-close' }, icon('x'), 'Fermer');
    close.addEventListener('click', () => o.close());
    super(o, 'Placer le départ sur la carte', [el('div', { class: 'game-bigmap-head' }, icon('map-pin', 18), 'Placer le départ'), close], () => o.close());
    this.point = o.point;
    this.tell();
  }

  /** `near` : l'endroit touché sur le petit plan ; le départ y est posé. */
  override start(near?: Point): void {
    super.start(near);
    if (near) this.tap(...near);
  }

  /** Entrée : partir d'ici. */
  override key(e: KeyboardEvent): boolean {
    if (e.key !== 'Enter' || (e.target as Element | null)?.closest?.('button')) return super.key(e);
    this.go();
    return true;
  }

  private go(): void {
    if (this.point) this.o.go(spotAt(this.o.world, ...this.point));
  }

  /** L'épingle, si le doigt est dessus. */
  protected hold(p: Point, mouse: boolean): Point | undefined {
    const pin = this.point && toScreen(this.view, ...this.size, ...this.point);
    return pin && Math.hypot(p[0] - pin[0], p[1] - (pin[1] - PIN * 0.6)) < (mouse ? 18 : 30) ? pin : undefined;
  }

  protected pull(x: number, y: number): void {
    this.point = [x, y];
    this.tell();
  }

  protected drop(): void {
    if (this.point) this.tap(...this.point);
  }

  protected tap(x: number, y: number): void {
    this.point = this.o.free(x, y);
    this.o.placed(this.point);
    this.tell();
    this.show(this.point);
    this.redraw();
  }

  protected focus(): Point | undefined {
    return this.point;
  }

  protected paint(ctx: CanvasRenderingContext2D, to: (x: number, y: number) => Point): void {
    if (this.point) this.pin(ctx, to(...this.point), this.o.heading(...this.point));
  }

  /** Le panneau du bas : la consigne, puis l'endroit choisi et le bouton pour partir. */
  private tell(): void {
    const t = this.o.touch;
    if (!this.point) {
      this.panel.replaceChildren(el('p', {}, t ? 'Touchez la carte à l’endroit d’où vous voulez partir. Un doigt déplace la carte, deux doigts l’agrandissent.' : 'Cliquez sur la carte à l’endroit d’où vous voulez partir. Glissez pour la déplacer, tournez la molette pour l’agrandir.'));
      return;
    }
    const s = spotAt(this.o.world, ...this.point);
    const go = el('button', { type: 'button', class: 'primary' }, icon('play'), 'Partir d’ici');
    go.addEventListener('click', () => this.go());
    this.panel.replaceChildren(
      el('i', { class: 'game-dot', style: `background:${s.color}` }),
      el('div', { class: 'game-bigmap-spot' }, el('b', {}, s.name), el('span', {}, `${title(s.what)} · ${Math.round(s.alt)}\u00a0m · pente\u00a0${Math.round(s.slope * 100)}\u00a0%`)),
      go,
    );
  }

  /** L'épingle du départ, et une flèche dans le sens de la descente. */
  private pin(ctx: CanvasRenderingContext2D, [x, y]: Point, heading: number): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.save();
    ctx.rotate(heading);
    // Vers le haut de la carte, la flèche passe au-dessus de la tête de l'épingle.
    if (Math.cos(heading) > 0.75) ctx.translate(0, -24);
    ctx.beginPath();
    ctx.moveTo(0, -27);
    ctx.lineTo(8, -14);
    ctx.lineTo(0, -18);
    ctx.lineTo(-8, -14);
    ctx.closePath();
    ctx.fillStyle = '#1f6fd1';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fill();
    ctx.restore();
    ctx.shadowColor = 'rgba(20, 40, 70, 0.45)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 2;
    const r = 11;
    const cy = -PIN + r;
    ctx.beginPath();
    ctx.arc(0, cy, r, Math.PI * 0.85, Math.PI * 0.15);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = '#1f6fd1';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, cy, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.restore();
  }
}
