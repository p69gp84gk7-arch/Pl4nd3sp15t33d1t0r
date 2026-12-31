/**
 * Le panneau de réglage de la lame : un dessin vu de dessus (l'orientation et les oreilles) et de
 * côté (le gavage), et un curseur par réglage, à la souris ou au doigt.
 */
import { el } from '../ui/dom';
import { icon } from '../ui/glyphs';
import { ANGLE, PANEL, type BladeSet } from './groomer';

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
  private rows: { key: keyof BladeSet; most: number; input: HTMLInputElement; out: HTMLElement; text(v: number): string }[] = [];
  private top = shape('path', { class: 'groom-plate', fill: 'none' });
  private tips = shape('path', { class: 'groom-tips', fill: 'none' });
  private flow = shape('path', { class: 'groom-flow', fill: 'none' });
  private side = shape('path', { class: 'groom-plate', fill: 'none' });
  private drawn = '';

  /** `change` : un curseur a bougé ; `reset` : tout remettre au neutre. */
  constructor(change: (key: keyof BladeSet, value: number) => void, reset: () => void) {
    const row = (key: keyof BladeSet, label: string, ends: [string, string], from: number, most: number, text: (v: number) => string) => {
      const input = el('input', { type: 'range', min: String(from), max: '100', step: '1', 'aria-label': label }) as HTMLInputElement;
      const out = el('output', {}, '');
      input.addEventListener('input', () => {
        // Le milieu accroche un peu : on retrouve facilement la lame droite.
        const v = from < 0 && Math.abs(+input.value) < 6 ? 0 : +input.value / 100;
        change(key, v * most);
      });
      // Le curseur rend le clavier au conducteur.
      input.addEventListener('change', () => input.blur());
      this.rows.push({ key, most, input, out, text });
      return el('label', {}, el('span', {}, label, out), input, el('small', { 'aria-hidden': 'true' }, el('i', {}, ends[0]), el('i', {}, ends[1])));
    };
    const svg = shape('svg', { viewBox: '0 0 168 84', class: 'groom-drawing', 'aria-hidden': 'true' });
    const machine = shape('g', { class: 'groom-body' });
    for (const x of [-1, 1]) machine.append(shape('rect', { x: CX + x * 1.28 * M - 0.41 * M, y: CY + 14, width: 0.82 * M, height: 40, rx: 3 }));
    machine.append(shape('rect', { x: CX - 0.7 * M, y: CY + 18, width: 1.4 * M, height: 34, rx: 4 }));
    // De côté : la neige, et la lame qui se penche.
    svg.append(machine, this.flow, this.top, this.tips, shape('path', { d: 'M124 66H164', class: 'groom-snow' }), this.side);
    const back = el('button', { type: 'button', class: 'groom-act' }, icon('rotate-ccw', 18), el('span', {}, 'Remettre droite'));
    back.addEventListener('click', () => {
      back.blur();
      reset();
    });
    this.root = el(
      'div',
      { class: 'groom-set', hidden: '' },
      el('div', { class: 'groom-view' }, svg as unknown as HTMLElement, back),
      el(
        'div',
        { class: 'groom-rows' },
        row('angle', 'Orientation', ['gauche', 'droite'], -100, ANGLE, angleText),
        row('bite', 'Gavage', ['glisse', 'mord'], -100, 1, biteText),
        row('left', 'Oreille gauche', ['ouverte', 'fermée'], 0, 1, earText),
        row('right', 'Oreille droite', ['ouverte', 'fermée'], 0, 1, earText),
      ),
    );
  }

  get open(): boolean {
    return !this.root.hidden;
  }
  set open(on: boolean) {
    this.root.hidden = !on;
    this.drawn = '';
  }

  /** Remet le dessin et les curseurs d'accord avec la lame (`load` : part de la contenance, 0 à 1). */
  update(set: BladeSet, now: BladeSet, load: number): void {
    if (this.root.hidden) return;
    const key = [...Object.values(set), ...Object.values(now), load].map((v) => v.toFixed(2)).join();
    if (key === this.drawn) return;
    this.drawn = key;
    for (const r of this.rows) {
      const v = Math.round((set[r.key] / r.most) * 100);
      if (Math.abs(+r.input.value - v) > 0.5 && document.activeElement !== r.input) r.input.value = String(v);
      const t = r.text(set[r.key]);
      if (r.out.textContent !== t) r.out.textContent = t;
    }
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
