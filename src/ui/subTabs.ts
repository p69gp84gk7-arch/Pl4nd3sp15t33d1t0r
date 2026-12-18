/**
 * Sous-onglets du panneau de gauche : une rangée de petits boutons (pictogramme
 * et nom court) et une seule rubrique affichée à la fois, pour une vue plus claire.
 */
import { el } from './dom';
import { icon, type IconName } from './glyphs';

export interface Pane {
  id: string;
  label: string;
  /** Bulle d'aide du bouton. */
  title: string;
  icon: IconName;
}

export class SubTabs {
  readonly root: HTMLElement;
  private nav = el('nav', { class: 'subtabs', role: 'tablist' });
  private body = el('div', { class: 'subpanes' });
  private panes = new Map<string, { button: HTMLButtonElement; pane: HTMLElement }>();
  private listeners = new Set<(id: string) => void>();
  current = '';

  constructor(
    label: string,
    private storeKey: string,
  ) {
    this.nav.setAttribute('aria-label', label);
    this.root = el('div', { class: 'subtabs-wrap' }, this.nav, this.body);
  }

  /** Ajoute une rubrique ; la première ajoutée (ou celle retenue) s'affiche. */
  add(p: Pane, ...content: Node[]): HTMLElement {
    const button = el('button', { type: 'button', role: 'tab', title: p.title, 'data-pane': p.id });
    button.append(icon(p.icon, 18), el('span', {}, p.label));
    button.addEventListener('click', () => this.show(p.id));
    this.nav.append(button);
    const pane = el('div', { class: 'subpane', role: 'tabpanel', 'data-pane': p.id }, ...content);
    this.body.append(pane);
    this.panes.set(p.id, { button, pane });
    const saved = localStorage.getItem(this.storeKey);
    if (!this.current || saved === p.id) this.show(p.id, false);
    return pane;
  }

  /** Ajoute du contenu à une rubrique existante. */
  append(id: string, ...content: Node[]): void {
    this.panes.get(id)?.pane.append(...content);
  }

  onChange(fn: (id: string) => void): void {
    this.listeners.add(fn);
  }

  show(id: string, remember = true): void {
    if (!this.panes.has(id)) return;
    this.current = id;
    for (const [pid, { button, pane }] of this.panes) {
      const on = pid === id;
      button.classList.toggle('on', on);
      button.setAttribute('aria-selected', String(on));
      pane.hidden = !on;
    }
    if (remember) localStorage.setItem(this.storeKey, id);
    this.body.scrollTop = 0;
    for (const fn of this.listeners) fn(id);
  }
}
