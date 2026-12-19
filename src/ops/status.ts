/**
 * Ouverture des pistes : les statuts (ouverte, fermée, en cours d'ouverture,
 * partiellement ouverte), la liste des pistes et espaces suivis, et le registre.
 *
 * Tout ce qui est ici est du calcul pur (testé sans navigateur).
 */
import type { Geometry, Position } from 'geojson';
import {
  FUN_ZONES,
  LIFT_GROUPS,
  LIFT_TYPES,
  liftGroupOf,
  OTHER_ACTIVITIES,
  PISTE_DIFFICULTIES,
} from '../osm/categories';

export type OpsStatus = 'open' | 'closed' | 'opening' | 'partial';

export const STATUSES: Record<OpsStatus, { label: string; color: string }> = {
  open: { label: 'Ouverte', color: '#2e9e44' },
  partial: { label: 'Partiellement ouverte', color: '#2e9e44' },
  opening: { label: 'En cours d’ouverture', color: '#7b2cbf' },
  closed: { label: 'Fermée', color: '#d62828' },
};
export const STATUS_ORDER: OpsStatus[] = ['open', 'partial', 'opening', 'closed'];
export const isStatus = (v: unknown): v is OpsStatus => typeof v === 'string' && v in STATUSES;

/** Les mêmes statuts au masculin, pour les remontées (« Ouvert », « Fermé »). */
const LIFT_STATUS_LABELS: Record<OpsStatus, string> = {
  open: 'Ouvert',
  partial: 'Partiellement ouvert',
  opening: 'En cours d’ouverture',
  closed: 'Fermé',
};

/** Libellé d'un statut, accordé à la famille (une piste « ouverte », un télésiège « ouvert »). */
export const statusLabel = (s: OpsStatus, family?: Family): string =>
  family === 'remontee' ? LIFT_STATUS_LABELS[s] : STATUSES[s].label;

/** Familles affichées dans la liste : pistes de ski, puis luge / snowpark / espaces ludiques. */
export type Family = 'piste' | 'remontee' | 'loisir';
export const FAMILY_LABELS: Record<Family, string> = {
  piste: 'Pistes de ski',
  remontee: 'Remontées mécaniques',
  loisir: 'Luge, snowpark, espaces ludiques',
};
export const FAMILY_ORDER: Family[] = ['piste', 'remontee', 'loisir'];
const LIFT_GROUP_ORDER = Object.keys(LIFT_GROUPS);
const LIFT_COLOR = '#263238';

const DIFFICULTY_ORDER = Object.keys(PISTE_DIFFICULTIES);
/** Activités du calque « Fond, raquettes, luge… » suivies d'office (les autres peuvent être ajoutées). */
const OPS_ACTIVITIES = new Set(['sled', 'snow_park']);

/** Zone d'un domaine : [ouest, sud, est, nord] en degrés. */
export type Domain = [number, number, number, number];

export const inDomain = (d: Domain | undefined, p: [number, number]): boolean =>
  !d || (p[0] >= d[0] && p[0] <= d[2] && p[1] >= d[1] && p[1] <= d[3]);

/** Ce qu'il faut savoir d'un objet du plan (sous-ensemble de ses propriétés). */
export interface OpsFeatureLike {
  geometry: Geometry;
  properties: {
    id?: string;
    layer: string;
    kind: string;
    name?: string;
    ref?: string;
    seats?: number;
    /** Secteur choisi à la main (sinon : calculé). */
    sector?: string;
  };
}

/** Une piste (ou un espace) suivie : plusieurs tronçons du plan peuvent porter le même nom. */
export interface OpsTarget {
  key: string;
  name: string;
  /** false : tronçon sans nom (listé à part, sans bulle par défaut). */
  named: boolean;
  family: Family;
  layer: string;
  kind: string;
  kindLabel: string;
  color: string;
  featureIds: string[];
  /** Position par défaut de la bulle : au milieu du plus long tronçon. */
  anchor: [number, number];
  /** Secteur du domaine : choisi à la main, zone « Secteur » dessinée ou secteur préréglé. */
  sector?: string;
  /** Rang du secteur (ordre des secteurs dans les listes). */
  sectorRank?: number;
  /** Remontées : télécabine, télésiège, téléski… */
  liftGroup?: keyof typeof LIFT_GROUPS;
  /** Remontées : places par siège ou par cabine. */
  seats?: number;
}

