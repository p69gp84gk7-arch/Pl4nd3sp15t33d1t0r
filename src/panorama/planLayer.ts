/**
 * Ce que l'on dessine par-dessus le relief peint, dans le style de l'éditeur :
 * routes, bâtiments en relief, pistes (ski de rando en tirets), remontées avec
 * leurs pylônes et leurs gares, pictogrammes des services, puis les noms des
 * pistes et remontées écrits le long des tracés (et déplaçables au doigt).
 *
 * Tout est caché derrière les crêtes grâce à l'image de profondeur du relief.
 */
import type { Position } from 'geojson';
import { PISTE_DIFFICULTIES, POI_CATEGORIES } from '../osm/categories';
import { drawPoiIcon } from '../map/icons';
import type { Stage } from './engine';
import { badge, type Box, haloText, type LabelLook, lookOf, overlaps, type PanoramaLabel, turned } from './labels';
import { fontOf } from './looks';
import { depthOf, displayHeight, projectDisplay, type PanoramaSettings } from './projection';
import { mercX, mercY, sample } from './terrain';
import type { PanoramaFrame, PanoramaScene } from './painter';

export { overlaps };

/** Un point de l'image : position en pixels, profondeur, et s'il n'est caché par aucune crête. */
export interface Pt {
  x: number;
  y: number;
  on: boolean;
}

const LIFT_INK = '#1b1b1f';
const ROAD_CASING = '#8f8a83';
const ROAD_FILL = '#fbfaf7';
const BUILDING_LIGHT: [number, number, number] = [239, 230, 216];
const BUILDING_SHADE: [number, number, number] = [150, 136, 124];
const ROOF = '#f7f9fc';
const ROOF_EDGE = 'rgba(70, 82, 98, 0.75)';
/** Comme sur les plans peints, les bâtiments sont un peu agrandis pour rester lisibles. */
const BUILDING_SCALE = 1.5;

const rgb = (c: [number, number, number], k: number) => `rgb(${c.map((v) => Math.round(v * k)).join(',')})`;
const mix = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] =>
  a.map((v, i) => v + (b[i] - v) * t) as [number, number, number];

