/**
 * Ouverture des pistes : les statuts (ouverte, fermée, en cours d'ouverture,
 * partiellement ouverte), la liste des pistes et espaces suivis, et le registre.
 *
 * Tout ce qui est ici est du calcul pur (testé sans navigateur).
 */
import type { Geometry, Position } from 'geojson';
import { FUN_ZONES, OTHER_ACTIVITIES, PISTE_DIFFICULTIES } from '../osm/categories';

export type OpsStatus = 'open' | 'closed' | 'opening' | 'partial';

export const STATUSES: Record<OpsStatus, { label: string; color: string }> = {
  open: { label: 'Ouverte', color: '#2e9e44' },
  partial: { label: 'Partiellement ouverte', color: '#2e9e44' },
  opening: { label: 'En cours d’ouverture', color: '#7b2cbf' },
  closed: { label: 'Fermée', color: '#d62828' },
};
export const STATUS_ORDER: OpsStatus[] = ['open', 'partial', 'opening', 'closed'];
export const isStatus = (v: unknown): v is OpsStatus => typeof v === 'string' && v in STATUSES;

/** Familles affichées dans la liste : pistes de ski, puis luge / snowpark / espaces ludiques. */
export type Family = 'piste' | 'loisir';
export const FAMILY_LABELS: Record<Family, string> = {
  piste: 'Pistes de ski',
  loisir: 'Luge, snowpark, espaces ludiques',
};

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
  properties: { id?: string; layer: string; kind: string; name?: string; ref?: string };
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
}

/**
 * Vrai pour les objets dont on peut suivre l'ouverture : pistes, activités (luge,
 * raquettes, fond…) et espaces ludiques (sauf les points photo).
 */
export function isOpsFeature(p: OpsFeatureLike['properties']): boolean {
  if (p.layer === 'pistes' || p.layer === 'activities') return true;
  if (p.layer === 'fun') return p.kind !== 'panorama';
  return false;
}

/** Suivie sans qu'on le demande : une piste, une luge, un snowpark ou un espace ludique qui a un nom. */
export function trackedByDefault(t: Pick<OpsTarget, 'named' | 'layer' | 'kind'>): boolean {
  if (!t.named) return false;
  return t.layer !== 'activities' || OPS_ACTIVITIES.has(t.kind);
}

export function familyOf(p: OpsFeatureLike['properties']): Family {
  return p.layer === 'pistes' ? 'piste' : 'loisir';
}

export function kindInfo(layer: string, kind: string): { label: string; color: string } {
  if (layer === 'pistes') {
    const d = PISTE_DIFFICULTIES[kind as keyof typeof PISTE_DIFFICULTIES] ?? PISTE_DIFFICULTIES.inconnue;
    return { label: kind === 'horspiste' ? d.label : `Piste ${d.label.toLowerCase()}`, color: d.color };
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
export function opsTargets(features: OpsFeatureLike[], domain?: Domain): OpsTarget[] {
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
      if (m.size > g.size) {
        // Le tronçon le plus long donne le type et la place de la bulle.
        const info = kindInfo(p.layer, p.kind);
        Object.assign(g.target, { layer: p.layer, kind: p.kind, kindLabel: info.label, color: info.color, anchor: m.at });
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
      },
    });
  }
  const rank = (t: OpsTarget) => (t.layer === 'pistes' ? DIFFICULTY_ORDER.indexOf(t.kind) : 0);
  return [...groups.values()]
    .map((g) => g.target)
    .sort(
      (a, b) =>
        Number(b.named) - Number(a.named) ||
        (a.family === b.family ? 0 : a.family === 'piste' ? -1 : 1) ||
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
}

export interface OpsState {
  version: 1;
  updated: number;
  targets: Record<string, TargetState>;
  /** Taille des bulles (1 = normale). */
  size: number;
  /** Nom des pistes à côté des bulles. */
  labels: boolean;
  /** Bulles visibles sur la carte. */
  show: boolean;
}

export const BUBBLE_MIN = 0.4;
export const BUBBLE_MAX = 3;

export const emptyOps = (): OpsState => ({ version: 1, updated: 0, targets: {}, size: 1, labels: false, show: true });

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
