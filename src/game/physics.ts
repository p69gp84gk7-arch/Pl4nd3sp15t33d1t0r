/**
 * La glisse du skieur, en calcul pur (sans affichage) : la pente fait avancer, la neige freine
 * (peu sur une piste damée, plus dans la poudreuse, beaucoup dans la forêt), l'air freine aussi,
 * de plus en plus fort avec la vitesse. Les skis pivotent sous les pieds et leurs carres tiennent
 * la neige : la trace les suit autant que les carres le permettent (virage coupé, sans perte de
 * vitesse), le reste dérape et freine. On peut sauter (l'impulsion des jambes s'ajoute à l'élan
 * qu'on a déjà, le corps suit ensuite une vraie trajectoire de saut), tourner et faire des saltos
 * en l'air ; la réception est jugée : le sens des skis, mais aussi la dureté du choc.
 *
 * Positions en mètres : x vers l'est, y vers le nord, z l'altitude.
 */

import type { Rail } from './park';

export const G = 9.81;

/** Ce qu'il y a sous les skis. */
export type Surface = 'piste' | 'snow' | 'forest';

/** Réglages d'une glisse (skis, snowboard…). */
export interface Gear {
  /** Frottement de la neige (sans unité) selon le terrain. */
  mu: Record<Surface, number>;
  /** Freinage de l'air et de la neige qui croît avec la vitesse (par mètre). */
  drag: Record<Surface, number>;
  /** Vitesse de virage (radians par seconde) à faible allure. */
  turn: number;
  /** Frottement en plus quand on freine (chasse-neige, dérapage). */
  brake: number;
  /**
   * Tenue des carres (m/s²) : la force de côté que les skis peuvent tenir sans déraper. Elle sert
   * à tenir la traversée (sans glisser vers le bas) et à courber la trace dans un virage coupé.
   */
  edge: Record<Surface, number>;
  /** Frottement des skis qui glissent en travers (dérapage), sans unité. */
  skid: number;
  /** Impulsion d'un saut (m/s vers le haut), saut bien armé. */
  pop: number;
}

export const SKI: Gear = {
  mu: { piste: 0.045, snow: 0.08, forest: 0.13 },
  drag: { piste: 0.0042, snow: 0.009, forest: 0.03 },
  turn: 2.5,
  brake: 0.42,
  edge: { piste: 11, snow: 7, forest: 6 },
  skid: 0.6,
  pop: 5,
};

/** Le snowboard : un peu moins rapide sur piste, meilleur dans la poudreuse, virages plus larges. */
export const SNOWBOARD: Gear = {
  mu: { piste: 0.05, snow: 0.064, forest: 0.14 },
  drag: { piste: 0.0047, snow: 0.0072, forest: 0.03 },
  turn: 2.1,
  brake: 0.38,
  edge: { piste: 9.5, snow: 7.5, forest: 6 },
  skid: 0.55,
  pop: 5.2,
};

/** Ce que le joueur demande. */
export interface Input {
  /** -1 = à gauche, 1 = à droite. */
  steer: number;
  brake: boolean;
  /** Accélérer : pas de patineur (ou pousser du pied, en snowboard) à faible allure, se mettre en boule une fois lancé. */
  push: boolean;
  /** Saut : on se ramasse tant que c'est tenu, on saute en relâchant. */
  jump?: boolean;
  /** En l'air : la figure tenue (attraper ses skis ou sa planche, écart…). */
  grab?: Grab;
}

/** Montée (m/s²) trop raide pour repartir en poussant depuis l'arrêt. */
const CLIMB = 0.9;

/** Sur une bosse (saut non voulu), les commandes ne font tourner qu'après ce temps en l'air (s). */
const HOP = 0.35;

/** Commandes tenues depuis le décollage (sens du virage, accélérer, freiner). */
export interface Held {
  /** Temps en l'air (s) avant lequel aucune figure ne part. */
  calm: number;
  steer: number;
  push: boolean;
  brake: boolean;
}

/**
 * Les figures que l'on tient en l'air : attraper ses skis ou sa planche (« grabs »), ou les poser
 * autrement (écart, daffy…). Les cinq premières existent sur les deux, sous des noms différents.
 */
export type Grab =
  | 'safety' | 'mute' | 'japan' | 'tail' | 'nose'
  | 'truck' | 'eagle' | 'daffy' | 'scratch'
  | 'stale' | 'melon' | 'japanair' | 'shifty';
