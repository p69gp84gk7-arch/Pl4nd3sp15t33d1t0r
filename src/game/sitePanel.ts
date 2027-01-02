/**
 * Le panneau de ce qu'on a devant soi : un canon (l'allumer, l'orienter, l'accrocher) ou une machine,
 * et, s'il est en panne, de quoi regarder et réparer.
 */
import { el } from '../ui/dom';
import { icon, type IconName } from '../ui/glyphs';
import { keyCap } from './keyCaps';

export interface SiteAct {
  id: string;
  label: string;
  glyph: IconName;
  key?: string;
  primary?: boolean;
  /** Allumé (interrupteur) ; déjà fait. */
  on?: boolean;
  done?: boolean;
  /** Il faut garder le bouton appuyé. */
  hold?: boolean;
}

export interface SiteView {
  title: string;
  state: { text: string; cls: string };
  /** Une ligne d'explication. */
  text?: string;
  /** Ce qu'on a vu en regardant (en Pro) : normal, ou un signe de panne. */
  seen?: { text: string; bad: boolean }[];
  /** Les listes de gestes, avec leur titre s'il y en a plusieurs. */
  groups: { title?: string; cls?: string; acts: SiteAct[] }[];
  /** Un geste en cours : son nom, et où il en est (0 à 1). */
  busy?: { label: string; part: number; bad?: boolean; long?: boolean };
  /** Les curseurs d'orientation (degrés) ; `dirs`, `step`, `names` et `says` pour le canon avalancheur, réglé au dixième. */
  aim?: { dir: number; tilt: number; min: number; max: number; lands: { text: string; good: boolean }; dirs?: [number, number]; step?: number; names?: [string, string]; says?: [string, string] };
}

const POINTS = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'];
export const compass = (deg: number): string => POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

/** D'où vient le vent : « du nord », « de l’est ». */
export const windFrom = (rad: number): string => {
  const p = compass((rad * 180) / Math.PI);
  return /^[eo]/.test(p) ? `de l’${p}` : `du ${p}`;
};

export class SitePanel {
  readonly root = el('div', { class: 'site', hidden: '' });
  private title = el('b', {});
  private state = el('span', { class: 'pc-state' }, el('i', {}), el('span', {}));
  private text = el('p', { class: 'site-text' });
  private seen = el('ul', { class: 'site-seen' });
  private groups = el('div', {});
  private busy = el('div', { class: 'site-busy', hidden: '' }, el('i', {}), el('span', {}));
  private aim: HTMLElement;
  private dir = el('input', { type: 'range', min: '-180', max: '180', step: '1', 'aria-label': 'Direction' }) as HTMLInputElement;
  private tilt = el('input', { type: 'range', step: '1', 'aria-label': 'Inclinaison' }) as HTMLInputElement;
  private dirOut = el('output', {});
  private tiltOut = el('output', {});
  private lands = el('p', { class: 'site-lands' });
  private names = [document.createTextNode('Direction'), document.createTextNode('Inclinaison')];
  private key = '';
  /** Un bouton est gardé appuyé, ou vient d'être lâché : ce doigt-là n'appuie sur rien d'autre. */
  private held = false;
  private freed = 0;

  constructor(
    private act: (id: string, down: boolean) => void,
    turn: (what: 'dir' | 'tilt', deg: number) => void,
  ) {
    for (const [what, input] of [['dir', this.dir], ['tilt', this.tilt]] as const) {
      input.addEventListener('input', () => turn(what, +input.value));
      input.addEventListener('change', () => input.blur());
    }
    this.aim = el('div', { class: 'groom-rows site-aim' }, el('label', {}, el('span', {}, el('b', {}, this.names[0], keyCap('turnLeft'), keyCap('turnRight')), this.dirOut), this.dir), el('label', {}, el('span', {}, el('b', {}, this.names[1], keyCap('lower'), keyCap('raise')), this.tiltOut), this.tilt), this.lands);
    this.root.append(el('p', { class: 'site-title' }, this.title, this.state), this.text, this.seen, this.aim, this.groups, this.busy);
  }

