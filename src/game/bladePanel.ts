/**
 * Le panneau de réglage de la lame. Une ligne par mouvement, avec ses deux touches : celle du pavé
 * numérique (ou la lettre, sur un clavier sans pavé) est écrite dessus, et on peut aussi les tenir à
 * la souris. Replié, c'est une simple barre ;
 * ouvert, il montre en plus un curseur par réglage et un dessin de la lame, vue de dessus
 * (l'orientation et les oreilles) et de côté (le gavage).
 */
import { el } from '../ui/dom';
import { icon } from '../ui/glyphs';
import { ANGLE, BLADE, PANEL, type BladeSet } from './groomer';

const num = (v: number) => String(Math.round(Math.abs(v)));
const degrees = (a: number) => Math.round((a * 180) / Math.PI);

/** Ce que veut dire un réglage, en quelques mots. */
export const angleText = (a: number): string => (degrees(a) ? `${num(degrees(a))}° à ${a > 0 ? 'droite' : 'gauche'}` : 'droite devant');
export const biteText = (b: number): string => (Math.abs(b) < 0.05 ? 'neutre' : b > 0 ? `mord ${num(b * 100)} %` : `glisse ${num(b * 100)} %`);
export const earText = (e: number): string => (e < 0.05 ? 'ouverte' : e > 0.95 ? 'fermée' : `fermée ${num(e * 100)} %`);

/** Le résumé écrit sous le bouton : ce qui n'est pas au neutre, le plus important d'abord. */
export function bladeText(b: BladeSet): string {
  if (degrees(b.angle)) return `${num(degrees(b.angle))}° ${b.angle > 0 ? 'droite' : 'gauche'}`;
  if (Math.abs(b.bite) >= 0.05) return biteText(b.bite);
  const both = (b.left + b.right) / 2;
  return both < 0.1 ? 'ouverte' : both > 0.9 ? 'fermée' : 'droite';
}

/**
 * Les mouvements de la lame que l'on tient, et la touche de chacun sur le pavé numérique : 8 et 2 pour
 * la hauteur, 4 et 6 pour l'orientation, + et − pour le gavage ; à gauche l'oreille gauche, à droite la
 * droite (en haut ouvrir, en bas fermer).
 */
export const BLADE_PAD = {
  up: '8',
  down: '2',
  angleLeft: '4',
  angleRight: '6',
  bite: '+',
  glide: '−',
  leftOpen: '7',
  leftShut: '1',
  rightOpen: '9',
  rightShut: '3',
} as const;
/** Sur le pavé aussi : remettre la lame droite, la baisser ou la lever, sortir ou replier les flaps, fraise libre ou fixe. */
export const PAD_STRAIGHT = '5';
export const PAD_BLADE = '0';
export const PAD_FLAPS = '.';
export const PAD_FREE = '*';

const PAD_CODES: Record<string, string> = { '+': 'NumpadAdd', '−': 'NumpadSubtract', '.': 'NumpadDecimal', '*': 'NumpadMultiply' };
/** Le code clavier d'une touche du pavé numérique (le même, que « Verr Num » soit allumé ou non). */
export const padCode = (key: string): string => PAD_CODES[key] ?? `Numpad${key}`;

/** Les mêmes, en lettres, pour un clavier sans pavé (au même endroit en AZERTY et en QWERTY). */
export const BLADE_KEYS = {
  up: 'U',
  down: 'J',
  angleLeft: 'B',
  angleRight: 'N',
  bite: 'I',
  glide: 'K',
  leftOpen: 'Y',
  leftShut: 'H',
  rightOpen: 'O',
  rightShut: 'L',
} as const;
export type BladeKey = keyof typeof BLADE_KEYS;
/** La touche qui remet la lame droite. */
export const STRAIGHT_KEY = 'X';
/** Les lettres des outils qui ont aussi une touche sur le pavé. */
export const FLAPS_KEY = 'E';
export const FREE_KEY = 'M';

