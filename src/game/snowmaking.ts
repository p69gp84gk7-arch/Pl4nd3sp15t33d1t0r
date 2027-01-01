/**
 * L'installation de neige de culture, en calcul pur : le froid, l'eau (pompes), l'air (compresseurs)
 * et ce que chaque canon en fait.
 *
 * L'eau part de la salle des machines du bas (SDM1). Tous les 10 m de dénivelé, elle perd 1 bar : les
 * canons du haut ont besoin des pompes de la deuxième salle (SDM2). Une perche (type Rubis) ouvre une,
 * deux puis trois couronnes de buses selon le froid, et prend l'air comprimé des compresseurs ; un
 * ventilateur (type TR8) a son propre compresseur, et règle son débit en continu.
 *
 * Trop ouvert pour le froid qu'il fait, un canon crache de l'eau qui ne gèle pas : la neige est
 * humide, puis c'est de la glace. Et seule compte la neige qui tombe sur une piste, vent compris.
 *
 * Les débits et les pressions suivent les ordres de grandeur des constructeurs ; ceux de la station
 * (nombre de canons, réseau) viennent du plan ouvert dans l'Éditeur.
 */
import type { Fault } from './faults';

export type GunKind = 'rubis' | 'tr8';
/** Le poste : une journée froide d'avant-saison, de 7 h à 15 h ; une seconde de jeu en dure 40. */
export const DAY = { from: 7 * 60, minutes: 480, speed: 40 };

// ---------- Le temps qu'il fait ----------

/** À 1 800 m : température (°C), humidité (%), vent (m/s) et d'où il vient (radians). */
export interface Weather {
  temp: number;
  rh: number;
  wind: number;
  from: number;
}

const REF = 1800;
const wave = (seed: number, t: number) => Math.sin(t * 1.7 + seed) * 0.6 + Math.sin(t * 3.9 + seed * 2.3) * 0.4;

/** Le temps après `min` minutes de travail : très froid au petit matin, plus doux vers 14 h. */
export function weatherAt(seed: number, min: number): Weather {
  const t = min / DAY.minutes;
  const mild = Math.sin((Math.min(1.1, t) / 1.75) * Math.PI) ** 2;
  return {
    temp: -8.6 + 0.9 * Math.sin(seed * 5.1) + 4.4 * mild + 0.9 * wave(seed, t * 5),
    rh: Math.min(96, Math.max(45, 72 + 14 * wave(seed + 4, t * 3))),
    wind: Math.max(0.3, 2.3 + 2.3 * wave(seed + 9, t * 4)),
    from: seed * 1.3 + 1.1 * wave(seed + 2, t * 1.6),
  };
}

export const tempAt = (w: Weather, alt: number): number => w.temp - (alt - REF) * 0.0055;

/** Température humide (°C) : celle que prend une goutte d'eau dans cet air (formule de Stull). */
export function wetBulb(t: number, rh: number): number {
  return t * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) + Math.atan(t + rh) - Math.atan(rh - 1.676331) + 0.00391838 * rh ** 1.5 * Math.atan(0.023101 * rh) - 4.686035;
}

// ---------- Les canons ----------

/** Eau d'une perche à 40 bars (m³/h) et température humide où s'ouvre chaque couronne. */
export const CROWNS = [
  { wet: -3, flow: 5 },
  { wet: -5, flow: 10 },
  { wet: -8, flow: 19.9 },
];
export const SPEC = {
  rubis: { label: 'Rubis', what: 'Perche', start: -3, water: 16, air: 25, power: 0 },
  tr8: { label: 'TR8', what: 'Ventilateur', start: -2.5, water: 12, air: 0, power: 24 },
} as const;
const FAN = { from: -2.5, to: -11, low: 4, high: 24 };
/** Le ventilateur, réglé à la main : trois débits, pour les mêmes froids que les couronnes (m³/h). */
const FAN_STEPS = [5, 10, 17];
/** De combien il peut faire plus doux que prévu avant que tout ne soit plus que de l'eau (°C). */
const MELT = 2.5;
/** Pression d'air qu'il faut aux perches (bars). */
export const AIR_MIN = 6;
/** Neige faite avec 1 m³ d'eau (m³). */
export const YIELD = 2.2;