/**
 * Vrai pour les objets dont on peut suivre l'ouverture : pistes, activités (luge,
 * raquettes, fond…) et espaces ludiques (sauf les points photo).
 */
export function isOpsFeature(p: OpsFeatureLike['properties']): boolean {
  if (p.layer === 'pistes' || p.layer === 'activities') return true;
  if (p.layer === 'lifts') return p.kind !== 'station';
  if (p.layer === 'fun') return p.kind !== 'panorama';
  return false;
}

/** Suivie sans qu'on le demande : une piste, une luge, un snowpark ou un espace ludique qui a un nom. */
export function trackedByDefault(t: Pick<OpsTarget, 'named' | 'layer' | 'kind'>): boolean {
  if (!t.named) return false;
  // Ski de randonnée : pas suivi d'office (on peut l'ajouter à la liste depuis sa fiche).
  if (t.layer === 'pistes' && t.kind === 'rando') return false;
  return t.layer !== 'activities' || OPS_ACTIVITIES.has(t.kind);
}

export function familyOf(p: OpsFeatureLike['properties']): Family {
  return p.layer === 'pistes' ? 'piste' : p.layer === 'lifts' ? 'remontee' : 'loisir';
}

export function kindInfo(layer: string, kind: string): { label: string; color: string } {
  if (layer === 'pistes') {
    const d = PISTE_DIFFICULTIES[kind as keyof typeof PISTE_DIFFICULTIES] ?? PISTE_DIFFICULTIES.inconnue;
    const plain = kind === 'horspiste' || kind === 'debutant' || kind === 'rando';
    return { label: plain ? d.label : `Piste ${d.label.toLowerCase()}`, color: d.color };
  }
  if (layer === 'lifts') {
    const l = LIFT_TYPES[kind as keyof typeof LIFT_TYPES] ?? LIFT_TYPES.other;
    return { label: l.label, color: LIFT_COLOR };
  }
  if (layer === 'activities') {
    const a = OTHER_ACTIVITIES[kind as keyof typeof OTHER_ACTIVITIES] ?? OTHER_ACTIVITIES.other;
    return { label: a.label, color: a.color };
  }
  const f = FUN_ZONES[kind as keyof typeof FUN_ZONES] ?? FUN_ZONES.other;
  return { label: f.label, color: f.color };
}

const normalize = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Le nom affiché : le nom, sinon le numéro. */
export function displayName(p: OpsFeatureLike['properties']): string | undefined {
  const n = p.name?.trim() || p.ref?.trim();
  return n || undefined;
}

/** Identifiant de la piste suivie : son nom (les tronçons homonymes sont regroupés), sinon l'objet lui-même. */
export function targetKey(p: OpsFeatureLike['properties']): string | undefined {
  if (!isOpsFeature(p)) return undefined;
  const name = displayName(p);
  if (name && normalize(name)) return `${familyOf(p)}:${normalize(name)}`;
  return p.id ? `id:${p.id}` : undefined;
}

// ---------- Géométrie ----------

/** Distance approximative en mètres (suffisant à l'échelle d'une station). */
function dist(a: Position, b: Position): number {
  const k = Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180));
  return Math.hypot((b[0] - a[0]) * k, b[1] - a[1]) * 111_320;
}

function lineLength(coords: Position[]): number {
  let l = 0;
  for (let i = 1; i < coords.length; i++) l += dist(coords[i - 1], coords[i]);
  return l;
}

