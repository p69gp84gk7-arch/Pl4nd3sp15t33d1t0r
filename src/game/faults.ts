/**
 * Les pannes des canons et des machines, et la journée d'interventions, en calcul pur : ce que dit
 * l'alarme, ce qu'on voit sur place, la bonne réparation, et ce que coûte une erreur.
 *
 * En Débutant, l'alarme dit tout : il suffit d'y aller et de réparer. En Pro, plusieurs pannes
 * donnent la même alarme : il faut regarder les signes pour choisir la bonne réparation.
 */
import type { Goal, Gun, Machine, Net } from './snowmaking';

export type Level = 'debutant' | 'pro';
export type FaultOn = 'rubis' | 'tr8' | 'pump' | 'comp';

/** Une chose à regarder sur place. */
export interface Check {
  id: string;
  label: string;
  /** Ce qu'on y voit quand tout va bien. */
  fine: string;
}

export interface Cause {
  id: string;
  on: FaultOn;
  /** Ce que dit l'alarme, et le nom de la panne une fois trouvée. */
  alarm: string;
  name: string;
  /** La réparation, telle qu'on la choisit. */
  fix: string;
  /** Ce qu'on voit d'anormal, par endroit. */
  signs: Record<string, string>;
  /** Se réarme depuis l'ordinateur. */
  remote?: boolean;
  /** Le canon s'arrête, crache de l'eau, ou fait moitié moins de neige. */
  effect: 'stop' | 'water' | 'half';
  /** Ce qui se voit de loin sur le canon. */
  look?: 'ice' | 'leak' | 'dark';
  /** Ce qui casse quand une machine renverse le canon ; n'arrive jamais tout seul. */
  fall?: boolean;
}

export const CHECKS: Record<FaultOn, Check[]> = {
  rubis: [
    { id: 'tete', label: 'La tête', fine: 'Les buses et les nucléateurs sont propres.' },
    { id: 'mano', label: 'Les manomètres', fine: 'Eau et air : les aiguilles sont dans le vert.' },
    { id: 'vanne', label: 'La vanne', fine: 'La vanne automatique est bien ouverte.' },
    { id: 'flex', label: 'Les flexibles', fine: 'Flexibles d’eau et d’air bien serrés, rien ne siffle.' },
  ],
  tr8: [
    { id: 'tete', label: 'La couronne', fine: 'Les buses sont dégagées, la couronne est tiède.' },
    { id: 'turbine', label: 'La turbine', fine: 'La grille est propre et la turbine tourne librement.' },
    { id: 'coffret', label: 'Le coffret', fine: 'Tous les disjoncteurs sont enclenchés.' },
    { id: 'comp', label: 'Le compresseur', fine: 'Niveau d’huile bon, la courroie est tendue.' },
    { id: 'eau', label: 'L’arrivée d’eau', fine: 'Le filtre est propre, la pression est bonne.' },
  ],
  pump: [
    { id: 'palier', label: 'Le palier', fine: 'Le palier est à peine tiède.' },
    { id: 'mano', label: 'Les manomètres', fine: 'Aspiration et refoulement stables.' },
    { id: 'armoire', label: 'L’armoire électrique', fine: 'Aucun voyant rouge.' },
  ],
  comp: [
    { id: 'huile', label: 'Le circuit d’huile', fine: 'Huile à 75 °C, le radiateur est propre.' },
    { id: 'mano', label: 'Les manomètres', fine: 'La pression de refoulement est bonne.' },
    { id: 'purge', label: 'La purge', fine: 'Les condensats s’écoulent bien.' },
  ],
};

/** L'alarme d'un canon renversé. */
const FALLEN = 'Canon renversé';

const cause = (on: FaultOn, id: string, alarm: string, name: string, fix: string, signs: Record<string, string>, effect: Cause['effect'], more: Partial<Cause> = {}): Cause => ({ id, on, alarm, name, fix, signs, effect, ...more });

