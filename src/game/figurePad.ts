/**
 * Au doigt : les neuf boutons des figures, affichés quand le skieur est en l'air. On appuie et on
 * tient ; le doigt peut glisser d'un bouton à l'autre. Un petit appui suffit aussi : la figure est
 * alors tenue un instant.
 */
import { el } from '../ui/dom';
import type { Grab } from './physics';
import { grabName } from './progress';

/** Un appui bref tient la figure au moins ce temps (s). */
const HOLD = 0.7;
/** Place de chaque figure de la liste dans la grille : haut, milieu, bas. */
const CELLS = [5, 4, 7, 1, 0, 2, 8, 3, 6];

export class FigurePad {
  readonly root = el('div', { class: 'game-wheel', role: 'group', 'aria-label': 'Figures', hidden: '' });
  private list: Grab[] = [];
  private finger?: number;
  private grab?: Grab;
  private left = 0;

  constructor() {
    const pick = (e: PointerEvent) => {
      const at = (document.elementFromPoint(e.clientX, e.clientY) ?? (e.target as Element | null))?.closest?.<HTMLElement>('.game-fig');
      const g = at && this.root.contains(at) ? this.list[Number(at.dataset.fig)] : undefined;
      if (g) [this.grab, this.left] = [g, HOLD];
    };
    this.root.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.finger = e.pointerId;
      this.root.setPointerCapture?.(e.pointerId);
      pick(e);
    });
    this.root.addEventListener('pointermove', (e) => e.pointerId === this.finger && pick(e));
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      this.root.addEventListener(ev, (e) => {
        if (e.pointerId === this.finger) this.finger = undefined;
      });
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** La figure demandée en ce moment. */
  read(dt: number): Grab | undefined {
    if (this.finger === undefined && this.grab && (this.left -= dt) <= 0) this.grab = undefined;
    return this.grab;
  }

  /** Affiche ou cache les boutons ; `held` : la figure tenue, en clair. */
  show(on: boolean, list: Grab[], board: boolean, held?: Grab): void {
    if (this.root.hidden === on) this.root.hidden = !on;
    if (!on) {
      this.grab = this.finger = undefined;
      return;
    }
    if (this.list !== list) {
      this.list = list;
      this.root.replaceChildren(
        ...CELLS.map((i) => {
          const name = grabName(list[i], board).replace(/ grab$/, '');
          return el('button', { type: 'button', class: 'game-fig', 'data-fig': String(i) }, name.charAt(0).toUpperCase() + name.slice(1));
        }),
      );
    }
    CELLS.forEach((i, n) => this.root.children[n].classList.toggle('on', list[i] === held));
  }
}