/** À skis, dans l'ordre des touches 1 à 9. */
export const SKI_GRABS: Grab[] = ['safety', 'mute', 'japan', 'tail', 'nose', 'truck', 'eagle', 'daffy', 'scratch'];
/** En snowboard, dans l'ordre des touches 1 à 9. */
export const BOARD_GRABS: Grab[] = ['safety', 'mute', 'japan', 'tail', 'nose', 'stale', 'melon', 'japanair', 'shifty'];
export const GRABS: Grab[] = [...new Set([...SKI_GRABS, ...BOARD_GRABS])];
/** Bras et jambes ouverts : comme un patineur qui ouvre les bras, on tourne moins vite. */
const OPEN = new Set<Grab>(['eagle', 'daffy', 'shifty']);
/** Rotation d'un corps ramassé sur ses skis, ou grand ouvert, par rapport à un corps normal. */
const COMPACT = 1.14;
const SPREAD = 0.72;
/** Un grab compte s'il est tenu au moins ce temps (s). */
export const GRAB_MIN = 0.25;

/** Une figure, jugée à la réception. */
export interface Landing {
  /** Rotation à plat, en degrés (signée, arrondie au demi-tour : 180, 360…). */
  spin: number;
  /** Saltos (signés : positif = avant, négatif = arrière). */
  flips: number;
  /** Temps en l'air (s). */
  air: number;
  /** Bien reçu (skis dans le sens de la marche, sur les pieds). */
  clean: boolean;
  /** Reçu à l'envers (en arrière). */
  switch: boolean;
  /** Parti en marche arrière (« switch »). */
  from?: boolean;
  /** Le grab tenu le plus longtemps, et combien de temps (s). */
  grab?: Grab;
  grabTime?: number;
  /** Force du choc : vitesse (m/s) à laquelle on arrive sur la neige, perpendiculairement à elle. */
  impact?: number;
  /** Rattrapée de justesse (un peu de travers, ou très dure) : on vacille. */
  rough?: boolean;
}

export interface Skier {
  x: number;
  y: number;
  z: number;
  /** Direction des skis en radians : 0 = nord, π/2 = est. */
  heading: number;
  /** Vitesse dans le sens des skis (m/s). */
  speed: number;
  /** Vitesse de côté (dérapage, m/s ; positive vers la droite). */
  side: number;
  /** Vitesse de pivotement des skis (rad/s) : un virage se lance et s'arrête en douceur. */
  yaw: number;
  /** Vitesse verticale (m/s), pour les sauts. */
  vz: number;
  /** En l'air (après une bosse ou un saut). */
  air: boolean;
  /** Rotation à plat et salto en cours, en l'air (radians). */
  spin: number;
  flip: number;
  /** Vitesses de rotation en l'air (radians par seconde) : on lance la figure, elle s'arrête en douceur. */
  spinV: number;
  flipV: number;
  /** Glisse en marche arrière (« switch »). */
  fakie: boolean;
  /** Grab tenu en ce moment, et temps de chaque grab pendant ce saut (s). */
  grab?: Grab;
  grabs: Partial<Record<Grab, number>>;
  /** Temps passé en l'air (s). */
  airTime: number;
  /** Saut armé (0 à 1). */
  charge: number;
  /** Au sol après une chute : secondes avant de se relever. */
  fallen: number;
  /** Déséquilibre après une réception limite (s) : les bras battent, on se rétablit. */
  wobble?: number;
  /**
   * Commandes déjà tenues au moment du décollage : elles ne lancent ni vrille ni salto tant qu'on
   * ne les a pas relâchées. Une bosse prise en virage ou en boule ne fait donc plus tomber.
   */
  held?: Held;
  /**
   * Pas de patineur : avancée dans le cycle (0 à 1 : poussée de la jambe droite, puis de la
   * gauche). La vitesse et les gestes suivent le même rythme.
   */
  stride: number;
  /** Force du virage (accélération de côté, en g ; positive vers la droite) : pour l'inclinaison. */
  turnG: number;
  /** La réception qui vient d'avoir lieu (à lire puis effacer). */
  landing?: Landing;
  /** Glisse en cours sur un box : distance faite, dont en travers (m). */
  onBox?: Slide;
  /** Le box que l'on vient de quitter (à lire puis effacer). */
  slid?: Slide;
}

/** Une glisse sur un box : distance (m), et part faite skis ou planche en travers. */
export interface Slide {
  length: number;
  across: number;
}