export type Opening = 0 | 1 | 2 | 3;
export type GunState = 'off' | 'start' | 'run' | 'wait' | 'fault';

export interface Gun {
  /** Son rang dans `w.cannons`. */
  n: number;
  kind: GunKind;
  name: string;
  piste: string;
  alt: number;
  /** 2 : alimenté par les pompes de la deuxième salle. */
  zone: 1 | 2;
  on: boolean;
  /** Son ouverture : 1, 2 ou 3 (couronnes, ou débit) ; 0 : l'automate suit le froid. */
  open: Opening;
  state: GunState;
  /** Ce qu'il attend. */
  why: string;
  t: number;
  crowns: number;
  /** Eau (m³/h), pression à son pied (bars), température humide sur place (°C). */
  flow: number;
  press: number;
  wet: number;
  /** Neige faite depuis le matin (m³), et ce qu'il fait en ce moment (m³/h). */
  snow: number;
  rate: number;
  /** Eau qui ne gèle pas : 0, neige sèche ; 1, que de l'eau. */
  slush: number;
  /** Part de sa neige qui tombe sur une piste (0 à 1), et laquelle. */
  hit: number;
  over: string;
  fault?: Fault;
}

/** Une pompe ou un compresseur : demandé, sa vitesse (0 à 1), sa panne. */
export interface Machine {
  id: string;
  kind: 'pump' | 'comp' | 'boost';
  num: number;
  on: boolean;
  speed: number;
  fault?: Fault;
}

/** Débit d'une pompe (m³/h), pression donnée par la deuxième salle (bars), air d'un compresseur (Nm³/h). */
export const PLANT = { pump: 200, boost: 160, lift: 42, air: 1100, airSet: 8.5, kw: { pump: 420, comp: 115, boost: 230 }, set: [40, 70] as const };

export interface Net {
  guns: Gun[];
  pumps: Machine[];
  comps: Machine[];
  boosts: Machine[];
  /** Pression demandée au départ (bars). */
  set: number;
  /** L'automate allume et éteint lui-même les pompes et les compresseurs, selon la demande. */
  auto: boolean;
  /** Altitude de chaque salle (m). */
  alt: [number, number];
  /** Pression au départ de la salle 1, puis de la salle 2 (bars), et air (bars). */
  out: number;
  out2: number;
  air: number;
  /** Eau demandée et utilisée (m³/h), en tout puis pour le haut ; ce que les pompes peuvent donner. */
  want: number;
  want2: number;
  flow: number;
  cap: number;
  cap2: number;
  airUse: number;
  airCap: number;
  /** Électricité (kW), eau (m³) et neige (m³) de la journée ; neige tombée sur les pistes. */
  power: number;
  water: number;
  snow: number;
  useful: number;
  /** Bonne neige tombée sur chaque piste (m³). */
  fell: Record<string, number>;
}

const machines = (kind: Machine['kind'], letter: string, count: number, on: number): Machine[] =>
  Array.from({ length: count }, (_, i) => ({ id: `${letter}${i + 1}`, kind, num: i + 1, on: i < on, speed: i < on ? 1 : 0 }));

/** Un canon tel qu'on le pose : le reste vient en marchant. */
export type NewGun = Omit<Gun, 'zone' | 'state' | 'why' | 't' | 'crowns' | 'flow' | 'press' | 'wet' | 'snow' | 'rate' | 'slush' | 'open'>;

const gunOf = (g: NewGun, alt: [number, number]): Gun => ({ ...g, zone: g.alt > alt[1] - 40 ? 2 : 1, open: 0, state: 'off', why: '', t: 0, crowns: 0, flow: 0, press: 0, wet: 0, snow: 0, rate: 0, slush: 0 });

/**
 * La liste des canons a changé en pleine journée (`was`, puis `now` : ce qui reconnaît chacun) : ceux
 * d'avant continuent leur travail à leur nouveau rang, les nouveaux sont posés. Renvoie ceux qui partent.
 */
