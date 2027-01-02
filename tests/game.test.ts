import { describe, expect, it } from 'vitest';
import { advanceRide, arrival, boardable, cableAt, cableProfile, carriersAt, liftLines, liftSpec, RIDE_TIME, type LiftModel } from '../src/game/lifts';
import { challenges, comboFactor, Discovery, discoverable, formatDistance, formatTime, GRAB_DIRS, grabHow, grabName, medalFor, newAchievements, parseProgress, pickGrab, pisteKey, slideName, slidePoints, statsOf, trickName, trickPoints } from '../src/game/progress';
import { BOARD_GRABS, CRASH, downhill, judge, SKI, SKI_GRABS, SNOWBOARD, SPIN_RATE, startSkier, step, timeToLand, wrap, type Gear, type Grab, type Ground, type Input, type Landing, type Skier, type Surface } from '../src/game/physics';
import { groundTexture, meshHeight, polePositions, snowCap } from '../src/game/scene';
import { buildingStyle, tightBox } from '../src/game/buildings';
import { HARD_HIT, RoundIndex, slideAlong } from '../src/game/collide';
import { carrierGeometry, farCarrier } from '../src/game/liftModels';
import { aroundHeight } from '../src/game/surround';
import { treeSpots, trunkRadius } from '../src/game/trees';
import { crosses, fenceSegments } from '../src/game/planDetails';
import { parseSettings, SIZES } from '../src/game/settings';
import { skateLeg } from '../src/game/skate';
import { Film, FILM, TAP } from '../src/game/film';
import { boxTop, buildParks, kickProfile, moduleLength, ParkGround, parkSites, placed, traceParks, type Box, type Kick, type Park } from '../src/game/park';
import { gatePosts } from '../src/game/parkModels';
import { SKIER_HEIGHT, SkierModel, solveLimb, type Motion } from '../src/game/skierModel';
import * as THREE from 'three';
import {
  borderPieces,
  buildingAt,
  cannonNumber,
  outsideRing,
  cellCenter,
  cellSize,
  departures,
  emptyWorld,
  fillPolygon,
  FOREST,
  Frame,
  groundOf,
  hasPisteZones,
  heightAt,
  groomRelief,
  heightAt as altitudeAt,
  pisteEdges,
  setRelief,
  trueAltitude,
  landingSpot,
  PISTE,
  pisteAt,
  playBbox,
  SNOW,
  paintWorld,
  type GameSource,
  type World,
  snowCover,
} from '../src/game/world';

/** Une pente régulière vers le sud : `slope` mètres de descente par mètre. */
function slopeGround(slope: number, surface: Surface = 'piste', size = 5000): Ground {
  return {
    height: (_x, y) => 2000 + y * slope,
    surface: () => surface,
    inside: (x, y) => Math.abs(x) < size && Math.abs(y) < size,
  };
}

const none: Input = { steer: 0, brake: false, push: false };
const south = Math.PI;

function run(s: Skier, ground: Ground, seconds: number, input: Input = none): Skier {
  for (let t = 0; t < seconds; t += 1 / 60) s = step(s, input, 1 / 60, ground);
  return s;
}

