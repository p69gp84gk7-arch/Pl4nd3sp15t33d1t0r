import { describe, expect, it } from 'vitest';
import { alarmOf, CAUSES, CHECKS, fixesFor, nameOf, Shift, TIMES, type Fault } from '../src/game/faults';
import { bestOpening, clockText, dayGoals, firstGuns, flowOf, progress, quality, slushOf, makeNet, DAY, replaceGuns, runNet, tempAt, weatherAt, wetBulb, type GunKind, type Net, type Weather } from '../src/game/snowmaking';

/** Une petite station : 60 perches et 6 ventilateurs sous la salle 2, 12 perches au-dessus. */
function station(): Net {
  const guns = Array.from({ length: 78 }, (_, n) => {
    const kind: GunKind = n % 13 === 5 ? 'tr8' : 'rubis';
    return { n, kind, name: `${kind} ${n}`, piste: n < 66 ? `bas ${Math.floor(n / 11)}` : 'haut', alt: n < 66 ? 1470 + n * 5 : 1950 + (n - 66) * 14, on: false, hit: 1, over: n < 66 ? `bas ${Math.floor(n / 11)}` : 'haut' };
  });
  return Object.assign(makeNet(guns, [1436, 1880]), { auto: false });
}
/** Répare une panne ; un canon couché est d'abord relevé. */
const mend = (s: Shift, f: Fault) => {
  f.down = false;
  return s.repair(f, f.cause.id);
};
const cold: Weather = { temp: -8, rh: 70, wind: 1, from: 0 };
const run = (n: Net, w: Weather, seconds: number) => {
  for (let t = 0; t < seconds; t += 0.1) runNet(n, w, 0.1);
  return n;
};

describe('nivoculteur : le froid', () => {
  it('la température humide est celle du thermomètre mouillé', () => {
    expect(wetBulb(20, 50)).toBeCloseTo(13.7, 1);
    // Air presque sec : bien plus froid ; air saturé : presque la même.
    expect(wetBulb(-2, 40)).toBeLessThan(-4.5);
    expect(Math.abs(wetBulb(-5, 98) + 5)).toBeLessThan(0.5);
  });

  it('chaque journée permet de faire de la neige, et il fait plus froid en haut', () => {
    for (let seed = 0; seed < 40; seed++) {
      let mean = 0;
      for (let min = 0; min <= DAY.minutes; min += 30) {
        const w = weatherAt(seed, min);
        expect(w.rh).toBeLessThanOrEqual(96);
        mean += wetBulb(tempAt(w, 1650), w.rh) / 17;
      }
      expect(mean).toBeLessThan(-4.5);
      expect(mean).toBeGreaterThan(-12);
    }
    expect(tempAt(cold, 2100)).toBeLessThan(tempAt(cold, 1440));
    expect([clockText(0), clockText(125), clockText(480)]).toEqual(['07:00', '09:05', '15:00']);
  });

  it('la perche ouvre ses couronnes une à une ; le ventilateur règle son débit', () => {
    expect([-2, -4, -6, -9].map((t) => flowOf('rubis', t, 40).crowns)).toEqual([0, 1, 2, 3]);
    expect(flowOf('rubis', -9, 40).flow).toBeCloseTo(19.9);
    expect(flowOf('rubis', -9, 20).flow).toBeLessThan(15);
    const f = [-2, -3, -6, -11].map((t) => flowOf('tr8', t, 40).flow);
    expect(f[0]).toBe(0);
    expect(f[1]).toBeGreaterThan(3);
    expect(f[2]).toBeGreaterThan(f[1]);
    expect(f[3]).toBeCloseTo(24);
  });
});

