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

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** La vitesse (km/h, négative en arrière) pour une place du curseur, de 0 en bas à 1 en haut. */
export function speedAt(u: number): number {
  const d = clamp(u, 0, 1) - ZERO;
  if (Math.abs(d) < NOTCH) return 0;
  const [room, most] = d > 0 ? [1 - ZERO, FORWARD] : [ZERO, BACKWARD];
  return Math.sign(d) * Math.round(1 + ((Math.abs(d) - NOTCH) / (room - NOTCH)) * (most - 1));
}

/** La place du curseur pour une vitesse : l'inverse de `speedAt`. */
export function placeOf(kmh: number): number {
  if (!kmh) return ZERO;
  const [room, most] = kmh > 0 ? [1 - ZERO, FORWARD] : [ZERO, BACKWARD];
  return ZERO + Math.sign(kmh) * (NOTCH + ((Math.min(Math.abs(kmh), most) - 1) / (most - 1)) * (room - NOTCH));
}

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
  readonly root = el('div', { class: 'groom-speed' }, this.track, this.stop, el('span', { class: 'groom-speed-keys' }, el('kbd', {}, 'Maj'), keyCap('go'), keyCap('back')));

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
    this.show();
  }

  /** La vitesse demandée (km/h, négative en arrière ; 0 : à l'arrêt). */
  get kmh(): number {
    return this.value;
  }

  set(kmh: number): void {
    const v = Math.round(clamp(kmh, -BACKWARD, FORWARD));
    if (v === this.value) return;
    this.value = v;
    this.show();
  }

  /** Un peu plus vite vers l'avant (1), ou vers l'arrière (−1) : en passant par l'arrêt, il y reste. */
  nudge(way: number): void {
    const next = this.value + way * 2;
    this.set(this.value && next * this.value < 0 ? 0 : next);
  }

  private show(): void {
    const v = this.value;
    const u = placeOf(v);
    for (const [k, n] of [['at', u], ['zero', ZERO], ['from', Math.min(u, ZERO)], ['long', Math.abs(u - ZERO)]] as const) this.track.style.setProperty(`--${k}`, n.toFixed(3));
    this.thumb.replaceChildren(v ? String(Math.abs(v)) : '0', el('small', {}, 'km/h'));
    this.root.classList.toggle('set', !!v);
    this.root.classList.toggle('back', v < 0);
    this.track.setAttribute('aria-valuenow', String(v));
    this.track.setAttribute('aria-valuetext', v ? `${Math.abs(v)} km/h en ${v > 0 ? 'avant' : 'arrière'}` : 'à l’arrêt');
  }
}