describe('jeu : glisse du skieur', () => {
  it('la pente fait descendre, et l’air limite la vitesse', () => {
    const g = slopeGround(0.35);
    const s = run(startSkier(0, 0, south, g), g, 40);
    expect(s.y).toBeLessThan(-300);
    // Vitesse limite raisonnable sur une piste rouge (entre 50 et 110 km/h).
    expect(s.speed * 3.6).toBeGreaterThan(50);
    expect(s.speed * 3.6).toBeLessThan(110);
    expect(s.z).toBeCloseTo(g.height(s.x, s.y), 3);
  });

  it('sur une simple bosse, un virage ou la recherche de vitesse ne lancent pas de figure', () => {
    // Une rupture de pente nette : on décolle sans l'avoir demandé, deux secondes environ.
    const g: Ground = { ...slopeGround(0), height: (_x, y) => (y > 0 ? 2000 + y * 0.1 : 2000 + y * 0.9) };
    for (const input of [{ ...none, push: true }, { ...none, steer: 0.2, push: true }]) {
      let s: Skier = { ...startSkier(0, 25, south, g), speed: 17 };
      let flew = 0;
      let turned = 0;
      for (let t = 0; t < 4; t += 1 / 60) {
        s = step(s, input, 1 / 60, g);
        if (s.air) flew += 1 / 60;
        turned = Math.max(turned, Math.abs(s.spin), Math.abs(s.flip));
      }
      expect(flew).toBeGreaterThan(0.4);
      expect(turned).toBe(0);
    }
    // Commande lâchée puis reprise en l'air : la figure part.
    const deep: Ground = { ...g, height: (_x, y) => (y > 0 ? 2000 + y * 0.05 : 2000 + y * 1.6) };
    let s: Skier = { ...startSkier(0, 25, south, deep), speed: 20 };
    let air = 0;
    let most = 0;
    for (let t = 0; t < 4; t += 1 / 60) {
      if (s.air) air += 1 / 60;
      s = step(s, { ...none, steer: s.air && air > 0.4 ? 1 : 0 }, 1 / 60, deep);
      most = Math.max(most, Math.abs(s.spin));
    }
    expect(most).toBeGreaterThan(0.5);
  });

  it('arrêté face à la montée, avancer le fait se tourner vers la descente et repartir', () => {
    const g = slopeGround(0.5);
    for (const heading of [0, 0.4, -0.6]) {
      const s = run(startSkier(0, 0, heading, g), g, 7, { ...none, push: true });
      expect(Math.hypot(s.x, s.y)).toBeGreaterThan(10);
    }
    // À plat, il part tout droit.
    const flat = run(startSkier(0, 0, 0.4, slopeGround(0)), slopeGround(0), 3, { ...none, push: true });
    expect(flat.heading).toBeCloseTo(0.4, 2);
  });

  it('contre un mur, on glisse le long ; seul un choc de face est dur', () => {
    const g = slopeGround(0);
    // Un mur au nord, le skieur va vers le nord-est.
    const s: Skier = { ...startSkier(0, 0, Math.PI / 4, g), speed: 6 };
    const hit = slideAlong(s, 0, -1);
    expect(hit).toBeCloseTo(6 * Math.SQRT1_2, 5);
    expect(hit).toBeLessThan(HARD_HIT);
    const vy = s.speed * Math.cos(s.heading) - s.side * Math.sin(s.heading);
    const vx = s.speed * Math.sin(s.heading) + s.side * Math.cos(s.heading);
    expect(vy).toBeLessThan(0.3);
    expect(vx).toBeGreaterThan(3.5);
    // De face et lancé : le choc est dur ; en s'éloignant du mur, aucun choc.
    expect(slideAlong({ ...startSkier(0, 0, 0, g), speed: 12 }, 0, -1)).toBeGreaterThan(HARD_HIT);
    expect(slideAlong({ ...startSkier(0, 0, south, g), speed: 12 }, 0, -1)).toBe(0);
  });

  it('trouve le tronc ou le pylône touché, même au bord d’une case', () => {
    const ix = new RoundIndex([[11.9, 0, 0.4], [30, 30, 0.6]]);
    expect(ix.hit(12.3, 0, 0.3)).toEqual([11.9, 0, 0.4]);
    expect(ix.hit(13, 0, 0.3)).toBeUndefined();
    expect(ix.hit(29.4, 30, 0.35)).toEqual([30, 30, 0.6]);
  });

  it('la poudreuse et la forêt freinent plus que la piste', () => {
    const speed = (surface: Surface) => run(startSkier(0, 0, south, slopeGround(0.3, surface)), slopeGround(0.3, surface), 30).speed;
    const piste = speed('piste');
    const snow = speed('snow');
    const forest = speed('forest');
    expect(snow).toBeLessThan(piste * 0.8);
    expect(forest).toBeLessThan(snow * 0.6);
    expect(forest).toBeGreaterThan(0);
  });

  it('freiner arrête le skieur, et on ne recule pas face à la montée', () => {
    const g = slopeGround(0.15);
    let s = run(startSkier(0, 0, south, g), g, 10);
    expect(s.speed).toBeGreaterThan(5);
    s = run(s, g, 15, { steer: 0, brake: true, push: false });
    expect(s.speed).toBeLessThan(0.5);
    const up = run(startSkier(0, 0, 0, g), g, 5);
    expect(up.speed).toBe(0);
    expect(up.y).toBeCloseTo(0, 5);
  });

  it('freiner garde la trajectoire : tout droit dans la pente, et en traversée', () => {
    for (const gear of [SKI, SNOWBOARD])
      for (const steep of [0.15, 0.35, 0.7])
        for (const heading of [south, south + 0.5, south - 0.9]) {
          const g = slopeGround(steep);
          let s: Skier = { ...startSkier(0, 0, heading, g), speed: 20 };
          let off = 0;
          for (let t = 0; t < 12 && s.speed > 0.3; t += 1 / 60) {
            s = step(s, { steer: 0, brake: true, push: false }, 1 / 60, g, gear);
            // Écart de côté par rapport à la ligne de départ, et skis toujours dans la trace.
            off = Math.max(off, Math.abs(s.x * Math.cos(heading) - s.y * Math.sin(heading)));
            expect(Math.abs(wrap(s.heading - heading))).toBeLessThan(0.02);
            expect(Math.abs(s.side)).toBeLessThan(0.1);
          }
          expect(off).toBeLessThan(0.3);
          // Même dans du raide, il s'arrête : en moins de 90 m à 72 km/h.
          expect(s.speed).toBeLessThan(0.5);
          expect(Math.hypot(s.x, s.y)).toBeLessThan(90);
        }
  });

  it('tourner change la direction ; pousser fait avancer sur le plat', () => {
    const flat = slopeGround(0);
    const s = run(startSkier(0, 0, 0, flat), flat, 1, { steer: 1, brake: false, push: false });
    expect(s.heading).toBeGreaterThan(2);
    const p = run(startSkier(0, 0, 0, flat), flat, 3, { steer: 0, brake: false, push: true });
    expect(p.y).toBeGreaterThan(4);
    expect(p.speed).toBeGreaterThan(2);
  });

  it('on s’arrête au bord de la zone jouable', () => {
    const g = slopeGround(0.4, 'piste', 200);
    const s = run(startSkier(0, 0, south, g), g, 30);
    expect(s.y).toBeGreaterThan(-200);
    expect(s.speed).toBe(0);
  });

  it('une rupture de pente nette fait décoller, puis on retombe sur la neige', () => {
    // Replat puis falaise douce : le sol plonge brusquement à y < 0.
    const g: Ground = {
      height: (_x, y) => (y > 0 ? 2000 + y * 0.1 : 2000 + y * 0.9),
      surface: () => 'piste',
      inside: () => true,
    };
    let s: Skier = { ...startSkier(0, 60, south, g), speed: 22 };
    let flew = false;
    for (let i = 0; i < 600; i++) {
      s = step(s, none, 1 / 60, g);
      if (s.air) flew = true;
    }
    expect(flew).toBe(true);
    expect(s.air).toBe(false);
    expect(s.z).toBeCloseTo(g.height(s.x, s.y), 3);
  });

  it('la direction de la pente est vers le bas', () => {
    expect(Math.cos(downhill(slopeGround(0.3), 0, 0))).toBeCloseTo(-1, 5);
  });

  it('en traversée, les carres tiennent ; dans une pente très raide, elles lâchent', () => {
    const g = slopeGround(0.3);
    const east = run({ ...startSkier(0, 0, Math.PI / 2, g), speed: 8 }, g, 5);
    const fall = run({ ...startSkier(0, 0, south, g), speed: 8 }, g, 5);
    expect(east.x).toBeGreaterThan(10);
    expect(east.speed).toBeLessThan(fall.speed * 0.5);
    expect(Math.abs(east.y)).toBeLessThan(0.3);
    // Arrêté en travers de la pente : on reste en place, comme un skieur sur ses carres.
    const still = run(startSkier(0, 0, Math.PI / 2, g), g, 3);
    expect(Math.hypot(still.x, still.y)).toBeLessThan(0.2);
    const steep = slopeGround(1.6, 'snow');
    const slide = run({ ...startSkier(0, 0, Math.PI / 2, steep), speed: 5 }, steep, 2);
    expect(slide.y).toBeLessThan(-1);
  });

  it('virage coupé : la trace suit les skis sans perdre de vitesse, et le skieur s’incline', () => {
    const g = slopeGround(0);
    let s: Skier = { ...startSkier(0, 0, 0, g), speed: 10 };
    let tilt = 0;
    for (let t = 0; t < 0.5; t += 1 / 60) {
      s = step(s, { steer: 0.35, brake: false, push: false }, 1 / 60, g);
      tilt = Math.max(tilt, s.turnG);
    }
    expect(s.heading).toBeGreaterThan(0.3);
    expect(Math.abs(s.side)).toBeLessThan(1);
    expect(s.speed).toBeGreaterThan(9);
    expect(tilt).toBeGreaterThan(0.3);
  });

  it('un virage freiné (dérapé) ralentit plus qu’un virage coupé', () => {
    const g = slopeGround(0);
    const go = (brake: boolean) => run({ ...startSkier(0, 0, 0, g), speed: 15 }, g, 1, { steer: 1, brake, push: false }).speed;
    expect(go(true)).toBeLessThan(go(false) * 0.85);
  });

  it('accélérer en boule va plus vite que se laisser glisser', () => {
    const g = slopeGround(0.3);
    const free = run(startSkier(0, 0, south, g), g, 25);
    const tuck = run(startSkier(0, 0, south, g), g, 25, { steer: 0, brake: false, push: true });
    expect(tuck.speed).toBeGreaterThan(free.speed * 1.1);
  });

  it('sauter : on s’arme, on décolle en relâchant, on fait un 360 et on retombe bien', () => {
    const g = slopeGround(0.1);
    let s: Skier = { ...startSkier(0, 0, south, g), speed: 10 };
    s = run(s, g, 0.4, { steer: 0, brake: false, push: false, jump: true });
    expect(s.charge).toBeGreaterThan(0.9);
    expect(s.air).toBe(false);
    s = step(s, none, 1 / 60, g);
    expect(s.air).toBe(true);
    // Tourner pendant le saut, le temps d'un tour complet, puis attendre la réception.
    const turn = (2 * Math.PI) / SPIN_RATE;
    s = run(s, g, turn, { steer: 1, brake: false, push: false });
    let landing: Landing | undefined;
    for (let i = 0; i < 300 && !landing; i++) {
      s = step(s, none, 1 / 60, g);
      landing = s.landing;
    }
    expect(landing).toBeDefined();
    expect(landing!.air).toBeGreaterThan(0.6);
    expect(Math.abs(landing!.spin)).toBe(360);
    expect(landing!.clean).toBe(true);
    expect(s.fallen).toBe(0);
  });

  it('une image de durée nulle (reprise après une pause) ne change rien', () => {
    const g = slopeGround(0.35);
    const s: Skier = { ...startSkier(0, 0, south, g), speed: 10 };
    expect(step(s, none, 0, g)).toEqual(s);
  });

  it('une bosse nette : on part dans l’élan au bout, on peut tenir un grab, et le salto est jugé', () => {
    // Une rampe de neige de 9 m qui s'arrête net, vers le sud.
    const bump = (y: number) => (y > -30 || y < -39 ? 0 : 2 * ((-30 - y) / 9) ** 1.9);
    const base = slopeGround(0.35);
    const g: Ground = { ...base, height: (x, y) => base.height(x, y) + bump(y) };
    let s: Skier = { ...startSkier(0, 0, south, g), speed: 14 };
    let landing: Landing | undefined;
    let flight = 0;
    for (let i = 0; i < 600 && !landing; i++) {
      s = step(s, { ...none, grab: 'mute' }, 1 / 60, g);
      if (s.air) flight = Math.max(flight, s.airTime);
      landing = s.landing;
    }
    expect(flight).toBeGreaterThan(0.7);
    expect(landing).toMatchObject({ clean: true, grab: 'mute' });
    expect(landing!.grabTime).toBeGreaterThan(0.5);
  });

  it('un 180 fait continuer en marche arrière (switch), et un autre en ressort', () => {
    const g = slopeGround(0.1);
    const half = (from: Skier) => {
      let s = run(from, g, 0.4, { ...none, jump: true });
      s = step(s, none, 1 / 60, g);
      s = run(s, g, Math.PI / SPIN_RATE, { ...none, steer: 1 });
      for (let i = 0; i < 300 && !s.landing; i++) s = step(s, none, 1 / 60, g);
      return s;
    };
    const one = half({ ...startSkier(0, 0, south, g), speed: 10 });
    expect(one.fakie).toBe(true);
    expect(Math.abs(one.landing!.spin)).toBe(180);
    const two = half({ ...one, landing: undefined });
    expect(two.landing!.from).toBe(true);
    expect(two.fakie).toBe(false);
  });

  /** Un saut bien armé à `v` m/s : jusqu'à la réception. */
  const leap = (ground: Ground, v: number, air: (t: number) => Partial<Input> = () => ({}), gear: Gear = SKI, start = 0) => {
    let s: Skier = { ...startSkier(0, start, south, ground), speed: v };
    for (let i = 0; i < 24; i++) s = step(s, { ...none, jump: true }, 1 / 60, ground, gear);
    let top = 0;
    let first: Skier | undefined;
    for (let i = 0; i < 400; i++) {
      s = step(s, { ...none, ...(s.air ? air(s.airTime) : {}) }, 1 / 60, ground, gear);
      if (s.landing) return { s, landing: s.landing, top, first: first! };
      if (s.air) first ??= s;
      if (s.air) top = Math.max(top, s.z - ground.height(s.x, s.y));
    }
    throw new Error('jamais retombé');
  };

  it('un saut dans la pente garde l’élan vers le bas : pas d’envolée de dix mètres', () => {
    // Même impulsion : un peu plus d'un mètre sur le plat, quelques mètres au plus dans le raide.
    const flat = leap(slopeGround(0), 16);
    expect(flat.top).toBeGreaterThan(0.9);
    expect(flat.top).toBeLessThan(1.6);
    for (const [slope, v] of [[0.25, 16], [0.45, 20], [0.7, 24]]) {
      const j = leap(slopeGround(slope), v);
      expect(j.landing.clean).toBe(true);
      expect(j.top).toBeLessThan(4.2);
      expect(j.landing.air).toBeGreaterThan(1.1);
      expect(j.landing.air).toBeLessThan(1.9);
      // Retombé dans la même pente, on repart aussi vite, à peu de chose près.
      expect(Math.abs(j.s.speed - v)).toBeLessThan(v * 0.16);
    }
  });

  it('une rupture de pente donne bien plus d’air que la même pente régulière', () => {
    const lip: Ground = { ...slopeGround(0), height: (_x, y) => (y > 0 ? 2000 + y * 0.15 : 2000 + y * 0.45) };
    // Le saut part juste au bord.
    expect(leap(lip, 16, undefined, SKI, 6.8).landing.air).toBeGreaterThan(leap(slopeGround(0.45), 16).landing.air + 0.3);
  });

  it('la réception : douce dans la pente, dure sur le plat, chute de trop haut', () => {
    const drop = (slope: number, z: number, vz = 0): Skier => {
      const g = slopeGround(slope);
      let s: Skier = { ...startSkier(0, 0, south, g), speed: 14, air: true, airTime: 0.5, vz };
      s.z += z;
      for (let i = 0; i < 400 && !s.landing; i++) s = step(s, none, 1 / 60, g);
      return s;
    };
    // La même trajectoire (on tombe à 7 m/s), dans une pente ou sur un replat.
    const soft = drop(0.45, 0.1, -7);
    const hard = drop(0, 0.1, -7);
    expect(soft.landing!.impact!).toBeLessThan(hard.landing!.impact! * 0.3);
    expect(soft.speed).toBeGreaterThan(hard.speed);
    expect(drop(0, 7).landing).toMatchObject({ clean: true, rough: true });
    expect(drop(0, 7).wobble).toBeGreaterThan(0);
    const crash = drop(0, 12);
    expect(crash.landing!.impact!).toBeGreaterThan(CRASH);
    expect(crash.landing!.clean).toBe(false);
    expect(crash.fallen).toBeGreaterThan(0);
  });

  it('sauter en virage lance la vrille ; ramassé on tourne plus vite, bras ouverts moins', () => {
    const g = slopeGround(0.4);
    let s: Skier = { ...startSkier(0, 0, south, g), speed: 14 };
    for (let i = 0; i < 24; i++) s = step(s, { ...none, jump: true }, 1 / 60, g);
    s = step(s, { ...none, steer: 1 }, 1 / 60, g);
    expect(s.air).toBe(true);
    expect(s.spinV).toBeGreaterThan(SPIN_RATE * 0.4);
    const turn = (grab?: Grab) => leap(g, 14, (t) => (t < 0.8 ? { steer: 1, grab } : { grab })).landing;
    const spun = (grab?: Grab) => {
      let k: Skier = { ...startSkier(0, 0, south, g), speed: 14, air: true, vz: 6, airTime: 0.3 };
      for (let i = 0; i < 40; i++) k = step(k, { ...none, steer: 1, grab }, 1 / 60, g);
      return k.spin;
    };
    expect(spun('mute')).toBeGreaterThan(spun() * 1.05);
    expect(spun('eagle')).toBeLessThan(spun() * 0.85);
    expect(turn('safety')).toMatchObject({ clean: true, grab: 'safety' });
  });

  it('un 360 et un salto se bouclent dans un saut ordinaire, à skis comme en snowboard', () => {
    for (const gear of [SKI, SNOWBOARD]) {
      const g = slopeGround(0.35);
      expect(leap(g, 15, (t) => ({ steer: t < 0.8 ? 1 : 0 }), gear).landing).toMatchObject({ clean: true, spin: 360 });
      expect(leap(g, 15, (t) => ({ brake: t > 0.02 && t < 0.85 }), gear).landing).toMatchObject({ clean: true, flips: -1 });
      expect(leap(g, 15, (t) => ({ push: t > 0.02 && t < 0.85 }), gear).landing).toMatchObject({ clean: true, flips: 1 });
    }
  });

  it('un salto lancé se termine tout seul, un salto à peine amorcé se redresse', () => {
    const g = slopeGround(0.35);
    // Commande lâchée après 0,55 s : plus d'un tiers de tour est fait, l'élan finit le tour.
    expect(leap(g, 16, (t) => ({ brake: t > 0.02 && t < 0.55 })).landing).toMatchObject({ clean: true, flips: -1 });
    expect(leap(g, 16, (t) => ({ push: t > 0.02 && t < 0.15 })).landing).toMatchObject({ clean: true, flips: 0 });
  });

  it('une réception de travers fait tomber', () => {
    expect(judge(Math.PI / 2, 0, 1).clean).toBe(false);
    expect(judge(0, Math.PI, 1).clean).toBe(false);
    expect(judge(Math.PI, 0, 1)).toMatchObject({ clean: true, switch: true, spin: 180 });
    expect(judge(-2 * Math.PI - 0.3, -2 * Math.PI, 1)).toMatchObject({ clean: true, spin: -360, flips: -1 });
  });

  it('les réglages des skis sont cohérents', () => {
    expect(SKI.mu.piste).toBeLessThan(SKI.mu.snow);
    expect(SKI.mu.snow).toBeLessThan(SKI.mu.forest);
  });
});

