/**
 * Ce que le joueur a fait dans la station, en calcul pur : les pistes découvertes, les descentes
 * chronométrées (défis), les exploits, et leur enregistrement dans l'appareil.
 */
import type { GameSource, World } from './world';
import { heightAt, usedPistes } from './world';
import type { Grab, Slide } from './physics';

/** Une piste se reconnaît à sa couleur et à son nom (les pistes sans nom ne comptent pas). */
export const pisteKey = (p: { name: string; kind: string }): string => (p.name ? `${p.kind}|${norm(p.name)}` : '');

/** Nom simplifié (sans accents ni majuscules). */
export const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Ce qui est gardé dans l'appareil, par station. */
export interface Progress {
  /** Pistes découvertes (clés). */
  found: string[];
  /** Meilleur temps de chaque défi (secondes). */
  best: Record<string, number>;
  /** Exploits réussis (identifiants). */
  done: string[];
  /** Distance totale skiée (m). */
  distance: number;
  /** Vitesse la plus haute (m/s). */
  maxSpeed: number;
  /** Plus long saut (secondes en l'air). */
  maxAir: number;
  /** Meilleure figure (points). */
  bestTrick: number;
  /** Plus grande rotation réussie (degrés) et plus de saltos réussis d'un coup. */
  maxSpin: number;
  maxFlips: number;
  /** Grabs déjà réussis, et plus grand cork (degrés). */
  grabs: string[];
  cork: number;
  /** Au snowpark : plus longue glisse sur un box, dont en travers (m), et figures réussies en partant d'un kick. */
  box: number;
  boxAcross: number;
  kicks: number;
  /** Clients touchés, et meilleur total de points sans chuter. */
  clients: number;
  bestScore: number;
}

export const emptyProgress = (): Progress => ({ found: [], best: {}, done: [], grabs: [], cork: 0, distance: 0, maxSpeed: 0, maxAir: 0, bestTrick: 0, maxSpin: 0, maxFlips: 0, box: 0, boxAcross: 0, kicks: 0, clients: 0, bestScore: 0 });

/** Relit un enregistrement (en ignorant ce qui serait abîmé). */
export function parseProgress(text: string | null): Progress {
  const p = emptyProgress();
  if (!text) return p;
  try {
    const o = JSON.parse(text) as Partial<Progress>;
    if (Array.isArray(o.found)) p.found = o.found.filter((x) => typeof x === 'string');
    if (Array.isArray(o.done)) p.done = o.done.filter((x) => typeof x === 'string');
    if (Array.isArray(o.grabs)) p.grabs = o.grabs.filter((x) => typeof x === 'string');
    if (o.best && typeof o.best === 'object')
      for (const [k, v] of Object.entries(o.best)) if (typeof v === 'number' && v > 0) p.best[k] = v;
    for (const k of ['distance', 'maxSpeed', 'maxAir', 'bestTrick', 'maxSpin', 'maxFlips', 'cork', 'box', 'boxAcross', 'kicks', 'clients', 'bestScore'] as const) if (typeof o[k] === 'number' && o[k]! >= 0) p[k] = o[k]!;
  } catch {
    /* enregistrement illisible : on repart de zéro */
  }
  return p;
}

/** Distance (m) à parcourir sur une piste pour qu'elle compte comme découverte. */
export const DISCOVER_DIST = 80;

/** Compte les mètres skiés sur chaque piste, et dit quand une piste devient découverte. */
export class Discovery {
  private meters = new Map<string, number>();

  constructor(private found: Set<string>) {}

  /** `key` : la piste sous les skis ('' hors piste) ; `d` : les mètres parcourus. Renvoie la clé d'une piste qui vient d'être découverte. */
  add(key: string, d: number): string | undefined {
    if (!key || this.found.has(key)) return undefined;
    const m = (this.meters.get(key) ?? 0) + d;
    this.meters.set(key, m);
    if (m < DISCOVER_DIST) return undefined;
    this.found.add(key);
    return key;
  }
}

/** Toutes les pistes à découvrir (nommées, sans les espaces ludiques), une fois chacune. */
export function discoverable(pistes: { name: string; kind: string }[]): { key: string; name: string; kind: string }[] {
  const seen = new Map<string, { key: string; name: string; kind: string }>();
  for (const p of pistes) {
    const key = pisteKey(p);
    if (!key || p.kind.startsWith('fun:') || seen.has(key)) continue;
    seen.set(key, { key, name: p.name, kind: p.kind });
  }
  return [...seen.values()];
}