  show(v: SiteView | undefined, picked = ''): void {
    if (this.root.hidden === !!v) this.root.hidden = !v;
    if (!v) {
      this.key = '';
      return;
    }
    const set = (e: Element, t: string) => {
      if (e.textContent !== t) e.textContent = t;
    };
    set(this.title, v.title);
    this.state.className = `pc-state ${v.state.cls}`;
    set(this.state.lastElementChild!, v.state.text);
    this.text.hidden = !v.text;
    set(this.text, v.text ?? '');
    this.busy.hidden = !v.busy;
    if (v.busy) {
      (this.busy.firstElementChild as HTMLElement).style.width = `${(v.busy.part * 100).toFixed(1)}%`;
      this.busy.classList.toggle('bad', !!v.busy.bad);
      set(this.busy.lastElementChild!, v.busy.label);
    }
    this.root.classList.toggle('working', !!v.busy);
    // Une longue réparation : seule sa progression reste, on voit le canon.
    this.root.classList.toggle('brief', !!v.busy?.long);
    this.aim.hidden = !v.aim;
    if (v.aim) {
      const { dir, tilt, min, max, lands } = v.aim;
      const { dirs = [-180, 180], step = 1, names = ['Direction', 'Inclinaison'], says = [compass(dir), `${Math.round(tilt)}°`] } = v.aim;
      const d = v.aim.dirs ? +dir.toFixed(1) : Math.round(((((dir + 180) % 360) + 360) % 360) - 180);
      for (const [input, lo, hi] of [[this.dir, ...dirs], [this.tilt, min, max]] as const) {
        input.min = String(lo);
        input.max = String(hi);
        input.step = String(step);
      }
      if (document.activeElement !== this.dir || +this.dir.value !== d) this.dir.value = String(d);
      this.tilt.value = String(step < 1 ? +tilt.toFixed(1) : Math.round(tilt));
      names.forEach((n, i) => this.names[i].data !== n && (this.names[i].data = n));
      set(this.dirOut, says[0]);
      set(this.tiltOut, says[1]);
      set(this.lands, lands.text);
      this.lands.classList.toggle('bad', !lands.good);
    }
    // Les listes ne sont refaites que si elles changent : un bouton gardé appuyé ne doit pas disparaître.
    const key = JSON.stringify([v.seen, v.groups, picked]);
    if (key === this.key) return;
    this.key = key;
    this.seen.hidden = !v.seen?.length;
    this.seen.replaceChildren(...(v.seen ?? []).map((s) => el('li', { class: s.bad ? 'bad' : '' }, icon(s.bad ? 'alert' : 'check', 15), s.text)));
    this.groups.replaceChildren(
      ...v.groups.flatMap((g) => [
        g.title ? el('p', { class: 'site-head' }, g.title) : '',
        el(
          'div',
          { class: `site-acts ${g.cls ?? ''}` },
          ...g.acts.map((a) => {
            const b = el('button', { type: 'button', class: `groom-act${a.primary ? ' primary' : ''}${a.on ? ' on' : ''}${a.done ? ' done' : ''}${a.id === picked ? ' picked' : ''}`, ...(a.on === undefined ? {} : { 'aria-pressed': String(a.on) }) }, icon(a.glyph, 18), el('span', {}, a.label), a.key ? el('kbd', {}, a.key) : '');
            if (!a.hold) {
              b.addEventListener('click', () => {
                b.blur();
                if (!this.held && performance.now() - this.freed > 350) this.act(a.id, true);
              });
              return b;
            }
            b.addEventListener('pointerdown', (e) => {
              e.preventDefault();
              this.held = true;
              this.act(a.id, true);
              // Sur la fenêtre : la réparation finie, ce bouton n'est plus là quand le doigt se lève.
              const free = (up: PointerEvent) => {
                if (up.pointerId !== e.pointerId) return;
                for (const ev of ['pointerup', 'pointercancel'] as const) window.removeEventListener(ev, free);
                this.held = false;
                this.freed = performance.now();
                this.act(a.id, false);
              };
              for (const ev of ['pointerup', 'pointercancel'] as const) window.addEventListener(ev, free);
            });
            b.addEventListener('contextmenu', (e) => e.preventDefault());
            return b;
          }),
        ),
      ]),
    );
  }
}