describe('jeu : le domaine', () => {
  const frame = new Frame(0.58, 42.76);
  const ll = (x: number, y: number) => frame.toLngLat(x, y);
  const square = (x0: number, y0: number, x1: number, y1: number) => [[ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)]];

  it('repère local : aller-retour en mètres', () => {
    const [lng, lat] = frame.toLngLat(1234.5, -987.25);
    const [x, y] = frame.toLocal(lng, lat);
    expect(x).toBeCloseTo(1234.5, 6);
    expect(y).toBeCloseTo(-987.25, 6);
    // Un dixième de degré de latitude ≈ 11,1 km.
    const [, y1] = frame.toLocal(0.58, 42.86);
    expect(y1 / 1000).toBeGreaterThan(11);
    expect(y1 / 1000).toBeLessThan(11.2);
  });

  it('remplit un polygone (avec trou) et une bande autour d’un tracé', () => {
    const w = emptyWorld(frame, [-100, -100, 100, 100], 4);
    let n = 0;
    fillPolygon(
      w,
      [
        [[-40, -40], [40, -40], [40, 40], [-40, 40]],
        [[-20, -20], [20, -20], [20, 20], [-20, 20]],
      ],
      () => n++,
    );
    // 80 × 80 m moins 40 × 40 m, en cases de 16 m².
    expect(n * 16).toBeGreaterThan(4500);
    expect(n * 16).toBeLessThan(5100);
  });

  it('pistes en zone, pistes en tracé, forêt et remontées', () => {
    const src: GameSource = {
      area: [...ll(-500, -500), ...ll(500, 500)] as [number, number, number, number],
      pistes: [
        // Un tracé qui sort des bordures : seules les bordures comptent.
        { name: 'Les Marmottes', kind: 'bleue', areas: [square(-100, -200, 0, 200)], lines: [[ll(-50, 300), ll(-50, -300)]] },
        { name: 'Le Lac', kind: 'rouge', areas: [], lines: [[ll(200, 200), ll(200, -200)]] },
        { name: 'Luge', kind: 'fun:luge', areas: [square(-300, -50, -250, 50)], lines: [] },
      ],
      lifts: [{ name: 'Céciré', kind: 'chair_lift', line: [ll(100, -300), ll(100, 300)] }],
      forests: [square(300, -300, 450, 300)],
    };
    const b = playBbox(frame, src, 50);
    expect(b[0]).toBeCloseTo(-350, 0);
    expect(b[3]).toBeCloseTo(350, 0);
    const w = emptyWorld(frame, [-480, -480, 480, 480], cellSize([-480, -480, 480, 480]));
    // Une pente vers le sud.
    for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 2000 - r * 2;
    paintWorld(w, src);
    expect(pisteAt(w, -50, 0)?.name).toBe('Les Marmottes');
    expect(pisteAt(w, -50, 260)).toBeUndefined();
    // Bordures : le contour de la zone seulement.
    expect(w.borders.filter((b) => b.piste === 1 && !b.open)).toHaveLength(1);
    expect(w.borders.filter((b) => b.piste === 2)).toHaveLength(0);
    // Le plan a des bordures : le tracé seul du Lac (un doublon) ne compte pas.
    expect(pisteAt(w, 210, 0)).toBeUndefined();
    expect(pisteAt(w, -270, 0)?.kind).toBe('fun:luge');
    const g = groundOf(w);
    expect(g.surface(-50, 0)).toBe('piste');
    expect(g.surface(380, 0)).toBe('forest');
    expect(g.surface(-200, 300)).toBe('snow');
    expect(w.surf.includes(PISTE) && w.surf.includes(FOREST) && w.surf.includes(SNOW)).toBe(true);
    expect(heightAt(w, 0, 100)).toBeGreaterThan(heightAt(w, 0, -100));
    const d = departures(w, src);
    // Le haut de la remontée (au nord, plus haut), un peu au-delà de la gare.
    const lift = d.find((x) => x.type === 'lift')!;
    expect(lift.label).toBe('Céciré');
    expect(lift.y).toBeGreaterThan(300);
    // Le haut de chaque piste nommée (avec ses bordures), mais pas les espaces ludiques.
    expect(d.filter((x) => x.type === 'piste').map((x) => x.label).sort()).toEqual(['Les Marmottes']);
    // On part un peu sous le haut de la piste, dans la pente et toujours sur la piste.
    const top = d.find((x) => x.type === 'piste')!;
    expect(pisteAt(w, top.x, top.y)?.name).toBe('Les Marmottes');
    expect(top.alt).toBeLessThan(heightAt(w, -50, 200));
    expect(d[0].alt).toBeGreaterThanOrEqual(d[d.length - 1].alt);
  });

  it('sans aucune bordure sur le plan, les tracés seuls font une bande bordée des deux côtés', () => {
    const src: GameSource = {
      area: [...ll(-500, -500), ...ll(500, 500)] as [number, number, number, number],
      pistes: [{ name: 'Le Lac', kind: 'rouge', areas: [], lines: [[ll(200, 200), ll(200, -200)]] }],
      lifts: [],
      forests: [],
    };
    const w = emptyWorld(frame, [-480, -480, 480, 480], 4);
    paintWorld(w, src);
    expect(pisteAt(w, 210, 0)?.name).toBe('Le Lac');
    expect(pisteAt(w, 230, 0)).toBeUndefined();
    const lac = w.borders.filter((b) => b.piste === 1);
    expect(lac).toHaveLength(2);
    expect(lac.every((b) => b.open)).toBe(true);
    expect(lac.map((b) => Math.round(b.ring[0][0])).sort((a, b) => a - b)).toEqual([186, 214]);
  });

  it('les canons à neige du plan sont posés dans le jeu', () => {
    const src: GameSource = {
      area: [...ll(-500, -500), ...ll(500, 500)] as [number, number, number, number],
      pistes: [],
      lifts: [],
      forests: [],
      cannons: [
        { coord: ll(10, 20), kind: 'snow_lance' },
        { coord: ll(-50, 0), kind: 'snow_cannon', height: 4 },
        { coord: ll(5000, 0), kind: 'snow_lance' },
      ],
    };
    const w = emptyWorld(frame, [-480, -480, 480, 480], 4);
    paintWorld(w, src);
    expect(w.cannons).toHaveLength(2);
    expect(w.cannons[0]).toMatchObject({ kind: 'snow_lance', height: 9 });
    expect(w.cannons[0].x).toBeCloseTo(10, 0);
    expect(w.cannons[1]).toMatchObject({ kind: 'snow_cannon', height: 4 });
  });

  it('perches partout, ventilateurs pour les numéros du domaine', () => {
    expect(cannonNumber('57')).toBe(57);
    expect(cannonNumber('BP179')).toBe(179);
    expect(cannonNumber('record')).toBeUndefined();
    const src: GameSource = {
      area: [...ll(-500, -500), ...ll(500, 500)] as [number, number, number, number],
      pistes: [],
      lifts: [],
      forests: [],
      cannons: [
        { coord: ll(0, 0), kind: 'snow_cannon', height: 3, name: '12' },
        { coord: ll(10, 0), kind: 'snow_cannon', height: 3, name: '57' },
        { coord: ll(20, 0), kind: 'snow_lance', name: 'BP179' },
        { coord: ll(30, 0), kind: 'snow_lance', height: 7, name: '221' },
        { coord: ll(40, 0), kind: 'snow_lance', height: 7, name: '13' },
      ],
    };
    const w = emptyWorld(frame, [-480, -480, 480, 480], 4);
    paintWorld(w, src);
    expect(w.cannons.map((c) => [c.num, c.kind, c.height])).toEqual([
      [12, 'snow_lance', 9],
      [57, 'snow_cannon', 3],
      [179, 'snow_cannon', 4],
      [221, 'snow_cannon', 4],
      [13, 'snow_lance', 7],
    ]);
  });

  it('les bâtiments de l’Éditeur : à leur hauteur, sans sapins dedans, et l’on ne passe pas au travers', () => {
    const src: GameSource = {
      area: [...ll(-500, -500), ...ll(500, 500)] as [number, number, number, number],
      pistes: [],
      lifts: [],
      forests: [square(-200, -200, 200, 200)],
      buildings: [{ ring: square(-10, -10, 10, 10)[0] }, { ring: square(50, 50, 60, 70)[0], height: 14 }],
    };
    const w = emptyWorld(frame, [-480, -480, 480, 480], 4);
    paintWorld(w, src);
    expect(w.buildings.map((b) => b.height)).toEqual([8, 14]);
    expect(groundOf(w).surface(0, 0)).not.toBe('forest');
    expect(groundOf(w).surface(100, -100)).toBe('forest');
    expect(buildingAt(w, 2, 3)).toBe(w.buildings[0]);
    expect(buildingAt(w, 30, 3)).toBeUndefined();
    const [x, y] = outsideRing(w.buildings[0].ring, 8, 1);
    expect(buildingAt(w, x, y)).toBeUndefined();
    expect(x).toBeCloseTo(10.5, 1);
  });

  it('les jalons : au bord extérieur, jamais entre deux pistes voisines, haut orange à droite', () => {
    // Deux pistes séparées de 6 m de neige : elles se skient comme une seule.
    const src: GameSource = {
      area: [...ll(-500, -500), ...ll(500, 500)] as [number, number, number, number],
      pistes: [
        { name: 'Ouest', kind: 'bleue', areas: [square(-100, -200, 0, 200)], lines: [] },
        { name: 'Est', kind: 'rouge', areas: [square(6, -200, 80, 200)], lines: [] },
      ],
      lifts: [],
      forests: [],
    };
    const w = emptyWorld(frame, [-480, -480, 480, 480], 4);
    // Pente vers le sud.
    for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 2000 - r * 2;
    paintWorld(w, src);
    const poles = polePositions(w).filter((p) => Math.abs(p.y) < 150);
    expect(poles.length).toBeGreaterThan(10);
    // Aucun jalon dans l'espace entre les deux pistes, ni sur une piste.
    expect(poles.some((p) => p.x > -10 && p.x < 16)).toBe(false);
    expect(poles.some((p) => pisteAt(w, p.x, p.y))).toBe(false);
    // En descendant vers le sud, la droite est à l'ouest.
    const west = poles.filter((p) => p.x < -90);
    const east = poles.filter((p) => p.x > 70);
    expect(west.length).toBeGreaterThan(4);
    expect(east.length).toBeGreaterThan(4);
    expect(west.every((p) => p.right)).toBe(true);
    expect(east.every((p) => !p.right)).toBe(true);
  });

  it('une zone hors-piste du KMZ reste en neige non damée', () => {
    const src: GameSource = {
      area: [...ll(-500, -500), ...ll(500, 500)] as [number, number, number, number],
      pistes: [
        { name: 'Bleue', kind: 'bleue', areas: [square(-100, -200, 0, 200)], lines: [] },
        { name: 'Vallon', kind: 'horspiste', areas: [square(100, -200, 200, 200)], lines: [] },
      ],
      lifts: [],
      forests: [],
    };
    const w = emptyWorld(frame, [-480, -480, 480, 480], 4);
    paintWorld(w, src);
    expect(pisteAt(w, -50, 0)?.name).toBe('Bleue');
    expect(pisteAt(w, 150, 0)).toBeFalsy();
  });

  it('les bordures ne se croisent pas : seul le bord du domaine skiable est dessiné', () => {
    // Deux pistes qui se chevauchent (une bleue, une rouge qui empiète dessus).
    const src: GameSource = {
      area: [...ll(-500, -500), ...ll(500, 500)] as [number, number, number, number],
      pistes: [
        { name: 'Bleue', kind: 'bleue', areas: [square(-100, -200, 0, 200)], lines: [] },
        { name: 'Rouge', kind: 'rouge', areas: [square(-40, -100, 60, 100)], lines: [] },
      ],
      lifts: [],
      forests: [],
    };
    const w = emptyWorld(frame, [-480, -480, 480, 480], 4);
    paintWorld(w, src);
    const pieces = borderPieces(w);
    const all = pieces.flatMap((p) => p.pts.map((q) => ({ piste: p.piste, x: q[0], y: q[1] })));
    // Le bord de la rouge qui passe au milieu de la bleue (x = −40) n'est pas dessiné…
    expect(all.some((q) => q.piste === 2 && Math.abs(q.x + 40) < 2 && Math.abs(q.y) < 80)).toBe(false);
    // … ni celui de la bleue qui passe dans la rouge (x = 0).
    expect(all.some((q) => q.piste === 1 && Math.abs(q.x) < 2 && Math.abs(q.y) < 80)).toBe(false);
    // Mais le bord extérieur, oui : la bleue à gauche, la rouge à droite.
    expect(all.some((q) => q.piste === 1 && Math.abs(q.x + 100) < 2 && Math.abs(q.y) < 50)).toBe(true);
    expect(all.some((q) => q.piste === 2 && Math.abs(q.x - 60) < 2 && Math.abs(q.y) < 50)).toBe(true);
  });

  it('les bordures collent au relief tel qu’il est dessiné', () => {
    const w = emptyWorld(frame, [-200, -200, 200, 200], 4);
    for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 2000 + Math.sin(c / 3) * 10 + r * r * 0.01;
    for (const [c, r] of [
      [0, 0],
      [4, 6],
      [10, 2],
      [w.cols - 1, w.rows - 1],
    ]) {
      const [x, y] = cellCenter(w, c, r);
      expect(meshHeight(w, x, y, 2)).toBeCloseTo(w.h[r * w.cols + c], 4);
    }
    // Au milieu d'un carré de 2 × 2 cases : sur la diagonale, moyenne des deux coins qu'elle relie.
    const [x, y] = cellCenter(w, 5, 5);
    expect(meshHeight(w, x, y, 2)).toBeCloseTo((w.h[4 * w.cols + 6] + w.h[6 * w.cols + 4]) / 2, 4);
  });

  it('taille des cases : 4 m, ou plus grand pour un très grand domaine', () => {
    expect(cellSize([0, 0, 3000, 2000])).toBe(4);
    expect(cellSize([0, 0, 8800, 2000])).toBeCloseTo(8, 5);
  });
});

