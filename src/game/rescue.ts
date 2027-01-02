/**
 * Les secours sur piste, en calcul pur : ce que dit la radio, ce qu'on trouve sur place, le matériel
 * et le moyen d'évacuation qui conviennent, et la note à l'arrivée au poste.
 *
 * C'est un jeu : les gestes y sont simplifiés, ce n'est pas une formation aux premiers secours.
 *
 * En Débutant, le bilan dit tout et conseille le matériel. En Pro, on regarde, puis on choisit seul.
 */
import type { Level } from './faults';
import { liftSpec } from './lifts';
import { buildingAt, cellIndex, FOREST, heightAt, PISTE, type World } from './world';

// ---------- Le matériel, et les moyens d'évacuation ----------

export const CARES = {
  attelle: { label: 'Attelle', glyph: 'bandage', sled: false },
  echarpe: { label: 'Écharpe', glyph: 'triangle', sled: false },
  pansement: { label: 'Pansement', glyph: 'droplet', sled: false },
  couverture: { label: 'Couverture de survie', glyph: 'flame', sled: false },
  collier: { label: 'Collier cervical', glyph: 'life-buoy', sled: false },
  matelas: { label: 'Matelas coquille', glyph: 'bed', sled: true },
  oxygene: { label: 'Oxygène', glyph: 'wind', sled: true },
} as const;
export type Care = keyof typeof CARES;
export const CARE_IDS = Object.keys(CARES) as Care[];

export const WAYS = {
  skis: { label: 'À skis, accompagné', what: 'à skis derrière vous', limit: 24 },
  barquette: { label: 'Barquette', what: 'dans la barquette', limit: 32 },
  traineau: { label: 'Traîneau', what: 'sur le traîneau', limit: 36 },
  helico: { label: 'Hélicoptère', what: 'par les airs', limit: 0 },
} as const;
export type Way = keyof typeof WAYS;
export const WAY_IDS = Object.keys(WAYS) as Way[];

// ---------- Le bilan ----------

export const LOOKS = {
  parle: { label: 'Lui parler', fine: 'Les réponses sont claires.' },
  souffle: { label: 'Sa respiration', fine: 'Respiration calme et régulière.' },
  mal: { label: 'La douleur', fine: 'Aucune autre douleur.' },
  bouge: { label: 'Mains et pieds', fine: 'Mains et pieds bougent et sentent.' },
  peau: { label: 'Sa peau', fine: 'Peau tiède, rien ne saigne.' },
} as const;
export type Look = keyof typeof LOOKS;
export const LOOK_IDS = Object.keys(LOOKS) as Look[];

export interface Injury {
  id: string;
  /** Ce que dit la radio, et le nom une fois le bilan fait. */
  call: string;
  name: string;
  /** Ce qu'on voit d'anormal. */
  signs: Partial<Record<Look, string>>;
  /** Ce qu'il faut, ce qui aide sans être indispensable. */
  needs: Care[];
  fine: Care[];
  /** Ce que vaut chaque évacuation (0 à 1), et pourquoi pas les autres. */
  ways: Record<Way, number>;
  why: Partial<Record<Way, string>>;
  /** 1 : rien ne presse ; 3 : chaque minute compte. */
  urgent: 1 | 2 | 3;
  /** Il est allongé ou assis. */
  lies: boolean;
}

const SAVED = 'L’hélicoptère est gardé pour les blessés graves.';
const injury = (id: string, call: string, name: string, signs: Injury['signs'], needs: Care[], fine: Care[], [skis, barquette, traineau, helico]: [number, number, number, number], why: Injury['why'], urgent: Injury['urgent'], lies = true): Injury => ({ id, call, name, signs, needs, fine, ways: { skis, barquette, traineau, helico }, why: { ...(helico < 0.5 ? { helico: SAVED } : {}), ...why }, urgent, lies });