/** Ce que règle chaque ligne : la hauteur de travail, ou un mouvement de la lame. */
export type BladeDial = 'keep' | keyof BladeSet;

const NS = 'http://www.w3.org/2000/svg';
function shape(tag: string, attrs: Record<string, string | number>): SVGElement {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

/** Pixels par mètre sur le dessin, et le milieu de la lame. */
const M = 19;
const [CX, CY] = [62, 42];

export class BladePanel {
  readonly root: HTMLElement;
  private rows: { key: BladeDial; most: number; input: HTMLInputElement; out: HTMLElement }[] = [];
  private caps = new Map<BladeKey, HTMLElement>();
  private top = shape('path', { class: 'groom-plate', fill: 'none' });
  private tips = shape('path', { class: 'groom-tips', fill: 'none' });
  private flow = shape('path', { class: 'groom-flow', fill: 'none' });
  private side = shape('path', { class: 'groom-plate', fill: 'none' });
  private drawn = '';
  private straightCap = el('kbd', {}, PAD_STRAIGHT);
  private flapsCap = el('kbd', {}, PAD_FLAPS);
  private flapsOut = el('output', {}, '');
  private flapsBtn = el('button', { type: 'button', class: 'groom-key', title: `Sortir ou replier les flaps (${PAD_FLAPS} ou ${FLAPS_KEY})`, 'aria-label': 'Flaps de fraise' }, this.flapsCap, el('small', {}, 'replier')) as HTMLButtonElement;

  private freeCap = el('kbd', {}, PAD_FREE);
  private freeOut = el('output', {}, '');
  private freeBtn = el('button', { type: 'button', class: 'groom-key', title: `Fraise libre ou fixe (${PAD_FREE} ou ${FREE_KEY})`, 'aria-label': 'Fraise libre' }, this.freeCap, el('small', {}, 'libérer')) as HTMLButtonElement;

  /** `change` : un curseur a bougé ; `hold` : une touche dessinée est tenue ; `reset` : tout remettre au neutre ; `flaps` : les sortir ou les replier ; `free` : fraise libre ou fixe. */
  constructor(change: (key: BladeDial, value: number) => void, hold: (key: BladeKey, on: boolean) => void, reset: () => void, flaps: () => void, free: () => void) {
    const cap = (key: BladeKey, what: string, label: string) => {
      const b = el('button', { type: 'button', class: 'groom-key', title: `${label} : ${what} (${BLADE_PAD[key]} du pavé, ou ${BLADE_KEYS[key]})`, 'aria-label': `${label} : ${what}` }, el('kbd', {}, BLADE_PAD[key]), el('small', {}, what));
      const set = (on: boolean) => (e: Event) => {
        e.preventDefault();
        hold(key, on);
      };
      b.addEventListener('pointerdown', (e) => {
        b.setPointerCapture?.(e.pointerId);
        set(true)(e);
      });
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, set(false));
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      this.caps.set(key, b);
      return b;
    };
    const row = (key: BladeDial, label: string, less: [BladeKey, string], more: [BladeKey, string], from: number, most: number) => {
      const input = el('input', { type: 'range', min: String(from), max: '100', step: '1', 'aria-label': label }) as HTMLInputElement;
      const out = el('output', {}, '');
      input.addEventListener('input', () => {
        // Le milieu accroche un peu : on retrouve facilement la lame droite.
        const v = from < 0 && Math.abs(+input.value) < 6 ? 0 : +input.value / 100;
        change(key, v * most);
      });
      // Le curseur rend le clavier au conducteur.
      input.addEventListener('change', () => input.blur());
      this.rows.push({ key, most, input, out });
      return el('div', { class: `groom-row ${key}` }, el('span', {}, el('b', {}, label), out), cap(...less, label), input, cap(...more, label));
    };
    const svg = shape('svg', { viewBox: '0 0 168 84', class: 'groom-drawing', 'aria-hidden': 'true' });
    const machine = shape('g', { class: 'groom-body' });
    for (const x of [-1, 1]) machine.append(shape('rect', { x: CX + x * 1.28 * M - 0.41 * M, y: CY + 14, width: 0.82 * M, height: 40, rx: 3 }));
    machine.append(shape('rect', { x: CX - 0.7 * M, y: CY + 18, width: 1.4 * M, height: 34, rx: 4 }));
    // De côté : la neige, et la lame qui se penche.
    svg.append(machine, this.flow, this.top, this.tips, shape('path', { d: 'M124 66H164', class: 'groom-snow' }), this.side);
    const back = el('button', { type: 'button', class: 'groom-act', 'aria-label': 'Remettre la lame droite', title: `Remettre la lame droite (${PAD_STRAIGHT} du pavé, ou ${STRAIGHT_KEY})` }, icon('rotate-ccw', 18), el('span', {}, 'Remettre droite'), this.straightCap);
    back.addEventListener('click', () => {
      back.blur();
      reset();
    });
    this.flapsBtn.addEventListener('click', () => {
      this.flapsBtn.blur();
      flaps();
    });
    this.freeBtn.addEventListener('click', () => {
      this.freeBtn.blur();
      free();
    });
    this.root = el(
      'div',
      { class: 'groom-set slim' },
      el('div', { class: 'groom-view' }, svg as unknown as HTMLElement, back),
      el(
        'div',
        { class: 'groom-rows' },
        row('keep', 'Hauteur', ['down', 'baisser'], ['up', 'monter'], 0, BLADE.high),
        row('angle', 'Orientation', ['angleLeft', 'gauche'], ['angleRight', 'droite'], -100, ANGLE),
        row('bite', 'Gavage', ['glide', 'glisse'], ['bite', 'mord'], -100, 1),
        row('left', 'Oreille gauche', ['leftOpen', 'ouvrir'], ['leftShut', 'fermer'], 0, 1),
        row('right', 'Oreille droite', ['rightOpen', 'ouvrir'], ['rightShut', 'fermer'], 0, 1),
        el('div', { class: 'groom-row flaps' }, el('span', {}, el('b', {}, 'Flaps'), this.flapsOut), this.flapsBtn),
        el('div', { class: 'groom-row flaps free' }, el('span', {}, el('b', {}, 'Fraise'), this.freeOut), this.freeBtn),
      ),
    );
  }

  /** Ouvert : les curseurs et le dessin ; sinon, la barre des touches. */
  get open(): boolean {
    return !this.root.classList.contains('slim');
  }
  set open(on: boolean) {
    this.root.classList.toggle('slim', !on);
    this.drawn = '';
  }

  private digits = true;
  /** Les touches écrites : celles du pavé numérique, ou les lettres. */
  get keypad(): boolean {
    return this.digits;
  }
  set keypad(on: boolean) {
    if (on === this.digits) return;
    this.digits = on;
    for (const [key, b] of this.caps) b.firstElementChild!.textContent = on ? BLADE_PAD[key] : BLADE_KEYS[key];
    this.straightCap.textContent = on ? PAD_STRAIGHT : STRAIGHT_KEY;
    this.flapsCap.textContent = on ? PAD_FLAPS : FLAPS_KEY;
    this.freeCap.textContent = on ? PAD_FREE : FREE_KEY;
  }

  /** Allume les touches tenues, au clavier comme à la souris. */
  light(on: (key: BladeKey) => boolean): void {
    for (const [key, b] of this.caps) b.classList.toggle('on', on(key));
  }

  /** Les flaps de la fraise : demandés ou non, et ce qu'ils font en ce moment. */
  flaps(on: boolean, text: string): void {
    if (this.flapsOut.textContent === text && this.flapsBtn.getAttribute('aria-pressed') === String(on)) return;
    this.flapsOut.textContent = text;
    this.flapsBtn.setAttribute('aria-pressed', String(on));
    this.flapsBtn.lastElementChild!.textContent = on ? 'replier' : 'sortir';
  }

  /** La fraise, libre ou fixe. */
  tiller(free: boolean): void {
    const text = free ? 'libre' : 'fixe';
    if (this.freeOut.textContent === text) return;
    this.freeOut.textContent = text;
    this.freeBtn.setAttribute('aria-pressed', String(free));
    this.freeBtn.lastElementChild!.textContent = free ? 'fixer' : 'libérer';
  }

  /** Remet le dessin et les curseurs d'accord avec la lame (`load` : part de la contenance, 0 à 1). */
  update(set: BladeSet, now: BladeSet, load: number, keep: number, working: boolean): void {
    const key = [...Object.values(set), ...Object.values(now), load, keep, +working].map((v) => v.toFixed(2)).join();
    if (key === this.drawn) return;
    this.drawn = key;
    const text: Record<BladeDial, string> = { keep: working ? `${num(keep * 100)} cm` : 'levée', angle: angleText(set.angle), bite: biteText(set.bite), left: earText(set.left), right: earText(set.right) };
    for (const r of this.rows) {
      const v = Math.round(((r.key === 'keep' ? keep : set[r.key]) / r.most) * 100);
      if (Math.abs(+r.input.value - v) > 0.5 && document.activeElement !== r.input) r.input.value = String(v);
      if (r.out.textContent !== text[r.key]) r.out.textContent = text[r.key];
    }
    if (!this.open) return;
    // Vue de dessus, l'avant de la machine en haut.
    const [s, c] = [Math.sin(now.angle), Math.cos(now.angle)];
    const at = (x: number, f: number) => `${(CX + (x * c + f * s) * M).toFixed(1)} ${(CY + (x * s - f * c) * M).toFixed(1)}`;
    const tip = (k: number, e: number): [number, number] => [k * (PANEL.mid + PANEL.ear * Math.cos(e * PANEL.fold)), PANEL.ear * Math.sin(e * PANEL.fold)];
    const [l, r] = [tip(-1, now.left), tip(1, now.right)];
    this.top.setAttribute('d', `M${at(-PANEL.mid, 0)}L${at(PANEL.mid, 0)}`);
    this.tips.setAttribute('d', `M${at(...l)}L${at(-PANEL.mid, 0)}M${at(...r)}L${at(PANEL.mid, 0)}`);
    // Où part la neige : devant la lame droite, sinon du côté qui recule.
    const k = Math.sign(degrees(now.angle));
    const out = k ? tip(k, k < 0 ? now.left : now.right) : [0, 0];
    this.flow.setAttribute('d', k ? `M${at(-k * 0.9, 0.75)}L${at(k * 0.9, 0.75)}M${at(out[0] + k * 0.25, 0.5)}l${k * 9} 8m${-k} -7l${k} 7l${-7 * k} 0` : `M${at(-0.7, 0.45)}L${at(-0.7, 1.15)}M${at(0, 0.45)}L${at(0, 1.35)}M${at(0.7, 0.45)}L${at(0.7, 1.15)}`);
    this.flow.setAttribute('opacity', String(0.35 + 0.65 * Math.min(1, load * 1.5)));
    // Vue de côté, l'avant à droite : le haut de la lame part en avant quand elle mord.
    const a = now.bite * 0.42;
    const p = (x: number, y: number) => `${(140 + x * Math.cos(a) + y * Math.sin(a)).toFixed(1)} ${(66 + Math.max(0, now.bite) * 4 - Math.max(0, -now.bite) * 2 - (y * Math.cos(a) - x * Math.sin(a))).toFixed(1)}`;
    this.side.setAttribute('d', `M${p(7, 0)}Q${p(-7, 14)} ${p(6, 33)}`);
  }
}