export const CAUSES: Cause[] = [
  // La perche : eau et air viennent du réseau.
  cause('rubis', 'buses', 'Débit d’eau trop faible', 'Buses gelées', 'Dégeler les buses', { tete: 'Une croûte de glace bouche les buses.' }, 'half', { look: 'ice' }),
  cause('rubis', 'nucleateurs', 'Neige trop humide', 'Nucléateurs bouchés', 'Nettoyer les nucléateurs', { tete: 'L’eau sort sans faire de cristaux : les nucléateurs sont pris.' }, 'water'),
  cause('rubis', 'filtre', 'Pression d’eau trop basse', 'Filtre à eau bouché', 'Nettoyer le filtre à eau', { mano: 'Bonne pression avant le filtre, presque rien après.' }, 'stop'),
  cause('rubis', 'vanne', 'Pression d’eau trop basse', 'Vanne bloquée', 'Débloquer la vanne', { vanne: 'La vanne n’a fait qu’un quart de tour, prise par la glace.', mano: 'Presque pas de pression à la sortie de la vanne.' }, 'stop'),
  cause('rubis', 'flexeau', 'Pression d’eau trop basse', 'Flexible d’eau percé', 'Changer le flexible d’eau', { flex: 'Le flexible d’eau est percé : une flaque gèle au pied.', mano: 'La pression d’eau tombe dès que la vanne s’ouvre.' }, 'stop', { look: 'leak' }),
  cause('rubis', 'flexair', 'Neige trop humide', 'Flexible d’air desserré', 'Resserrer le flexible d’air', { flex: 'Ça siffle : le flexible d’air est desserré.', mano: 'L’air n’est qu’à 4 bars.' }, 'water'),
  cause('rubis', 'com', 'Plus de communication', 'Module de commande bloqué', 'Redémarrer le module', { vanne: 'Le voyant du module de commande clignote.' }, 'stop', { remote: true }),
  // Le ventilateur : sa turbine et son compresseur tournent à l'électricité.
  cause('tr8', 'grille', 'Défaut moteur de turbine', 'Grille givrée', 'Dégivrer la grille', { turbine: 'La grille d’aspiration est prise par le givre : la turbine force.' }, 'stop'),
  cause('tr8', 'thermique', 'Défaut moteur de turbine', 'Relais thermique déclenché', 'Réarmer le relais thermique', { coffret: 'Le relais thermique de la turbine a sauté.' }, 'stop', { remote: true }),
  cause('tr8', 'disjoncteur', 'Canon hors tension', 'Disjoncteur tombé', 'Réenclencher le disjoncteur', { coffret: 'Le disjoncteur général est tombé.', turbine: 'La turbine est arrêtée, aucun voyant allumé.' }, 'stop', { look: 'dark' }),
  cause('tr8', 'courroie', 'Pression d’air trop basse', 'Courroie du compresseur détendue', 'Retendre la courroie', { comp: 'La courroie du compresseur patine.' }, 'water'),
  cause('tr8', 'couronne', 'Débit d’eau trop faible', 'Couronne gelée', 'Dégeler la couronne', { tete: 'La glace bouche la moitié des buses ; la couronne est tiède.' }, 'half', { look: 'ice' }),
  cause('tr8', 'chauffage', 'Débit d’eau trop faible', 'Chauffage de couronne en panne', 'Changer la résistance', { tete: 'La couronne est glacée au toucher : son chauffage ne marche plus.' }, 'half', { look: 'ice' }),
  cause('tr8', 'filtre8', 'Pression d’eau trop basse', 'Filtre à eau bouché', 'Nettoyer le filtre à eau', { eau: 'Le filtre à eau est plein de dépôts.' }, 'stop'),
  // Ce qui casse quand une machine renverse un canon.
  cause('rubis', 'tube', FALLEN, 'Tube plié', 'Changer le tube', { tete: 'Le tube est plié net, juste sous la tête.' }, 'stop', { fall: true }),
  cause('rubis', 'tetecassee', FALLEN, 'Tête cassée', 'Changer la tête', { tete: 'La tête est fendue, des buses sont arrachées.' }, 'stop', { fall: true }),
  cause('rubis', 'arrache', FALLEN, 'Flexibles arrachés', 'Rebrancher les flexibles', { flex: 'Les deux flexibles sont arrachés de leurs raccords.' }, 'stop', { fall: true, look: 'leak' }),
  cause('tr8', 'pales', FALLEN, 'Pales tordues', 'Changer les pales', { turbine: 'Les pales sont tordues : elles frottent contre le fût.' }, 'stop', { fall: true }),
  cause('tr8', 'couronnecassee', FALLEN, 'Couronne cassée', 'Changer la couronne', { tete: 'La couronne est enfoncée, des buses manquent.' }, 'stop', { fall: true }),
  cause('tr8', 'coffretouvert', FALLEN, 'Coffret arraché', 'Changer le coffret', { coffret: 'Le coffret est ouvert, des câbles pendent.' }, 'stop', { fall: true, look: 'dark' }),
  // Les machines.
  cause('pump', 'palier', 'Température de palier trop haute', 'Palier qui chauffe', 'Regraisser le palier', { palier: 'Le palier est brûlant, il manque de graisse.' }, 'stop'),
  cause('pump', 'air', 'Débit instable', 'Air dans la pompe', 'Purger l’air de la pompe', { mano: 'Les aiguilles tremblent : la pompe aspire de l’air.' }, 'stop'),
  cause('pump', 'variateur', 'Défaut du variateur', 'Variateur en sécurité', 'Réarmer le variateur', { armoire: 'Le variateur affiche un défaut.' }, 'stop', { remote: true }),
  cause('comp', 'radiateur', 'Température d’huile trop haute', 'Radiateur d’huile encrassé', 'Nettoyer le radiateur', { huile: 'Huile à 112 °C : le radiateur est plein de poussière.' }, 'stop'),
  cause('comp', 'separateur', 'Pression de refoulement trop basse', 'Filtre séparateur bouché', 'Changer le filtre séparateur', { mano: 'Grosse perte de pression dans le filtre séparateur.' }, 'stop'),
  cause('comp', 'purge', 'Pression de refoulement trop basse', 'Purge bouchée', 'Déboucher la purge', { purge: 'La purge est prise : l’eau reste dans le circuit d’air.' }, 'stop'),
];