/** Le terrain tel que le voit la glisse. */
export interface Ground {
  /** Altitude de la neige. `z` : hauteur d'où l'on vient (le dessus d'un box n'existe que pour qui arrive à sa hauteur). */
  height(x: number, y: number, z?: number): number;
  surface(x: number, y: number): Surface;
  /** Le point est-il dans la zone jouable ? */
  inside(x: number, y: number): boolean;
  /** Dans un snowpark : distance (m) à laquelle mesurer la pente (2 m sans précision). */
  probe?(x: number, y: number): number;
  /** Près de la lèvre d'un kick : décoller là est voulu. */
  lip?(x: number, y: number): boolean;
  /** Freinage en plus, qui croît avec la vitesse (par mètre). */
  slow?(x: number, y: number): number;
  /** Le box sur lequel on glisse, ou dont on aborde la rampe. */
  rail?(x: number, y: number, z: number): Rail | undefined;
}

/** Hauteur (m) au-dessus de la neige, un tiers de seconde plus loin, à partir de laquelle on décolle. */
const TAKEOFF = 0.35;
const MAX_SPEED = 45;
/** Pivotement des skis, en part de ce que les carres peuvent courber (au-delà de 1 : un peu de dérapage). */
const CARVE = 1.25;
/** Vitesses de rotation en l'air (radians par seconde). */
export const SPIN_RATE = 7;
export const FLIP_RATE = 6;
/** Part de la rotation déjà lancée par les épaules au moment où l'on quitte la neige (saut tourné). */
const WINDUP = 0.45;
/** Sur la rampe d'un kick, qui lance déjà vers le haut, les jambes ajoutent moins (part de l'impulsion). */
const LIP_POP = 0.5;
/** Un box : frottement du plastique, et vivacité avec laquelle on s'y met en travers ou droit. */
const BOX_MU = 0.05;
const BOX_TURN = 10;
/**
 * En sautant dans la pente, on garde l'élan vers le bas : le saut suit la pente au lieu de
 * s'envoler à l'horizontale. (Tout garder serait exact ; on en rend un peu, pour avoir le temps
 * d'une figure sans tremplin.)
 */
const KEEP_FALL = 0.72;
/** Réception : choc (m/s) que les jambes encaissent sans rien perdre, choc limite, et choc qui fait tomber. */
const SOFT = 4.5;
const HARD = 10;
export const CRASH = 14;
/** Durée du déséquilibre après une réception limite (s). */
export const WOBBLE_TIME = 0.8;
/** Vivacité avec laquelle les skis prennent leur vitesse de pivotement, et le corps sa rotation en l'air (par seconde). */
const YAW_EASE = 9;
const SPIN_EASE = 7;
/** Commandes lâchées, il s'ouvre et s'aligne plus vivement. */
const SETTLE_EASE = 12;
/** Durée d'une chute (s). */
export const FALL_TIME = 1.4;
/** Au-dessus de cette vitesse (m/s), pousser ne sert plus : on se met en boule. */
export const SKATE_MAX = 7;
/** Durée d'un cycle du pas de patineur, une poussée de chaque jambe (s), à l'arrêt puis à pleine vitesse. */
const STRIDE = [1.15, 1.45];
/** Où en est la jambe `side` (0 gauche, 1 droite) dans son propre cycle : elle pousse au début, revient à la fin. */
export const legPhase = (stride: number, side: number): number => (stride + (side ? 0 : 0.5)) % 1;
/** Part du cycle où le ski est sur la neige. */
export const LEG_DOWN = 0.6;

export function startSkier(x: number, y: number, heading: number, ground: Ground): Skier {
  return { x, y, z: ground.height(x, y), heading, speed: 0, side: 0, yaw: 0, vz: 0, air: false, spin: 0, flip: 0, spinV: 0, flipV: 0, fakie: false, grabs: {}, airTime: 0, charge: 0, fallen: 0, turnG: 0, stride: 0 };
}

/** Direction de la plus grande pente (en descente), en radians (0 = nord). */
export function downhill(ground: Ground, x: number, y: number, d = 4): number {
  const gx = (ground.height(x + d, y) - ground.height(x - d, y)) / (2 * d);
  const gy = (ground.height(x, y + d) - ground.height(x, y - d)) / (2 * d);
  if (Math.abs(gx) + Math.abs(gy) < 1e-6) return 0;
  return Math.atan2(-gx, -gy);
}

/**
 * Avance d'un pas de temps `dt` (secondes). Les grands pas sont découpés pour rester stables.
 * Une réception pendant le pas est gardée dans `landing`.
 */
export function step(s: Skier, input: Input, dt: number, ground: Ground, gear: Gear = SKI): Skier {
  // Deux images au même instant (juste après une pause) : rien n'a bougé.
  if (!(dt > 0)) return s;
  let out = s;
  let { landing, slid } = s;
  const n = Math.max(1, Math.ceil(dt / (1 / 120)));
  for (let i = 0; i < n; i++) {
    out = substep(out, input, dt / n, ground, gear);
    if (out.landing) landing = out.landing;
    if (out.slid) slid = out.slid;
  }
  return landing || slid ? { ...out, landing, slid } : out;
}