describe('jeu : remontées', () => {
  const frame = new Frame(0.58, 42.76);
  const ll = (x: number, y: number) => frame.toLngLat(x, y);
  const world = (lifts: GameSource['lifts']) => {
    const src: GameSource = { area: [...ll(-600, -600), ...ll(600, 600)] as [number, number, number, number], pistes: [], lifts, forests: [] };
    const w = emptyWorld(frame, [-600, -600, 600, 600], 4);
    // Le nord est plus haut.
    for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 2000 - r * 2;
    paintWorld(w, src);
    return w;
  };

  it('le câble va du bas vers le haut, même tracé à l’envers', () => {
    const w = world([{ name: 'Céciré', kind: 'chair_lift', line: [ll(0, 400), ll(0, -400)] }]);
    const [l] = liftLines(w);
    expect(l.type).toBe('chair');
    expect(l.pts[0][1]).toBeLessThan(l.pts[l.pts.length - 1][1]);
    expect(l.length).toBeGreaterThan(800);
    // Câble bas dans les gares, à sa hauteur en haut des pylônes, et jamais trop près de la neige en ligne.
    const above = (i: number) => l.pts[i][2] - heightAt(w, l.pts[i][0], l.pts[i][1]);
    expect(above(0)).toBeCloseTo(l.station, 1);
    expect(above(l.pts.length - 1)).toBeCloseTo(l.station, 1);
    expect(l.pylons.length).toBeGreaterThan(2);
    // Les premiers pylônes sont plus bas (le câble descend en douceur vers la gare), les autres à leur hauteur.
    const toEnd = (i: number) => Math.min(l.dist[i], l.length - l.dist[i]);
    for (const i of l.pylons) {
      if (toEnd(i) > 70) expect(above(i)).toBeCloseTo(l.height, 1);
      else expect(above(i)).toBeGreaterThan(l.station);
    }
    for (let i = 0; i < l.pts.length; i++) if (toEnd(i) > 75) expect(above(i)).toBeGreaterThan(5.9);
    const tops = [0, ...l.pylons, l.pts.length - 1];
    for (let i = 1; i < tops.length; i++) expect(l.dist[tops[i]] - l.dist[tops[i - 1]]).toBeLessThan(320);
    // Pas de cassure : à chaque pylône, le câble change de pente sans à-coup.
    for (const i of l.pylons) {
      const slope = (a: number, b: number) => Math.atan2(l.pts[b][2] - l.pts[a][2], Math.hypot(l.pts[b][0] - l.pts[a][0], l.pts[b][1] - l.pts[a][1]));
      expect(Math.abs(slope(i - 1, i) - slope(i, i + 1))).toBeLessThan(0.3);
    }
    const mid = cableAt(l, l.length / 2);
    expect(Math.abs(mid.y)).toBeLessThan(10);
    expect(Math.cos(mid.heading)).toBeCloseTo(1, 5);
    // À droite en montant vers le nord : à l'est.
    expect(cableAt(l, 100, 2).x).toBeCloseTo(2, 5);
  });

  it('sur une bosse, il faut plus de pylônes que sur une pente régulière', () => {
    const spec = { ...liftSpec('chair_lift'), span: 220 };
    const flat = Array.from({ length: 41 }, (_, i): [number, number] => [0, i * 20]);
    const even = cableProfile(flat, flat.map(([, y]) => y * 0.4), spec);
    const bump = cableProfile(flat, flat.map(([, y]) => y * 0.4 + 60 * Math.sin((Math.PI * y) / 800)), spec);
    expect(bump.tops.length).toBeGreaterThan(even.tops.length);
    const g = flat.map(([, y]) => y * 0.4 + 60 * Math.sin((Math.PI * y) / 800));
    for (let i = 3; i < 38; i++) expect(bump.z[i] - g[i]).toBeGreaterThan(5.9);
  });

  it('les pylônes relevés sur le plan sont tous dans le jeu, au bon endroit', () => {
    // Les sommets du tracé : une gare, sept pylônes (dont deux jumeaux près du départ), une gare.
    const ys = [-400, -380, -368, -250, -120, 10, 150, 290, 400];
    const w = world([{ name: 'Céciré', kind: 'chair_lift', line: ys.map((y) => ll(0, y)) }]);
    const [l] = liftLines(w);
    const at = l.pylons.map((i) => l.pts[i][1]);
    for (const y of ys.slice(1, -1)) expect(at.some((v) => Math.abs(v - y) < 0.5)).toBe(true);
    // Un téléski aussi a les siens.
    const [t] = liftLines(world([{ name: 'Baby', kind: 'drag_lift', line: [ll(0, -200), ll(0, -140), ll(0, -30), ll(0, 60)] }]));
    expect(t.pylons.map((i) => Math.round(t.pts[i][1]))).toEqual([-140, -30]);
    // Sans pylône sur le plan : un tous les cent mètres environ.
    const [auto] = liftLines(world([{ name: 'Lac', kind: 'chair_lift', line: [ll(0, -400), ll(0, 400)] }]));
    expect(auto.pylons.length).toBeGreaterThanOrEqual(7);
  });

  it('dans un creux, le pylône est plus haut : le câble ne casse pas', () => {
    const spec = liftSpec('chair_lift');
    const flat = Array.from({ length: 41 }, (_, i): [number, number] => [0, i * 10]);
    const g = flat.map(([, y]) => 0.3 * y + 18 * Math.abs(y / 200 - 1));
    const { tops, z } = cableProfile(flat, g, spec, [], [10, 20, 30]);
    expect(tops).toContain(20);
    expect(z[20] - g[20]).toBeGreaterThan(spec.height + 3);
    for (const i of tops.slice(1, -1)) expect(z[i] - g[i]).toBeLessThan(spec.height + 9.1);
  });

  it('les sièges sont répartis sur la boucle et avancent avec le temps', () => {
    const w = world([{ name: 'Céciré', kind: 'chair_lift', line: [ll(0, -300), ll(0, 300)] }]);
    const [l] = liftLines(w);
    const a = carriersAt(l, 0);
    expect(a.length).toBe(Math.round((2 * l.length) / l.spacing));
    expect(a.filter((c) => c.up).length).toBeGreaterThan(a.length * 0.4);
    expect(a.filter((c) => !c.up).length).toBeGreaterThan(a.length * 0.4);
    // Côté montant à l'est, côté descendant à l'ouest.
    expect(a.filter((c) => c.up).every((c) => c.x > 0)).toBe(true);
    expect(a.filter((c) => !c.up).every((c) => c.x < 0)).toBe(true);
    const b = carriersAt(l, 1);
    const up0 = a.find((c) => c.up && c.y < 0)!;
    const up1 = b[a.indexOf(up0)];
    expect(Math.hypot(up1.x - up0.x, up1.y - up0.y, up1.z - up0.z)).toBeCloseTo(l.speed, 0);
  });

  it('on prend la remontée près de son départ, et on arrive au-delà de la gare du haut', () => {
    const w = world([
      { name: 'Céciré', kind: 'chair_lift', line: [ll(0, -300), ll(0, 300)] },
      { name: 'Baby', kind: 'drag_lift', line: [ll(300, -200), ll(300, 0)] },
    ]);
    const lines = liftLines(w);
    expect(boardable(lines, 5, -290)).toBe(0);
    expect(boardable(lines, 290, -210)).toBe(1);
    expect(boardable(lines, 0, 0)).toBe(-1);
    expect(lines[1].type).toBe('tbar');
    const ride = { lift: 0, s: 0 };
    let t = 0;
    while (!advanceRide(ride, lines[0], 0.5)) t += 0.5;
    // Un trajet de plusieurs minutes en vrai dure moins d'une minute.
    expect(t).toBeLessThan(RIDE_TIME + 1);
    const a = arrival(lines[0]);
    expect(a.y).toBeGreaterThan(320);
    expect(Math.cos(a.heading)).toBeCloseTo(1, 5);
  });

  it('en haut, on est posé sur la piste la plus proche, pas sur la pente d’à côté', () => {
    const frame2 = new Frame(0.58, 42.76);
    const w = emptyWorld(frame2, [-600, -600, 600, 600], 4);
    for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 2000 - r * 2;
    const sq = (x0: number, y0: number, x1: number, y1: number) => [[frame2.toLngLat(x0, y0), frame2.toLngLat(x1, y0), frame2.toLngLat(x1, y1), frame2.toLngLat(x0, y1), frame2.toLngLat(x0, y0)]];
    paintWorld(w, {
      area: [...frame2.toLngLat(-600, -600), ...frame2.toLngLat(600, 600)] as [number, number, number, number],
      pistes: [{ name: 'Retour', kind: 'bleue', areas: [sq(30, 250, 60, 290)], lines: [] }],
      lifts: [],
      forests: [],
    });
    const [x, y] = landingSpot(w, [0, 300], [0, 200]);
    expect(pisteAt(w, x, y)?.name).toBe('Retour');
    // Sans piste autour : un peu au-delà de la gare.
    const [x2, y2] = landingSpot(w, [-400, 300], [-400, 200]);
    expect(x2).toBeCloseTo(-400, 5);
    expect(y2).toBeCloseTo(320, 5);
  });

  it('une télécabine qui monte de la vallée garde sa partie haute, sans départ', () => {
    const w = world([{ name: 'Crémaillère Express', kind: 'gondola', line: [ll(0, 300), ll(0, -2000)] }]);
    const [l] = liftLines(w);
    expect(l.cut).toBe(true);
    expect(l.pts[l.pts.length - 1][1]).toBeCloseTo(300, 3);
    expect(l.length).toBeGreaterThan(700);
    expect(boardable([l], l.pts[0][0], l.pts[0][1])).toBe(-1);
  });

  it('chaque type de remontée a sa façon de tourner', () => {
    expect(liftSpec('gondola').type).toBe('cabin');
    expect(liftSpec('t_bar').type).toBe('tbar');
    expect(liftSpec('magic_carpet').type).toBe('carpet');
    expect(liftSpec('chair_lift').height).toBeGreaterThan(liftSpec('drag_lift').height);
    // Le modèle suit les places et le nom : le débrayable six places va plus de deux fois plus vite.
    expect(liftSpec('chair_lift', 6).model).toBe('six');
    expect(liftSpec('chair_lift', 0, 'Céciré Express').model).toBe('six');
    expect(liftSpec('chair_lift', 4, 'Arbesquens').model).toBe('quad');
    expect(liftSpec('chair_lift', 4, 'Crabioules').model).toBe('quadOld');
    expect(liftSpec('chair_lift', 3).model).toBe('triple');
    expect(liftSpec('chair_lift', 6).speed).toBeGreaterThan(liftSpec('chair_lift', 4).speed * 2);
    expect(liftSpec('rope_tow').model).toBe('rope');
  });

  it('chaque modèle a sa forme, le siège à la bonne hauteur sous le câble', () => {
    const size = (m: LiftModel) => {
      const g = carrierGeometry(m);
      g.computeBoundingBox();
      return g.boundingBox!;
    };
    const wide = (m: LiftModel) => size(m).max.x - size(m).min.x;
    expect(wide('six')).toBeGreaterThan(wide('quad'));
    expect(wide('quad')).toBeGreaterThan(wide('triple'));
    // Tout pend sous le câble, et rien ne touche la neige en gare.
    for (const m of ['cabin10', 'six', 'quad', 'quadOld', 'triple', 'platter'] as const) expect(size(m).max.y).toBeLessThan(0.3);
    expect(-size('cabin10').min.y).toBeLessThan(liftSpec('gondola').station);
    expect(-size('six').min.y).toBeLessThan(liftSpec('chair_lift', 6).station);
    // La silhouette lointaine a la même taille, en bien moins de facettes.
    for (const m of ['cabin10', 'six', 'quad', 'triple', 'platter'] as const) {
      const far = farCarrier(m);
      far.computeBoundingBox();
      expect(far.boundingBox!.min.y).toBeCloseTo(size(m).min.y, 0);
      expect(far.getAttribute('position').count).toBeLessThan(carrierGeometry(m).getAttribute('position').count / 2);
    }
  });
});