export interface Fault {
  id: number;
  cause: Cause;
  gun?: Gun;
  machine?: Machine;
  /** Quand elle est apparue (secondes de jeu), et endroits déjà regardés. */
  since: number;
  seen: string[];
  /** Le canon est encore par terre : il faut d'abord le relever. */
  down?: boolean;
  /** Jusqu'à quand on ne peut plus la réarmer de loin : le réarmement vient d'échouer. */
  wait: number;
}

/** Combien de temps prend chaque geste (s). */
export const TIMES = { lift: 3.5, hold: 3, look: 1.2, repair: 4, wrong: 9, rearm: 25 };
/** Le rythme des pannes (s), combien à la fois, jusqu'où il faut aller (m), et le temps moyen pour trois étoiles (s). */
const PACE: Record<Level, { first: number; every: [number, number]; most: number; reach: number; quick: number }> = {
  debutant: { first: 40, every: [75, 115], most: 2, reach: 1100, quick: 120 },
  pro: { first: 25, every: [55, 85], most: 4, reach: 1700, quick: 150 },
};
/** Un canon réparé, ou déjà choisi il y a peu, ne retombe pas tout de suite en panne. */
const RECENT = 6;

const kindOf = (f: { gun?: Gun; machine?: Machine }): FaultOn => (f.gun ? f.gun.kind : f.machine!.kind === 'comp' ? 'comp' : 'pump');
/** Les réparations proposées pour cet appareil. */
export const fixesFor = (f: Fault): Cause[] => CAUSES.filter((c) => c.on === kindOf(f) && !c.fall === !f.cause.fall);