/** Dessine le plan par-dessus le relief. Renvoie les noms placés (pour les déplacer au doigt). */
export function drawPlan(ctx: CanvasRenderingContext2D, scene: PanoramaScene, S: PanoramaSettings, g: Stage, boxes: Box[], missing: Required<PanoramaFrame>['missing'] = []): PanoramaLabel[] {
  const { view, local, main, back, toPx, zOf, depthAt, W, H } = g;
  const heightAt = (X: number, Y: number) => {
    const v = sample(main, X, Y);
    return Number.isFinite(v) ? v : back ? sample(back, X, Y) : NaN;
  };
  const visible = (px: number, py: number, z: number, tol = 0.004) => {
    if (px < 0 || py < 0 || px >= W || py >= H) return false;
    const d = (z + 1) / 2;
    return d <= Math.max(depthAt(px, py), depthAt(px, py + W / 1400)) + tol;
  };
  /** Un point au sol (mercator), relevé de `lift` mètres. */
  const at = (X: number, Y: number, lift = 0, tol?: number) => {
    const h = heightAt(X, Y);
    if (!Number.isFinite(h)) return undefined;
    const [x, y] = local(X, Y);
    const t = depthOf(view, x, y);
    const q = projectDisplay(view, x, y, displayHeight(view, h + lift, t));
    const [px, py] = toPx(q.x, q.y);
    return { x: px, y: py, t: q.t, on: visible(px, py, zOf(q.t), tol) };
  };
  /** Une ligne découpée tous les 6 m, posée sur le relief (ou tendue au-dessus, pour un câble). */
  const trace = (line: Position[], cable: boolean): Pt[] => {
    const pts: { X: number; Y: number }[] = [];
    for (let i = 0; i + 1 < line.length; i++) {
      const X0 = mercX(line[i][0]);
      const Y0 = mercY(line[i][1]);
      const X1 = mercX(line[i + 1][0]);
      const Y1 = mercY(line[i + 1][1]);
      const [a, b] = local(X0, Y0);
      const [c, d] = local(X1, Y1);
      const n = Math.max(1, Math.ceil(Math.hypot(c - a, d - b) / 6));
      for (let k = 0; k < n; k++) pts.push({ X: X0 + ((X1 - X0) * k) / n, Y: Y0 + ((Y1 - Y0) * k) / n });
    }
    const last = line[line.length - 1];
    pts.push({ X: mercX(last[0]), Y: mercY(last[1]) });
    const ground = pts.map((p) => displayHeight(view, heightAt(p.X, p.Y), depthOf(view, ...local(p.X, p.Y))));
    const h0 = ground[0];
    const h1 = ground[ground.length - 1];
    return pts.map((p, i) => {
      let hd = ground[i];
      if (!Number.isFinite(hd)) return { x: 0, y: 0, on: false };
      // Câble : tendu entre les deux gares, toujours au-dessus du sol.
      if (cable) hd = cableHeight(h0, h1, i / Math.max(1, pts.length - 1), hd, view.exaggeration);
      const [x, y] = local(p.X, p.Y);
      const q = projectDisplay(view, x, y, hd + 2);
      const [px, py] = toPx(q.x, q.y);
      return { x: px, y: py, on: visible(px, py, zOf(q.t)) };
    });
  };
  const stroke = (parts: Pt[][], color: string, width: number, halo: number, haloColor = 'rgba(255,255,255,0.85)', dash?: number[]) => {
    ctx.lineJoin = 'round';
    ctx.lineCap = dash ? 'butt' : 'round';
    for (const [c, w, d] of [
      [haloColor, width + halo, undefined],
      [color, width, dash],
    ] as const) {
      if (w <= 0) continue;
      ctx.strokeStyle = c;
      ctx.lineWidth = w;
      ctx.setLineDash(d ?? []);
      ctx.beginPath();
      for (const r of parts) {
        ctx.moveTo(r[0].x, r[0].y);
        for (const p of r.slice(1)) ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
  };

  const style = scene.style ?? { casing: '#ffffff', width: 1 };
  const L = S.lines;
  // Trait normal, trait réglé, et liseré clair autour.
  const unit = (W / 560) * style.width;
  const pw = unit * L.piste;
  const edge = unit * 0.9 * L.casing;
  const lw = (W / 1300) * L.lift;
  const rw = unit * 0.45 * L.road;

  // ---------- Routes ----------
  if (S.roads && scene.roads?.length) {
    const parts = scene.roads.filter((l) => l.length > 1).flatMap((l) => runs(trace(l, false)));
    stroke(parts, ROAD_FILL, rw, rw * 0.9, ROAD_CASING);
  }

  // ---------- Bâtiments en relief ----------
  if (S.buildings && scene.buildings?.length) drawBuildings(ctx, scene.buildings, g, heightAt, visible, BUILDING_SCALE * L.buildings);

  // ---------- Pistes ----------
  const ways: { id: string; text: string; color: string; parts: Pt[][]; lift: boolean }[] = [];
  if (S.pistes) {
    for (const piste of scene.pistes) {
      const color = PISTE_DIFFICULTIES[piste.kind as keyof typeof PISTE_DIFFICULTIES]?.color ?? '#8a8a8a';
      const parts = piste.lines.filter((l) => l.length > 1).flatMap((l) => runs(trace(l, false)));
      if (piste.kind === 'rando') stroke(parts, color, pw * 0.8, edge * 0.67, style.casing, [pw * 2.2, pw * 1.4]);
      else stroke(parts, color, pw, edge, style.casing);
      if (piste.name) ways.push({ id: `way:piste:${piste.name}`, text: piste.name, color, parts, lift: false });
    }
  }

  // ---------- Remontées : câble, pylônes, gares ----------
  if (S.lifts) {
    const pylons = (scene.pylons ?? []).map((p) => local(mercX(p[0]), mercY(p[1])));
    for (const lift of scene.lifts) {
      const parts: Pt[][] = [];
      const stations: Pt[] = [];
      const poles: { base: Pt; top: Pt }[] = [];
      for (const l of lift.lines) {
        if (l.length < 2) continue;
        const a = l[0];
        const b = l[l.length - 1];
        const pts = trace([a, b], true);
        parts.push(...runs(pts));
        // Pylônes : ceux du plan le long du câble, sinon un tous les 150 m environ.
        const A = [mercX(a[0]), mercY(a[1])] as const;
        const B = [mercX(b[0]), mercY(b[1])] as const;
        const la = local(A[0], A[1]);
        const lb = local(B[0], B[1]);
        const len = Math.hypot(lb[0] - la[0], lb[1] - la[1]);
        let fr = pylons
          .map(([x, y]) => {
            const f = ((x - la[0]) * (lb[0] - la[0]) + (y - la[1]) * (lb[1] - la[1])) / Math.max(1e-6, len * len);
            const d = Math.hypot(la[0] + (lb[0] - la[0]) * f - x, la[1] + (lb[1] - la[1]) * f - y);
            return d < 20 && f > 0.02 && f < 0.98 ? f : NaN;
          })
          .filter(Number.isFinite);
        if (!fr.length && len > 120) {
          const n = Math.max(1, Math.round(len / 150));
          fr = Array.from({ length: n - 1 }, (_, i) => (i + 1) / n);
        }
        if (!L.pylons) fr = [];
        const g0 = heightAt(A[0], A[1]);
        const g1 = heightAt(B[0], B[1]);
        const ta = depthOf(view, la[0], la[1]);
        const tb = depthOf(view, lb[0], lb[1]);
        const h0 = displayHeight(view, g0, ta);
        const h1 = displayHeight(view, g1, tb);
        for (const f of fr) {
          const X = A[0] + (B[0] - A[0]) * f;
          const Y = A[1] + (B[1] - A[1]) * f;
          const base = at(X, Y);
          if (!base?.on) continue;
          const [x, y] = local(X, Y);
          const t = depthOf(view, x, y);
          const hd = cableHeight(h0, h1, f, displayHeight(view, heightAt(X, Y), t), view.exaggeration);
          const q = projectDisplay(view, x, y, hd + 2);
          const [px, py] = toPx(q.x, q.y);
          poles.push({ base, top: { x: px, y: py, on: true } });
        }
        stations.push(pts[0], pts[pts.length - 1]);
      }
      // Pylônes d'abord, le câble passe par-dessus.
      ctx.strokeStyle = LIFT_INK;
      ctx.lineCap = 'butt';
      for (const { base, top } of poles) {
        ctx.lineWidth = lw * 0.9;
        ctx.beginPath();
        ctx.moveTo(base.x, base.y);
        ctx.lineTo(top.x, top.y);
        ctx.stroke();
        ctx.lineWidth = lw * 0.8;
        ctx.beginPath();
        ctx.moveTo(top.x - lw * 2.2, top.y);
        ctx.lineTo(top.x + lw * 2.2, top.y);
        ctx.stroke();
      }
      stroke(parts, LIFT_INK, lw, lw * 1.4 * L.casing);
      // Gares : un petit bâtiment au toit enneigé.
      const gw = lw * 3.4;
      for (const e of stations) {
        if (!e.on) continue;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(e.x - gw / 2 - lw * 0.6, e.y - gw * 0.75 - lw * 0.6, gw + lw * 1.2, gw * 0.75 + lw * 1.2);
        ctx.fillStyle = '#3a4049';
        ctx.fillRect(e.x - gw / 2, e.y - gw * 0.75, gw, gw * 0.75);
        ctx.fillStyle = ROOF;
        ctx.beginPath();
        ctx.moveTo(e.x - gw * 0.62, e.y - gw * 0.72);
        ctx.lineTo(e.x, e.y - gw * 1.15);
        ctx.lineTo(e.x + gw * 0.62, e.y - gw * 0.72);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = LIFT_INK;
        ctx.lineWidth = lw * 0.5;
        ctx.stroke();
      }
      if (lift.name) ways.push({ id: `way:lift:${lift.name}`, text: lift.name, color: LIFT_INK, parts, lift: true });
    }
  }

  // ---------- Services : pictogrammes ----------
  if (S.services && scene.pois?.length) {
    const size = (W / 70) * L.icons;
    const icons = new Map<string, HTMLCanvasElement>();
    const iconOf = (kind: string) => {
      let c = icons.get(kind);
      if (!c) {
        const cat = POI_CATEGORIES[kind as keyof typeof POI_CATEGORIES];
        if (!cat) return undefined;
        const img = drawPoiIcon(cat.color, cat.icon);
        c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        c.getContext('2d')!.putImageData(img, 0, 0);
        icons.set(kind, c);
      }
      return c;
    };
    const placed: Box[] = [];
    // Du fond vers l'avant : les plus proches passent devant.
    const list = scene.pois
      .map((p) => ({ p, q: at(mercX(p.at[0]), mercY(p.at[1]), 0, 0.01) }))
      .filter((o): o is { p: (typeof scene.pois)[number]; q: NonNullable<ReturnType<typeof at>> } => !!o.q?.on)
      .sort((a, b) => b.q.t - a.q.t);
    for (const { p, q } of list) {
      const img = iconOf(p.kind);
      if (!img) continue;
      const cx = q.x;
      const cy = q.y - size * 1.05;
      const box: Box = [cx - size / 2, cy - size / 2, cx + size / 2, cy + size / 2];
      if (placed.some((b) => overlaps(b, box))) continue;
      placed.push(box);
      ctx.strokeStyle = 'rgba(40, 40, 46, 0.8)';
      ctx.lineWidth = size / 14;
      ctx.beginPath();
      ctx.moveTo(q.x, q.y);
      ctx.lineTo(cx, cy + size / 2);
      ctx.stroke();
      ctx.drawImage(img, box[0], box[1], size, size);
    }
    boxes.push(...placed);
  }

  if (!S.labels) return [];
  return drawWayNames(ctx, ways, S, W, H, boxes, missing);
}

/** Hauteur dessinée du câble à la fraction `f` entre les gares : tendu, au-dessus du sol. */
function cableHeight(h0: number, h1: number, f: number, ground: number, exaggeration: number): number {
  return Math.max(h0 + (h1 - h0) * f, ground + 10 * exaggeration) + 4;
}

/** Les morceaux visibles d'une ligne (au moins deux points). */
export function runs(pts: Pt[]): Pt[][] {
  const out: Pt[][] = [];
  let cur: Pt[] = [];
  for (const p of pts) {
    if (p.on) cur.push(p);
    else if (cur.length) {
      out.push(cur);
      cur = [];
    }
  }
  if (cur.length) out.push(cur);
  return out.filter((r) => r.length > 1);
}

/** Bâtiments : murs éclairés par le soleil, toit enneigé, du plus loin au plus proche. */
function drawBuildings(
  ctx: CanvasRenderingContext2D,
  buildings: NonNullable<PanoramaScene['buildings']>,
  g: Stage,
  heightAt: (X: number, Y: number) => number,
  visible: (px: number, py: number, z: number, tol?: number) => boolean,
  grow: number,
): void {
  const { view, local, toPx, zOf, W, H, sun } = g;
  // Direction vers la caméra (au sol) : le regard va vers (sin β, cos β).
  const lookX = Math.sin(view.beta);
  const lookY = Math.cos(view.beta);
  const sunLen = Math.hypot(sun[0], sun[1]) || 1;
  const items: { t: number; walls: { pts: [number, number][]; light: number }[]; roof: [number, number][] }[] = [];
  for (const b of buildings) {
    const ring = b.ring.length > 1 && b.ring[0][0] === b.ring[b.ring.length - 1][0] && b.ring[0][1] === b.ring[b.ring.length - 1][1] ? b.ring.slice(0, -1) : b.ring;
    if (ring.length < 3) continue;
    const loc = ring.map((p) => {
      const X = mercX(p[0]);
      const Y = mercY(p[1]);
      return { X, Y, l: local(X, Y) };
    });
    const cx = loc.reduce((s, p) => s + p.l[0], 0) / loc.length;
    const cy = loc.reduce((s, p) => s + p.l[1], 0) / loc.length;
    const CX = loc.reduce((s, p) => s + p.X, 0) / loc.length;
    const CY = loc.reduce((s, p) => s + p.Y, 0) / loc.length;
    const h = heightAt(CX, CY);
    if (!Number.isFinite(h)) continue;
    const t = depthOf(view, cx, cy);
    const base = projectDisplay(view, cx, cy, displayHeight(view, h, t));
    const [bx, by] = toPx(base.x, base.y);
    if (bx < -20 || bx > W + 20 || by < -20 || by > H + 20) continue;
    if (!visible(bx, by, zOf(base.t), 0.01)) continue;
    const bh = Math.max(3, Math.min(60, b.height ?? 7)) * 1.3 * (grow / BUILDING_SCALE);
    for (const p of loc) p.l = [cx + (p.l[0] - cx) * grow, cy + (p.l[1] - cy) * grow];
    const proj = (x: number, y: number, z: number): [number, number] => {
      const q = projectDisplay(view, x, y, displayHeight(view, z, t));
      return toPx(q.x, q.y);
    };
    const bottom = loc.map((p) => proj(p.l[0], p.l[1], h));
    const top = loc.map((p) => proj(p.l[0], p.l[1], h + bh));
    const walls: { pts: [number, number][]; light: number; d: number }[] = [];
    for (let i = 0; i < loc.length; i++) {
      const j = (i + 1) % loc.length;
      const ex = loc[j].l[0] - loc[i].l[0];
      const ey = loc[j].l[1] - loc[i].l[1];
      const el = Math.hypot(ex, ey) || 1;
      // Normale vers l'extérieur (à l'opposé du centre).
      let nx = ey / el;
      let ny = -ex / el;
      const mx = (loc[i].l[0] + loc[j].l[0]) / 2;
      const my = (loc[i].l[1] + loc[j].l[1]) / 2;
      if (nx * (mx - cx) + ny * (my - cy) < 0) {
        nx = -nx;
        ny = -ny;
      }
      // Mur tourné vers nous seulement.
      if (nx * lookX + ny * lookY >= 0) continue;
      const light = 0.5 + 0.5 * ((nx * sun[0] + ny * sun[1]) / sunLen);
      walls.push({ pts: [bottom[i], bottom[j], top[j], top[i]], light, d: -(mx * lookX + my * lookY) });
    }
    walls.sort((a, b) => a.d - b.d);
    items.push({ t: base.t, walls, roof: top });
  }
  items.sort((a, b) => b.t - a.t);
  const edge = W / 2600;
  for (const it of items) {
    for (const w of it.walls) {
      ctx.fillStyle = rgb(mix(BUILDING_SHADE, BUILDING_LIGHT, w.light), 1);
      ctx.beginPath();
      w.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = ROOF_EDGE;
      ctx.lineWidth = edge * 0.6;
      ctx.stroke();
    }
    ctx.fillStyle = ROOF;
    ctx.beginPath();
    it.roof.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = ROOF_EDGE;
    ctx.lineWidth = edge;
    ctx.stroke();
  }
}

/** Longueur d'un morceau de ligne, en pixels. */
const lengthOf = (r: Pt[]) => r.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - r[i].x, p.y - r[i].y), 0);