/**
 * Décolle-t-on ? Oui si, en suivant la trajectoire d'un saut pendant un tiers de seconde,
 * on resterait au-dessus de la neige, et nettement à la fin (une vraie bosse, pas un
 * simple pli du relief).
 */
function takesOff(ground: Ground, x: number, y: number, vx: number, vy: number, z: number, vz: number): boolean {
  let gap = 0;
  for (const t of [0.1, 0.2, 0.33]) {
    const fx = x + vx * t;
    const fy = y + vy * t;
    if (!ground.inside(fx, fy)) return false;
    gap = z + vz * t - 0.5 * G * t * t - ground.height(fx, fy);
    if (gap < 0.02) return false;
  }
  return gap > TAKEOFF;
}

/** Angle ramené entre −π et π. */
export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Juge une réception : skis à moins de 50° du sens de la marche (ou de l'envers), salto bouclé à 60° près. */
export function judge(spin: number, flip: number, air: number): Landing {
  const off = Math.abs(wrap(spin));
  const forward = off < (50 * Math.PI) / 180;
  const backward = Math.PI - off < (50 * Math.PI) / 180;
  const flipOk = Math.abs(wrap(flip)) < (60 * Math.PI) / 180;
  const clean = (forward || backward) && flipOk;
  // De travers ou penché de plus de la moitié de ce qui est permis : rattrapé de justesse.
  const rough = clean && (Math.min(off, Math.PI - off) > (27 * Math.PI) / 180 || Math.abs(wrap(flip)) > (33 * Math.PI) / 180);
  return {
    spin: Math.round(spin / Math.PI) * 180,
    flips: Math.round(flip / (2 * Math.PI)),
    air,
    clean,
    switch: backward && !forward,
    ...(rough ? { rough } : {}),
  };
}

/**
 * Commandes lâchées en l'air : la vitesse de rotation qui amène en douceur au demi-tour où l'élan
 * finirait à peu près tout seul. Le skieur ralentit sa vrille et s'aligne, au lieu de s'arrêter net.
 */
function settle(a: number, v: number): number {
  const goal = Math.round((a + v / SETTLE_EASE) / Math.PI) * Math.PI;
  return Math.max(-SPIN_RATE, Math.min(SPIN_RATE, (goal - a) * 7));
}

/**
 * Un salto lancé ne s'arrête pas la tête en bas : passé un tiers de tour, l'élan l'emmène jusqu'au
 * bout, commandes lâchées (il faut seulement assez d'air) ; avant, le corps se redresse.
 */
function closeFlip(a: number, v: number): number {
  const turns = Math.abs(a + v / SETTLE_EASE) / (2 * Math.PI);
  const goal = Math.floor(turns + 0.68) * 2 * Math.PI * Math.sign(a + v / SETTLE_EASE);
  return Math.max(-FLIP_RATE, Math.min(FLIP_RATE, (goal - a) * 7));
}

/** Le grab tenu le plus longtemps pendant le saut (s'il a été vraiment tenu). */
function bestGrab(grabs: Skier['grabs']): Pick<Landing, 'grab' | 'grabTime'> {
  let grab: Grab | undefined;
  for (const g of GRABS) if ((grabs[g] ?? 0) >= GRAB_MIN && (!grab || grabs[g]! > grabs[grab]!)) grab = g;
  return grab ? { grab, grabTime: grabs[grab] } : {};
}

function substep(s: Skier, input: Input, dt: number, ground: Ground, gear: Gear): Skier {
  const down = s.fallen > 0;
  const rail = s.air || down ? undefined : ground.rail?.(s.x, s.y, s.z);
  if (rail?.on) return slide(s, input, dt, ground, gear, rail);
  const reach = ground.probe?.(s.x, s.y) ?? 2;
  const steer = down ? 0 : Math.max(-1, Math.min(1, input.steer || 0));
  const brake = !down && input.brake;
  const push = !down && input.push;
  const jump = !down && !!input.jump;
  let { heading, speed, side, yaw, vz, spin, flip, spinV, flipV, grabs, fakie, airTime, charge, fallen, stride } = s;
  let grab: Grab | undefined;
  let held: Held | undefined;
  let turnG = 0;
  fallen = Math.max(0, fallen - dt);
  const wobble = Math.max(0, (s.wobble ?? 0) - dt) || undefined;
  const surface = ground.surface(s.x, s.y);

  if (!s.air) {
    // Comme l'enseignent les moniteurs : les skis pivotent sous les pieds (on les oriente), puis
    // les carres tiennent la neige. Si la trace suit les skis, le virage est « coupé » et garde
    // la vitesse ; si les skis tournent plus vite que la trace, ils dérapent et freinent. On règle
    // ainsi sa vitesse par la forme des virages ; en traversée, les carres empêchent de glisser.
    const d = reach;
    const gx = (ground.height(s.x + d, s.y) - ground.height(s.x - d, s.y)) / (2 * d);
    const gy = (ground.height(s.x, s.y + d) - ground.height(s.x, s.y - d)) / (2 * d);
    const k = 1 / Math.sqrt(1 + gx * gx + gy * gy);
    let dirX = Math.sin(heading);
    let dirY = Math.cos(heading);
    let vx = speed * dirX + side * dirY;
    let vy = speed * dirY - side * dirX;
    let v = Math.hypot(vx, vy);
    const track = v > 0.3 ? Math.atan2(vx, vy) : heading;

    // 1. Orienter les skis.
    // Vite, on ne pivote guère plus que ce que les carres peuvent courber : de grands virages
    // ronds et conduits, comme une démonstration de moniteur, au lieu de skis jetés en travers.
    const carve = (CARVE * gear.edge[surface]) / Math.max(v, 1);
    const pivot = Math.min(carve, Math.abs(steer) * gear.turn * Math.max(0.45, Math.min(1, 1.15 - v / 40)) * (surface === 'piste' ? 1 : surface === 'snow' ? 0.85 : 0.7));
    let want = 0;
    if (brake && v > 4) {
      // Dérapage pour s'arrêter : skis presque en travers de la trace, du côté choisi, sinon vers l'amont.
      const fall = Math.atan2(-gx, -gy);
      const away = steer ? Math.sign(steer) : Math.sign(wrap(track - fall)) || 1;
      const turn = wrap(track + away * 1.45 - heading);
      want = Math.max(-5, Math.min(5, turn * 7));
    } else if (rail && Math.abs(steer) < 0.6 && Math.abs(wrap(track - rail.dir)) < 0.5) {
      // En abordant un box, on vise son milieu (le joueur garde la main : tourner franchement en sort).
      want = Math.max(-1.6, Math.min(1.6, wrap(rail.dir - Math.max(-0.4, Math.min(0.4, rail.off * 0.5)) - heading) * 6));
    } else if (steer) want = Math.sign(steer) * pivot;
    else if (push && v < 1.2 && -G * (gx * dirX + gy * dirY) * k < -CLIMB) {
      // Arrêté face à la montée, on ne peut pas avancer : on se tourne vers la descente, sur place.
      want = (Math.sign(wrap(Math.atan2(-gx, -gy) - heading)) || 1) * 1.9;
    }
    else if (v > 1) {
      // Sans rien demander, les skis se remettent dans la trace.
      const back = wrap(track - heading);
      if (Math.abs(back) < Math.PI / 2) want = Math.max(-2.5, Math.min(2.5, back * 6));
    }
    yaw += (want - yaw) * (1 - Math.exp(-YAW_EASE * (brake ? 1.6 : 1) * dt));
    heading += yaw * dt;
    dirX = Math.sin(heading);
    dirY = Math.cos(heading);

    // 2. La pente : elle pousse dans le sens des skis ; de côté, les carres la retiennent.
    const along = -G * (gx * dirX + gy * dirY) * k;
    const across = -G * (gx * dirY - gy * dirX) * k;
    vx += along * dirX * dt;
    vy += along * dirY * dt;
    // Plus la pente est raide, moins les skis appuient sur la neige : les carres tiennent moins.
    const edge = down ? 0 : gear.edge[surface] * k;
    const hold = Math.min(Math.abs(across), edge);
    const slip = across - Math.sign(across) * hold;
    vx += slip * dirY * dt;
    vy -= slip * dirX * dt;
    // Ce qui reste aux carres pour courber la trace.
    const budget = Math.sqrt(Math.max(0, edge * edge - hold * hold));

    // 3. La trace suit les skis autant que les carres le permettent (sans perdre de vitesse) ;
    //    le reste de l'écart est du dérapage, qui freine.
    v = Math.hypot(vx, vy);
    let skidding = 0;
    if (v > 0.05) {
      let vh = Math.atan2(vx, vy);
      let gap = wrap(heading - vh);
      if (Math.abs(gap) > Math.PI / 2) gap = wrap(heading + Math.PI - vh);
      const most = (budget / Math.max(v, 1)) * dt;
      const rot = Math.max(-most, Math.min(most, gap));
      vh += rot;
      turnG = (v * rot) / dt / G;
      skidding = Math.abs(Math.sin(gap - rot));
      const wedge = brake && v <= 4;
      const mu = gear.mu[surface] + (wedge ? gear.brake : 0) + skidding * gear.skid + (down ? 0.6 : 0);
      let drag = gear.drag[surface] + (ground.slow?.(s.x, s.y) ?? 0);
      if (push && v > 7 && !brake) drag *= 0.6;
      if (jump) drag *= 1.1;
      v = Math.max(0, v - (mu * G * k + drag * v * v) * dt);
      vx = v * Math.sin(vh);
      vy = v * Math.cos(vh);
    }
    // Pas de patineur à petite vitesse : une poussée de chaque jambe, l'une après l'autre, dans
    // l'axe de la marche ; entre deux poussées, on glisse sur un ski.
    if (push && !brake && v < SKATE_MAX) {
      stride = (stride + dt / (STRIDE[0] + (STRIDE[1] - STRIDE[0]) * (v / SKATE_MAX))) % 1;
      const acc = (2.6 * (1 - v / SKATE_MAX) + 0.4) * (1 - 0.55 * Math.cos(4 * Math.PI * (stride - 0.06)));
      vx += acc * dirX * dt;
      vy += acc * dirY * dt;
    }
    // Saut : armé tant qu'on tient, parti au relâché.
    if (jump) charge = Math.min(1, charge + dt * 2.5);
    speed = vx * dirX + vy * dirY;
    side = vx * dirY - vy * dirX;
    // Face à la montée, arrêté : on reste planté (pas de recul).
    if (speed < 0) speed = 0;
    if (Math.abs(side) < 0.01) side = 0;
  } else {
    // En l'air : seul l'air freine ; les commandes font tourner (vrille) et basculer (salto).
    // Celles que l'on tenait déjà au décollage ne comptent pas avant d'avoir été relâchées.
    if (s.held) {
      held = { calm: s.held.calm, steer: s.held.steer && steer * s.held.steer > 0.05 ? s.held.steer : 0, push: s.held.push && push, brake: s.held.brake && brake };
      if (!held.steer && !held.push && !held.brake && airTime >= held.calm) held = undefined;
    }
    const early = !!held && airTime < held.calm;
    const twist = early || held?.steer ? 0 : steer;
    const wantFlip = early ? 0 : (push && !held?.push ? 1 : 0) - (brake && !held?.brake ? 1 : 0);
    const ease = (free: boolean) => 1 - Math.exp(-(free ? SETTLE_EASE : SPIN_EASE) * dt);
    // Commandes lâchées : le skieur « regarde sa réception » et finit de s'aligner tout seul.
    // Ramassé sur ses skis, on tourne plus vite ; bras et jambes ouverts, moins vite.
    const turn = !input.grab ? 1 : OPEN.has(input.grab) ? SPREAD : COMPACT;
    const spinTo = Math.abs(twist) < 0.05 ? settle(spin, spinV) : twist * SPIN_RATE * turn;
    const flipTo = wantFlip ? wantFlip * FLIP_RATE * turn : closeFlip(flip, flipV);
    spinV += (spinTo - spinV) * ease(Math.abs(twist) < 0.05);
    flipV += (flipTo - flipV) * ease(!wantFlip);
    spin += spinV * dt;
    flip += flipV * dt;
    yaw = 0;
    grab = down ? undefined : input.grab;
    if (grab) grabs = { ...grabs, [grab]: (grabs[grab] ?? 0) + dt };
    airTime += dt;
    const v = Math.hypot(speed, side);
    const slow = Math.max(0, 1 - gear.drag.piste * v * dt);
    speed *= slow;
    side *= slow;
  }
  speed = Math.min(speed, MAX_SPEED);

  // Avancée horizontale.
  const dirX = Math.sin(heading);
  const dirY = Math.cos(heading);
  const gx = (ground.height(s.x + reach, s.y) - ground.height(s.x - reach, s.y)) / (2 * reach);
  const gy = (ground.height(s.x, s.y + reach) - ground.height(s.x, s.y - reach)) / (2 * reach);
  const k = s.air ? 1 : 1 / Math.sqrt(1 + (gx * dirX + gy * dirY) ** 2);
  const vx = (speed * dirX + side * dirY) * k;
  const vy = (speed * dirY - side * dirX) * k;
  const nx = s.x + vx * dt;
  const ny = s.y + vy * dt;
  const base = { heading, speed, side, yaw, spin, flip, spinV, flipV, fakie, grab, grabs, airTime, charge, fallen, wobble, turnG, stride, held, landing: undefined };
  // Au sol : plus aucune rotation ni grab en cours.
  const still = { spin: 0, flip: 0, spinV: 0, flipV: 0, grab: undefined, grabs: {}, airTime: 0 };
  if (!ground.inside(nx, ny)) {
    // Bord de la zone jouable : on s'arrête net.
    return { ...s, ...base, ...still, speed: 0, side: 0, vz: 0, z: ground.height(s.x, s.y), air: false };
  }
  const fly = s.z + vz * dt - 0.5 * G * dt * dt;
  const h = ground.height(nx, ny, Math.max(s.z, fly));
  if (s.air) {
    vz -= G * dt;
    if (fly > h) return { ...base, x: nx, y: ny, z: fly, vz, air: true };
    // Réception. Ce qui va dans le sens de la pente reste de la vitesse (retomber dans une pente
    // raide est doux et fait accélérer) ; ce qui s'écrase contre la neige est le choc.
    const vh = Math.hypot(vx, vy);
    const rise = vh > 0.01 ? (gx * vx + gy * vy) / vh : 0;
    const len = Math.sqrt(1 + rise * rise);
    const impact = Math.max(0, (vh * rise - vz) / len);
    const carry = vh > 0.5 ? Math.max(0, Math.min(1.6, (vh + vz * rise) / len / vh)) : 1;
    // Sur un box, on peut se poser en travers : la rotation restante continue sur le box.
    const box = ground.rail?.(nx, ny, h)?.on;
    const half = Math.round(spin / Math.PI) * Math.PI;
    const landing: Landing = { ...judge(box ? half : spin, flip, airTime), ...bestGrab(grabs), ...(fakie ? { from: true } : {}), impact };
    if (impact > CRASH) {
      landing.clean = false;
      delete landing.rough;
    } else if (landing.clean && impact > HARD) landing.rough = true;
    const out: Skier = { ...base, ...still, x: nx, y: ny, z: h, vz: 0, air: false, landing };
    // Les jambes encaissent, et freinent d'autant plus que le choc est dur.
    out.speed *= carry * (1 - Math.min(0.3, Math.max(0, impact - SOFT) * 0.035));
    out.side *= carry;
    if (!landing.clean) {
      out.fallen = FALL_TIME;
      out.wobble = undefined;
      out.speed *= 0.35;
      out.side = 0;
      out.fakie = false;
    } else {
      if (landing.switch) {
        // Reçu à l'envers : on continue en marche arrière (ou on en ressort), un peu moins vite.
        out.speed *= 0.95;
        out.fakie = !fakie;
      }
      if (box) out.spin = spin - half;
      if (landing.rough) {
        out.speed *= 0.86;
        out.wobble = WOBBLE_TIME;
      }
    }
    return out;
  }
  // Décollage : ce que l'on tient déjà n'est pas une figure (sauf le virage, pour un saut voulu).
  const taken = (jumped: boolean): Held => ({ calm: jumped ? 0 : HOP, steer: jumped || Math.abs(steer) < 0.05 ? 0 : Math.sign(steer), push, brake });
  // On ne monte jamais plus vite que l'on ne glisse (une marche dans la neige ne catapulte pas).
  const newVz = Math.max(-MAX_SPEED, Math.min(Math.hypot(speed, side), (h - s.z) / dt));
  const lip = !!ground.lip?.(s.x, s.y);
  // En l'air, la vitesse compte à plat (au sol, elle est mesurée le long de la pente).
  const flat = { speed: speed * k, side: side * k };
  if (!jump && charge > 0) {
    // Saut ! Plus haut si on s'est bien ramassé. L'impulsion s'ajoute à l'élan : vers le haut sur
    // une bosse, vers le bas dans la pente. Épaules déjà tournées : la vrille part avec le saut.
    const up = gear.pop * (0.5 + 0.5 * charge) * (lip ? LIP_POP : 1);
    const wind = Math.abs(steer) > 0.3 ? steer * SPIN_RATE * WINDUP : 0;
    return { ...base, ...flat, ...still, spinV: wind, charge: 0, x: nx, y: ny, z: h + 0.05, vz: newVz * (newVz < 0 ? KEEP_FALL : 1) + up, air: true, held: taken(true) };
  }
  if (speed > 3 && fly - h > 0.12) {
    // Le sol s'arrête net (le bord d'une bosse, la lèvre d'un kick) : on part dans l'élan. Sur un
    // kick, garder Sauter jusqu'au bout suffit : les jambes se détendent juste au bord.
    const pop = lip && charge > 0 ? gear.pop * (0.5 + 0.5 * charge) * LIP_POP : 0;
    return { ...base, ...flat, ...still, charge: 0, x: nx, y: ny, z: fly, vz: vz - G * dt + pop, air: true, held: taken(lip) };
  }
  if (speed > 6 && fly > h && takesOff(ground, nx, ny, vx, vy, h, newVz)) {
    // La neige se dérobe (bosse, rupture de pente) : on décolle.
    return { ...base, ...flat, ...still, x: nx, y: ny, z: h, vz: newVz, air: true, held: taken(false) };
  }
  return { ...base, x: nx, y: ny, z: h, vz: newVz, air: false };
}

/**
 * Glisser sur un box : le plastique ne freine presque pas et les carres n'y mordent pas. On file tout
 * droit dans son axe ; gauche ou droite mettent les skis (ou la planche) en travers, puis on se
 * remet droit avant la sortie. Relâcher un saut fait sortir du box en l'air.
 */
function slide(s: Skier, input: Input, dt: number, ground: Ground, gear: Gear, rail: Rail): Skier {
  const jump = !!input.jump;
  const steer = Math.max(-1, Math.min(1, input.steer || 0));
  const down = Math.cos(wrap(s.heading - rail.dir)) >= 0;
  const dir = down ? rail.dir : wrap(rail.dir + Math.PI);
  const slope = down ? rail.slope : -rail.slope;
  const k = 1 / Math.hypot(1, slope);
  let v = s.onBox ? s.speed : Math.max(0, s.speed * Math.cos(wrap(s.heading - dir)) + s.side * Math.sin(wrap(dir - s.heading)));
  v += (-G * k * (slope + BOX_MU + (input.brake ? 0.12 : 0)) - gear.drag.piste * v * v) * dt;
  // On ne reste jamais planté au milieu.
  v = Math.max(1, v);
  const heading = s.heading + wrap(dir - s.heading) * (1 - Math.exp(-12 * dt));
  const left = (down ? rail.len - rail.at : rail.at) / v;
  const want = Math.abs(steer) > 0.3 && left > 0.24 ? (Math.sign(steer) * Math.PI) / 2 : 0;
  const spin = s.spin + (want - s.spin) * (1 - Math.exp(-(want ? BOX_TURN : 11) * dt));
  const slid = { length: (s.onBox?.length ?? 0) + v * dt, across: (s.onBox?.across ?? 0) + (Math.abs(spin) > 0.9 ? v * dt : 0) };
  const back = -rail.off * (1 - Math.exp(-5 * dt));
  const [sx, cx] = [Math.sin(rail.dir), Math.cos(rail.dir)];
  const nx = s.x + Math.sin(dir) * v * k * dt + cx * back;
  const ny = s.y + Math.cos(dir) * v * k * dt - sx * back;
  const vz = slope * v * k;
  const charge = jump ? Math.min(1, s.charge + dt * 2.5) : s.charge;
  const wobble = Math.max(0, (s.wobble ?? 0) - dt) || undefined;
  const base: Skier = { ...s, x: nx, y: ny, heading, speed: v, side: 0, yaw: 0, turnG: 0, spin, charge, wobble, landing: undefined, slid: undefined, held: undefined };
  if (!ground.inside(nx, ny)) return { ...s, speed: 0, side: 0, vz: 0, onBox: undefined };
  const off: Skier = { ...base, speed: v * k, air: true, airTime: 0, spinV: 0, flipV: 0, flip: 0, grab: undefined, grabs: {}, charge: 0, onBox: undefined, slid };
  if (!jump && s.charge > 0) return { ...off, z: rail.z + 0.05, vz: vz + gear.pop * (0.5 + 0.5 * s.charge), spinV: Math.abs(steer) > 0.3 ? steer * SPIN_RATE * WINDUP : 0 };
  const next = ground.rail?.(nx, ny, s.z);
  if (next?.on) return { ...base, z: next.z, vz, onBox: slid };
  // Le bout du box : on retombe sur la neige.
  return { ...off, z: s.z + vz * dt, vz, held: { calm: HOP, steer: Math.sign(steer), push: input.push, brake: input.brake } };
}

/** Dans combien de temps (s) le skieur en l'air touchera la neige (au plus `most`). */
export function timeToLand(s: Skier, ground: Ground, most = 2): number {
  const vx = s.speed * Math.sin(s.heading) + s.side * Math.cos(s.heading);
  const vy = s.speed * Math.cos(s.heading) - s.side * Math.sin(s.heading);
  for (let t = 0.04; t < most; t += 0.04) {
    const [x, y] = [s.x + vx * t, s.y + vy * t];
    if (!ground.inside(x, y) || s.z + s.vz * t - 0.5 * G * t * t <= ground.height(x, y, s.z + s.vz * t - 0.5 * G * t * t)) return t;
  }
  return most;
}