/** Ce que dit l'alarme : en Débutant, la panne elle-même ; d'un canon couché, seulement cela. */
export const alarmOf = (f: Fault, level: Level): string => (f.down ? FALLEN : level === 'pro' ? f.cause.alarm : f.cause.name);

/** « Rubis n° 57 », « Pompe 3 (SDM1) »… */
export function nameOf(f: { gun?: Gun; machine?: Machine }): string {
  if (f.gun) return f.gun.name;
  const m = f.machine!;
  return m.kind === 'comp' ? `Compresseur ${m.num}` : `Pompe ${m.num} de la salle ${m.kind === 'boost' ? 2 : 1}`;
}

export interface Report {
  level: Level;
  /** Temps de chaque réparation (s), erreurs de diagnostic, et pannes encore là. */
  times: number[];
  errors: number;
  open: number;
  /** Canons renversés qu'on a relevés et réparés. */
  lifted: number;
  snow: number;
  useful: number;
  water: number;
  /** Les pistes à enneiger : la neige demandée, et la bonne neige tombée dessus (m³). */
  goals: { piste: string; target: number; made: number }[];
  /** Une à trois étoiles : la neige des pistes demandées compte pour deux tiers, les pannes pour un tiers. */
  stars: number;
}

/** Une journée d'interventions : les pannes s'enchaînent, on les répare le plus vite possible. */
export class Shift {
  clock = 0;
  open: Fault[] = [];
  times: number[] = [];
  errors = 0;
  lifted = 0;
  /** Les pistes à enneiger dans la journée. */
  goals: Goal[] = [];
  /** Les machines qu'on peut aller réparer (il faut une salle des machines sur le plan). */
  reach: (m: Machine) => boolean = () => true;
  private next: number;
  private count = 0;
  private ids = 0;
  private last = '';
  private recent: number[] = [];

  constructor(
    public level: Level,
    private random: () => number = Math.random,
  ) {
    this.next = PACE[level].first;
  }

  /** Le temps passe ; renvoie la panne qui vient d'apparaître. `far` : distance d'un canon (m). */
  tick(dt: number, net: Net, far: (g: Gun) => number): Fault | undefined {
    this.clock += dt;
    if (this.clock < this.next) return undefined;
    const { every, most } = PACE[this.level];
    this.next = this.clock + every[0] + this.random() * (every[1] - every[0]);
    if (this.open.length >= most) return undefined;
    return this.breakOne(net, far);
  }

  /** Met en panne un canon qui marche, près ou loin au hasard, ou de temps en temps une machine. */
  breakOne(net: Net, far: (g: Gun) => number): Fault | undefined {
    const busy = [...net.pumps, ...net.comps, ...net.boosts].filter((m) => m.on && !m.fault && m.speed > 0.9 && this.reach(m));
    const machine = this.count > 1 && this.count % 6 === 4 && busy.length ? busy[Math.floor(this.random() * busy.length)] : undefined;
    let gun: Gun | undefined;
    if (!machine) {
      let best = Infinity;
      // La première n'est pas loin ; ensuite, il faut traverser le domaine.
      const want = 200 + this.random() * (this.count ? PACE[this.level].reach : 400);
      for (const g of net.guns) {
        if (g.state !== 'run' || g.fault) continue;
        // Un ventilateur est un peu plus fragile qu'une perche.
        const cost = Math.abs(far(g) - want) * (0.6 + this.random()) * (g.kind === 'tr8' ? 0.7 : 1) + (this.recent.includes(g.n) ? 1e5 : 0);
        if (cost < best) [gun, best] = [g, cost];
      }
      if (!gun) return undefined;
      this.recent = [...this.recent, gun.n].slice(-RECENT);
    }
    // De temps en temps, une dameuse en a renversé un pendant la nuit.
    const fall = !!gun && this.count % 5 === 2 && !this.open.some((f) => f.cause.fall);
    const all = CAUSES.filter((c) => c.on === kindOf({ gun, machine }) && !c.fall === !fall && (this.level === 'pro' || !c.remote));
    const fresh = all.filter((c) => c.id !== this.last);
    const cause = fresh[Math.floor(this.random() * fresh.length)] ?? all[0];
    this.last = cause.id;
    this.count++;
    return this.add(cause, gun, machine);
  }