/** Un défi chronométré : descendre une piste, du haut jusqu'en bas. */
export interface Challenge {
  key: string;
  name: string;
  kind: string;
  start: [number, number];
  finish: [number, number];
  /** Dénivelé (m). */
  drop: number;
  /** Temps à battre pour l'or, l'argent, le bronze (secondes). */
  medals: [number, number, number];
}

/** Rayon (m) autour de l'arrivée d'un défi. */
export const FINISH_RADIUS = 30;

/**
 * Les défis : une descente par piste nommée assez longue (au moins 80 m de dénivelé), de son
 * point le plus haut à son point le plus bas. Les temps des médailles dépendent de la distance.
 */
export function challenges(w: World, src: GameSource): Challenge[] {
  const out = new Map<string, Challenge>();
  for (const p of usedPistes(src)) {
    const key = pisteKey(p);
    if (!key || p.kind.startsWith('fun:') || p.kind === 'horspiste') continue;
    const redrawn = w.redrawn.get(p);
    const pts = redrawn ? redrawn.flat() : [...p.lines.flat(), ...p.areas.flatMap((a) => a[0] ?? [])].map((q) => w.frame.toLocal(q[0], q[1]));
    let hi: [number, number] | undefined;
    let lo: [number, number] | undefined;
    let zHi = -Infinity;
    let zLo = Infinity;
    for (const q of pts) {
      const z = heightAt(w, q[0], q[1]);
      if (z > zHi) [zHi, hi] = [z, q];
      if (z < zLo) [zLo, lo] = [z, q];
    }
    if (!hi || !lo || zHi - zLo < 80) continue;
    const prev = out.get(key);
    if (prev && prev.drop >= zHi - zLo) continue;
    const length = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], zHi - zLo) * 1.25;
    const at = (v: number) => Math.round(length / v);
    out.set(key, { key, name: p.name, kind: p.kind, start: hi, finish: lo, drop: (zHi - zLo) / w.relief, medals: [at(15), at(11.5), at(8.5)] });
  }
  return [...out.values()].sort((a, b) => b.drop - a.drop);
}

export type Medal = 'or' | 'argent' | 'bronze' | '';

export function medalFor(time: number, c: Challenge): Medal {
  return time <= c.medals[0] ? 'or' : time <= c.medals[1] ? 'argent' : time <= c.medals[2] ? 'bronze' : '';
}

/** Ce qui sert à juger les exploits. */
export interface Stats {
  found: number;
  total: number;
  colors: Set<string>;
  distance: number;
  maxSpeed: number;
  maxAir: number;
  medals: number;
  gold: number;
  bestTrick: number;
  maxSpin: number;
  maxFlips: number;
  grabs?: number;
  cork?: number;
  box?: number;
  boxAcross?: number;
  kicks?: number;
  clients?: number;
  bestScore?: number;
}

/** Les exploits à réussir. */
export const ACHIEVEMENTS: { id: string; label: string; ok: (s: Stats) => boolean }[] = [
  { id: 'first', label: 'Découvrir une première piste', ok: (s) => s.found >= 1 },
  { id: 'ten', label: 'Découvrir 10 pistes', ok: (s) => s.found >= 10 },
  { id: 'colors', label: 'Skier une verte, une bleue, une rouge et une noire', ok: (s) => ['verte', 'bleue', 'rouge', 'noire'].every((c) => s.colors.has(c)) },
  { id: 'half', label: 'Découvrir la moitié du domaine', ok: (s) => s.total > 0 && s.found * 2 >= s.total },
  { id: 'all', label: 'Découvrir tout le domaine', ok: (s) => s.total > 0 && s.found >= s.total },
  { id: 'speed', label: 'Dépasser 80 km/h', ok: (s) => s.maxSpeed * 3.6 >= 80 },
  { id: 'air', label: 'Rester une seconde en l’air', ok: (s) => s.maxAir >= 1 },
  { id: 'ten-km', label: 'Skier 10 km au total', ok: (s) => s.distance >= 10000 },
  { id: 'spin', label: 'Réussir un 360', ok: (s) => s.maxSpin >= 360 },
  { id: 'flip', label: 'Réussir un salto', ok: (s) => s.maxFlips >= 1 },
  { id: 'cork', label: 'Réussir un salto et une vrille en même temps (rodeo, misty, cork)', ok: (s) => !!s.cork },
  { id: 'grabs', label: 'Tenir cinq figures différentes en l’air', ok: (s) => (s.grabs ?? 0) >= 5 },
  { id: 'grabs-9', label: 'Tenir neuf figures différentes en l’air', ok: (s) => (s.grabs ?? 0) >= 9 },
  { id: 'trick', label: 'Une figure à 1 000 points', ok: (s) => s.bestTrick >= 1000 },
  { id: 'kick', label: 'Réussir une figure sur un kick du snowpark', ok: (s) => (s.kicks ?? 0) >= 1 },
  { id: 'box', label: 'Glisser sur un box du snowpark', ok: (s) => (s.box ?? 0) >= 5 },
  { id: 'box-across', label: 'Glisser en travers sur un box', ok: (s) => (s.boxAcross ?? 0) >= 3 },
  { id: 'clients', label: 'Toucher 20 clients', ok: (s) => (s.clients ?? 0) >= 20 },
  { id: 'score', label: 'Cumuler 2 000 points sans chuter', ok: (s) => (s.bestScore ?? 0) >= 2000 },
  { id: 'medal', label: 'Gagner une médaille à un défi', ok: (s) => s.medals >= 1 },
  { id: 'gold', label: 'Gagner une médaille d’or', ok: (s) => s.gold >= 1 },
];