describe('nivoculteur : l’installation', () => {
  it('un canon allumé démarre puis fait de la neige ; elle compte si elle tombe sur la piste', () => {
    const n = station();
    n.guns[3].on = n.guns[5].on = true;
    n.guns[5].hit = 0;
    run(n, cold, 1);
    expect(n.guns[3].state).toBe('start');
    run(n, cold, 60);
    expect([n.guns[3].state, n.guns[5].state, n.guns[4].state]).toEqual(['run', 'run', 'off']);
    expect(n.guns[3].snow).toBeGreaterThan(5);
    expect(n.guns[4].snow).toBe(0);
    expect(n.snow).toBeCloseTo(n.guns[3].snow + n.guns[5].snow);
    expect(n.useful).toBeCloseTo(n.guns[3].snow);
    expect(n.water).toBeLessThan(n.snow);
  });

  it('trop doux, il attend', () => {
    const n = station();
    n.guns[3].on = true;
    run(n, { ...cold, temp: 0 }, 10);
    expect(n.guns[3].state).toBe('wait');
    expect(n.guns[3].why).toBe('pas assez froid');
  });

  it('sans pompe, pas d’eau ; sans compresseur, les perches attendent mais pas les ventilateurs', () => {
    const n = station();
    n.guns[3].on = n.guns[5].on = true;
    for (const c of n.comps) c.on = false;
    run(n, cold, 20);
    expect(n.guns[3].why).toBe('pression d’air trop basse');
    expect(n.guns[5].state).toBe('run');
    for (const p of n.pumps) p.on = false;
    run(n, cold, 20);
    expect(n.guns[5].why).toBe('pression d’eau trop basse');
    expect(n.flow).toBeLessThan(0.5);
  });

  it('les canons du haut ont besoin de la deuxième salle', () => {
    const n = station();
    const high = n.guns.filter((g) => g.zone === 2);
    expect(high.length).toBeGreaterThan(8);
    high[high.length - 1].on = true;
    run(n, cold, 20);
    expect(high[high.length - 1].state).toBe('run');
    for (const b of n.boosts) b.on = false;
    run(n, cold, 20);
    expect(high[high.length - 1].why).toBe('pression d’eau trop basse');
  });

  it('trop de canons pour les pompes : la pression tombe, et les plus hauts s’arrêtent', () => {
    const n = station();
    for (const p of n.pumps) p.on = p.num < 3;
    for (const g of n.guns) if (g.zone === 1) g.on = true;
    run(n, { ...cold, temp: -12 }, 40);
    expect(n.want).toBeGreaterThan(n.cap);
    expect(n.out).toBeLessThan(40);
    expect(n.guns[65].state).toBe('wait');
    for (const p of n.pumps) p.on = true;
    run(n, { ...cold, temp: -12 }, 40);
    expect(n.guns[0].state).toBe('run');
  });

  it('en automatique, les machines suivent la demande, et une autre remplace celle qui tombe en panne', () => {
    const n = Object.assign(station(), { auto: true });
    run(n, cold, 60);
    expect(n.pumps.filter((p) => p.on).length).toBe(1);
    for (const g of n.guns.slice(0, 30)) g.on = true;
    run(n, cold, 60);
    expect(n.cap).toBeGreaterThan(n.want);
    expect(n.out).toBeCloseTo(60);
    const p = n.pumps.find((m) => m.on)!;
    const s = new Shift('pro');
    p.fault = { ...s.breakOne(n, () => 300)!, gun: undefined, machine: p };
    run(n, cold, 60);
    expect(n.pumps.filter((m) => m.on && !m.fault).length * 200).toBeGreaterThan(n.want);
  });

  it('au début du poste, les ventilateurs et des pistes entières de perches tournent déjà, sans tout prendre', () => {
    const n = station();
    firstGuns(n, 3, cold);
    const on = n.guns.filter((g) => g.on);
    expect(on.length).toBeGreaterThan(15);
    expect(n.guns.filter((g) => g.kind === 'tr8').every((g) => g.on)).toBe(true);
    for (const g of on.filter((o) => o.kind === 'rubis')) expect(n.guns.filter((o) => o.kind === 'rubis' && o.piste === g.piste).every((o) => o.on)).toBe(true);
    run(n, cold, 40);
    expect(on.filter((g) => g.state === 'run').length).toBeGreaterThan(on.length * 0.9);
  });
});