/** Point et direction à la distance `s` le long d'un morceau. */
function pointAt(r: Pt[], cum: number[], s: number): { x: number; y: number } {
  const total = cum[cum.length - 1];
  const d = Math.min(total, Math.max(0, s));
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i++;
  const seg = cum[i] - cum[i - 1] || 1;
  const f = (d - cum[i - 1]) / seg;
  return { x: r[i - 1].x + (r[i].x - r[i - 1].x) * f, y: r[i - 1].y + (r[i].y - r[i - 1].y) * f };
}

const cumulative = (r: Pt[]) => {
  const cum = [0];
  for (let i = 1; i < r.length; i++) cum.push(cum[i - 1] + Math.hypot(r[i].x - r[i - 1].x, r[i].y - r[i - 1].y));
  return cum;
};

/** Le point d'un morceau le plus proche de (x, y) : sa distance le long du morceau et l'écart. */
function nearestOn(r: Pt[], cum: number[], x: number, y: number): { s: number; d: number } {
  let best = { s: 0, d: Infinity };
  for (let i = 1; i < r.length; i++) {
    const ax = r[i - 1].x;
    const ay = r[i - 1].y;
    const dx = r[i].x - ax;
    const dy = r[i].y - ay;
    const l2 = dx * dx + dy * dy || 1;
    const f = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / l2));
    const d = Math.hypot(ax + dx * f - x, ay + dy * f - y);
    if (d < best.d) best = { s: cum[i - 1] + (cum[i] - cum[i - 1]) * f, d };
  }
  return best;
}

