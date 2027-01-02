/**
 * Le curseur de vitesse de la dameuse. On le pousse vers le haut pour avancer, vers le bas pour
 * reculer ; il reste où on le laisse et la machine tient cette vitesse. Au cran du milieu, ou avec le
 * bouton Stop, elle s'arrête.
 */
import { el } from '../ui/dom';
import { icon } from '../ui/glyphs';
import { MACHINE } from './groomer';
import { keyCap } from './keyCaps';

/** Les vitesses au bout du curseur (km/h) : en avant, et en arrière. */
export const FORWARD = Math.round(MACHINE.fast * 3.6);
export const BACKWARD = Math.round(MACHINE.back * 3.6);
/** Le cran d'arrêt : sa place sur le curseur (0 en bas, 1 en haut), et sa demi-hauteur. */
const ZERO = 0.3;
const NOTCH = 0.05;
/** La place laissée à chaque bout pour la moitié du bouton (px ; la même dans le style). */
const END = 26;

/** Le plus lent qu'on puisse demander (km/h). Une touche change la vitesse d'un demi, les boutons − et + d'un dixième. */
export const SLOWEST = 0.5;
const KEY = 0.5;
const FINE = 0.1;
/** Plus de la moitié de la course sert aux petites vitesses, celles du travail. */
const CURVE = 1.7;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Au dixième de km/h jusqu'à 10, puis au demi. */
const tidy = (v: number) => (Math.abs(v) < 10 ? Math.round(v * 10) / 10 : Math.round(v * 2) / 2);

/** La vitesse (km/h, négative en arrière) pour une place du curseur, de 0 en bas à 1 en haut. */
export function speedAt(u: number): number {
  const d = clamp(u, 0, 1) - ZERO;
  if (Math.abs(d) < NOTCH) return 0;
  const [room, most] = d > 0 ? [1 - ZERO, FORWARD] : [ZERO, BACKWARD];
  return Math.sign(d) * tidy(SLOWEST + ((Math.abs(d) - NOTCH) / (room - NOTCH)) ** CURVE * (most - SLOWEST));
}

/** La place du curseur pour une vitesse : l'inverse de `speedAt`. */
export function placeOf(kmh: number): number {
  if (!kmh) return ZERO;
  const [room, most] = kmh > 0 ? [1 - ZERO, FORWARD] : [ZERO, BACKWARD];
  return ZERO + Math.sign(kmh) * (NOTCH + Math.max(0, (Math.min(Math.abs(kmh), most) - SLOWEST) / (most - SLOWEST)) ** (1 / CURVE) * (room - NOTCH));
}

/** La vitesse demandée, à la française : « 7,5 ». */
const said = (v: number) => String(Math.abs(v)).replace('.', ',');

export class Throttle {
  private value = 0;
  private thumb = el('b', {}, '0');
  private fill = el('i');
  private track = el(
    'div',
    { class: 'groom-track', role: 'slider', 'aria-label': 'Vitesse de la dameuse', 'aria-orientation': 'vertical', 'aria-valuemin': String(-BACKWARD), 'aria-valuemax': String(FORWARD) },
    el('span', { class: 'up' }, icon('chevrons-up', 20)),
    el('span', { class: 'down' }, icon('chevron-down', 20)),
    this.fill,
    this.thumb,
  );
  private stop = el('button', { type: 'button', class: 'groom-stop', title: 'Arrêter la machine' }, 'Stop') as HTMLButtonElement;
  private less = el('button', { type: 'button', title: 'Un peu moins vite', 'aria-label': 'Un peu moins vite' }, '−');
  private more = el('button', { type: 'button', title: 'Un peu plus vite', 'aria-label': 'Un peu plus vite' }, '+');
  readonly root = el('div', { class: 'groom-speed' }, this.track, el('div', { class: 'groom-fine' }, this.less, this.more), this.stop, el('span', { class: 'groom-speed-keys' }, el('kbd', {}, 'Maj'), keyCap('go'), keyCap('back')));

  constructor() {
    const move = (e: PointerEvent) => {
      const r = this.track.getBoundingClientRect();
      this.set(speedAt((r.bottom - END - e.clientY) / (r.height - 2 * END)));
    };
    let held: number | undefined;
    this.track.addEventListener('pointerdown', (e) => {
      if (held !== undefined) return;
      e.preventDefault();
      held = e.pointerId;
      this.track.setPointerCapture?.(e.pointerId);
      this.track.classList.add('held');
      move(e);
    });
    this.track.addEventListener('pointermove', (e) => e.pointerId === held && move(e));
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      this.track.addEventListener(ev, (e) => {
        if (e.pointerId !== held) return;
        held = undefined;
        this.track.classList.remove('held');
      });
    this.track.addEventListener('contextmenu', (e) => e.preventDefault());
    this.stop.addEventListener('click', () => {
      this.stop.blur();
      this.set(0);
    });
    this.repeat(this.less, -1);
    this.repeat(this.more, 1);
    // La molette, sur le curseur : un dixième par cran.
    this.root.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.deltaY) this.nudge(e.deltaY > 0 ? -1 : 1, FINE);
      },
      { passive: false },
    );
    this.show();
  }

  /** Un bouton − ou + : un dixième par appui ; tenu, il continue, de plus en plus vite. */
  private repeat(b: HTMLElement, way: number): void {
    let timer = 0;
    const end = () => {
      window.clearTimeout(timer);
      timer = 0;
    };
    b.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      e.preventDefault();
      b.setPointerCapture?.(e.pointerId);
      let n = 0;
      const go = () => {
        this.nudge(way, n > 12 ? KEY : FINE);
        timer = window.setTimeout(go, n++ ? 90 : 380);
      };
      end();
      go();
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) b.addEventListener(ev, end);
    // Au clavier (bouton choisi avec Tab), le clic vient sans appui.
    b.addEventListener('click', (e) => !e.detail && this.nudge(way, FINE));
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** La vitesse demandée (km/h, négative en arrière ; 0 : à l'arrêt). */
  get kmh(): number {
    return this.value;
  }

  set(kmh: number): void {
    const v = tidy(clamp(kmh, -BACKWARD, FORWARD));
    if (v === this.value) return;
    this.value = v;
    this.show();
  }

  /** Un peu plus vite vers l'avant (1), ou vers l'arrière (−1) : en passant par l'arrêt, il y reste. */
  nudge(way: number, by = KEY): void {
    if (!this.value) return this.set(way * SLOWEST);
    const next = this.value + way * (Math.abs(this.value) >= 10 ? Math.max(by, 0.5) : by);
    this.set(next * this.value < 0 || Math.abs(next) < SLOWEST - 0.01 ? 0 : next);
  }

  private show(): void {
    const v = this.value;
    const u = placeOf(v);
    for (const [k, n] of [['at', u], ['zero', ZERO], ['from', Math.min(u, ZERO)], ['long', Math.abs(u - ZERO)]] as const) this.track.style.setProperty(`--${k}`, n.toFixed(3));
    this.thumb.replaceChildren(said(v), el('small', {}, 'km/h'));
    this.root.classList.toggle('set', !!v);
    this.root.classList.toggle('back', v < 0);
    this.track.setAttribute('aria-valuenow', String(v));
    this.track.setAttribute('aria-valuetext', v ? `${said(v)} km/h en ${v > 0 ? 'avant' : 'arrière'}` : 'à l’arrêt');
  }
}