describe('jeu : découverte, défis, exploits', () => {
  it('une piste est découverte après une centaine de mètres', () => {
    const d = new Discovery(new Set(['bleue|lac']));
    expect(d.add('bleue|lac', 500)).toBeUndefined();
    expect(d.add('', 500)).toBeUndefined();
    expect(d.add('rouge|record', 50)).toBeUndefined();
    expect(d.add('rouge|record', 40)).toBe('rouge|record');
    expect(d.add('rouge|record', 40)).toBeUndefined();
    expect(pisteKey({ name: 'Les Marmottes', kind: 'bleue' })).toBe(pisteKey({ name: 'les marmottes', kind: 'bleue' }));
    expect(pisteKey({ name: '', kind: 'bleue' })).toBe('');
  });

  it('les pistes à découvrir : nommées, une fois, sans les espaces ludiques', () => {
    const list = discoverable([
      { name: 'Lac', kind: 'bleue' },
      { name: 'lac', kind: 'bleue' },
      { name: '', kind: 'rouge' },
      { name: 'Luge', kind: 'fun:luge' },
      { name: 'Record', kind: 'rouge' },
    ]);
    expect(list.map((x) => x.name)).toEqual(['Lac', 'Record']);
  });

  it('défis : du haut en bas des pistes assez longues, médailles selon le temps', () => {
    const frame = new Frame(0.58, 42.76);
    const ll = (x: number, y: number) => frame.toLngLat(x, y);
    const w = emptyWorld(frame, [-600, -600, 600, 600], 4);
    for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 2000 - r * 2;
    const src: GameSource = {
      area: [...ll(-600, -600), ...ll(600, 600)] as [number, number, number, number],
      pistes: [
        { name: 'Longue', kind: 'rouge', areas: [], lines: [[ll(0, 400), ll(0, -400)]] },
        { name: 'Courte', kind: 'verte', areas: [], lines: [[ll(200, 10), ll(200, -10)]] },
      ],
      lifts: [],
      forests: [],
    };
    paintWorld(w, src);
    const list = challenges(w, src);
    expect(list.map((c) => c.name)).toEqual(['Longue']);
    const c = list[0];
    expect(c.start[1]).toBeGreaterThan(c.finish[1]);
    expect(c.drop).toBeGreaterThan(300);
    expect(c.medals[0]).toBeLessThan(c.medals[1]);
    expect(c.medals[1]).toBeLessThan(c.medals[2]);
    expect(medalFor(c.medals[0] - 1, c)).toBe('or');
    expect(medalFor(c.medals[2], c)).toBe('bronze');
    expect(medalFor(c.medals[2] + 1, c)).toBe('');
  });

  it('exploits et enregistrement', () => {
    const p = parseProgress(JSON.stringify({ found: ['verte|a', 'bleue|b', 'rouge|c', 'noire|d', 42], best: { x: 12, y: -1 }, distance: 12000, maxSpeed: 25, maxAir: 1.2 }));
    expect(p.found).toEqual(['verte|a', 'bleue|b', 'rouge|c', 'noire|d']);
    expect(p.best).toEqual({ x: 12 });
    const all = ['verte|a', 'bleue|b', 'rouge|c', 'noire|d'].map((key) => ({ key, kind: key.split('|')[0] }));
    const fresh = newAchievements(p, statsOf(p, all, []));
    expect(fresh).toEqual(expect.arrayContaining(['first', 'colors', 'half', 'all', 'speed', 'air', 'ten-km']));
    expect(fresh).not.toContain('ten');
    expect(newAchievements(p, statsOf(p, all, []))).toEqual([]);
    expect(parseProgress('pas du json').found).toEqual([]);
  });

  it('le snowboard va moins vite sur piste mais mieux dans la poudreuse', () => {
    const g = (surface: Surface) => slopeGround(0.3, surface);
    const v = (surface: Surface, gear = SKI) => {
      let s = startSkier(0, 0, south, g(surface));
      for (let t = 0; t < 30; t += 1 / 60) s = step(s, none, 1 / 60, g(surface), gear);
      return s.speed;
    };
    expect(v('piste', SNOWBOARD)).toBeLessThan(v('piste'));
    expect(v('snow', SNOWBOARD)).toBeGreaterThan(v('snow'));
  });

  it('figures : noms et points', () => {
    expect(trickName({ spin: 0, flips: 0, air: 0.5, switch: false })).toBe('Saut');
    expect(trickName({ spin: -360, flips: 0, air: 1, switch: false })).toBe('360');
    expect(trickName({ spin: 540, flips: -2, air: 2, switch: true })).toBe('Double rodeo 540 (reçu à l’envers)');
    expect(trickName({ spin: 720, flips: -1, air: 2, switch: false })).toBe('Cork 720');
    expect(trickName({ spin: 360, flips: 1, air: 2, switch: false, grab: 'mute' })).toBe('Misty 360 + mute');
    expect(trickName({ spin: 180, flips: -1, air: 1, switch: true })).toBe('180 + salto arrière (reçu à l’envers)');
    expect(trickName({ spin: 360, flips: 0, air: 1, switch: false, grab: 'safety', from: true })).toBe('Switch 360 + safety');
    expect(trickName({ spin: 0, flips: 0, air: 1, switch: false, grab: 'safety' }, true)).toBe('Indy');
    const plain = { spin: 360, flips: 0, air: 1, switch: false };
    expect(trickPoints({ ...plain, grab: 'mute', grabTime: 1 })).toBeGreaterThan(trickPoints(plain));
    expect([1, 2, 3, 20].map(comboFactor)).toEqual([1, 1.5, 2, 4]);
    expect(trickName({ spin: 0, flips: 1, air: 1, switch: false })).toBe('Salto avant');
    expect(trickPoints({ spin: 360, flips: 1, air: 1, switch: false })).toBeGreaterThan(trickPoints({ spin: 360, flips: 0, air: 1, switch: false }));
    expect(trickPoints({ spin: 720, flips: 0, air: 2, switch: false })).toBeGreaterThan(trickPoints({ spin: 360, flips: 0, air: 2, switch: false }));
  });

  it('neuf figures à skis, neuf en snowboard : chacune son nom, son explication et sa direction', () => {
    for (const [list, board] of [[SKI_GRABS, false], [BOARD_GRABS, true]] as const) {
      expect(list).toHaveLength(9);
      expect(new Set(list.map((g) => grabName(g, board))).size).toBe(9);
      for (const g of list) expect(grabHow(g, board)).not.toBe('');
      const arrows: Record<string, [number, number]> = { '': [0, 0], '←': [-1, 0], '→': [1, 0], '↓': [0, -1], '↑': [0, 1], '↖': [-0.7, 0.7], '↘': [0.7, -0.7], '↗': [0.7, 0.7], '↙': [-0.7, -0.7] };
      list.forEach((g, i) => expect(pickGrab(list, ...arrows[GRAB_DIRS[i]])).toBe(g));
    }
    const done = { spin: 0, flips: 0, air: 1, switch: false, grab: 'truck' as Grab, grabTime: 0.8 };
    expect(trickPoints(done)).toBeGreaterThan(trickPoints({ ...done, grab: 'eagle' }));
    expect(trickPoints({ ...done, rough: true })).toBeLessThan(trickPoints(done));
  });

  it('temps et distances lisibles', () => {
    expect(formatTime(42.66)).toBe('42,7 s');
    expect(formatTime(65.3)).toBe('1:05,3');
    expect(formatDistance(850.2)).toBe('850 m');
    expect(formatDistance(2400)).toBe('2,4 km');
  });
});

describe('jeu : cohérence du décor', () => {
  const f = new Frame(0.58, 42.76);
  const box = (x0: number, y0: number, x1: number, y1: number) => [f.toLngLat(x0, y0), f.toLngLat(x1, y0), f.toLngLat(x1, y1), f.toLngLat(x0, y1), f.toLngLat(x0, y0)];
  const area = [...f.toLngLat(-600, -600), ...f.toLngLat(600, 600)] as [number, number, number, number];
  const make = (src: Partial<Parameters<typeof paintWorld>[1]>) => {
    const w = emptyWorld(f, [-600, -600, 600, 600], 4);
    for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 2000 - r * 1.2;
    paintWorld(w, { area, pistes: [], lifts: [], forests: [], ...src });
    return w;
  };
  const line = (x: number) => [f.toLngLat(x, 300), f.toLngLat(x, -300)];

  it('un seul espace débutant dessiné n’efface pas les autres pistes', () => {
    const pistes = [
      { name: 'Espace débutant', kind: 'verte', areas: [[box(200, 0, 260, 60)]], lines: [] },
      ...[-300, -200, -100, 0].map((x, i) => ({ name: `P${i}`, kind: 'bleue', areas: [], lines: [line(x)] })),
    ];
    expect(hasPisteZones({ pistes })).toBe(false);
    const w = make({ pistes });
    expect(groundOf(w).surface(-100, 0)).toBe('piste');
    expect(groundOf(w).surface(230, 30)).toBe('piste');
    // Avec les vraies bordures de presque toutes les pistes, les tracés seuls sont des doublons.
    expect(hasPisteZones({ pistes: pistes.map((p, i) => (i < 4 ? { ...p, areas: [[box(i * 50, 0, i * 50 + 30, 60)]] } : p)) })).toBe(true);
  });

  it('la gare se pose à côté du bâtiment, jamais dedans, et sur de la neige damée', () => {
    const w = make({
      lifts: [{ name: 'Lac', kind: 'chair_lift', line: [f.toLngLat(0, -300), f.toLngLat(0, 300)] }],
      buildings: [{ ring: box(-8, 290, 8, 306) }],
    });
    const top = w.lifts[0].pts[1];
    expect(top[1]).toBeLessThan(285);
    expect(top[1]).toBeGreaterThan(235);
    expect(w.lifts[0].pts[0][1]).toBeCloseTo(-300, 3);
    expect(groundOf(w).surface(top[0] + 12, top[1])).toBe('piste');
    // Pas de jalons autour des gares.
    expect(polePositions(w).length).toBe(0);
  });

  it('les sapins : dans la forêt seulement, jamais sous une remontée, toujours les mêmes', () => {
    const w = make({ lifts: [{ name: 'L', kind: 'chair_lift', line: line(0) }] as never });
    for (let i = 0; i < w.surf.length; i++) if (w.surf[i] === SNOW) w.surf[i] = FOREST;
    const spots = treeSpots(w, 5000);
    expect(spots.length).toBeGreaterThan(200);
    expect(spots.length).toBeLessThanOrEqual(5000);
    expect(spots.filter((t) => Math.abs(t.x) < 3 && Math.abs(t.y) < 280)).toHaveLength(0);
    expect(treeSpots(w, 5000)).toEqual(spots);
    expect(Math.max(...spots.map(trunkRadius))).toBeLessThan(0.6);
  });

  it('le relief alentour se lit entre ses points de mesure', () => {
    const a = { west: 0, north: 200, cell: 100, cols: 2, rows: 2, h: new Float32Array([1000, 2000, 1000, 2000]) };
    expect(aroundHeight(a, 50, 150)).toBeCloseTo(1000, 0);
    expect(aroundHeight(a, 100, 100)).toBeCloseTo(1500, 0);
    expect(aroundHeight(a, 9999, 100)).toBeCloseTo(2000, -1);
  });

  it('un chemin en travers d’un versant raide est plat d’un bord à l’autre', () => {
    const w = emptyWorld(f, [-600, -600, 600, 600], 4.5);
    // Versant à 50 % vers le sud, chemin de 13 m de large qui descend doucement vers l'est.
    for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 2000 - r * 2.25;
    const path = [box(-300, -6.5, 300, 6.5)];
    paintWorld(w, { area, pistes: [{ name: 'chemin', kind: 'bleue', areas: [path], lines: [] }, { name: 'large', kind: 'rouge', areas: [[box(-300, -400, 300, -200)]], lines: [] }], lifts: [], forests: [] });
    groomRelief(w);
    const across = (y: number) => Math.abs(heightAt(w, 0, y + 4) - heightAt(w, 0, y - 4)) / 8;
    expect(across(0)).toBeLessThan(0.05);
    // Une piste large garde sa vraie pente.
    expect(across(-300)).toBeCloseTo(0.5, 1);
  });

  it('le câble passe au-dessus des bâtiments, et aucun pylône n’est planté dedans', () => {
    const w = make({
      lifts: [{ name: 'Lac', kind: 'chair_lift', line: [f.toLngLat(0, -300), f.toLngLat(0, 300)] }],
      buildings: [{ ring: box(-10, -20, 10, 20), height: 9 }],
    });
    const [l] = liftLines(w);
    l.pts.forEach(([x, y, z]) => Math.abs(y) < 20 && expect(z - heightAt(w, x, y)).toBeGreaterThan(11));
    for (const i of l.pylons) expect(buildingAt(w, l.pts[i][0], l.pts[i][1])).toBeUndefined();
  });
});