export const INJURIES: Injury[] = [
  injury('genou', 'Un skieur est tombé, il ne peut plus appuyer sur sa jambe', 'Entorse du genou', { mal: 'Le genou est gonflé, l’appui est impossible.' }, ['attelle'], ['couverture'], [0, 1, 1, 0.3], { skis: 'Il ne peut pas skier avec ce genou.' }, 1),
  injury('poignet', 'Une snowboardeuse se tient le bras après une chute', 'Poignet cassé', { mal: 'Le poignet est déformé, très douloureux.' }, ['attelle', 'echarpe'], ['couverture'], [0.7, 1, 1, 0.2], { skis: 'À skis avec un poignet cassé : une autre chute serait grave.' }, 1, false),
  injury('epaule', 'Un skieur a percuté un jalon, son épaule est bloquée', 'Épaule déboîtée', { mal: 'L’épaule est bloquée, le bras collé au corps.', bouge: 'Les doigts bougent, mais le bras ne se lève plus.' }, ['echarpe'], ['couverture'], [0.4, 1, 1, 0.3], { skis: 'Chaque virage lui ferait mal à l’épaule.' }, 1, false),
  injury('tibia', 'Collision entre deux skieurs, l’un d’eux crie en se tenant la jambe', 'Jambe cassée', { mal: 'Le tibia est cassé au-dessus de la chaussure.', peau: 'Il est pâle et il frissonne.' }, ['attelle', 'couverture'], ['matelas', 'oxygene'], [0, 1, 0.8, 0.7], { skis: 'Il a la jambe cassée.', traineau: 'Le traîneau secoue un peu plus que la barquette.' }, 2),
  injury('femur', 'Grosse chute à pleine vitesse, le skieur ne bouge plus sa jambe', 'Fémur cassé', { parle: 'Il répond, mais de plus en plus faiblement.', mal: 'La cuisse est gonflée et déformée.', peau: 'Il est très pâle, sa peau est froide et moite.' }, ['attelle', 'matelas', 'couverture'], ['oxygene', 'collier'], [0, 0.7, 0.5, 1], { skis: 'Il a la cuisse cassée.', barquette: 'Une cuisse cassée saigne dedans : l’hélicoptère va plus vite.', traineau: 'Trop de secousses pour une cuisse cassée.' }, 3),
  injury('dos', 'Une skieuse est tombée sur le dos après une bosse, elle n’ose plus bouger', 'Douleur au dos', { mal: 'Le milieu du dos fait mal dès qu’on l’effleure.' }, ['collier', 'matelas'], ['couverture', 'oxygene'], [0, 1, 0.6, 0.9], { skis: 'On ne relève pas quelqu’un qui a mal au dos.', traineau: 'Pour un dos, la barquette est plus douce.' }, 2),
  injury('colonne', 'Un snowboardeur est retombé sur la nuque, il dit ne plus sentir ses jambes', 'Atteinte de la colonne', { mal: 'La nuque et le haut du dos font mal.', bouge: 'Il ne sent plus ses pieds et ne peut pas les bouger.' }, ['collier', 'matelas', 'couverture'], ['oxygene'], [0, 0.6, 0.2, 1], { skis: 'Il ne faut surtout pas le relever.', barquette: 'L’hélicoptère lui évite toute la descente.', traineau: 'La moindre secousse peut aggraver une atteinte de la colonne.' }, 3),
  injury('tete', 'Un skieur sans casque a heurté un arbre, il a perdu connaissance un moment', 'Choc à la tête', { parle: 'Il pose trois fois la même question, il ne sait plus où il est.', mal: 'Une grosse bosse sur le côté de la tête.' }, ['collier', 'matelas'], ['couverture', 'oxygene'], [0, 0.7, 0.5, 1], { skis: 'Il peut perdre connaissance à tout moment.', barquette: 'Il peut s’endormir en route : l’hélicoptère va plus vite.', traineau: 'Trop de secousses après un choc à la tête.' }, 3),
  injury('coeur', 'Un homme s’est assis au bord de la piste, il a du mal à respirer', 'Malaise cardiaque', { souffle: 'Il respire vite et avec peine.', mal: 'Une douleur serre la poitrine et descend dans le bras.', peau: 'Il est gris et il transpire.' }, ['oxygene', 'couverture'], ['matelas'], [0, 0.6, 0.8, 1], { skis: 'Il ne doit faire aucun effort.', barquette: 'Le traîneau est plus rapide, l’hélicoptère encore plus.', traineau: 'L’hélicoptère amène un médecin.' }, 3, false),
  injury('carre', 'Un coup de carre à la jambe, ça saigne', 'Plaie à la jambe', { mal: 'Une plaie nette au mollet.', peau: 'Le pantalon est ouvert et taché de sang.' }, ['pansement'], ['couverture', 'attelle'], [0.4, 1, 1, 0.3], { skis: 'La plaie va se rouvrir à chaque virage.' }, 2),
  injury('froid', 'Une personne est assise dans la neige depuis longtemps, elle tremble', 'Coup de froid', { parle: 'Elle parle lentement et cherche ses mots.', peau: 'Les doigts sont blancs et durs, elle tremble.' }, ['couverture'], ['oxygene', 'matelas'], [0.4, 0.9, 1, 0.4], { skis: 'Elle tremble trop pour tenir sur ses skis.', helico: 'Le poste est assez près pour la réchauffer.' }, 2, false),
  injury('enfant', 'Un enfant a perdu ses parents, il est arrêté au milieu de la piste', 'Enfant perdu et fatigué', { parle: 'Il pleure, puis se calme quand on lui parle.', peau: 'Il a froid aux mains.' }, ['couverture'], [], [1, 0.8, 1, 0], { helico: 'Un hélicoptère pour un enfant fatigué ? Gardez-le pour un blessé.' }, 1, false),
];