describe('nivoculteur : régler les canons selon le froid, et où tombe la neige', () => {
  it('trop ouvert pour ce froid, un canon fait de la neige humide puis de la glace ; pas assez, il en fait moins', () => {
    expect([-2, -3.5, -6, -9].map(bestOpening)).toEqual([0, 1, 2, 3]);
    expect(slushOf(2, -6)).toBe(0);
    expect([slushOf(3, -7.9), slushOf(3, -7), slushOf(3, -5)].map(quality)).toEqual(['good', 'damp', 'ice']);
    expect(slushOf(0, -3)).toBe(0);
    for (const kind of ['rubis', 'tr8'] as const) {
      const flows = ([1, 2, 3] as const).map((o) => flowOf(kind, -9, 40, o).flow);
      expect(flows[0]).toBeLessThan(flows[1]);
      expect(flows[1]).toBeLessThan(flows[2]);
      expect(flowOf(kind, -1, 40, 1).flow).toBe(0);
    }
    // Au même froid (−6 °C humide), la bonne ouverture est celle qui met le plus de bonne neige sur la piste.
    const mild = { ...cold, temp: -3.6, rh: 70 };
    const made = ([1, 2, 3] as const).map((open) => {
      const n = station();
      Object.assign(n.guns[60], { on: true, open });
      run(n, mild, 60);
      expect(n.guns[60].wet).toBeLessThan(-5);
      expect(n.guns[60].wet).toBeGreaterThan(-8);
      return n.useful;
    });
    expect(made[1]).toBeGreaterThan(made[0]);
    expect(made[1]).toBeGreaterThan(made[2] * 1.3);
  });

  it('seule compte la neige qui tombe sur une piste, comptée piste par piste', () => {
    const n = station();
    for (const g of n.guns.slice(0, 22)) g.on = true;
    for (const g of n.guns.slice(0, 11)) g.hit = 0.5;
    run(n, cold, 60);
    expect(n.fell['bas 0']).toBeLessThan(n.fell['bas 1'] * 0.7);
    expect(n.fell['bas 0'] + n.fell['bas 1']).toBeCloseTo(n.useful);
    expect(n.useful).toBeLessThan(n.snow * 0.85);
  });

  it('les pistes du jour : trois au plus, que l’installation peut enneiger en moins d’une journée', () => {
    for (let seed = 0; seed < 20; seed++) {
      const n = station();
      firstGuns(n, seed, weatherAt(seed, 0), 0.45);
      const goals = dayGoals(n, seed, 0.8);
      expect(goals.length).toBeGreaterThan(0);
      expect(goals.length).toBeLessThanOrEqual(3);
      expect(new Set(goals.map((g) => g.piste)).size).toBe(goals.length);
      // Seulement les canons de ces pistes, l'automate pour le reste : c'est fait avant la relève.
      for (const g of n.guns) g.on = goals.some((q) => q.piste === g.piste);
      n.auto = true;
      for (let t = 0; t < (DAY.minutes * 60) / DAY.speed; t += 0.25) runNet(n, weatherAt(seed, (t * DAY.speed) / 60), 0.25);
      for (const g of goals) expect(progress(n, g)).toBe(1);
    }
  }, 20_000);

  it('le bilan : la neige des pistes demandées compte plus que les pannes', () => {
    const n = station();
    const s = new Shift('debutant');
    s.goals = [{ piste: 'bas 0', target: 100 }, { piste: 'haut', target: 200 }];
    expect(s.report(n).stars).toBe(0);
    n.fell = { 'bas 0': 150, haut: 100 };
    expect(s.report(n)).toMatchObject({ stars: 2, goals: [{ made: 150 }, { made: 100 }] });
    n.fell.haut = 200;
    expect(s.report(n).stars).toBe(3);
  });
});

describe('nivoculteur : la liste des canons change en pleine journée', () => {
  it('les canons gardés continuent, celui qu’on enlève part avec sa panne, le nouveau arrive éteint', () => {
    const n = station();
    const was = n.guns.map((g) => `c${g.n}`);
    for (const g of n.guns.slice(0, 12)) g.on = true;
    run(n, cold, 120);
    const s = new Shift('debutant', () => 0.3);
    const [lost, kept] = [n.guns[3], n.guns[7]];
    const faults = [s.topple(lost), s.topple(kept)];
    const snow = kept.snow;
    expect(snow).toBeGreaterThan(0);
    const gone = replaceGuns(n, was, [...was.filter((k) => k !== 'c3'), 'jeu-1'], (i) => ({ n: i, kind: 'tr8', name: 'ajouté', piste: 'bas 0', alt: 1900, on: false, hit: 1, over: 'bas 0' }));
    for (const g of gone) s.forget(g);
    expect(gone).toEqual([lost]);
    expect(n.guns).toHaveLength(78);
    expect(n.guns.map((g) => g.n)).toEqual(n.guns.map((_, i) => i));
    // Le septième a reculé d'un rang : même neige, même panne.
    expect(n.guns[6]).toBe(kept);
    expect(kept.snow).toBe(snow);
    expect(s.open).toEqual([faults[1]]);
    expect(n.guns[77]).toMatchObject({ name: 'ajouté', zone: 2, state: 'off', snow: 0 });
    run(n, cold, 5);
  });
});