describe('jeu : le personnage', () => {
  const still: Motion = { x: 0, y: 0, z: 0, heading: 0, ground: () => 0, speed: 0, turnG: 0, toFall: 0, steep: 0, air: false, spin: 0, flip: 0, fakie: false, charge: 0, brake: false, push: false, fallen: 0, sink: 0 };
  /** Point le plus bas du personnage (tout compris) après une seconde dans cette posture. */
  const lowest = (m: Partial<Motion>, board = false) => {
    const k = new SkierModel({ board, jacket: '#d62828', pants: '#1d2a44', helmet: '#f5f5f5', skis: '#ffb000' });
    for (let i = 0; i < 60; i++) k.update({ ...still, ...m }, 1 / 60);
    k.root.updateMatrixWorld(true);
    return new THREE.Box3().setFromObject(k.root, true);
  };

  it('bouge sans à-coup : ni saut de posture, ni arrêt net', () => {
    const k = new SkierModel();
    const head = new THREE.Vector3();
    const speeds: number[] = [];
    let last: THREE.Vector3 | undefined;
    // Tout droit, puis un virage serré d'un coup, puis un freinage.
    for (let i = 0; i < 240; i++) {
      const m = i < 60 ? {} : i < 150 ? { turnG: 0.9, steer: 1 } : { brake: true };
      k.update({ ...still, speed: 12, steep: 0.3, ...m }, 1 / 60);
      k.eyes(head);
      if (last) speeds.push(head.distanceTo(last) * 60);
      last = head.clone();
    }
    for (let i = 1; i < speeds.length; i++) expect(Math.abs(speeds[i] - speeds[i - 1])).toBeLessThan(1);
    expect(Math.max(...speeds)).toBeLessThan(6);
  });

  it('freine en chasse-neige à petite vitesse, skis en travers quand il est lancé', () => {
    /** L'angle de chaque ski avec la marche (radians), une seconde après avoir freiné à cette vitesse. */
    const skis = (speed: number, m: Partial<Motion> = {}) => {
      const k = new SkierModel();
      for (let i = 0; i < 90; i++) k.update({ ...still, speed, steep: 0.3, ...m, brake: i > 30 }, 1 / 60);
      const { skis } = k as unknown as { skis: THREE.Group[] };
      k.root.updateMatrixWorld(true);
      return { k, yaw: skis.map((s) => { const d = new THREE.Vector3(0, 0, -1).transformDirection(s.matrixWorld); return Math.atan2(d.x, -d.z); }) };
    };
    // Chasse-neige : les deux spatules se rapprochent, l'un à droite, l'autre à gauche.
    const slow = skis(4);
    expect(slow.yaw[0]).toBeGreaterThan(0.25);
    expect(slow.yaw[1]).toBeLessThan(-0.25);
    expect(slow.k.across).toBe(0);
    // Dérapage : les deux skis ensemble, presque en travers ; du côté où l'on tourne.
    for (const steer of [-1, 1]) {
      const fast = skis(14, { steer });
      for (const a of fast.yaw) expect(a * steer).toBeGreaterThan(1.15);
      expect(fast.k.across).toBeGreaterThan(0.9);
    }
    // En traversée, la pente à droite : on pivote vers le haut, à gauche.
    for (const a of skis(14, { toFall: 1.3 }).yaw) expect(a).toBeLessThan(-0.7);
    // Une fois en travers, il le reste jusqu'à l'arrêt ; la touche lâchée, les skis reviennent dans la marche.
    const { k } = skis(14);
    for (let i = 0; i < 60; i++) k.update({ ...still, speed: 2, steep: 0.3, brake: true }, 1 / 60);
    expect(k.across).toBeGreaterThan(0.9);
    for (let i = 0; i < 60; i++) k.update({ ...still, speed: 2, steep: 0.3 }, 1 / 60);
    expect(k.across).toBe(0);
  });

  it('pousse dans l’axe : pas du patineur, bâtons parallèles à la marche, même en traversée', () => {
    // Face à l'est, en travers d'une pente qui descend vers le sud.
    const k = new SkierModel();
    const inside = k as unknown as { poles: THREE.Group[]; skis: THREE.Group[] };
    const lifted = [0, 0];
    for (let i = 0; i < 180; i++) {
      k.update({ ...still, heading: Math.PI / 2, ground: (_x, y) => y * 0.15, speed: 4, push: true, steep: 0.15, toFall: Math.PI / 2, stride: (i / 72) % 1 }, 1 / 60);
      if (i < 60) continue;
      for (const pole of inside.poles) {
        const d = new THREE.Vector3(0, -1, 0).applyQuaternion(pole.quaternion).applyQuaternion(k.root.quaternion);
        // Vu de dessus, le bâton ne part pas de côté (la marche est selon X).
        expect(Math.abs(d.z)).toBeLessThan(0.13);
      }
      const yaw = inside.skis.map((s) => new THREE.Euler().setFromQuaternion(s.quaternion, 'YXZ').y);
      expect(yaw[0]).toBeGreaterThan(0.12);
      expect(yaw[1]).toBeLessThan(-0.12);
      inside.skis.forEach((s, n) => (lifted[n] = Math.max(lifted[n], s.position.y)));
    }
    for (const y of lifted) expect(y).toBeGreaterThan(0.08);
    // Une jambe après l'autre : il y a toujours un ski sur la neige.
    for (let u = 0; u < 1; u += 0.02) expect([0, 1].some((n) => skateLeg(u, n, 4).down)).toBe(true);
  });

  it('après un demi-tour en l’air, le corps ne pivote pas d’un coup à la réception', () => {
    const k = new SkierModel();
    const yaw = () => new THREE.Euler().setFromQuaternion(k.root.quaternion, 'YXZ').y;
    for (let i = 0; i < 40; i++) k.update({ ...still, speed: 8, air: true, z: 1, spin: Math.min(Math.PI, i * 0.1) }, 1 / 60);
    const before = yaw();
    for (let i = 0; i < 60; i++) {
      k.update({ ...still, speed: 8, fakie: true }, 1 / 60);
      expect(Math.cos(yaw() - before)).toBeGreaterThan(0.99);
    }
  });

  it('rembobiné à travers une réception, le corps ne pivote pas d’un coup non plus', () => {
    const k = new SkierModel();
    const yaw = () => new THREE.Euler().setFromQuaternion(k.root.quaternion, 'YXZ').y;
    const air = { ...still, speed: 8, air: true, z: 1, spin: Math.PI };
    for (let i = 0; i < 40; i++) k.update({ ...air, spin: Math.min(Math.PI, i * 0.1) }, 1 / 60);
    for (let i = 0; i < 40; i++) k.update({ ...still, speed: 8, fakie: true }, 1 / 60);
    const before = yaw();
    for (let i = 0; i < 40; i++) {
      k.update({ ...air, back: true }, 1 / 60);
      expect(Math.cos(yaw() - before)).toBeGreaterThan(0.99);
    }
    // Revenu avant l'envol, il est de nouveau face à la pente.
    for (let i = 40; i >= 0; i--) k.update({ ...air, spin: Math.min(Math.PI, i * 0.1), back: true }, 1 / 60);
    for (let i = 0; i < 40; i++) k.update({ ...still, speed: 8 }, 1 / 60);
    expect(Math.cos(yaw() - before)).toBeLessThan(-0.95);
  });

  it('dans chaque figure, la main tient vraiment le ski ou la planche', () => {
    type Inside = { hands: THREE.Group[]; skis: THREE.Group[]; grips: ({ ski: number; at: [number, number, number] } | undefined)[]; shown: { hold: number; holdL: number } };
    for (const board of [false, true])
      for (const grab of board ? BOARD_GRABS : SKI_GRABS) {
        const k = new SkierModel({ board, jacket: '#d62828', pants: '#1d2a44', helmet: '#f5f5f5', skis: '#ffb000' }, 1);
        for (let i = 0; i < 70; i++) k.update({ ...still, speed: 12, air: true, z: 3, airTime: 0.3 + i / 60, toLand: 1, spinV: 0, flipV: 0, grab }, 1 / 60);
        const m = k as unknown as Inside;
        let held = 0;
        for (const i of [0, 1]) {
          const grip = m.grips[i];
          if (!grip || (i ? m.shown.hold : m.shown.holdL) < 0.9) continue;
          held++;
          const ski = m.skis[board ? 0 : grip.ski];
          const on = new THREE.Vector3(...grip.at).applyQuaternion(ski.quaternion).add(ski.position);
          // Le poignet à une main du bord attrapé.
          expect(m.hands[i].position.distanceTo(on), `${grab} ${board}`).toBeLessThan(0.12);
        }
        expect(held).toBe(grab === 'truck' ? 2 : ['eagle', 'daffy', 'scratch', 'shifty'].includes(grab) ? 0 : 1);
      }
  });

  it('un saut avec figure s’enchaîne sans à-coup, et les jambes sont prêtes à la réception', () => {
    const g = slopeGround(0.4);
    for (const board of [false, true]) {
      const k = new SkierModel({ board, jacket: '#d62828', pants: '#1d2a44', helmet: '#f5f5f5', skis: '#ffb000' }, 1);
      const inside = k as unknown as { shown: { hip: number; hold: number; holdL: number } };
      let s: Skier = { ...startSkier(0, 0, south, g), speed: 14 };
      let last: THREE.Vector3 | undefined;
      let ready = 0;
      for (let i = 0; i < 150; i++) {
        s = step({ ...s, landing: undefined }, { ...none, jump: i < 24, grab: s.air ? (board ? 'japan' : 'mute') : undefined }, 1 / 60, g, board ? SNOWBOARD : SKI);
        const toLand = s.air ? timeToLand(s, g) : 0;
        k.update({ ...still, x: s.x, y: s.y, z: s.z, heading: s.heading, ground: g.height, speed: s.speed, steep: 0.4, air: s.air, spin: s.spin, flip: s.flip, grab: s.grab, charge: s.charge, vz: s.vz, airTime: s.airTime, toLand, spinV: s.spinV, flipV: s.flipV }, 1 / 60);
        const head = k.eyes(new THREE.Vector3()).sub(new THREE.Vector3(s.x, s.z, -s.y));
        if (last && i > 2) expect(head.distanceTo(last), `image ${i}`).toBeLessThan(0.13);
        last = head;
        if (s.air && toLand < 0.06) ready = Math.max(ready, inside.shown.hip);
      }
      expect(ready).toBeGreaterThan(0.72);
    }
  });

  it('à la réception, le corps s’enfonce sur les jambes puis remonte', () => {
    const k = new SkierModel();
    const eye = new THREE.Vector3();
    let z = 3;
    let vz = 0;
    for (let i = 0; i < 90; i++) {
      vz -= 9.81 / 60;
      z = Math.max(0, z + vz / 60);
      if (z === 0) break;
      k.update({ ...still, speed: 10, air: true, z, vz, airTime: 0.3 + i / 60, toLand: z / -vz }, 1 / 60);
    }
    const heights: number[] = [];
    for (let i = 0; i < 90; i++) {
      k.update({ ...still, speed: 10 }, 1 / 60);
      heights.push(k.eyes(eye).y);
    }
    const low = Math.min(...heights);
    expect(heights.indexOf(low)).toBeGreaterThan(3);
    expect(heights.indexOf(low)).toBeLessThan(30);
    expect(heights[89] - low).toBeGreaterThan(0.12);
  });

  it('ses skis sont relevés et arrondis pareil devant et derrière (double spatule)', () => {
    const k = new SkierModel({ board: false, jacket: '#d62828', pants: '#1d2a44', helmet: '#f5f5f5', skis: '#ffb000' });
    const ski = (k as unknown as { skis: THREE.Group[] }).skis[0].children[0] as THREE.Mesh;
    const p = ski.geometry.getAttribute('position');
    const row = (lo: number, hi: number) => {
      let [w, y] = [0, 0];
      for (let i = 0; i < p.count; i++) if (p.getZ(i) >= lo && p.getZ(i) <= hi) [w, y] = [Math.max(w, Math.abs(p.getX(i))), Math.max(y, p.getY(i))];
      return { w, y };
    };
    ski.geometry.computeBoundingBox();
    const { min, max } = ski.geometry.boundingBox!;
    // Relevé des deux côtés, plat au milieu.
    expect(row(min.z, min.z + 0.03).y).toBeGreaterThan(0.06);
    expect(row(max.z - 0.03, max.z).y).toBeGreaterThan(0.06);
    expect(row(-0.2, 0.2).y).toBeLessThan(0.03);
    // Bouts bien ronds : à 2 cm du bout, déjà plus de la moitié de la largeur ; le talon n'est pas coupé net.
    for (const end of [row(max.z - 0.022, max.z - 0.012), row(min.z + 0.012, min.z + 0.022)]) {
      expect(end.w).toBeGreaterThan(0.028);
      expect(end.w).toBeLessThan(0.06);
    }
    expect(row(max.z - 0.001, max.z).w).toBeLessThan(0.02);
  });

  it('a la taille d’un adulte moyen, debout', () => {
    expect(SKIER_HEIGHT * SIZES.normal.scale).toBeGreaterThan(1.62);
    expect(SKIER_HEIGHT * SIZES.normal.scale).toBeLessThan(1.78);
    // Au départ, il est plus petit : le domaine paraît plus grand.
    expect(SKIER_HEIGHT * SIZES[parseSettings(null, true).size].scale).toBeLessThan(1.6);
    const b = lowest({});
    expect(b.max.y).toBeGreaterThan(1.5);
    expect(b.max.y).toBeLessThan(1.8);
  });

  it('sur la neige damée, les skis ne passent jamais sous la surface', () => {
    for (const m of [{}, { turnG: 0.9, speed: 15 }, { turnG: -0.9, speed: 15 }, { brake: true, speed: 3 }, { brake: true, speed: 16 }, { push: true, speed: 20 }])
      for (const board of [false, true]) {
        const low = lowest(m, board).min.y;
        expect(low).toBeGreaterThan(-0.03);
        expect(low).toBeLessThan(0.06);
      }
    // Dans la poudreuse, ils s'enfoncent un peu.
    expect(lowest({ sink: 0.13 }).min.y).toBeLessThan(-0.1);
  });

  it('un genou se plie du bon côté, et la jambe garde sa longueur', () => {
    const hip = new THREE.Vector3(0, 0.8, 0);
    const foot = new THREE.Vector3(0, 0.1, 0);
    const { mid, end } = solveLimb(hip, foot, 0.46, 0.45, new THREE.Vector3(0, 0, -1));
    expect(mid.z).toBeLessThan(-0.1);
    expect(mid.distanceTo(hip)).toBeCloseTo(0.46, 5);
    expect(mid.distanceTo(end)).toBeCloseTo(0.45, 5);
    expect(end.distanceTo(foot)).toBeLessThan(1e-6);
  });
});