/** Le point situé à mi-longueur d'une ligne. */
export function midpoint(coords: Position[]): [number, number] {
  const half = lineLength(coords) / 2;
  let done = 0;
  for (let i = 1; i < coords.length; i++) {
    const d = dist(coords[i - 1], coords[i]);
    if (done + d >= half && d > 0) {
      const t = (half - done) / d;
      return [
        coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t,
        coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t,
      ];
    }
    done += d;
  }
  return [coords[0][0], coords[0][1]];
}

/**
 * Le point des lignes le plus proche de `p` : la bulle glisse le long de la piste.
 * Sans ligne (zone, point), `p` est rendu tel quel.
 */
export function snapToLines(geoms: Geometry[], p: [number, number]): [number, number] {
  const k = Math.cos(p[1] * (Math.PI / 180));
  let best: [number, number] | undefined;
  let bestD = Infinity;
  const visit = (line: Position[]) => {
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1];
      const [bx, by] = line[i];
      const dx = (bx - ax) * k;
      const dy = by - ay;
      const len = dx * dx + dy * dy;
      let t = len > 0 ? (((p[0] - ax) * k) * dx + (p[1] - ay) * dy) / len : 0;
      t = Math.max(0, Math.min(1, t));
      const q: [number, number] = [ax + (bx - ax) * t, ay + (by - ay) * t];
      const d = Math.hypot((q[0] - p[0]) * k, q[1] - p[1]);
      if (d < bestD) {
        bestD = d;
        best = q;
      }
    }
  };
  for (const g of geoms) {
    if (g.type === 'LineString') visit(g.coordinates);
    else if (g.type === 'MultiLineString') g.coordinates.forEach(visit);
  }
  return best ?? p;
}

/** Le point situé à une fraction `f` (0 à 1) de la longueur d'une ligne. */
export function pointAt(coords: Position[], f: number): [number, number] {
  const target = lineLength(coords) * Math.min(1, Math.max(0, f));
  let done = 0;
  for (let i = 1; i < coords.length; i++) {
    const d = dist(coords[i - 1], coords[i]);
    if (done + d >= target && d > 0) {
      const t = (target - done) / d;
      return [
        coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t,
        coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t,
      ];
    }
    done += d;
  }
  const last = coords[coords.length - 1];
  return [last[0], last[1]];
}

/** Où poser la n-ième pastille supplémentaire le long d'une piste (en haut, en bas, puis entre les deux). */
const EXTRA_SPOTS = [0.2, 0.8, 0.35, 0.65, 0.1, 0.9, 0.45, 0.55];

/**
 * Place de la pastille supplémentaire numéro `n` (0 = la première) : sur le plus long
 * tronçon de la piste ; pour une zone, un peu à côté de sa bulle.
 */
export function extraSpot(geoms: Geometry[], n: number, fallback: [number, number]): [number, number] {
  let best: Position[] | undefined;
  let bestL = 0;
  for (const g of geoms) {
    const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    for (const l of lines) {
      const len = lineLength(l);
      if (len > bestL) {
        bestL = len;
        best = l;
      }
    }
  }
  if (best && bestL > 0) return pointAt(best, EXTRA_SPOTS[n % EXTRA_SPOTS.length]);
  const a = ((n + 1) * Math.PI) / 3;
  return [fallback[0] + 0.0012 * Math.cos(a), fallback[1] + 0.0008 * Math.sin(a)];
}

/** Centre d'une zone (barycentre de son contour extérieur). */
function ringCenter(ring: Position[]): [number, number] {
  let a = 0;
  let x = 0;
  let y = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    a += f;
    x += (ring[j][0] + ring[i][0]) * f;
    y += (ring[j][1] + ring[i][1]) * f;
  }
  if (Math.abs(a) < 1e-14) return [ring[0][0], ring[0][1]];
  return [x / (3 * a), y / (3 * a)];
}