/** Les statistiques d'un enregistrement (pour les exploits). */
export function statsOf(p: Progress, all: { key: string; kind: string }[], list: Challenge[]): Stats {
  const found = new Set(p.found);
  const colors = new Set(all.filter((x) => found.has(x.key)).map((x) => x.kind));
  let medals = 0;
  let gold = 0;
  for (const c of list) {
    const t = p.best[c.key];
    if (t === undefined) continue;
    const m = medalFor(t, c);
    if (m) medals++;
    if (m === 'or') gold++;
  }
  return { found: all.filter((x) => found.has(x.key)).length, total: all.length, colors, distance: p.distance, maxSpeed: p.maxSpeed, maxAir: p.maxAir, medals, gold, bestTrick: p.bestTrick, maxSpin: p.maxSpin, maxFlips: p.maxFlips, grabs: p.grabs.length, cork: p.cork, box: p.box, boxAcross: p.boxAcross, kicks: p.kicks, clients: p.clients, bestScore: p.bestScore };
}

/** Exploits nouvellement réussis (ajoutés à `p.done`). */
export function newAchievements(p: Progress, s: Stats): string[] {
  const fresh = ACHIEVEMENTS.filter((a) => !p.done.includes(a.id) && a.ok(s)).map((a) => a.id);
  p.done.push(...fresh);
  return fresh;
}

/** Temps lisible : 1:05,3 ou 42,7 s. */
export function formatTime(t: number): string {
  const tenths = Math.round(t * 10);
  const m = Math.floor(tenths / 600);
  const s = (tenths % 600) / 10;
  const sec = s.toFixed(1).replace('.', ',');
  return m ? `${m}:${s < 10 ? '0' : ''}${sec}` : `${sec} s`;
}