describe('jeu : bâtiments', () => {
  const rect = (l: number, w: number, a = 0): [number, number][] =>
    ([[0, 0], [l, 0], [l, w], [0, w]] as const).map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]);

  it('chaque bâtiment a l’habillage de son type', () => {
    expect(buildingStyle({ name: 'Village Club du Soleil', kind: 'yes', ring: rect(60, 15) })).toBe('hotel');
    expect(buildingStyle({ kind: 'yes', ring: rect(12, 9) })).toBe('chalet');
    expect(buildingStyle({ kind: 'apartments', ring: rect(20, 12) })).toBe('flats');
    expect(buildingStyle({ kind: 'yes', name: 'Usine à neige Superbagnères', ring: rect(20, 12) })).toBe('industrial');
  });

  it('le faîte suit le grand côté, même pour un bâtiment en biais', () => {
    const b = tightBox(rect(20, 8, 0.6));
    expect(b.hl).toBeCloseTo(10, 5);
    expect(b.hw).toBeCloseTo(4, 5);
    expect(Math.abs(b.ux * Math.cos(0.6) + b.uy * Math.sin(0.6))).toBeCloseTo(1, 5);
  });
});

describe('relief, filets et réglages', () => {
  const frame = new Frame(0.6, 42.8);
  const square = (r: number): [number, number][] =>
    [[-r, -r], [r, -r], [r, r], [-r, r], [-r, -r]].map(([x, y]) => frame.toLngLat(x, y));
  const paint = (extra: Partial<GameSource> = {}) => {
    const w = emptyWorld(frame, [-200, -200, 200, 200], 4);
    for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 1500 + r * 1.2 + ((r + c) % 2) * 0.6;
    paintWorld(w, { area: [0.59, 42.79, 0.61, 42.81], pistes: [{ kind: 'bleue', name: 'Test', lines: [], areas: [[square(60)]] }], lifts: [], forests: [], ...extra } as GameSource);
    return w;
  };
  const at = (w: ReturnType<typeof paint>, x: number, y: number) => Math.floor((w.north - y) / w.cell) * w.cols + Math.floor((x - w.west) / w.cell);

  it('la distance au bord est positive sur la piste et négative dehors', () => {
    const w = paint();
    const d = pisteEdges(w);
    expect(d[at(w, 0, 0)]).toBeGreaterThan(54);
    expect(Math.abs(d[at(w, 40, 0)] - 20)).toBeLessThan(3);
    expect(Math.abs(d[at(w, 80, 0)] + 20)).toBeLessThan(3);
  });

  it('la piste damée est lisse, la neige autour garde ses bosses', () => {
    const w = paint();
    groomRelief(w);
    const rough = (x: number) => Math.abs(w.h[at(w, x, 0)] - w.h[at(w, x + 4, 0)]);
    expect(rough(0)).toBeLessThan(0.05);
    expect(rough(120)).toBeCloseTo(0.6, 1);
  });

  it('la neige des pistes comble les creux et les bosses de l’été, sans pencher la piste ni changer la pente', () => {
    // Un versant à 30 %, en travers, avec un fossé et un remblai d'un mètre et des bosses de 20 m.
    const slope = (x: number, y: number) => 1500 + 0.3 * x - 0.2 * y;
    const summer = (x: number, y: number) => slope(x, y) + 0.5 * Math.sin(y / 3.2) - (Math.abs(y - 20) < 5 ? 1 : 0) + (Math.abs(y + 24) < 5 ? 1 : 0);
    const make = (f: (x: number, y: number) => number) => {
      const w = emptyWorld(frame, [-200, -200, 200, 200], 4);
      for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = f(...cellCenter(w, c, r));
      paintWorld(w, { area: [0.59, 42.79, 0.61, 42.81], pistes: [{ kind: 'bleue', name: 'Test', lines: [], areas: [[square(80)]] }], lifts: [], forests: [] } as unknown as GameSource);
      snowCover(w);
      return w;
    };
    const w = make(summer);
    const off = (x: number, y: number) => altitudeAt(w, x, y) - slope(x, y);
    const list = Array.from({ length: 25 }, (_, i) => off(0, -48 + i * 4));
    // Il restait deux mètres et demi entre le fossé et le remblai ; il n'en reste presque rien.
    expect(Math.max(...list) - Math.min(...list)).toBeLessThan(0.75);
    // Jamais creusé : au pire, la neige naturelle est un peu tassée ; et partout un peu plus haute en moyenne.
    for (let y = -60; y <= 60; y += 4) expect(altitudeAt(w, 2, y) - summer(2, y)).toBeGreaterThan(-0.6);
    expect(list.reduce((a, b) => a + b, 0) / list.length).toBeGreaterThan(0.3);
    // Un versant régulier garde sa pente, jusqu'au bord ; hors piste, rien ne bouge.
    const plain = make(slope);
    for (const x of [-70, 0, 70]) expect(altitudeAt(plain, x, 0) - slope(x, 0)).toBeCloseTo(0.7, 1);
    expect(altitudeAt(plain, 130, 0) - slope(130, 0)).toBeCloseTo(0, 2);
  });

  it('accentue les pentes mais sait redonner les vraies altitudes', () => {
    const w = paint();
    const before = altitudeAt(w, 10, 10);
    const slope = altitudeAt(w, 100, -100) - altitudeAt(w, 100, 100);
    setRelief(w, 1.2);
    expect(altitudeAt(w, 100, -100) - altitudeAt(w, 100, 100)).toBeCloseTo(slope * 1.2, 2);
    expect(trueAltitude(w, altitudeAt(w, 10, 10))).toBeCloseTo(before, 2);
  });

  it('les filets du plan arrêtent celui qui les traverse', () => {
    const w = paint({ fences: [{ kind: 'net', line: [frame.toLngLat(-20, 0), frame.toLngLat(20, 0)] }] });
    const [f] = fenceSegments(w);
    expect(f.height).toBe(2);
    expect(crosses(f, [0, 1], [0, -1])).toBe(true);
    expect(crosses(f, [30, 1], [30, -1])).toBe(false);
    expect(crosses(f, [0, 3], [0, 1])).toBe(false);
  });

  it('un panneau situé dans un bâtiment est planté devant', () => {
    const w = paint({ buildings: [{ ring: square(10) }], signs: [{ coord: frame.toLngLat(0, 8), label: 'Restaurant', color: '#c0392b' }] });
    expect(w.signs).toHaveLength(1);
    expect(w.signs[0].y).toBeGreaterThan(11);
  });

  it('relit les réglages et ignore ce qui n’existe pas', () => {
    expect(parseSettings(null, false)).toMatchObject({ camera: 'normal', slopes: 'steep', quality: 'fine' });
    expect(parseSettings('{"camera":"far","quality":"toString","map":false}', true)).toMatchObject({ camera: 'far', quality: 'normal', map: false });
    expect(parseSettings('pas du json', true).camera).toBe('normal');
  });
});