// ---------- Un secours ----------

export type Stage = 'call' | 'care' | 'move' | 'done';

export interface Rescue {
  injury: Injury;
  x: number;
  y: number;
  /** La piste où il est. */
  piste: string;
  stage: Stage;
  /** Temps écoulé depuis l'appel, et temps mis pour arriver (s). */
  t: number;
  reached?: number;
  /** Le temps qu'un bon pisteur met à arriver. */
  par: number;
  signed: boolean;
  seen: Look[];
  cares: Care[];
  way?: Way;
  /** Les moyens qu'on avait : sans place ou par grand vent, l'hélicoptère ne compte pas. */
  can?: readonly Way[];
  /** Ce que la victime a ressenti de la descente (1 : rien du tout). */
  comfort: number;
}

export const startRescue = (injury: Injury, at: { x: number; y: number; piste: string }, par: number): Rescue => ({ injury, ...at, stage: 'call', t: 0, par, signed: false, seen: [], cares: [], comfort: 1 });

/** Le bilan est-il complet : tout ce qui montre la blessure a été regardé ? */
export const assessed = (r: Rescue): boolean => (Object.keys(r.injury.signs) as Look[]).every((k) => r.seen.includes(k));
/** Ce qui manque encore, et ce qui ne sert à rien. */
export const missing = (r: Rescue): Care[] => r.injury.needs.filter((c) => !r.cares.includes(c));
export const useless = (r: Rescue): Care[] => r.cares.filter((c) => !r.injury.needs.includes(c) && !r.injury.fine.includes(c));
/** Le meilleur moyen parmi ceux qu'on a. */
export const bestWay = (i: Injury, among: readonly Way[] = WAY_IDS): Way => among.reduce((a, b) => (i.ways[b] > i.ways[a] ? b : a));

export interface Line {
  label: string;
  got: number;
  of: number;
  /** Ce qu'il fallait faire, si ce n'est pas parfait. */
  note?: string;
}
export interface RescueNote {
  lines: Line[];
  total: number;
  stars: 0 | 1 | 2 | 3;
}

