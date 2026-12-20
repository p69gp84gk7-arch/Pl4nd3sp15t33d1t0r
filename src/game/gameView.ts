/**
 * Onglet « Jeu » : on descend la station en 3D, sur le vrai relief (LiDAR IGN), entre les vraies
 * bordures des pistes. Le hors-piste est permis (la poudreuse et la forêt freinent).
 *
 * Commandes : flèches ou Q/D (A/D), ↓ ou S pour freiner, ↑ ou Z/W pour pousser ou se mettre en
 * boule ; sur tablette et téléphone, des boutons à l'écran.
 */
import * as THREE from 'three';
import { el } from '../panorama/panoramaEditor';
import { icon } from '../ui/glyphs';
import { downhill, SKI, startSkier, step, type Input, type Skier } from './physics';
import { LIFT_TYPES } from '../osm/categories';
import { advanceRide, boardable, cableAt, liftLines, RIDE_FAST, type LiftLine, type Ride } from './lifts';
import { buildLifts, buildTerrain, buildTrees, groundTexture, LiftCarriers, normalAt, pisteColor, pisteLabel, SEAT_DROP, SkierModel } from './scene';
import { loadWorldTerrain } from './terrainLoad';
import {
  cellIndex,
  cellSize,
  departures,
  emptyWorld,
  FOREST,
  Frame,
  groundOf,
  heightAt,
  landingSpot,
  paintWorld,
  pisteAt,
  playBbox,
  worldBbox,
  type Departure,
  type GameSource,
  type World,
} from './world';

export interface GameOptions {
  /** Le domaine (absent tant que la station n'est pas chargée). */
  source: () => GameSource | undefined;
}

/** Appareil tactile (tablette, téléphone) : boutons à l'écran et dessin plus léger. */
const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

const KEYS = {
  left: ['ArrowLeft', 'KeyA', 'KeyQ'],
  right: ['ArrowRight', 'KeyD'],
  brake: ['ArrowDown', 'KeyS', 'Space'],
  push: ['ArrowUp', 'KeyW', 'KeyZ'],
};

export class GameView {
  private active = false;
  private stale = true;
  private building?: Promise<void>;
  private abort?: AbortController;
  /** Emprise de la grille déjà chargée (pour ne pas retélécharger le relief). */
  private builtFor = '';

  private world?: World;
  private deps: Departure[] = [];
  private renderer?: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(60, 1, 0.5, 14000);
  private decor = new THREE.Group();
  private model = new SkierModel();
  private sky?: THREE.Mesh;
  private lines: LiftLine[] = [];
  private carriers?: LiftCarriers;
  /** Horloge des remontées (s) : elle avance plus vite quand on est dessus. */
  private liftClock = 0;
  /** Trajet en cours sur une remontée. */
  private ride?: Ride;
  /** Remontée qu'on peut prendre d'ici (−1 : aucune). */
  private nearLift = -1;

  private skier?: Skier;
  private start?: Departure;
  private playing = false;
  private paused = true;
  private steer = 0;
  private keys = new Set<string>();
  private touch = { left: false, right: false, brake: false, push: false };
  private raf = 0;
  private last = 0;
  private orbit = 0;
  private camPos = new THREE.Vector3();
  private normal = new THREE.Vector3(0, 1, 0);

  private stage = el('div', { class: 'game-stage' });
  private status = el('p', { class: 'game-status' });
  private menu = el('div', { class: 'game-menu' });
  private hud = el('div', { class: 'game-hud' });
  private speedEl = el('b', {}, '0');
  private altEl = el('span', {}, '');
  private whereEl = el('div', { class: 'game-where' });
  private pads = el('div', { class: 'game-pads' });
  private boardBtn = el('button', { type: 'button', class: 'game-board primary' });
  private skipBtn = el('button', { type: 'button', class: 'game-board' }, icon('chevron-up'), 'Arrivée directe');