describe('jeu : snowparks', () => {
  const frame = new Frame(0.56, 42.77);
  const ll = (x: number, y: number) => frame.toLngLat(x, y);
  const square = (x0: number, y0: number, x1: number, y1: number) => [[ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)]] as [number, number][][];
  type Piste = GameSource['pistes'][number];
  const piste = (name: string, kind: string, x0: number, y0: number, x1: number, y1: number): Piste => ({ name, kind, areas: [square(x0, y0, x1, y1)], lines: [] });
  /** Un domaine dans une pente régulière vers le sud, avec ces pistes. */
  const domain = (pistes: Piste[], extra: Partial<GameSource> = {}, slope = 0.27): World => {
    const src: GameSource = { area: [...ll(-600, -400), ...ll(600, 400)] as [number, number, number, number], pistes, lifts: [], forests: [], ...extra };
    const w = emptyWorld(frame, [-600, -400, 600, 400], 4);
    for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 2000 + (w.north - (r + 0.5) * w.cell) * slope;
    paintWorld(w, src);
    const base = (x: number, y: number) => heightAt(w, x, y);
    const lines = traceParks(w, base);
    groomRelief(w);
    setRelief(w, 1);
    w.parks = buildParks(lines, base);
    return w;
  };
  const kicks = (p: Park) => p.modules.filter((m): m is Kick => m.type === 'kick');
  const boxes = (p: Park) => p.modules.filter((m): m is Box => m.type === 'box');
  const drawn = () => domain([piste('Snowpark', 'fun:snowpark', -45, -200, 45, 200)]);
  /** File sur un module depuis `back` mètres avant, jusqu'à ce que `done` soit vrai (6 s au plus). */
  const ride = (w: World, m: Kick | Box, back: number, speed: number, input: (s: Skier) => Input, done: (s: Skier) => boolean): Skier[] => {
    const g = groundOf(w);
    const [x, y] = placed(m, -back, 0);
    let s: Skier = { ...startSkier(x, y, m.dir, g), speed };
    const out = [s];
    for (let i = 0; i < 360 && !done(s); i++) out.push((s = step(s, input(s), 1 / 60, g)));
    return out;
  };

  it('une zone Snowpark dessinée : des kicks de plus en plus gros, et des box, tous dedans et sans se gêner', () => {
    const w = drawn();
    expect(w.parks.map((p) => p.name)).toEqual(['Snowpark']);
    const [p] = w.parks;
    expect(kicks(p).map((k) => k.size)).toEqual(['S', 'M', 'L', 'L']);
    expect(boxes(p).length).toBeGreaterThanOrEqual(3);
    for (const m of p.modules) for (const u of [0, moduleLength(m)]) for (const v of [-m.half, m.half]) expect(pisteAt(w, ...placed(m, u, v))?.name).toBe('Snowpark');
    for (const [i, a] of p.modules.entries())
      for (const b of p.modules.slice(i + 1)) {
        const [mid, other] = [placed(a, moduleLength(a) / 2, 0), placed(b, moduleLength(b) / 2, 0)];
        const along = Math.abs(mid[1] - other[1]);
        if (along < (moduleLength(a) + moduleLength(b)) / 2) expect(Math.abs(mid[0] - other[0])).toBeGreaterThan(a.half + b.half + 0.8);
      }
    // On part de l'entrée, entre les deux poteaux du portique.
    const d = departures(w, { area: [0, 0, 0, 0], pistes: [], lifts: [], forests: [] }).find((x) => x.type === 'park')!;
    expect(d.label).toBe('Snowpark');
    expect(new ParkGround(w.parks, () => 0).at(d.x, d.y)).toBe(p);
    for (const [x, y] of gatePosts(p)) expect(Math.hypot(x - d.x, y - d.y)).toBeGreaterThan(1.5);
  });

  it('sans zone dessinée : un au Céciré (l’espace ludique prévu) et un aux Téchous', () => {
    const plan = [piste('espace', 'fun:ludique', -400, 0, -320, 60), piste('Autre espace', 'fun:ludique', 500, 0, 560, 60), piste('Téchous du haut', 'bleue', 300, -200, 380, 250), piste('Téchous du bas', 'verte', 300, -390, 380, -230)];
    const lifts = [{ name: 'Céciré Express', kind: 'chair_lift', line: [ll(-500, -300), ll(-500, 300)] }];
    const w = domain(plan, { lifts });
    expect(parkSites(w).map((s) => [s.name, [...s.ids]])).toEqual([['Snowpark Céciré', [1]], ['Snowpark Téchous', [3]]]);
    expect(w.parks.map((p) => p.name)).toEqual(['Snowpark Céciré', 'Snowpark Téchous']);
    for (const p of w.parks) expect([kicks(p).length > 0, boxes(p).length > 0]).toEqual([true, true]);
    // Une zone Snowpark dessinée tout près prend la place ; ailleurs, sans ces noms, il n'y a rien.
    expect(parkSites(domain([...plan, piste('Mon park', 'fun:snowpark', 420, -200, 500, 200)], { lifts })).map((s) => s.name)).toEqual(['Snowpark Mon park', 'Snowpark Céciré']);
    expect(domain([piste('Coumes', 'rouge', -40, -200, 40, 200)]).parks).toEqual([]);
  });

  it('un kick : la rampe monte sans cassure, on s’envole et on se pose dans la réception sans tomber', () => {
    const w = drawn();
    const [p] = w.parks;
    for (const k of kicks(p)) {
      expect(kickProfile(k, 0)).toBeCloseTo(0, 5);
      expect(kickProfile(k, k.ramp)).toBeCloseTo(k.lip, 2);
      for (const push of [false, true]) {
        let flew = false;
        const film = ride(w, k, 16, 11, () => ({ ...none, push }), (s) => (flew ||= s.air && !!s.airTime) && !s.air);
        const [first, last] = [film.find((s) => s.air)!, film[film.length - 1]];
        expect(last.fallen).toBe(0);
        const landing = film.map((s) => s.landing).find(Boolean)!;
        // Assez de temps en l'air pour une figure.
        expect(landing.air).toBeGreaterThan(k.size === 'S' ? 0.5 : 0.8);
        expect(Math.hypot(last.x - first.x, last.y - first.y)).toBeGreaterThan(k.size === 'S' ? 3 : 7);
      }
    }
  });

  it('un box : on glisse dessus d’un bout à l’autre, tout droit ou en travers, sans tomber', () => {
    const w = drawn();
    for (const b of boxes(w.parks[0])) {
      for (const steer of [0, 1, -1]) {
        const film = ride(w, b, 8, 9, (s) => ({ ...none, steer: s.onBox ? steer : 0 }), (s) => !!s.slid);
        const slid = film[film.length - 1].slid!;
        expect(film[film.length - 1].fallen).toBe(0);
        expect(slid.length).toBeGreaterThan(b.len * 0.85);
        if (steer) expect(slid.across).toBeGreaterThan(2);
        else expect(slid.across).toBe(0);
        const on = film.filter((s) => s.onBox);
        for (const s of on) expect(s.z).toBeGreaterThan(Math.min(b.z0, b.z1) - 0.05);
      }
    }
  });

  it('un box pris par le côté arrête ; par-dessus, non', () => {
    const w = drawn();
    const g = new ParkGround(w.parks, (x, y) => heightAt(w, x, y));
    const b = boxes(w.parks[0])[0];
    const [x, y] = placed(b, b.ramp + b.len / 2, b.half);
    const top = boxTop(b, 0.5);
    const ring = g.wall(x, y, heightAt(w, x, y))!;
    expect(ring).toHaveLength(4);
    expect(g.wall(x, y, top)).toBeUndefined();
    const [ox, oy] = outsideRing(ring, x, y, 0.02);
    expect(g.wall(ox, oy, heightAt(w, ox, oy))).toBeUndefined();
  });

  it('glisses sur les box : noms et points, en travers rapporte plus', () => {
    expect(slideName({ length: 8, across: 0 })).toBe('Box tout droit');
    expect(slideName({ length: 8, across: 6 }, true)).toBe('Boardslide');
    expect(slidePoints({ length: 8, across: 6 })).toBeGreaterThan(slidePoints({ length: 8, across: 0 }));
    const p = parseProgress(JSON.stringify({ box: 8, boxAcross: 5, kicks: 2 }));
    expect(newAchievements(p, statsOf(p, [], []))).toEqual(expect.arrayContaining(['kick', 'box', 'box-across']));
  });
});

describe('jeu : rembobiner', () => {
  const dt = 1 / 60;
  const shoot = (seconds: number) => {
    const film = new Film<number>();
    for (let i = 1; i <= seconds * 60; i++) film.record(dt, i);
    return film;
  };

  it('garde les vingt dernières secondes, pas plus', () => {
    expect(shoot(5).length).toBeCloseTo(5, 1);
    const long = shoot(60).length;
    expect(long).toBeGreaterThanOrEqual(FILM - 0.1);
    expect(long).toBeLessThan(FILM + 1);
  });

  it('un petit appui revient de plus d’une seconde, un appui long va jusqu’au début du film et y reste', () => {
    const film = shoot(10);
    let shown = film.back(true, dt)!;
    for (let t = dt; t < TAP; t += dt) {
      const next = film.back(false, dt)!;
      expect(next).toBeLessThanOrEqual(shown);
      shown = next;
    }
    while (film.back(false, dt) !== undefined) shown--;
    expect(film.rewinding).toBe(false);
    expect(film.length).toBeLessThan(10 - 1.2);
    expect(film.length).toBeGreaterThan(10 - 3);
    // On repart au ralenti, puis au temps normal.
    expect(film.ease(dt)).toBeLessThan(dt * 0.3);
    for (let i = 0; i < 120; i++) film.ease(dt);
    expect(film.ease(dt)).toBe(dt);
    // La suite se tourne par-dessus.
    const left = film.length;
    film.record(dt, 9999);
    expect(film.length).toBeCloseTo(left + dt, 5);
    let last: number | undefined;
    for (let i = 0; i < 600; i++) last = film.back(true, dt);
    expect(last).toBe(1);
    expect(film.length).toBe(0);
  });

  it('sans rien de filmé, le bouton ne fait rien', () => {
    expect(new Film<number>().back(true, dt)).toBeUndefined();
    const film = shoot(3);
    film.clear();
    expect(film.back(true, dt)).toBeUndefined();
  });
});

describe('jeu : un sommet toujours enneigé', () => {
  /** Une face très raide (pente de 150 %), de 1 000 m à plus de 2 400 m. */
  const cliff = () => {
    const w = emptyWorld(new Frame(0.58, 42.76), [-480, -480, 480, 480], 4);
    for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 1000 + c * w.cell * 1.5;
    return w;
  };

  it('la neige tient partout en haut, le rocher ne perce que plus bas', () => {
    const w = cliff();
    const data = groundTexture(w).image.data as Uint8Array;
    const red = (below: number) => {
      const top = w.h[w.cols - 1];
      const c = Math.round((top - below - 1000) / (w.cell * 1.5));
      return data[((w.rows >> 1) * w.cols + c) * 4];
    };
    for (const below of [20, 100, 240]) expect(red(below)).toBeGreaterThan(230);
    for (const below of [400, 700]) expect(red(below)).toBeLessThan(140);
  });

  it('se mesure en mètres réels, même quand le relief est accentué', () => {
    const w = cliff();
    const top = w.h[w.cols - 1];
    expect(snowCap(w)(top - 240)).toBe(1);
    w.relief = 1.2;
    expect(snowCap(w)(top - 240 * 1.2)).toBe(1);
    expect(snowCap(w)(top - 400 * 1.2)).toBe(0);
  });

  it('au-dessus de la limite des arbres, un bloc mesuré par le laser n’est pas un arbre', () => {
    const w = cliff();
    w.canopy = new Float32Array(w.h.length).fill(8);
    paintWorld(w, { area: [0, 0, 1, 1], pistes: [], lifts: [], forests: [] });
    const at = (z: number) => w.surf[(w.rows >> 1) * w.cols + Math.round((z - 1000) / (w.cell * 1.5))];
    expect(at(1700)).toBe(FOREST);
    expect(at(2200)).toBe(SNOW);
  });
});