function inRing(ring: Position[], p: [number, number]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Vrai si le point est dans la zone (en tenant compte des trous). */
export function inArea(g: Geometry, p: [number, number]): boolean {
  const poly = (rings: Position[][]) => !!rings[0] && inRing(rings[0], p) && !rings.slice(1).some((h) => inRing(h, p));
  if (g.type === 'Polygon') return poly(g.coordinates);
  if (g.type === 'MultiPolygon') return g.coordinates.some(poly);
  return false;
}

/** Une zone « Secteur du domaine » dessinée sur le plan. */
export interface Sector {
  name: string;
  geometry: Geometry;
}

/** Les secteurs du plan (calque « Limite du domaine », type « Secteur »), triés par nom. */
export function sectorsOf(features: OpsFeatureLike[]): Sector[] {
  return features
    .filter((f) => f.properties.layer === 'skiArea' && f.properties.kind === 'sector')
    .filter((f) => f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon')
    .map((f, i) => ({ name: displayName(f.properties) ?? `Secteur ${i + 1}`, geometry: f.geometry }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }));
}

/** Le secteur où tombe un point (le premier qui le contient). */
export const sectorAt = (sectors: Sector[], p: [number, number]): string | undefined =>
  sectors.find((s) => inArea(s.geometry, p))?.name;

/**
 * Secteur préréglé d'une station : son nom et les remontées qui le forment. Une piste
 * (ou une remontée) va dans le secteur dont une de ces remontées passe le plus près.
 */
export interface SectorSeed {
  name: string;
  lifts: string[];
}

/** Nom simplifié pour comparer (« Céciré Express » = « cecire express »). */
export const simpleName = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Distance (en degrés de latitude, approchée) d'un point à une ligne. */
export function distToLine(line: Position[], p: [number, number]): number {
  const k = Math.cos((p[1] * Math.PI) / 180);
  const x = p[0] * k;
  const y = p[1];
  let best = Infinity;
  for (let i = 0; i < line.length; i++) {
    const ax = line[i][0] * k;
    const ay = line[i][1];
    const b = line[i + 1] ?? line[i];
    const bx = b[0] * k;
    const by = b[1];
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
  }
  return best;
}

const linesOf = (g: Geometry): Position[][] =>
  g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];

/** Les lignes des remontées de chaque secteur préréglé (ceux dont aucune remontée n'est sur le plan sont écartés). */
export function seedLines(features: OpsFeatureLike[], seeds: SectorSeed[]): { name: string; lines: Position[][] }[] {
  return seeds
    .map((s) => {
      const names = new Set(s.lifts.map(simpleName));
      const lines = features
        .filter((f) => f.properties.layer === 'lifts' && f.properties.name && names.has(simpleName(f.properties.name)))
        .flatMap((f) => linesOf(f.geometry));
      return { name: s.name, lines };
    })
    .filter((s) => s.lines.length);
}

/** Le secteur préréglé le plus proche d'un point. */
export function nearestSeed(seeds: { name: string; lines: Position[][] }[], p: [number, number]): string | undefined {
  let best: string | undefined;
  let d = Infinity;
  for (const s of seeds)
    for (const l of s.lines) {
      const v = distToLine(l, p);
      if (v < d) {
        d = v;
        best = s.name;
      }
    }
  return best;
}

/** Les noms des secteurs, dans l'ordre : ceux dessinés sur le plan, puis ceux préréglés. */
export function sectorNames(features: OpsFeatureLike[], seeds: SectorSeed[] = []): string[] {
  const out = sectorsOf(features).map((s) => s.name);
  for (const s of seedLines(features, seeds)) if (!out.includes(s.name)) out.push(s.name);
  return out;
}