describe('nivoculteur : les pannes', () => {
  const ready = () => {
    const n = station();
    firstGuns(n, 3, cold);
    return run(n, cold, 30);
  };

  it('chaque panne laisse un signe, et une alarme peut cacher plusieurs pannes', () => {
    for (const c of CAUSES) {
      expect(Object.keys(c.signs).length).toBeGreaterThan(0);
      for (const k of Object.keys(c.signs)) expect(CHECKS[c.on].map((q) => q.id)).toContain(k);
      // Avec tous les signes, une seule réparation convient.
      const same = CAUSES.filter((o) => o !== c && o.on === c.on && JSON.stringify(o.signs) === JSON.stringify(c.signs));
      expect(same).toEqual([]);
    }
    expect(new Set(CAUSES.map((c) => c.id)).size).toBe(CAUSES.length);
    expect(CAUSES.filter((c) => c.on === 'rubis' && c.alarm === 'Pression d’eau trop basse').length).toBe(3);
  });

  it('les pannes s’enchaînent, sans jamais trop s’empiler', () => {
    const n = ready();
    const s = new Shift('debutant', () => 0.4);
    let seen = 0;
    for (let t = 0; t < 400; t += 0.5) {
      if (s.tick(0.5, n, () => 300)) seen++;
      runNet(n, cold, 0.5);
    }
    expect(seen).toBe(2);
    expect(s.open.length).toBe(2);
    expect(s.open.every((f) => !f.cause.remote)).toBe(true);
    expect(s.open.filter((f) => f.gun).every((f) => f.gun!.state === 'fault' && f.gun!.fault === f)).toBe(true);
  });

  it('elles se répartissent sur tout le domaine, et ne reviennent pas tout de suite au même canon', () => {
    const n = ready();
    let seed = 7;
    const s = new Shift('debutant', () => (seed = (seed * 16807) % 2147483647) / 2147483647);
    // Des canons de plus en plus loin, sur 1,4 km.
    const far = (g: { n: number }) => 60 + g.n * 17;
    const hit: number[] = [];
    for (let i = 0; i < 24; i++) {
      const f = s.breakOne(n, far)!;
      if (f.gun) {
        expect(hit.slice(-3)).not.toContain(f.gun.n);
        hit.push(f.gun.n);
      }
      mend(s, f);
      run(n, cold, 8);
    }
    expect(far({ n: hit[0] })).toBeLessThan(800);
    expect(new Set(hit).size).toBeGreaterThan(hit.length * 0.6);
    expect(hit.some((g) => far({ n: g }) < 500)).toBe(true);
    expect(hit.some((g) => far({ n: g }) > 900)).toBe(true);
  });

  it('en Pro : regarder, choisir la bonne réparation ; une erreur compte', () => {
    const n = ready();
    const s = new Shift('pro', () => 0.3);
    const f = s.breakOne(n, () => 400)!;
    const g = f.gun!;
    const made = g.snow;
    run(n, cold, 5);
    expect(g.state).toBe('fault');
    if (f.cause.effect !== 'half') expect(g.snow).toBeCloseTo(made, 5);
    const odd = CHECKS[g.kind].find((c) => f.cause.signs[c.id])!;
    expect(s.look(f, odd)).toBe(f.cause.signs[odd.id]);
    expect(s.look(f, { id: 'rien', label: '', fine: 'Tout va bien.' })).toBe('Tout va bien.');
    const wrong = fixesFor(f).find((c) => c.id !== f.cause.id)!;
    expect(s.repair(f, wrong.id)).toBe(false);
    expect(s.errors).toBe(1);
    expect(g.fault).toBe(f);
    s.clock = 60;
    expect(s.repair(f, f.cause.id)).toBe(true);
    expect(g.fault).toBeUndefined();
    expect(s.times).toEqual([60 - f.since]);
    run(n, cold, 10);
    expect(g.state).toBe('run');
  });

  it('certaines pannes se réarment depuis l’ordinateur, les autres non', () => {
    const n = ready();
    const s = new Shift('pro', () => 0.5);
    const f = s.breakOne(n, () => 400)!;
    f.cause = CAUSES.find((c) => c.id === 'filtre')!;
    expect(s.rearm(f)).toBe(false);
    f.cause = CAUSES.find((c) => c.id === 'com')!;
    // Il faut attendre avant de réessayer.
    expect(s.rearm(f)).toBe(false);
    s.clock += TIMES.rearm + 1;
    expect(s.rearm(f)).toBe(true);
    expect(s.open).toEqual([]);
  });

  it('une machine en panne s’arrête, et le bilan récompense la vitesse', () => {
    const n = ready();
    const s = new Shift('debutant', () => 0.5);
    let f = s.breakOne(n, () => 400);
    for (let i = 0; i < 6 && !f?.machine; i++) {
      s.clock += 20;
      if (f) mend(s, f);
      run(n, cold, 8);
      f = s.breakOne(n, () => 400);
    }
    expect(f?.machine).toBeDefined();
    expect(nameOf(f!)).toMatch(/Pompe|Compresseur/);
    run(n, cold, 6);
    expect(f!.machine!.speed).toBe(0);
    s.clock += 20;
    mend(s, f!);
    const good = s.report(n);
    expect(good.stars).toBe(3);
    expect(good.open).toBe(0);
    s.breakOne(n, () => 400);
    s.breakOne(n, () => 400);
    s.breakOne(n, () => 400);
    // Tombées à la dernière minute, elles ne comptent pas ; laissées de côté, si.
    expect(s.report(n)).toMatchObject({ stars: 3, open: 3 });
    s.clock += 300;
    expect(s.report(n).stars).toBeLessThan(3);
  });

  it('un canon renversé : d’abord le relever, puis réparer ce qui a cassé', () => {
    for (const level of ['debutant', 'pro'] as const) {
      const n = ready();
      const s = new Shift(level, () => 0.4);
      const g = n.guns[3];
      // Il était déjà en panne : la chute la remplace.
      g.fault = s.breakOne(Object.assign({}, n, { guns: [g] }), () => 100);
      const f = s.topple(g);
      expect(s.open).toEqual([f]);
      expect(g.fault).toBe(f);
      expect([f.down, f.cause.fall, f.cause.on]).toEqual([true, true, g.kind]);
      expect(alarmOf(f, level)).toBe('Canon renversé');
      run(n, cold, 3);
      expect(g.state).toBe('fault');
      // Par terre, rien à réparer, ni de loin.
      expect(s.repair(f, f.cause.id)).toBe(false);
      expect(s.errors).toBe(0);
      expect(s.rearm(f)).toBe(false);
      f.down = false;
      expect(alarmOf(f, level)).toBe(level === 'pro' ? 'Canon renversé' : f.cause.name);
      // On ne propose que ce qu'une chute casse.
      expect(fixesFor(f).length).toBeGreaterThan(1);
      expect(fixesFor(f).every((c) => c.fall)).toBe(true);
      expect(s.repair(f, f.cause.id)).toBe(true);
      expect(s.report(n)).toMatchObject({ lifted: 1, open: 0 });
      // Renversé encore une fois, il redevient une mission.
      expect(s.topple(g).down).toBe(true);
    }
  });

  it('les canons trouvés couchés ne font pas perdre d’étoile, et il en tombe de temps en temps', () => {
    const n = ready();
    let seed = 11;
    const s = new Shift('debutant', () => (seed = (seed * 16807) % 2147483647) / 2147483647);
    let falls = 0;
    for (let i = 0; i < 20; i++) {
      const f = s.breakOne(n, () => 300)!;
      if (f.down) falls++;
      expect(!!f.down).toBe(!!f.cause.fall);
      mend(s, f);
      run(n, cold, 6);
    }
    expect(falls).toBeGreaterThan(1);
    expect(falls).toBeLessThan(6);
    for (const g of n.guns.slice(0, 8)) s.topple(g);
    s.clock += 500;
    expect(s.report(n)).toMatchObject({ stars: 3, open: 8 });
  });
});