  constructor(
    private root: HTMLElement,
    private opts: GameOptions,
  ) {
    this.scene.add(this.decor, this.model.root, this.model.ground);
    this.root.replaceChildren(this.stage, this.hud, this.pads, el('div', { class: 'game-board-row' }, this.boardBtn, this.skipBtn), this.menu);
    this.boardBtn.hidden = true;
    this.skipBtn.hidden = true;
    this.boardBtn.addEventListener('click', () => this.board());
    this.skipBtn.addEventListener('click', () => this.ride && this.arrive());
    this.hud.append(
      el('div', { class: 'game-speed' }, this.speedEl, el('small', {}, ' km/h'), el('br'), this.altEl),
      this.whereEl,
      this.hudButtons(),
    );
    this.buildPads();
    this.hud.hidden = true;
    this.pads.hidden = true;
    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    window.addEventListener('blur', () => this.keys.clear());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.playing) this.openMenu();
    });
  }

  /** Le plan a changé (pistes, forêts, remontées) : le domaine sera repeint. */
  invalidate(): void {
    this.stale = true;
    if (this.active && !this.building) void this.build();
  }

  setActive(on: boolean): void {
    if (this.active === on) return;
    this.active = on;
    this.root.hidden = !on;
    if (!on) {
      cancelAnimationFrame(this.raf);
      this.keys.clear();
      if (this.playing) this.openMenu();
      return;
    }
    if (this.stale && !this.building) void this.build();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  // ---------- Chargement ----------

  private say = (msg: string) => {
    this.status.textContent = msg;
  };

  private async build(): Promise<void> {
    const src = this.opts.source();
    if (!src) {
      this.showLoading('La station se charge…');
      return;
    }
    this.stale = false;
    const run = (async () => {
      try {
        const cx = (src.area[0] + src.area[2]) / 2;
        const cy = (src.area[1] + src.area[3]) / 2;
        const frame = new Frame(cx, cy);
        const bbox = playBbox(frame, src);
        const key = `${cx},${cy},${bbox.map((v) => Math.round(v / 50)).join(',')}`;
        let w = this.world;
        if (!w || key !== this.builtFor) {
          this.abort?.abort();
          this.abort = new AbortController();
          this.showLoading('Préparation du domaine…');
          w = emptyWorld(frame, bbox, cellSize(bbox, coarse() ? 900 : 1100));
          await loadWorldTerrain(w, this.say, this.abort.signal);
          this.builtFor = key;
          this.playing = false;
          this.skier = undefined;
        }
        this.say('Pistes, forêts et remontées…');
        await new Promise((r) => setTimeout(r, 0));
        paintWorld(w, src);
        this.world = w;
        this.deps = departures(w, src);
        this.makeScene(w);
        if (this.skier && !groundOf(w).inside(this.skier.x, this.skier.y)) this.skier = undefined;
        this.openMenu();
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        this.showLoading(`Le jeu n’a pas pu se préparer : ${err instanceof Error ? err.message : String(err)}`);
        this.stale = true;
      }
    })();
    this.building = run;
    await run;
    this.building = undefined;
    if (this.stale && this.active) void this.build();
  }

  private makeScene(w: World): void {
    if (!this.renderer) {
      const r = new THREE.WebGLRenderer({ antialias: !coarse(), powerPreference: 'high-performance' });
      r.setPixelRatio(Math.min(devicePixelRatio || 1, coarse() ? 1.5 : 2));
      r.outputColorSpace = THREE.SRGBColorSpace;
      this.stage.append(r.domElement);
      new ResizeObserver(() => this.resize()).observe(this.stage);
      this.renderer = r;
      this.setupSky();
    }
    for (const o of [...this.decor.children]) {
      this.decor.remove(o);
      o.traverse((m) => {
        if (m instanceof THREE.Mesh || m instanceof THREE.Line || m instanceof THREE.InstancedMesh) {
          m.geometry.dispose();
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            (mat as THREE.MeshLambertMaterial).map?.dispose();
            mat.dispose();
          }
        }
      });
    }
    const tex = groundTexture(w);
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.lines = liftLines(w);
    this.ride = undefined;
    this.carriers = new LiftCarriers(this.lines);
    this.decor.add(buildTerrain(w, tex, coarse() ? 3 : 2), buildTrees(w, coarse() ? 18000 : 50000), buildLifts(w, this.lines), this.carriers.group);
    this.resize();
  }

  private setupSky(): void {
    const top = new THREE.Color('#5d9bd8');
    const horizon = new THREE.Color('#dbe8f4');
    const geo = new THREE.SphereGeometry(12000, 24, 16);
    const pos = geo.getAttribute('position');
    const cols = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const t = Math.max(0, pos.getY(i) / 12000);
      c.copy(horizon).lerp(top, Math.pow(t, 0.6));
      cols.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    this.sky = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
    this.sky.renderOrder = -1;
    this.scene.add(this.sky);
    this.scene.fog = new THREE.Fog('#dbe8f4', 1500, 7500);
    this.scene.add(new THREE.HemisphereLight('#eef5ff', '#7d8ea6', 1.7));
    const sun = new THREE.DirectionalLight('#fff4e0', 2.2);
    // Soleil d'hiver, au sud-ouest, assez bas : les reliefs se lisent bien.
    sun.position.set(-0.55, 0.62, 0.55);
    this.scene.add(sun);
  }

  private resize(): void {
    if (!this.renderer) return;
    const { clientWidth: wd, clientHeight: ht } = this.stage;
    if (!wd || !ht) return;
    this.renderer.setSize(wd, ht, false);
    this.camera.aspect = wd / ht;
    this.camera.updateProjectionMatrix();
  }

  private showLoading(msg: string): void {
    this.say(msg);
    this.hud.hidden = true;
    this.pads.hidden = true;
    this.menu.hidden = false;
    this.menu.replaceChildren(
      el('div', { class: 'game-card' }, el('h2', {}, icon('gamepad', 22), 'Jeu'), this.status),
    );
  }

  // ---------- Menu des départs ----------

  private openMenu(): void {
    this.paused = true;
    this.keys.clear();
    this.hud.hidden = !this.playing;
    this.pads.hidden = true;
    this.menu.hidden = false;
    const list = (type: Departure['type']) =>
      this.deps
        .filter((d) => d.type === type)
        .map((d) => {
          const b = el(
            'button',
            { type: 'button', class: 'game-dep' },
            el('i', { class: 'game-dot', style: `background:${type === 'piste' ? pisteColor(d.kind) : '#3b3f45'}` }),
            el('span', {}, d.label),
            el('small', {}, `${Math.round(d.alt)} m`),
          );
          b.addEventListener('click', () => this.go(d));
          return b;
        });
    const lifts = list('lift');
    const pistes = list('piste');
    const resume = el('button', { type: 'button', class: 'primary' }, icon('play'), 'Continuer');
    resume.addEventListener('click', () => this.resume());
    const again = el('button', { type: 'button' }, icon('rotate-ccw'), 'Recommencer ce départ');
    again.addEventListener('click', () => this.start && this.go(this.start));
    const help = coarse()
      ? 'Boutons en bas de l’écran : tourner à gauche ou à droite, freiner, pousser (ou se mettre en boule une fois lancé).'
      : 'Flèches ← → (ou Q / D) pour tourner, ↓ (ou S, Espace) pour freiner, ↑ (ou Z) pour pousser ou se mettre en boule, Échap pour ce menu.';
    this.menu.replaceChildren(
      el(
        'div',
        { class: 'game-card' },
        el('h2', {}, icon('gamepad', 22), 'Jeu : découvre la station'),
        el(
          'p',
          { class: 'hint' },
          'Descends sur le vrai relief, entre les vraies bordures des pistes. Le hors-piste est permis, mais la poudreuse et la forêt freinent.',
        ),
        this.playing ? el('div', { class: 'game-actions' }, resume, again) : '',
        lifts.length ? el('h3', {}, 'Partir du haut d’une remontée') : '',
        lifts.length ? el('div', { class: 'game-deps' }, ...lifts) : '',
        pistes.length ? el('h3', {}, 'Partir du haut d’une piste') : '',
        pistes.length ? el('div', { class: 'game-deps' }, ...pistes) : '',
        !lifts.length && !pistes.length ? el('p', { class: 'hint' }, 'Aucune piste ni remontée sur le plan : ajoutez-en dans l’Éditeur.') : '',
        el('p', { class: 'hint game-help' }, help),
      ),
    );
  }

  private go(d: Departure): void {
    const w = this.world;
    if (!w) return;
    const ground = groundOf(w);
    this.start = d;
    this.ride = undefined;
    this.root.classList.remove('riding');
    this.skipBtn.hidden = true;
    this.model.setSeated(false);
    this.skier = startSkier(d.x, d.y, downhill(ground, d.x, d.y, 8), ground);
    this.playing = true;
    this.steer = 0;
    this.placeCamera(true);
    this.resume();
  }

  private resume(): void {
    if (!this.skier) return;
    this.menu.hidden = true;
    this.hud.hidden = false;
    this.pads.hidden = !coarse() || !!this.ride;
    this.paused = false;
    this.last = performance.now();
  }

  private hudButtons(): HTMLElement {
    const menu = el('button', { type: 'button', title: 'Choisir un autre départ (Échap)' }, icon('menu'), 'Départs');
    menu.addEventListener('click', () => this.openMenu());
    const again = el('button', { type: 'button', title: 'Repartir du même départ (R)' }, icon('rotate-ccw'));
    again.addEventListener('click', () => this.start && this.go(this.start));
    return el('div', { class: 'game-hud-buttons' }, again, menu);
  }

  private buildPads(): void {
    const pad = (key: keyof GameView['touch'], label: string, glyph: Parameters<typeof icon>[0], cls: string) => {
      const b = el('button', { type: 'button', class: `game-pad ${cls}`, 'aria-label': label }, icon(glyph, 30), el('span', {}, label));
      const set = (on: boolean) => (e: Event) => {
        e.preventDefault();
        this.touch[key] = on;
        b.classList.toggle('on', on);
      };
      b.addEventListener('pointerdown', (e) => {
        b.setPointerCapture?.((e as PointerEvent).pointerId);
        set(true)(e);
      });
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, set(false));
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      return b;
    };
    this.pads.append(
      pad('left', 'Gauche', 'chevron-left', 'left'),
      el('div', { class: 'game-pad-mid' }, pad('push', 'Pousser', 'chevron-up', 'push'), pad('brake', 'Freiner', 'chevron-down', 'brake')),
      pad('right', 'Droite', 'chevron-right', 'right'),
    );
  }

  private onKey(e: KeyboardEvent, down: boolean): void {
    if (!this.active) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    if (down && e.code === 'Escape') {
      if (this.paused) this.resume();
      else this.openMenu();
      return;
    }
    if (down && e.code === 'KeyR' && this.start && this.playing) {
      this.go(this.start);
      return;
    }
    if (down && (e.code === 'KeyE' || e.code === 'Enter') && !this.paused) {
      e.preventDefault();
      if (this.ride) this.arrive();
      else this.board();
      return;
    }
    const known = Object.values(KEYS).some((k) => k.includes(e.code));
    if (!known || this.paused) return;
    e.preventDefault();
    if (down) this.keys.add(e.code);
    else this.keys.delete(e.code);
  }

  private input(dt: number): Input {
    const has = (list: string[]) => list.some((k) => this.keys.has(k));
    const target = (has(KEYS.right) || this.touch.right ? 1 : 0) - (has(KEYS.left) || this.touch.left ? 1 : 0);
    // Le virage s'engage progressivement (plus doux au clavier).
    const rate = 5;
    this.steer += Math.max(-rate * dt, Math.min(rate * dt, target - this.steer));
    return { steer: this.steer, brake: has(KEYS.brake) || this.touch.brake, push: has(KEYS.push) || this.touch.push };
  }

  // ---------- Boucle de jeu ----------

  private loop = (t: number) => {
    if (!this.active) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, Math.max(0, (t - this.last) / 1000));
    this.last = t;
    const w = this.world;
    if (!w || !this.renderer) return;
    const riding = !!this.ride && !this.paused;
    this.liftClock += dt * (riding ? RIDE_FAST : 1);
    if (this.playing && this.skier && this.ride) {
      const l = this.lines[this.ride.lift];
      if (!this.paused && advanceRide(this.ride, l, dt)) this.arrive();
      else {
        this.drawRider(w, l, this.ride);
        if (!this.paused) this.rideCamera(l, this.ride, false, dt);
      }
    } else if (this.playing && this.skier) {
      const inp = this.paused ? { steer: 0, brake: false, push: false } : this.input(dt);
      if (!this.paused) this.skier = step(this.skier, inp, dt, groundOf(w), SKI);
      this.drawSkier(w, this.skier, inp);
      if (!this.paused) this.placeCamera(false, dt);
      this.updateHud(w, this.skier);
      this.updateBoard(this.skier);
    } else this.orbitCamera(w, dt);
    this.carriers?.update(this.liftClock, this.ride);
    const inCabin = !!this.ride && this.lines[this.ride.lift]?.type === 'cabin';
    this.model.root.visible = this.playing && !inCabin;
    this.model.ground.visible = this.playing && !inCabin;
    if (this.sky) this.sky.position.copy(this.camera.position);
    this.renderer.render(this.scene, this.camera);
  };

  private drawSkier(w: World, s: Skier, inp: Input): void {
    const gz = heightAt(w, s.x, s.y);
    normalAt(w, s.x, s.y, this.normal);
    const lean = inp.steer * Math.min(1, s.speed / 8);
    const crouch = s.air ? 0.6 : inp.push && s.speed > 5 ? 1 : Math.min(0.5, s.speed / 40);
    this.model.pose(s.x, s.y, s.z, s.heading, this.normal, lean, crouch, gz);
  }

  /** Caméra derrière le skieur, un peu au-dessus ; elle suit en douceur. */
  private placeCamera(snap: boolean, dt = 0): void {
    const w = this.world;
    const s = this.skier;
    if (!w || !s) return;
    const fx = Math.sin(s.heading);
    const fy = Math.cos(s.heading);
    const back = 6.5 + s.speed * 0.12;
    const up = 2.6 + s.speed * 0.04;
    const tx = s.x - fx * back;
    const ty = s.y - fy * back;
    const want = new THREE.Vector3(tx, s.z + up, -ty);
    if (snap) this.camPos.copy(want);
    else this.camPos.lerp(want, 1 - Math.exp(-dt * 5));
    // Jamais sous la neige.
    const floor = heightAt(w, this.camPos.x, -this.camPos.z) + 1.4;
    if (this.camPos.y < floor) this.camPos.y = floor;
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(s.x + fx * 4, s.z + 1.1, -(s.y + fy * 4));
  }

  /** Avant de partir : la caméra tourne lentement au-dessus du domaine. */
  private orbitCamera(w: World, dt: number): void {
    this.orbit += dt * 0.05;
    const [W, S, E, N] = worldBbox(w);
    const cx = (W + E) / 2;
    const cy = (S + N) / 2;
    const rad = Math.max(E - W, N - S) * 0.55;
    let top = -Infinity;
    for (let i = 0; i < w.h.length; i += 97) top = Math.max(top, w.h[i]);
    const x = cx + Math.sin(this.orbit) * rad;
    const y = cy - Math.cos(this.orbit) * rad;
    this.camera.position.set(x, top + rad * 0.45, -y);
    this.camera.lookAt(cx, heightAt(w, cx, cy), -cy);
  }

  private hudKey = '';
  private updateHud(w: World, s: Skier): void {
    this.speedEl.textContent = String(Math.round(s.speed * 3.6));
    this.altEl.textContent = `${Math.round(s.z)} m`;
    const p = pisteAt(w, s.x, s.y);
    const i = cellIndex(w, s.x, s.y);
    const key = p ? `p:${p.kind}:${p.name}` : i >= 0 && w.surf[i] === FOREST ? 'forest' : 'snow';
    if (key === this.hudKey) return;
    this.hudKey = key;
    if (p) {
      this.whereEl.replaceChildren(
        el('i', { class: 'game-dot', style: `background:${pisteColor(p.kind)}` }),
        el('span', {}, p.name ? `${pisteLabel(p.kind)} · ${p.name}` : pisteLabel(p.kind)),
      );
    } else
      this.whereEl.replaceChildren(
        el('i', { class: 'game-dot off' }),
        el('span', {}, key === 'forest' ? 'Forêt : ça freine !' : 'Hors-piste : poudreuse'),
      );
  }

  // ---------- Remontées ----------

  private liftLabel(l: LiftLine): string {
    const type = LIFT_TYPES[l.kind as keyof typeof LIFT_TYPES]?.label ?? 'Remontée';
    return l.name ? `${type} ${l.name}` : type;
  }

  /** Près du départ d'une remontée, lentement : on propose de la prendre. */
  private updateBoard(s: Skier): void {
    const i = s.speed < 9 ? boardable(this.lines, s.x, s.y) : -1;
    if (i === this.nearLift) return;
    this.nearLift = i;
    this.boardBtn.hidden = i < 0;
    if (i >= 0) this.boardBtn.replaceChildren(icon('chair-lift'), `Monter : ${this.liftLabel(this.lines[i])}`, el('kbd', {}, 'E'));
  }

  private board(): void {
    if (this.ride || this.nearLift < 0 || !this.skier) return;
    const l = this.lines[this.nearLift];
    this.ride = { lift: this.nearLift, s: 0 };
    this.root.classList.add('riding');
    this.nearLift = -1;
    this.boardBtn.hidden = true;
    this.skipBtn.hidden = false;
    this.pads.hidden = true;
    this.model.setSeated(l.type === 'chair');
    this.model.root.visible = l.type !== 'cabin';
    this.speedEl.textContent = String(Math.round(l.speed * 3.6));
    const kind = LIFT_TYPES[l.kind as keyof typeof LIFT_TYPES]?.label ?? 'Remontée';
    this.whereEl.replaceChildren(icon('chair-lift', 16), el('span', {}, l.name ? `${kind} · ${l.name}` : kind));
    this.hudKey = '';
    this.rideCamera(l, this.ride, true);
  }

  /** En haut : on descend de la remontée, un peu au-delà de la gare, prêt à skier. */
  private arrive(): void {
    const w = this.world;
    const r = this.ride;
    if (!w || !r) return;
    const l = this.lines[r.lift];
    const ground = groundOf(w);
    const top = l.pts[l.pts.length - 1];
    const before = l.pts[l.pts.length - 2];
    const [x, y] = landingSpot(w, [top[0], top[1]], [before[0], before[1]]);
    this.ride = undefined;
    this.root.classList.remove('riding');
    this.skipBtn.hidden = true;
    this.pads.hidden = !coarse();
    this.model.setSeated(false);
    this.model.root.visible = true;
    this.skier = { ...startSkier(x, y, downhill(ground, x, y, 8), ground), speed: 1 };
    this.steer = 0;
    this.placeCamera(true);
  }

  private drawRider(w: World, l: LiftLine, r: Ride): void {
    const p = cableAt(l, r.s, l.side);
    const gz = heightAt(w, p.x, p.y);
    if (l.type === 'chair') this.model.poseSeated(p.x, p.y, p.z - SEAT_DROP, p.heading, gz);
    else {
      // Perche, tapis (et cabine, où l'on ne se voit pas) : debout sur la neige.
      normalAt(w, p.x, p.y, this.normal);
      this.model.pose(p.x, p.y, gz, p.heading, this.normal, 0, 0.15, gz);
    }
    if (this.skier) Object.assign(this.skier, { x: p.x, y: p.y, z: gz, heading: p.heading, speed: l.speed, vz: 0, air: false });
    this.altEl.textContent = `${Math.round(gz)} m · ${Math.round((r.s / l.length) * 100)} %`;
  }

  /** Caméra derrière le siège (ou la cabine), un peu au-dessus, qui regarde vers le haut de la ligne. */
  private rideCamera(l: LiftLine, r: Ride, snap: boolean, dt = 0): void {
    const w = this.world;
    if (!w) return;
    const p = cableAt(l, r.s, l.side);
    const fx = Math.sin(p.heading);
    const fy = Math.cos(p.heading);
    const back = l.type === 'cabin' ? 14 : 7;
    const lift = l.type === 'chair' ? -0.5 : l.type === 'cabin' ? 2 : 2.8;
    const baseZ = l.type === 'chair' || l.type === 'cabin' ? p.z - SEAT_DROP : heightAt(w, p.x, p.y);
    const want = new THREE.Vector3(p.x - fx * back, baseZ + lift + 1.5, -(p.y - fy * back));
    if (snap) this.camPos.copy(want);
    else this.camPos.lerp(want, 1 - Math.exp(-dt * 4));
    const floor = heightAt(w, this.camPos.x, -this.camPos.z) + 1.4;
    if (this.camPos.y < floor) this.camPos.y = floor;
    this.camera.position.copy(this.camPos);
    const ahead = cableAt(l, Math.min(l.length, r.s + 25), l.side);
    this.camera.lookAt(ahead.x, (l.type === 'tbar' || l.type === 'carpet' ? heightAt(w, ahead.x, ahead.y) + 1 : ahead.z - SEAT_DROP), -ahead.y);
  }

  /** Pour les essais automatiques. */
  debugState(): { playing: boolean; skier?: Skier; departures: number; cells?: number; lifts: { name: string; type: string; bottom: number[] }[]; ride?: Ride; near: number } {
    return {
      playing: this.playing,
      skier: this.skier,
      departures: this.deps.length,
      cells: this.world ? this.world.cols * this.world.rows : undefined,
      lifts: this.lines.map((l) => ({ name: l.name, type: l.type, bottom: l.pts[0] })),
      ride: this.ride,
      near: this.nearLift,
    };
  }
}