/** Taille (pour choisir le tronçon principal) et point d'ancrage d'une géométrie. */
function measure(g: Geometry): { size: number; at: [number, number] } | undefined {
  switch (g.type) {
    case 'Point':
      return { size: 0, at: [g.coordinates[0], g.coordinates[1]] };
    case 'LineString':
      return g.coordinates.length ? { size: lineLength(g.coordinates), at: midpoint(g.coordinates) } : undefined;
    case 'MultiLineString': {
      const best = g.coordinates.filter((l) => l.length).sort((a, b) => lineLength(b) - lineLength(a))[0];
      return best ? { size: g.coordinates.reduce((s, l) => s + lineLength(l), 0), at: midpoint(best) } : undefined;
    }
    case 'Polygon':
      return g.coordinates[0]?.length ? { size: lineLength(g.coordinates[0]), at: ringCenter(g.coordinates[0]) } : undefined;
    case 'MultiPolygon': {
      const best = g.coordinates.filter((p) => p[0]?.length).sort((a, b) => lineLength(b[0]) - lineLength(a[0]))[0];
      return best ? { size: lineLength(best[0]), at: ringCenter(best[0]) } : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * Les pistes et espaces qu'on peut suivre, regroupés par nom et triés (verte, bleue,
 * rouge, noire…, puis par nom). Avec un domaine, ceux qui sont en dehors sont écartés.
 */
export function opsTargets(features: OpsFeatureLike[], domain?: Domain, seeds: SectorSeed[] = []): OpsTarget[] {
  const groups = new Map<string, { target: OpsTarget; size: number }>();
  for (const f of features) {
    const p = f.properties;
    const key = targetKey(p);
    if (!key) continue;
    const m = measure(f.geometry);
    if (!m || !inDomain(domain, m.at)) continue;
    const g = groups.get(key);
    if (g) {
      if (p.id) g.target.featureIds.push(p.id);
      if (p.sector?.trim() && !g.target.sector) g.target.sector = p.sector.trim();
      if (m.size > g.size) {
        // Le tronçon le plus long donne le type et la place de la bulle.
        const info = kindInfo(p.layer, p.kind);
        Object.assign(g.target, { layer: p.layer, kind: p.kind, kindLabel: info.label, color: info.color, anchor: m.at });
        if (p.seats) g.target.seats = p.seats;
        g.size = m.size;
      }
      continue;
    }
    const info = kindInfo(p.layer, p.kind);
    const name = displayName(p);
    groups.set(key, {
      size: m.size,
      target: {
        key,
        name: name ?? `${info.label} sans nom`,
        named: !!name,
        family: familyOf(p),
        layer: p.layer,
        kind: p.kind,
        kindLabel: info.label,
        color: info.color,
        featureIds: p.id ? [p.id] : [],
        anchor: m.at,
        ...(p.seats ? { seats: p.seats } : {}),
        ...(p.sector?.trim() ? { sector: p.sector.trim() } : {}),
      },
    });
  }
  // Secteur : choisi à la main, sinon la zone « Secteur » dessinée qui contient la piste,
  // sinon le secteur préréglé dont une remontée passe le plus près.
  const sectors = sectorsOf(features);
  const near = seedLines(features, seeds);
  const order = sectorNames(features, seeds);
  for (const { target: t } of groups.values()) {
    const sector = t.sector ?? sectorAt(sectors, t.anchor) ?? nearestSeed(near, t.anchor);
    if (sector) {
      t.sector = sector;
      const r = order.indexOf(sector);
      t.sectorRank = r < 0 ? order.length : r;
    }
    if (t.layer === 'lifts') t.liftGroup = liftGroupOf(t.kind);
  }
  const rank = (t: OpsTarget) =>
    t.layer === 'pistes' ? DIFFICULTY_ORDER.indexOf(t.kind) : t.liftGroup ? LIFT_GROUP_ORDER.indexOf(t.liftGroup) : 0;
  return [...groups.values()]
    .map((g) => g.target)
    .sort(
      (a, b) =>
        Number(b.named) - Number(a.named) ||
        FAMILY_ORDER.indexOf(a.family) - FAMILY_ORDER.indexOf(b.family) ||
        rank(a) - rank(b) ||
        a.name.localeCompare(b.name, 'fr', { numeric: true }),
    );
}

// ---------- État du jour ----------

export interface TargetState {
  status: OpsStatus;
  /** Heure du dernier changement de statut (millisecondes). */
  since: number;
  note?: string;
  /** Piste suivie (ajoutée ou retirée à la main ; sinon : voir `trackedByDefault`). */
  included?: boolean;
  /** Bulle affichée sur la carte (par défaut : oui pour les pistes suivies). */
  bubble?: boolean;
  /** Bulle déplacée à la main : sa position. */
  at?: [number, number];
  /** Pastilles supplémentaires sur la même piste (une longue piste peut en avoir plusieurs). */
  extra?: [number, number][];
}

/** Nombre maximal de pastilles supplémentaires sur une piste. */
export const EXTRA_MAX = 8;

export interface OpsState {
  version: 1;
  updated: number;
  targets: Record<string, TargetState>;
  /** Taille des bulles des pistes (1 = normale). */
  size: number;
  /** Taille des bulles carrées des remontées (1 = normale). */
  liftSize: number;
  /** Nom des pistes à côté des bulles. */
  labels: boolean;
  /** Bulles visibles sur la carte. */
  show: boolean;
}

export const BUBBLE_MIN = 0.4;
export const BUBBLE_MAX = 3;

export const emptyOps = (): OpsState => ({ version: 1, updated: 0, targets: {}, size: 1, liftSize: 1, labels: false, show: true });

const num = (v: unknown, def: number, min: number, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
const isLngLat = (v: unknown): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n));

/** Relit un état enregistré (ou reçu d'un tableur) en écartant ce qui est invalide. */
export function normalizeOps(raw: unknown): OpsState {
  const r = (raw ?? {}) as Partial<OpsState>;
  const s = emptyOps();
  s.updated = num(r.updated, 0, 0, Number.MAX_SAFE_INTEGER);
  s.size = num(r.size, 1, BUBBLE_MIN, BUBBLE_MAX);
  s.liftSize = num(r.liftSize, s.size, BUBBLE_MIN, BUBBLE_MAX);
  s.labels = r.labels === true;
  s.show = r.show !== false;
  if (r.targets && typeof r.targets === 'object') {
    for (const [k, v] of Object.entries(r.targets)) {
      if (!v || !isStatus(v.status)) continue;
      const t: TargetState = { status: v.status, since: num(v.since, 0, 0, Number.MAX_SAFE_INTEGER) };
      if (typeof v.note === 'string' && v.note.trim()) t.note = v.note.slice(0, 500);
      if (typeof v.included === 'boolean') t.included = v.included;
      if (typeof v.bubble === 'boolean') t.bubble = v.bubble;
      if (isLngLat(v.at)) t.at = [v.at[0], v.at[1]];
      if (Array.isArray(v.extra)) {
        const extra = v.extra.filter(isLngLat).slice(0, EXTRA_MAX).map((p) => [p[0], p[1]] as [number, number]);
        if (extra.length) t.extra = extra;
      }
      s.targets[k] = t;
    }
  }
  return s;
}

/** Statut d'une piste : fermée tant qu'on ne l'a pas ouverte. */
export const statusOf = (s: OpsState, key: string): OpsStatus => s.targets[key]?.status ?? 'closed';

/** La piste est-elle suivie (dans la liste de l'onglet Ouverture, avec une bulle possible) ? */
export const isTracked = (s: OpsState, t: OpsTarget): boolean => s.targets[t.key]?.included ?? trackedByDefault(t);

export const bubbleVisible = (s: OpsState, t: OpsTarget): boolean => isTracked(s, t) && (s.targets[t.key]?.bubble ?? true);

/** Les pistes suivies, dans l'ordre de la liste. */
export const trackedTargets = (s: OpsState, targets: OpsTarget[]): OpsTarget[] => targets.filter((t) => isTracked(s, t));

export function countStatuses(s: OpsState, targets: OpsTarget[]): Record<OpsStatus, number> {
  const c: Record<OpsStatus, number> = { open: 0, partial: 0, opening: 0, closed: 0 };
  for (const t of targets) c[statusOf(s, t.key)]++;
  return c;
}

/** Part des pistes ouvertes (ouvertes ou partiellement), en pour cent. */
export function openPercent(s: OpsState, targets: OpsTarget[]): number {
  if (!targets.length) return 0;
  const c = countStatuses(s, targets);
  return Math.round((100 * (c.open + c.partial)) / targets.length);
}

export const NO_SECTOR = 'Hors secteur';

/** Les pistes rangées par secteur (dans l'ordre des secteurs ; « Hors secteur » à la fin). */
export function bySector(targets: OpsTarget[]): { sector: string; targets: OpsTarget[] }[] {
  const m = new Map<string, OpsTarget[]>();
  const rank = new Map<string, number>();
  for (const t of targets) if (t.sector) rank.set(t.sector, Math.min(rank.get(t.sector) ?? 999, t.sectorRank ?? 999));
  for (const t of targets) {
    const k = t.sector ?? NO_SECTOR;
    const list = m.get(k);
    if (list) list.push(t);
    else m.set(k, [t]);
  }
  return [...m.entries()]
    .sort(([a], [b]) =>
      a === NO_SECTOR
        ? 1
        : b === NO_SECTOR
          ? -1
          : (rank.get(a) ?? 999) - (rank.get(b) ?? 999) || a.localeCompare(b, 'fr', { numeric: true }),
    )
    .map(([sector, list]) => ({ sector, targets: list }));
}

/** Rangement d'une liste de pistes : par famille, puis par type de remontée. */
export function groupLabel(t: OpsTarget): string {
  if (t.family === 'remontee') return LIFT_GROUPS[t.liftGroup ?? 'autre'].label;
  return FAMILY_LABELS[t.family];
}

export type ListOrder = 'type' | 'secteur';

/** Un paquet de la liste : un titre et ses pistes. */
export interface ListSection {
  title: string;
  /** Pictogramme du titre (remontées). */
  glyph?: string;
  /** Rangement par secteur : vrai pour le titre d'un secteur. */
  sector?: boolean;
  targets: OpsTarget[];
}

/**
 * Range une liste : par type (pistes, puis télécabines, télésièges, téléskis…, puis
 * luge et espaces ludiques), ou par secteur (puis par type dans chaque secteur).
 */
export function listSections(targets: OpsTarget[], order: ListOrder): ListSection[] {
  const byType = (list: OpsTarget[]): ListSection[] => {
    const out: ListSection[] = [];
    for (const t of list) {
      const title = groupLabel(t);
      const last = out[out.length - 1];
      if (last?.title === title) last.targets.push(t);
      else
        out.push({
          title,
          targets: [t],
          ...(t.family === 'remontee' ? { glyph: LIFT_GROUPS[t.liftGroup ?? 'autre'].icon } : {}),
        });
    }
    return out;
  };
  if (order === 'type') {
    // Les pistes sans nom sont à la fin de la liste : on les rapproche de leur famille.
    const sorted = [...targets].sort((a, b) => {
      const ga = FAMILY_ORDER.indexOf(a.family) * 10 + (a.liftGroup ? LIFT_GROUP_ORDER.indexOf(a.liftGroup) : 0);
      const gb = FAMILY_ORDER.indexOf(b.family) * 10 + (b.liftGroup ? LIFT_GROUP_ORDER.indexOf(b.liftGroup) : 0);
      return ga - gb;
    });
    return byType(sorted);
  }
  return bySector(targets).map((g) => ({ title: g.sector, sector: true, targets: g.targets }));
}

// ---------- Registre ----------

export type LogAction = 'status' | 'note' | 'trace' | 'rename' | 'kind' | 'create' | 'delete' | 'include' | 'exclude';

export const ACTION_LABELS: Record<LogAction, string> = {
  status: 'Statut',
  note: 'Remarque',
  trace: 'Tracé modifié',
  rename: 'Nom changé',
  kind: 'Type changé',
  create: 'Tracé ajouté',
  delete: 'Tracé supprimé',
  include: 'Ajoutée au suivi',
  exclude: 'Retirée du suivi',
};

/** Une ligne du registre. */
export interface LogEntry {
  id: string;
  /** Heure (millisecondes). */
  t: number;
  station: string;
  key: string;
  name: string;
  type: string;
  action: LogAction;
  from?: string;
  to?: string;
  note?: string;
  who?: string;
  /** Déjà envoyée au tableur Google Sheet. */
  synced?: boolean;
}

export function newLogId(t: number): string {
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${new Date(t).toISOString()}-${rnd}`;
}

/** Une modification d'objet faite dans l'éditeur (avant / après ; null = n'existait pas). */
export interface EditChange {
  before: OpsFeatureLike | null;
  after: OpsFeatureLike | null;
}

/** Lignes du registre pour les modifications de pistes faites dans l'éditeur. */
export function editEntries(
  changes: EditChange[],
  base: { station: string; t: number; who?: string; followed?: (key: string) => boolean },
): LogEntry[] {
  const out: LogEntry[] = [];
  // Plusieurs tronçons d'une même piste modifiés d'un coup : une seule ligne au registre.
  const seen = new Set<string>();
  const push = (f: OpsFeatureLike, action: LogAction, from?: string, to?: string) => {
    const key = targetKey(f.properties);
    if (!key) return;
    const sig = JSON.stringify([key, action, from, to]);
    if (seen.has(sig)) return;
    seen.add(sig);
    const info = kindInfo(f.properties.layer, f.properties.kind);
    out.push({
      id: newLogId(base.t),
      t: base.t,
      station: base.station,
      key,
      name: displayName(f.properties) ?? `${info.label} sans nom`,
      type: info.label,
      action,
      ...(from !== undefined ? { from } : {}),
      ...(to !== undefined ? { to } : {}),
      ...(base.who ? { who: base.who } : {}),
    });
  };
  for (const { before, after } of changes) {
    const b = before && isOpsFeature(before.properties) ? before : null;
    const a = after && isOpsFeature(after.properties) ? after : null;
    if (!b && !a) continue;
    // Seules les pistes suivies sont notées (un nouveau tracé l'est toujours).
    const bKey = b ? targetKey(b.properties) : undefined;
    if (bKey && base.followed && !base.followed(bKey)) continue;
    if (!b && a) push(a, 'create');
    else if (b && !a) push(b, 'delete');
    else if (b && a) {
      const nb = displayName(b.properties) ?? '';
      const na = displayName(a.properties) ?? '';
      if (nb !== na) push(a, 'rename', nb || '(sans nom)', na || '(sans nom)');
      if (b.properties.kind !== a.properties.kind || b.properties.layer !== a.properties.layer)
        push(a, 'kind', kindInfo(b.properties.layer, b.properties.kind).label, kindInfo(a.properties.layer, a.properties.kind).label);
      if (JSON.stringify(b.geometry) !== JSON.stringify(a.geometry)) push(a, 'trace');
    }
  }
  return out;
}

/** Texte d'une valeur de statut pour le registre (« Ouverte »…), ou la valeur telle quelle. */
export const statusText = (v: string | undefined): string => (v && isStatus(v) ? STATUSES[v].label : (v ?? ''));

/** Colonnes du registre, dans le fichier CSV comme dans le tableur Google Sheet. */
export const LOG_COLUMNS = ['Date', 'Heure', 'Station', 'Piste', 'Type', 'Action', 'Avant', 'Après', 'Remarque', 'Opérateur', 'Identifiant'];

export function logRow(e: LogEntry): string[] {
  const d = new Date(e.t);
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
    e.station,
    e.name,
    e.type,
    ACTION_LABELS[e.action] ?? e.action,
    e.action === 'status' ? statusText(e.from) : (e.from ?? ''),
    e.action === 'status' ? statusText(e.to) : (e.to ?? ''),
    e.note ?? '',
    e.who ?? '',
    e.id,
  ];
}

/** Registre au format CSV « à la française » (point-virgule), lisible directement par Excel. */
export function logToCsv(entries: LogEntry[]): string {
  const cell = (v: string) => (/[";\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [LOG_COLUMNS, ...[...entries].sort((a, b) => a.t - b.t).map(logRow)].map((r) => r.map(cell).join(';'));
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