/** Distance lisible : 850 m ou 2,4 km. */
export function formatDistance(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`;
}

/** Une figure réussie : rotation (degrés, signée), saltos (signés), temps en l'air, reçue à l'envers. */
export interface TrickLike {
  spin: number;
  flips: number;
  air: number;
  switch: boolean;
  /** Partie en marche arrière (« switch »). */
  from?: boolean;
  grab?: Grab;
  grabTime?: number;
  /** Réception rattrapée de justesse : elle rapporte moins. */
  rough?: boolean;
}

/** Noms des figures tenues, tels que les skieurs et les snowboardeurs les disent. */
const SKI_NAMES: Partial<Record<Grab, string>> = {
  safety: 'safety', mute: 'mute', japan: 'japan', tail: 'tail grab', nose: 'nose grab',
  truck: 'truck driver', eagle: 'spread eagle', daffy: 'daffy', scratch: 'back scratcher',
};
const BOARD_NAMES: Partial<Record<Grab, string>> = {
  safety: 'indy', mute: 'mute', japan: 'method', tail: 'tail grab', nose: 'nose grab',
  stale: 'stalefish', melon: 'melon', japanair: 'japan air', shifty: 'shifty',
};
/** Ce que l'on fait dans chaque figure, en clair. */
const SKI_HOW: Partial<Record<Grab, string>> = {
  safety: 'la main sous le pied, genoux à la poitrine',
  mute: 'skis croisés, la main droite sur le ski gauche',
  japan: 'talons remontés, la main derrière la jambe',
  tail: 'la main au talon du ski',
  nose: 'la main sur la spatule',
  truck: 'les deux mains sur les deux spatules',
  eagle: 'le grand écart, bras et jambes ouverts',
  daffy: 'un grand pas : une spatule en haut, l’autre en bas',
  scratch: 'dos cambré, les skis pendus derrière',
};
const BOARD_HOW: Partial<Record<Grab, string>> = {
  safety: 'main arrière, bord des orteils',
  mute: 'main avant, bord des orteils',
  japan: 'main avant côté talons, planche remontée dans le dos',
  tail: 'main arrière sur le talon de la planche',
  nose: 'main avant sur le nez de la planche',
  stale: 'main arrière côté talons, derrière le genou',
  melon: 'main avant côté talons',
  japanair: 'main avant côté orteils, planche tirée derrière',
  shifty: 'la planche en travers, les épaules à l’opposé',
};

/** Nom d'une figure tenue, à skis ou en snowboard. */
export function grabName(g: Grab, board = false): string {
  return (board ? BOARD_NAMES[g] ?? SKI_NAMES[g] : SKI_NAMES[g] ?? BOARD_NAMES[g]) ?? g;
}
export const grabHow = (g: Grab, board = false): string => (board ? BOARD_HOW[g] : SKI_HOW[g]) ?? '';

/** Difficulté d'une figure tenue : points de départ, avant le temps tenu. */
const GRAB_BASE: Partial<Record<Grab, number>> = { eagle: 90, daffy: 110, shifty: 90, scratch: 140, japan: 160, truck: 190, stale: 150, japanair: 160, tail: 140, nose: 140 };

/**
 * La figure choisie d'après la direction donnée (croix, stick ou doigt qui glisse) : x vers la
 * droite, y vers le haut (−1 à 1). Au centre, la première ; puis les huit directions.
 */
export function pickGrab(list: Grab[], x: number, y: number): Grab {
  if (Math.hypot(x, y) < 0.35) return list[0];
  // Depuis la droite, dans le sens inverse des aiguilles d'une montre.
  const sector = (Math.round(Math.atan2(y, x) / (Math.PI / 4)) + 8) % 8;
  return list[[2, 7, 4, 5, 1, 8, 3, 6][sector]];
}
/** La direction de chaque figure (dans l'ordre des touches 1 à 9), pour l'aide. */
export const GRAB_DIRS = ['', '←', '→', '↓', '↑', '↖', '↘', '↗', '↙'];

/** Secondes pour enchaîner la figure suivante et garder la série. */
export const COMBO_TIME = 7;
/** Multiplicateur de points d'une série de `n` figures enchaînées (1 ; 1,5 ; 2… jusqu'à 4). */
export const comboFactor = (n: number): number => Math.min(4, 1 + Math.max(0, n - 1) * 0.5);

/** Nom d'une figure : « 360 », « Salto arrière », « 540 + double salto avant »… ou « Saut » tout court. */
export function trickName(t: TrickLike, board = false): string {
  const parts: string[] = [];
  const spin = Math.abs(t.spin);
  const f = Math.abs(t.flips);
  // Vrille d’un tour ou plus et salto en même temps : une rotation désaxée. En avant, un « misty » ; en arrière, un
  // « rodeo » jusqu'à un tour et demi, un « cork » au-delà.
  const cork = f > 0 && f <= 3 && spin >= 360;
  if (cork) parts.push(`${f === 1 ? '' : f === 2 ? 'double ' : 'triple '}${t.flips > 0 ? 'misty' : spin < 720 ? 'rodeo' : 'cork'} ${spin}`);
  else if (spin) parts.push(String(spin));
  if (f && !cork) parts.push(`${f === 1 ? '' : f === 2 ? 'double ' : f === 3 ? 'triple ' : `${f} × `}salto ${t.flips > 0 ? 'avant' : 'arrière'}`);
  if (t.grab) parts.push(grabName(t.grab, board));
  let name = parts.join(' + ') || (t.air >= 1.2 ? 'Grand saut' : 'Saut');
  if (t.from) name = `switch ${name.charAt(0).toLowerCase()}${name.slice(1)}`;
  if (t.switch) name += ' (reçu à l’envers)';
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Points d'une figure : les rotations et les saltos comptent beaucoup, le temps en l'air un peu. */
export function trickPoints(t: TrickLike): number {
  return Math.round(((Math.abs(t.spin) / 180) * 150 + Math.abs(t.flips) * 500 + Math.min(4, t.air) * 60 + (t.switch ? 50 : 0) + (t.from ? 100 : 0) + (t.grab ? (GRAB_BASE[t.grab] ?? 120) + Math.min(1.5, t.grabTime ?? 0) * 160 : 0)) * (t.rough ? 0.7 : 1));
}

/** Nom d'une glisse sur un box : droite (« 50-50 ») ou en travers. */
export function slideName(s: Slide, board = false): string {
  if (s.across < 1.5) return board ? 'Box 50-50' : 'Box tout droit';
  return board ? 'Boardslide' : 'Slide en travers';
}

/** Points d'une glisse sur un box : la longueur compte, en travers bien plus. */
export const slidePoints = (s: Slide): number => Math.round(s.length * 8 + s.across * 24);