  private add(cause: Cause, gun?: Gun, machine?: Machine): Fault {
    const f: Fault = { id: ++this.ids, cause, gun, machine, since: this.clock, seen: [], wait: 0, ...(cause.fall ? { down: true } : {}) };
    if (gun) gun.fault = f;
    else machine!.fault = f;
    this.open.push(f);
    return f;
  }

  /** Une machine a renversé ce canon : sa panne, quelle qu'elle soit, devient « à relever ». */
  topple(gun: Gun): Fault {
    const old = gun.fault;
    if (old?.cause.fall) return Object.assign(old, { down: true, seen: [] });
    this.open = this.open.filter((o) => o !== old);
    const all = CAUSES.filter((c) => c.fall && c.on === gun.kind);
    return this.add(all[Math.floor(this.random() * all.length)] ?? all[0], gun);
  }

  /** Ce canon n'est plus là : sa panne non plus. */
  forget(gun: Gun): void {
    this.open = this.open.filter((f) => f.gun !== gun);
  }

  /** Réarme de loin : `true` si la panne s'en va ; sinon, elle revient et il faut attendre. */
  rearm(f: Fault): boolean {
    if (this.clock < f.wait) return false;
    if (f.cause.remote) {
      this.close(f);
      return true;
    }
    f.wait = this.clock + TIMES.rearm;
    return false;
  }

  /** Regarde un endroit : ce qu'on y voit. */
  look(f: Fault, check: Check): string {
    if (!f.seen.includes(check.id)) f.seen.push(check.id);
    return f.cause.signs[check.id] ?? check.fine;
  }

  /** Répare : `true` si c'était la bonne réparation. */
  repair(f: Fault, id: string): boolean {
    if (f.down) return false;
    if (f.cause.id !== id) {
      this.errors++;
      return false;
    }
    this.close(f);
    return true;
  }

  private close(f: Fault): void {
    if (!this.open.includes(f)) return;
    this.open = this.open.filter((o) => o !== f);
    if (f.gun) f.gun.fault = undefined;
    if (f.machine) f.machine.fault = undefined;
    this.times.push(this.clock - f.since);
    if (f.cause.fall) this.lifted++;
    // Tout est réparé : la suivante ne se fait pas trop attendre.
    if (!this.open.length) this.next = Math.min(this.next, this.clock + 15 + this.random() * 10);
  }

  report(net: Net): Report {
    const mean = this.times.length ? this.times.reduce((a, b) => a + b, 0) / this.times.length : Infinity;
    // Une alarme tombée juste avant la relève ne compte pas contre lui, ni les canons qu'il trouve couchés.
    const all = this.times.length + this.open.filter((f) => !f.cause.fall && this.clock - f.since > PACE[this.level].quick).length;
    const done = all ? this.times.length / all : 0;
    const goals = this.goals.map((g) => ({ ...g, made: net.fell[g.piste] ?? 0 }));
    // La neige demandée d'abord ; les pannes ensuite, réparées vite et sans se tromper.
    const snow = goals.reduce((a, g) => a + Math.min(1, g.made / g.target), 0) / (goals.length || 1);
    const care = all ? Math.min(1, done * (mean <= PACE[this.level].quick ? 1.1 : 0.9)) * (this.errors > this.times.length / 2 ? 0.8 : 1) : 1;
    const mark = goals.length ? (snow * 2 + care) / 3 : care;
    const stars = mark >= 0.92 ? 3 : mark >= 0.7 ? 2 : mark >= 0.4 ? 1 : 0;
    return { level: this.level, times: this.times, errors: this.errors, open: this.open.length, lifted: this.lifted, snow: net.snow, useful: net.useful, water: net.water, goals, stars };
  }
}