/** La note, à l'arrivée au poste : sur 100. */
export function judge(r: Rescue): RescueNote {
  const { injury: i } = r;
  const late = Math.max(0, (r.reached ?? r.t) / r.par - 1);
  const gone = missing(r);
  const extra = useless(r);
  const way = r.way ?? 'skis';
  // Le meilleur moyen qu'on avait vaut tous les points.
  const fit = i.ways[way] >= i.ways[bestWay(i, r.can)] ? 1 : i.ways[way];
  const list = (c: Care[]) => c.map((k) => CARES[k].label.toLowerCase()).join(', ');
  const quick = Math.round(25 * Math.max(0, 1 - late / (4 - i.urgent)));
  const lines: Line[] = [
    { label: 'Arrivée', got: quick, of: 25, note: quick < 20 ? 'Un peu long à arriver.' : undefined },
    { label: 'Balisage', got: r.signed ? 10 : 0, of: 10, note: r.signed ? undefined : 'Plantez deux skis en croix au-dessus de la victime.' },
    { label: 'Bilan', got: assessed(r) ? 10 : r.seen.length ? 5 : 0, of: 10, note: assessed(r) ? undefined : 'Regardez tout avant d’agir.' },
    { label: 'Matériel', got: Math.max(0, Math.round(25 * (1 - gone.length / i.needs.length)) - extra.length * 5), of: 25, note: gone.length ? `Il manquait : ${list(gone)}.` : extra.length ? `Inutile ici : ${list(extra)}.` : undefined },
    { label: 'Évacuation', got: Math.round(15 * fit), of: 15, note: fit < 0.95 ? i.why[way] : undefined },
    { label: 'Descente en douceur', got: Math.round(15 * r.comfort), of: 15, note: r.comfort < 0.75 ? 'La victime a été secouée.' : undefined },
  ];
  const total = lines.reduce((a, l) => a + l.got, 0);
  return { lines, total, stars: total >= 85 ? 3 : total >= 65 ? 2 : total >= 40 ? 1 : 0 };
}

// ---------- La descente ----------

/** Ce que ressent la victime pendant une image : vitesse (m/s), à-coups, virage serré (m/s²), en l'air, chute. */
export interface Motion {
  speed: number;
  /** Changement de vitesse (m/s²) : un freinage est négatif. */
  push: number;
  /** Accélération de côté (m/s²). */
  side: number;
  air: boolean;
  fallen: boolean;
}

/** Fait passer `dt` secondes à la victime. Renvoie ce qui l'a secouée, si c'est le cas. */
export function jolt(r: Rescue, m: Motion, dt: number): string {
  const way = r.way ?? 'barquette';
  const over = m.speed * 3.6 - WAYS[way].limit;
  // Un blessé grave souffre davantage des secousses.
  const frail = 0.7 + r.injury.urgent * 0.3;
  let [worst, why] = [0, ''];
  const hurt = (per: number, text: string) => {
    if (per <= 0) return;
    r.comfort = Math.max(0, r.comfort - per * frail * dt);
    if (per > worst) [worst, why] = [per, text];
  };
  hurt(over > 0 ? Math.min(0.12, 0.012 + over * 0.004) : 0, 'Trop vite !');
  hurt(m.push < -4.5 ? Math.min(0.3, (-m.push - 4.5) * 0.06) : 0, 'Freinez plus doucement.');
  hurt(Math.abs(m.side) > 6 ? Math.min(0.25, (Math.abs(m.side) - 6) * 0.05) : 0, 'Virages plus larges.');
  hurt(m.air ? 0.22 : 0, 'Évitez les bosses.');
  hurt(m.fallen ? 0.3 : 0, 'La victime est secouée !');
  return why;
}

// ---------- Les postes de secours ----------

export interface Post {
  x: number;
  y: number;
  name: string;
  /** Là où l'on remet la victime au médecin : près des bâtiments de la station. */
  care: boolean;
  /** Barquettes accrochées au poste. */
  sleds: number;
}

/** Barquettes par poste au début de la journée. */
export const SLEDS = 2;

/**
 * Les postes de secours : ceux du plan (Éditeur, « Secours »). S'il n'y en a pas, un en haut des
 * plus grandes remontées. Et toujours un endroit où remettre les victimes, au pied de la station.
 */