export function replaceGuns(net: Net, was: readonly string[], now: readonly string[], add: (n: number) => NewGun): Gun[] {
  const old = new Map(net.guns.map((g) => [was[g.n], g]));
  net.guns = now.map((key, n) => {
    const g = old.get(key);
    old.delete(key);
    return g ? Object.assign(g, { n }) : gunOf(add(n), net.alt);
  });
  return [...old.values()];
}

/** L'installation au début du poste : cinq pompes et cinq compresseurs en bas, deux pompes en haut. */
export function makeNet(guns: NewGun[], alt: [number, number]): Net {
  return {
    guns: guns.map((g) => gunOf(g, alt)),
    pumps: machines('pump', 'P', 5, 4),
    comps: machines('comp', 'C', 5, 4),
    boosts: machines('boost', 'S', 2, 1),
    set: 60,
    auto: true,
    alt,
    out: 0,
    out2: 0,
    air: 0,
    want: 0,
    want2: 0,
    flow: 0,
    cap: 0,
    cap2: 0,
    airUse: 0,
    airCap: 0,
    power: 0,
    water: 0,
    snow: 0,
    useful: 0,
    fell: {},
  };
}

/** La plus grande ouverture que ce froid supporte (0 : trop doux). */
export const bestOpening = (wet: number): Opening => CROWNS.filter((c) => wet <= c.wet).length as Opening;

/** À cette ouverture, par ce froid : la part d'eau qui ne gèle pas (0 à 1). */
export const slushOf = (open: Opening, wet: number): number => (open ? Math.min(1, Math.max(0, (wet - CROWNS[open - 1].wet) / MELT)) : 0);

/** La neige qui sort, en un mot : sèche, humide, ou de la glace. */
export const quality = (slush: number): 'good' | 'damp' | 'ice' => (slush < 0.15 ? 'good' : slush < 0.6 ? 'damp' : 'ice');

/** L'eau qu'un canon prendrait par ce froid (m³/h), à cette pression ; `open` : son ouverture (0 : selon le froid). */
export function flowOf(kind: GunKind, wet: number, press: number, open: Opening = 0): { flow: number; crowns: number } {
  const k = Math.sqrt(Math.max(0, press) / 40);
  if (open) {
    if (wet > SPEC[kind].start + 0.3) return { flow: 0, crowns: 0 };
    return kind === 'rubis' ? { flow: CROWNS[open - 1].flow * k, crowns: open } : { flow: FAN_STEPS[open - 1] * Math.min(1.15, Math.max(0.6, k)), crowns: 0 };
  }
  if (kind === 'rubis') {
    const crowns = CROWNS.filter((c) => wet <= c.wet).length;
    return { flow: crowns ? CROWNS[crowns - 1].flow * k : 0, crowns };
  }
  if (wet > FAN.from) return { flow: 0, crowns: 0 };
  const t = Math.min(1, (FAN.from - wet) / (FAN.from - FAN.to));
  return { flow: (FAN.low + (FAN.high - FAN.low) * t) * Math.min(1.15, Math.max(0.6, k)), crowns: 0 };
}

const running = (m: Machine) => m.on && !m.fault;
const sum = (list: Machine[], each: number) => list.reduce((a, m) => a + m.speed * each, 0);
/** Pression qui reste quand on demande plus que ce que les machines donnent. */
const hold = (cap: number, want: number) => (cap <= 0 ? 0 : Math.min(1, cap / Math.max(1, want)) ** 1.2);
/** La pression perdue en montant (bars), et dans les tuyaux. */
const climb = (from: number, to: number) => (to - from) / 10.2 + 2;

/** L'automate : assez de machines pour la demande, une de plus ou de moins à la fois. */
function regulate(list: Machine[], each: number, want: number): void {
  if (list.some((m) => m.on && !m.fault && m.speed < 0.95)) return;
  const cap = list.filter(running).length * each;
  if (want * 1.04 > cap) {
    const m = list.find((o) => !o.on && !o.fault);
    if (m) m.on = true;
  } else if (want * 1.25 < cap - each) {
    const m = list.filter(running).pop();
    if (m) m.on = false;
  }
}