/**
 * Écrit `text` le long d'un morceau de ligne, centré à la distance `s`, lettre par lettre,
 * toujours lisible (jamais à l'envers), un peu au-dessus du trait.
 * Renvoie la boîte occupée, ou undefined si la ligne est trop courte ou trop tordue.
 */
export function layoutAlong(
  measure: (t: string) => number,
  text: string,
  run: Pt[],
  s: number,
  fs: number,
): { chars: { ch: string; x: number; y: number; a: number }[]; box: Box } | undefined {
  let r = run;
  let cum = cumulative(r);
  const total = cum[cum.length - 1];
  const tw = measure(text);
  if (tw > total * 0.96) return undefined;
  let s0 = Math.min(total - tw, Math.max(0, s - tw / 2));
  // Lecture de gauche à droite : on retourne la ligne si elle va vers la gauche.
  const a = pointAt(r, cum, s0);
  const b = pointAt(r, cum, s0 + tw);
  if (b.x < a.x) {
    r = [...r].reverse();
    cum = cumulative(r);
    s0 = total - (s0 + tw);
  }
  const chars: { ch: string; x: number; y: number; a: number }[] = [];
  let acc = 0;
  let prev: number | undefined;
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ch of text) {
    const w = measure(ch);
    const mid = s0 + acc + w / 2;
    const p0 = pointAt(r, cum, mid - fs * 0.6);
    const p1 = pointAt(r, cum, mid + fs * 0.6);
    const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
    if (prev !== undefined && Math.abs(ang - prev) > 0.7) return undefined;
    if (Math.abs(ang) > Math.PI * 0.55) return undefined;
    prev = ang;
    const p = pointAt(r, cum, mid);
    // Au-dessus du trait : à gauche de la direction de lecture.
    const off = fs * 0.78;
    const x = p.x + Math.sin(ang) * off;
    const y = p.y - Math.cos(ang) * off;
    chars.push({ ch, x, y, a: ang });
    box[0] = Math.min(box[0], x - fs * 0.6);
    box[1] = Math.min(box[1], y - fs * 0.6);
    box[2] = Math.max(box[2], x + fs * 0.6);
    box[3] = Math.max(box[3], y + fs * 0.6);
    acc += w;
  }
  return { chars, box };
}