export function firstAid(w: World): Post[] {
  const posts: Post[] = [];
  const far = (x: number, y: number, d: number) => posts.every((p) => Math.hypot(p.x - x, p.y - y) > d);
  const add = (x: number, y: number, name: string, care = false) => {
    posts.push({ x, y, name, care, sleds: SLEDS });
  };
  for (const s of w.signs) if (s.kind === 'first_aid' && far(s.x, s.y, 40)) add(s.x, s.y, s.label && !/^secours$/i.test(s.label) ? s.label : 'Poste de secours');
  if (!posts.length) {
    const tops = w.lifts
      .filter((l) => ['chair', 'cabin'].includes(liftSpec(l.kind, l.seats, l.name).type))
      .map((l) => {
        const [a, b] = [l.pts[0], l.pts[l.pts.length - 1]];
        const up = heightAt(w, ...a) > heightAt(w, ...b) ? a : b;
        const low = up === a ? b : a;
        return { l, up, low, rise: heightAt(w, ...up) - heightAt(w, ...low) };
      })
      .sort((a, b) => b.rise - a.rise);
    for (const { l, up, low } of tops) {
      if (posts.length >= 4) break;
      if (!far(up[0], up[1], 450)) continue;
      const d = Math.hypot(up[0] - low[0], up[1] - low[1]) || 1;
      const [x, y] = clearSpot(w, up[0] + ((up[0] - low[0]) / d) * 26, up[1] + ((up[1] - low[1]) / d) * 26);
      add(x, y, l.name ? `Poste ${l.name}` : 'Poste de secours');
    }
  }
  const station = heart(w);
  if (station) {
    // Un poste du plan tout près des bâtiments fait l'affaire.
    for (const p of posts) p.care = Math.hypot(p.x - station[0], p.y - station[1]) < 180;
    if (!posts.some((p) => p.care)) add(...clearSpot(w, ...station), 'Cabinet médical', true);
  } else if (posts.length) posts.reduce((a, b) => (heightAt(w, b.x, b.y) < heightAt(w, a.x, a.y) ? b : a)).care = true;
  return posts;
}

const houses = (w: World, x: number, y: number, d: number): number => w.buildings.filter((b) => Math.hypot(b.ring[0][0] - x, b.ring[0][1] - y) < d).length;

/** Le cœur de la station : là où il y a le plus de bâtiments, au bord des pistes. */
function heart(w: World): [number, number] | undefined {
  let best: [number, number] | undefined;
  let most = 0;
  for (const b of w.buildings) {
    const [x, y] = b.ring[0];
    let near = Infinity;
    for (const l of w.lifts) for (const p of [l.pts[0], l.pts[l.pts.length - 1]]) near = Math.min(near, Math.hypot(p[0] - x, p[1] - y));
    const score = Math.min(12, houses(w, x, y, 150)) - near / 60;
    if (!best || score > most) [best, most] = [[x, y], score];
  }
  return best;
}

/** L'endroit libre le plus proche : hors des bâtiments et des arbres, et plutôt plat. */
export function clearSpot(w: World, x: number, y: number, reach = 80): [number, number] {
  let best: [number, number] = [x, y];
  let least = Infinity;
  for (let r = 0; r <= reach; r += 5)
    for (let k = 0; k < Math.max(1, Math.round(r / 2)); k++) {
      const a = (k / Math.max(1, Math.round(r / 2))) * 2 * Math.PI;
      const [px, py] = [x + Math.sin(a) * r, y + Math.cos(a) * r];
      const i = cellIndex(w, px, py);
      if (i < 0 || w.surf[i] === FOREST) continue;
      if ([[0, 0], [6, 0], [-6, 0], [0, 6], [0, -6]].some(([dx, dy]) => buildingAt(w, px + dx, py + dy))) continue;
      const cost = r + steepAt(w, px, py) * 90;
      if (cost < least) [best, least] = [[px, py], cost];
    }
  return best;
}

/** La vraie pente (sans unité) autour d'un point, sur une dizaine de mètres. */
export function steepAt(w: World, x: number, y: number, e = 6): number {
  return Math.hypot(heightAt(w, x + e, y) - heightAt(w, x - e, y), heightAt(w, x, y + e) - heightAt(w, x, y - e)) / (2 * e) / w.relief;
}