/** Fait passer `dt` secondes de jeu. */
export function runNet(n: Net, weather: Weather, dt: number): void {
  const hours = (dt * DAY.speed) / 3600;
  for (const m of [...n.pumps, ...n.comps, ...n.boosts]) m.speed += Math.max(-0.5 * dt, Math.min(0.3 * dt, (running(m) ? 1 : 0) - m.speed));

  // Ce que les canons demandent par ce froid, à une pression ordinaire.
  let [want, want2, air] = [0, 0, 0];
  for (const g of n.guns) {
    g.wet = wetBulb(tempAt(weather, g.alt), weather.rh);
    if (!g.on || g.fault?.cause.effect === 'stop') continue;
    const f = flowOf(g.kind, g.wet, 40, g.open).flow;
    if (!f) continue;
    want += f;
    if (g.zone === 2) want2 += f;
    air += SPEC[g.kind].air;
  }
  n.want = want;
  n.want2 = want2;
  if (n.auto) {
    regulate(n.pumps, PLANT.pump, want);
    regulate(n.boosts, PLANT.boost, want2);
    regulate(n.comps, PLANT.air, air);
  }
  n.cap = sum(n.pumps, PLANT.pump);
  n.cap2 = sum(n.boosts, PLANT.boost);
  n.out = n.set * hold(n.cap, want);
  const inlet = Math.max(0, n.out - climb(n.alt[0], n.alt[1]));
  n.out2 = inlet + PLANT.lift * hold(n.cap2, want2) * Math.min(1, inlet / 4);
  n.airUse = air;
  n.airCap = sum(n.comps, PLANT.air);
  n.air = PLANT.airSet * (n.airCap > 0 ? Math.min(1, n.airCap / Math.max(1, air)) * Math.min(1, n.airCap / 300) : 0);

  let flow = 0;
  let fans = 0;
  for (const g of n.guns) {
    const p = g.zone === 2 ? n.out2 - climb(n.alt[1], g.alt) + 1 : n.out - climb(n.alt[0], g.alt);
    g.press += (Math.max(0, p) - g.press) * Math.min(1, dt * 1.5);
    g.t += dt;
    const s = SPEC[g.kind];
    const effect = g.fault?.cause.effect;
    // Déjà en marche, il tient jusqu'à un peu plus chaud.
    const warm = g.wet > s.start + (g.state === 'run' ? 0.3 : 0);
    const next: GunState = g.fault ? 'fault' : !g.on ? 'off' : warm || g.press < s.water || (s.air && n.air < AIR_MIN) ? 'wait' : g.state === 'run' ? 'run' : g.state === 'start' ? (g.t > 2.5 ? 'run' : 'start') : 'start';
    g.why = next !== 'wait' ? '' : warm ? 'pas assez froid' : g.press < s.water ? 'pression d’eau trop basse' : 'pression d’air trop basse';
    if (next !== g.state) [g.state, g.t] = [next, 0];
    const flows = g.state === 'run' || (g.state === 'fault' && g.on && effect !== 'stop' && !warm && g.press >= s.water);
    const now = flowOf(g.kind, g.wet, g.press, g.open);
    g.slush = flows ? slushOf(g.open, g.wet) : 0;
    g.crowns = flows ? now.crowns : 0;
    g.flow += ((flows ? now.flow : 0) - g.flow) * Math.min(1, dt * 2.5);
    if (g.flow < 0.05 && !flows) g.flow = 0;
    // Plus il fait froid, moins il s'en perd. En panne, l'eau ne fait plus de neige (ou moitié moins).
    const part = g.state !== 'fault' ? 1 : effect === 'half' ? 0.5 : 0;
    g.rate = g.flow * YIELD * part * (1 - 0.9 * g.slush) * Math.min(1, 0.8 + (s.start - g.wet) * 0.04);
    const made = g.rate * hours;
    g.snow += made;
    n.snow += made;
    // La neige humide fait une plaque dure : elle compte à moitié, la glace pas du tout.
    const fit = made * g.hit * { good: 1, damp: 0.5, ice: 0 }[quality(g.slush)];
    n.useful += fit;
    if (fit) n.fell[g.over] = (n.fell[g.over] ?? 0) + fit;
    flow += g.flow;
    if (g.kind === 'tr8' && (g.state === 'run' || g.state === 'start')) fans += SPEC.tr8.power;
  }
  n.flow = flow;
  n.water += flow * hours;
  const load = (cap: number, use: number) => (cap > 0 ? 0.45 + 0.55 * Math.min(1, use / cap) : 0);
  n.power = sum(n.pumps, PLANT.kw.pump) * load(n.cap, want) + sum(n.comps, PLANT.kw.comp) * load(n.airCap, air) + sum(n.boosts, PLANT.kw.boost) * load(n.cap2, want2) + fans;
}

