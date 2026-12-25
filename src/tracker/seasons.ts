/**
 * Naviguer dans ses statistiques : regrouper les sorties par saison, mois ou semaine,
 * additionner les chiffres, trouver les records et les pistes les plus skiées.
 * Calcul pur (testé sans navigateur).
 */
import type { TrackSummary } from './recorder';
import type { LiftCount, PisteCount, TrackStats } from './track';

/** L'essentiel d'une sortie. `pistes`, `lifts` et `altMax` : une fois la trace relue. */
export interface Outing {
  id: string;
  /** Début (millisecondes). */
  start: number;
  sum: TrackSummary;
  pistes?: PisteCount[];
  lifts?: LiftCount[];
  altMax?: number;
}

export type Span = 'season' | 'month' | 'week';
export const SPANS: Record<Span, string> = { season: 'Saison', month: 'Mois', week: 'Semaine' };

export interface Period {
  span: Span;
  /** Début compris, fin non comprise (millisecondes). */
  start: number;
  end: number;
  label: string;
}

const day = (y: number, m: number, d: number) => new Date(y, m, d).getTime();
const fr = (t: number, o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleDateString('fr-FR', o);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** La période qui contient un instant. Une saison va du 1er septembre au 31 août ; une semaine commence le lundi. */
export function periodOf(span: Span, t: number): Period {
  const d = new Date(t);
  const [y, m] = [d.getFullYear(), d.getMonth()];
  if (span === 'season') {
    const first = m >= 8 ? y : y - 1;
    return { span, start: day(first, 8, 1), end: day(first + 1, 8, 1), label: `Saison ${first}-${first + 1}` };
  }
  if (span === 'month') return { span, start: day(y, m, 1), end: day(y, m + 1, 1), label: capital(fr(t, { month: 'long', year: 'numeric' })) };
  const monday = d.getDate() - ((d.getDay() + 6) % 7);
  const start = day(y, m, monday);
  const end = day(y, m, monday + 7);
  const last = day(y, m, monday + 6);
  const sameMonth = new Date(start).getMonth() === new Date(last).getMonth();
  return { span, start, end, label: `${fr(start, sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' })} – ${fr(last, { day: 'numeric', month: 'short', year: 'numeric' })}` };
}

/** La période d'avant (−1) ou d'après (1). */
export const shiftPeriod = (p: Period, by: -1 | 1): Period => periodOf(p.span, by < 0 ? p.start - 1 : p.end);

/** Une barre du graphique : un mois d'une saison, un jour d'un mois ou d'une semaine. */
export interface Bucket {
  start: number;
  end: number;
  /** Nom court sous la barre, et nom complet. */
  short: string;
  label: string;
  outings: Outing[];
}

export function bucketsOf(p: Period, outings: Outing[]): Bucket[] {
  const out: Bucket[] = [];
  const at = new Date(p.start);
  const add = (start: number, end: number, short: string, label: string) =>
    out.push({ start, end, short, label: capital(label), outings: outings.filter((o) => o.start >= start && o.start < end) });
  if (p.span === 'season') {
    for (let k = 0; k < 12; k++) {
      const start = day(at.getFullYear(), at.getMonth() + k, 1);
      add(start, day(at.getFullYear(), at.getMonth() + k + 1, 1), fr(start, { month: 'short' }).replace('.', ''), fr(start, { month: 'long', year: 'numeric' }));
    }
    // L'hiver suffit (décembre à avril), sauf si l'on a skié avant ou après.
    const used = out.map((b, i) => (b.outings.length ? i : -1)).filter((i) => i >= 0);
    return out.slice(Math.min(3, ...used), Math.max(7, ...used) + 1);
  }
  for (let k = 0; ; k++) {
    const start = day(at.getFullYear(), at.getMonth(), at.getDate() + k);
    if (start >= p.end) return out;
    const short = p.span === 'week' ? fr(start, { weekday: 'short' }).replace('.', '') : String(new Date(start).getDate());
    add(start, day(at.getFullYear(), at.getMonth(), at.getDate() + k + 1), short, fr(start, { weekday: 'long', day: 'numeric', month: 'long' }));
  }
}

/** Les chiffres que l'on peut suivre d'une période à l'autre. */
export const METRICS = {
  downSki: { label: 'Dénivelé', max: false },
  distanceSki: { label: 'Distance', max: false },
  runs: { label: 'Descentes', max: false },
  maxSpeed: { label: 'Vitesse max', max: true },
  duration: { label: 'Temps', max: false },
} as const;
export type Metric = keyof typeof METRICS;

/** La valeur d'un groupe de sorties : une somme, ou le meilleur chiffre pour la vitesse. */
export const valueOf = (list: Outing[], m: Metric): number =>
  METRICS[m].max ? Math.max(0, ...list.map((o) => o.sum[m])) : list.reduce((a, o) => a + o.sum[m], 0);

/** Jours de ski différents. */
export const skiDays = (list: Outing[]): number => new Set(list.map((o) => new Date(o.start).toDateString())).size;

export interface PisteTotal extends PisteCount {
  /** Les sorties où elle a été skiée, de la plus récente à la plus ancienne. */
  outings: { id: string; start: number; runs: number }[];
}

/** Toutes les pistes skiées, de la plus skiée à la moins skiée. */
export function pisteTotals(list: Outing[]): PisteTotal[] {
  const all = new Map<string, PisteTotal>();
  for (const o of [...list].sort((a, b) => b.start - a.start))
    for (const p of o.pistes ?? []) {
      const t = all.get(p.key) ?? { ...p, runs: 0, outings: [] };
      t.runs += p.runs;
      t.outings.push({ id: o.id, start: o.start, runs: p.runs });
      all.set(p.key, t);
    }
  return [...all.values()].sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name, 'fr'));
}

export function liftTotals(list: Outing[]): LiftCount[] {
  const all = new Map<string, LiftCount>();
  for (const o of list)
    for (const l of o.lifts ?? []) {
      const t = all.get(l.key);
      if (t) t.rides += l.rides;
      else all.set(l.key, { ...l });
    }
  return [...all.values()].sort((a, b) => b.rides - a.rides);
}

/** Les records d'une période : la meilleure sortie pour chaque chiffre. */
export function bests(list: Outing[]): { metric: Metric; value: number; outing: Outing }[] {
  return (Object.keys(METRICS) as Metric[]).flatMap((metric) => {
    let outing: Outing | undefined;
    for (const o of list) if (o.sum[metric] > (outing?.sum[metric] ?? 0)) outing = o;
    return outing ? [{ metric, value: outing.sum[metric], outing }] : [];
  });
}

/** L'essentiel d'une sortie dont la trace vient d'être relue. */
export const outingOf = (id: string, start: number, sum: TrackSummary, st: TrackStats): Outing => ({
  id,
  start,
  sum,
  pistes: st.pistes,
  lifts: st.lifts,
  ...(st.altMax !== undefined ? { altMax: st.altMax } : {}),
});
