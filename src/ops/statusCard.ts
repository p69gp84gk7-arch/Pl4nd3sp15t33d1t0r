/**
 * Petite fiche qui s'ouvre quand on touche une bulle sur la carte :
 * choix du statut (onglet « Ouverture des pistes ») ou simple information (écran de diffusion).
 */
import { button, el } from '../ui/dom';
import { statusImg } from './bubbles';
import type { OpsModel } from './opsModel';
import { STATUS_ORDER, STATUSES, statusOf } from './status';

const hhmm = (t: number) => (t ? new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '');

export class StatusCard {
  readonly root: HTMLElement;
  private key: string | undefined;
  private point = { x: 0, y: 0 };

  constructor(
    private parent: HTMLElement,
    private model: OpsModel,
    private opts: { readOnly: boolean; onShowInList?(key: string): void },
  ) {
    this.root = el('div', { class: 'ops-card', role: 'dialog' });
    this.root.hidden = true;
    parent.append(this.root);
    model.onChange(() => {
      if (this.key) this.render();
    });
  }

  open(key: string, point: { x: number; y: number }): void {
    this.key = key;
    this.point = point;
    this.render();
  }

  close(): void {
    this.key = undefined;
    this.root.hidden = true;
  }

  private render(): void {
    const key = this.key;
    const t = key ? this.model.target(key) : undefined;
    if (!key || !t) return this.close();
    const st = this.model.state.targets[key];
    const status = statusOf(this.model.state, key);
    const dot = el('span', { class: 'ops-dot' });
    dot.style.background = t.color;
    const head = el(
      'div',
      { class: 'ops-card-head' },
      dot,
      el('strong', {}, t.name),
      button('✕', 'Fermer', () => this.close(), 'mini'),
    );
    const info = el(
      'p',
      { class: 'ops-card-info' },
      statusImg(status, 20),
      ` ${STATUSES[status].label}`,
      st?.since ? ` depuis ${hhmm(st.since)}` : '',
      el('small', {}, t.kindLabel),
    );
    this.root.replaceChildren(head, info);
    if (st?.note) this.root.append(el('p', { class: 'ops-card-note' }, st.note));

    if (!this.opts.readOnly) {
      const choices = el('div', { class: 'ops-choices' });
      for (const s of STATUS_ORDER) {
        const b = button('', STATUSES[s].label, () => this.model.setStatus([key], s), s === status ? 'ops-choice on' : 'ops-choice');
        b.append(statusImg(s, 26), el('span', {}, STATUSES[s].label));
        choices.append(b);
      }
      const more = el(
        'div',
        { class: 'buttons' },
        button('☰ Dans la liste', 'Ouvrir cette piste dans la liste (remarque, bulle…)', () => {
          this.opts.onShowInList?.(key);
          this.close();
        }),
        button('Masquer la bulle', 'Retirer cette bulle de la carte (on peut la remettre depuis la liste)', () => {
          this.model.setBubble(key, { bubble: false });
          this.close();
        }),
      );
      this.root.append(choices, more);
    }
    this.root.hidden = false;
    // Placée près de la bulle, sans sortir de la carte.
    const W = this.parent.clientWidth;
    const H = this.parent.clientHeight;
    const w = this.root.offsetWidth;
    const h = this.root.offsetHeight;
    const x = Math.min(Math.max(8, this.point.x + 18), W - w - 8);
    const y = Math.min(Math.max(8, this.point.y - h / 2), H - h - 8);
    this.root.style.left = `${x}px`;
    this.root.style.top = `${y}px`;
  }
}