/** Choisit les canons à allumer au début : des pistes entières, tant que l'eau suffit par ce froid. */
export function firstGuns(n: Net, seed: number, weather: Weather, share = 0.8): void {
  const cap = n.pumps.filter((m) => m.on).length * PLANT.pump * share;
  const cap2 = n.boosts.filter((m) => m.on).length * PLANT.boost * share;
  const pistes = [...new Set(n.guns.map((g) => g.piste))].map((name, i) => ({ name, key: Math.sin((i + 1) * 12.9898 + seed * 78.233) }));
  pistes.sort((a, b) => a.key - b.key);
  let [used, used2] = [0, 0];
  // Les ventilateurs d'abord : ils ont leur propre compresseur. Puis les perches, piste par piste.
  for (const list of [...n.guns.filter((g) => g.kind === 'tr8').map((g) => [g]), ...pistes.map(({ name }) => n.guns.filter((g) => g.piste === name && g.kind === 'rubis'))]) {
    const need = (zone: number) => list.reduce((a, g) => a + (g.zone === zone || !zone ? Math.max(5, flowOf(g.kind, wetBulb(tempAt(weather, g.alt), weather.rh), 40).flow) : 0), 0);
    if (used + need(0) > cap || used2 + need(2) > cap2) continue;
    used += need(0);
    used2 += need(2);
    for (const g of list) g.on = true;
  }
}

// ---------- Les pistes à enneiger ----------

/** Une commande du jour : tant de neige sur cette piste (m³). */
export interface Goal {
  piste: string;
  target: number;
}

/**
 * Les pistes à enneiger aujourd'hui : trois au plus, qui ont assez de canons, et de préférence pas
 * celles qui ont soufflé toute la nuit. `ask` : la part demandée de ce que leurs canons pourraient
 * faire de mieux dans la journée.
 */
export function dayGoals(n: Net, seed: number, ask = 0.34): Goal[] {
  const water = n.pumps.length * PLANT.pump;
  const lists = new Map<string, Gun[]>();
  for (const g of n.guns) if (g.piste && !NOWHERE.includes(g.piste)) lists.set(g.piste, [...(lists.get(g.piste) ?? []), g]);
  const all = [...lists].map(([piste, guns], i) => {
    const lit = guns.filter((g) => g.on).length / guns.length;
    return { piste, guns, key: (guns.length >= 5 ? 1 : 0) + Math.min(1, guns.length / 25) * 0.5 - lit + Math.abs(Math.sin((i + 1) * 45.16 + seed * 12.9)) };
  });
  all.sort((a, b) => b.key - a.key);
  const hours = DAY.minutes / 60;
  let left = water * 0.8;
  const out: Goal[] = [];
  for (const { piste, guns } of all) {
    const flow = guns.reduce((a, g) => a + flowOf(g.kind, -6.5, 40).flow, 0);
    if (flow > left && out.length) continue;
    left -= flow;
    out.push({ piste, target: Math.max(50, Math.round((Math.min(flow, water * 0.8) * YIELD * hours * ask) / 50) * 50) });
    if (out.length === 3) break;
  }
  return out;
}
/** Ce qui n'est pas une piste qu'on peut demander. */
const NOWHERE = ['Hors piste', 'Sans nom'];

/** Où en est chaque piste demandée (0 à 1). */
export const progress = (n: Net, g: Goal): number => Math.min(1, (n.fell[g.piste] ?? 0) / g.target);

/** L'heure qu'il est (« 08:40 ») après `min` minutes de travail. */
export function clockText(min: number): string {
  const t = Math.floor(DAY.from + min) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}