/** Une place où l'hélicoptère peut se poser, à moins de 90 m : assez plate, dégagée, loin des câbles. */
export function landingPad(w: World, x: number, y: number): [number, number] | undefined {
  const cable = (px: number, py: number) =>
    w.lifts.some((l) =>
      l.pts.some((b, i) => {
        if (!i) return false;
        const a = l.pts[i - 1];
        const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
        const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / (dx * dx + dy * dy || 1)));
        return Math.hypot(px - a[0] - dx * t, py - a[1] - dy * t) < 24;
      }),
    );
  for (let r = 14; r <= 90; r += 6)
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * 2 * Math.PI;
      const [px, py] = [x + Math.sin(a) * r, y + Math.cos(a) * r];
      if (steepAt(w, px, py, 7) > 0.3 || cable(px, py)) continue;
      const clear = [0, 1, 2, 3, 4, 5, 6, 7].every((q) => {
        const [cx, cy] = [px + Math.sin((q * Math.PI) / 4) * 9, py + Math.cos((q * Math.PI) / 4) * 9];
        const i = cellIndex(w, cx, cy);
        return i >= 0 && w.surf[i] !== FOREST && !buildingAt(w, cx, cy);
      });
      if (clear) return [px, py];
    }
  return undefined;
}

// ---------- L'appel ----------

/** Une personne à secourir, sur une piste, à bonne distance de `from`. `ok` : le crible de l'onglet Jeu (largeur, gares…). */
export function casualty(w: World, from: { x: number; y: number }, rnd: () => number, ok: (x: number, y: number) => boolean = () => true): { x: number; y: number; piste: string } | undefined {
  let best: { x: number; y: number; piste: string } | undefined;
  let least = Infinity;
  const [width, height] = [w.cols * w.cell, w.rows * w.cell];
  for (let k = 0, found = 0; k < 6000 && found < 24; k++) {
    const [x, y] = [w.west + rnd() * width, w.north - rnd() * height];
    const i = cellIndex(w, x, y);
    if (i < 0 || w.surf[i] !== PISTE || !w.piste[i]) continue;
    const p = w.pistes[w.piste[i] - 1];
    if (p.kind.startsWith('fun:')) continue;
    const d = Math.hypot(x - from.x, y - from.y);
    const steep = steepAt(w, x, y);
    if (d < 160 || steep < 0.06 || steep > 0.5 || !ok(x, y)) continue;
    found++;
    // À quelques centaines de mètres, et plutôt plus bas que le poste.
    const up = (heightAt(w, x, y) - heightAt(w, from.x, from.y)) / w.relief;
    const cost = Math.abs(d - 550) + Math.max(0, up) * 4 + rnd() * 500;
    if (cost < least) [best, least] = [{ x, y, piste: p.name }, cost];
  }
  return best;
}

/** Le temps (s) qu'un bon pisteur met à arriver : plus long s'il faut monter. */
export function parTime(w: World, from: { x: number; y: number }, to: { x: number; y: number }): number {
  const up = Math.max(0, (heightAt(w, to.x, to.y) - heightAt(w, from.x, from.y)) / w.relief);
  return 30 + Math.hypot(to.x - from.x, to.y - from.y) / 7 + up * 0.35;
}

/** Le temps (s) que met un collègue à apporter la barquette ou le traîneau, et l'hélicoptère à arriver. */
export const mateTime = (d: number): number => Math.min(45, 10 + d / 22);
export const HELI_TIME = 26;
/** Au-delà de ce vent (m/s), l'hélicoptère ne vole pas. */
export const HELI_WIND = 14;

/** Le choix de la blessure : jamais deux fois la même de suite, et les plus graves plus rares. */
export function nextInjury(done: readonly string[], rnd: () => number, level: Level): Injury {
  const last = done.slice(-5);
  const list = INJURIES.filter((i) => !last.includes(i.id));
  const weight = (i: Injury) => (i.urgent === 3 ? (level === 'pro' ? 1 : 0.55) : 1);
  let u = rnd() * list.reduce((a, i) => a + weight(i), 0);
  return list.find((i) => (u -= weight(i)) < 0) ?? list[0];
}