/**
 * Noms des pistes et remontées : le long de leur tracé, à plat ou en étiquette. Sans réglage : au milieu du plus long
 * morceau visible. Déplacé à la main : il glisse jusqu'au point du tracé le plus proche de
 * l'endroit où on l'a lâché (ou reste à cet endroit, à plat, si on l'a éloigné du tracé).
 */
function drawWayNames(
  ctx: CanvasRenderingContext2D,
  ways: { id: string; text: string; color: string; parts: Pt[][]; lift: boolean }[],
  S: PanoramaSettings,
  W: number,
  H: number,
  boxes: Box[],
  missing: Required<PanoramaFrame>['missing'],
): PanoramaLabel[] {
  const out: PanoramaLabel[] = [];
  const longest = (w: (typeof ways)[number]) => Math.max(0, ...w.parts.map(lengthOf));
  // Les plus longs d'abord : ils trouvent leur place les premiers. Ceux placés à la main passent avant tout.
  const order = [...ways].sort((a, b) => Number(!!S.offsets[b.id]) - Number(!!S.offsets[a.id]) || longest(b) - longest(a));
  const seen = new Set<string>();
  for (const w of order) {
    if (seen.has(w.id)) continue;
    seen.add(w.id);
    const family = w.lift ? 'lifts' : 'pistes';
    const look = lookOf(S, family, w.id, w.text, W / 115);
    if (look.hidden) continue;
    const fs = look.px;
    const best = w.parts.reduce<Pt[] | undefined>((b, r) => (!b || lengthOf(r) > lengthOf(b) ? r : b), undefined);
    if (!best || lengthOf(best) < Math.min(fs, W / 115) * 2) continue;
    ctx.font = fontOf(look, fs, w.lift ? 600 : 700);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const measure = (t: string) => ctx.measureText(t).width;
    const bestCum = cumulative(best);
    const total = bestCum[bestCum.length - 1];
    const home = pointAt(best, bestCum, total / 2);
    const o = S.offsets[w.id];
    // Le point où le nom doit aller : sa place d'origine, ou l'endroit où on l'a lâché.
    const target = o ? { x: home.x + o[0] * W, y: home.y + o[1] * W } : home;
    const color = look.color || w.color;
    const keep = (box: Box, base?: [number, number]) => {
      boxes.push(box);
      out.push({ id: w.id, family, text: look.text, box, turn: look.turn, ...(base ? { base } : {}) });
    };
    /** À plat ou en étiquette : au milieu du tracé, sinon plus loin, là où il y a de la place. */
    const upright = (at: { x: number; y: number }, manual: boolean) => {
      const tw = measure(look.text) + (look.look === 'badge' ? fs * 1.1 : 6);
      const half = look.look === 'badge' ? fs * 0.78 : fs * 0.65;
      const up = look.look === 'badge' ? 0 : fs * 0.9;
      const boxAt = (p: { x: number; y: number }): { x: number; y: number; box: Box } => {
        const x = Math.min(W - tw / 2 - 4, Math.max(tw / 2 + 4, p.x));
        const y = p.y - up;
        return { x, y, box: [x - tw / 2, y - half, x + tw / 2, y + half] };
      };
      let spot = boxAt(at);
      let base: [number, number] | undefined;
      const free = (b: Box) => b[1] >= 0 && b[3] <= H && !boxes.some((q) => overlaps(q, b));
      if (!manual && !free(spot.box)) {
        const other = [0.35, 0.65, 0.2, 0.8, 0.08, 0.92].map((f) => pointAt(best, bestCum, total * f)).find((p) => free(boxAt(p).box));
        if (!other) {
          missing.push({ id: w.id, family, text: look.text });
          return;
        }
        spot = boxAt(other);
        base = [(other.x - home.x) / W, (other.y - home.y) / W];
      }
      if (look.look === 'badge') badge(ctx, look, spot.x, spot.y, color);
      else turned(ctx, spot.x, spot.y, look.turn, () => haloText(ctx, look, look.text, spot.x, spot.y, color, 0.3));
      keep(spot.box, base);
    };
    if (look.look !== 'along' || look.turn) {
      upright(target, !!o);
      continue;
    }
    let run = best;
    let s = total / 2;
    if (o) {
      let near = { run: best, s, d: Infinity };
      for (const r of w.parts) {
        const n = nearestOn(r, cumulative(r), target.x, target.y);
        if (n.d < near.d) near = { run: r, s: n.s, d: n.d };
      }
      // Lâché loin du tracé : le nom reste là, à plat.
      if (near.d > fs * 3) {
        upright(target, true);
        continue;
      }
      run = near.run;
      s = near.s;
    }
    let laid = layoutAlong(measure, look.text, run, s, fs);
    let base: [number, number] | undefined;
    if (!laid) {
      // Tracé trop court ou trop tordu : le nom s'écrit à plat.
      upright(pointAt(run, cumulative(run), s), !!o);
      continue;
    }
    if (!o && (laid.box[1] < fs || laid.box[3] > H || boxes.some((b) => overlaps(b, laid!.box)))) {
      // Pas de place au milieu : on essaie aux tiers du tracé.
      laid = undefined;
      for (const f of [0.3, 0.7, 0.18, 0.82]) {
        const tryIt = layoutAlong(measure, look.text, best, total * f, fs);
        if (tryIt && tryIt.box[1] >= fs && tryIt.box[3] <= H && !boxes.some((b) => overlaps(b, tryIt.box))) {
          laid = tryIt;
          // Pour qu'un déplacement au doigt parte de là où le nom est vraiment.
          const p = pointAt(best, bestCum, total * f);
          base = [(p.x - home.x) / W, (p.y - home.y) / W];
          break;
        }
      }
      if (!laid) {
        missing.push({ id: w.id, family, text: look.text });
        continue;
      }
    }
    drawAlong(ctx, look, laid.chars, color);
    keep(laid.box, base);
  }
  return out;
}

/** Les lettres une par une : tous les contours d'abord, pour qu'aucun ne morde sur la lettre d'avant. */
function drawAlong(ctx: CanvasRenderingContext2D, look: LabelLook, chars: { ch: string; x: number; y: number; a: number }[], color: string): void {
  const each = (draw: (ch: string) => void) => {
    for (const c of chars) {
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.a);
      draw(c.ch);
      ctx.restore();
    }
  };
  if (look.halo > 0) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = look.px * 0.3 * look.halo;
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    each((ch) => ctx.strokeText(ch, 0, 0));
  }
  ctx.fillStyle = color;
  each((ch) => ctx.fillText(ch, 0, 0));
}

/** Le titre écrit sur l'image : en haut à gauche, ou là où on l'a déplacé. */
export function drawTitle(ctx: CanvasRenderingContext2D, S: PanoramaSettings, W: number): PanoramaLabel | undefined {
  const look = lookOf(S, 'title', 'title', S.title.trim(), W / 30);
  if (!look.text || !S.title.trim() || look.hidden) return undefined;
  const fs = look.px;
  ctx.font = fontOf(look, fs, 800);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const tw = ctx.measureText(look.text).width;
  const o = S.offsets.title ?? [0, 0];
  const cx = W * 0.03 + o[0] * W + tw / 2;
  const cy = W * 0.025 + o[1] * W + fs * 0.55;
  turned(ctx, cx, cy, look.turn, () => haloText(ctx, look, look.text, cx, cy, look.color || '#0d3b66', 0.22));
  return { id: 'title', family: 'title', text: look.text, box: [cx - tw / 2 - 4, cy - fs * 0.6, cx + tw / 2 + 4, cy + fs * 0.6], turn: look.turn };
}
