/**
 * Un onglet dont le code n'est téléchargé qu'à sa première ouverture (le jeu, la perspective…) :
 * l'application s'ouvre plus vite, surtout sur téléphone. Le temps du téléchargement, un mot
 * d'attente ; sans réseau, une explication et un bouton pour réessayer.
 */
import { button, el } from './dom';

export interface TabView {
  setActive(on: boolean): void;
  invalidate(): void;
}

export class LazyTab<T extends TabView> {
  /** L'onglet lui-même, une fois son code chargé. */
  view: T | undefined;
  private active = false;
  private loading = false;

  constructor(
    private root: HTMLElement,
    /** Télécharge le code, puis renvoie de quoi construire l'onglet. */
    private load: () => Promise<() => T>,
    private waitText: string,
  ) {}

  setActive(on: boolean): void {
    this.active = on;
    if (this.view) return this.view.setActive(on);
    this.root.hidden = !on;
    if (on) void this.open();
  }

  invalidate(): void {
    this.view?.invalidate();
  }

  private async open(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    this.root.replaceChildren(el('div', { class: 'tab-wait', role: 'status' }, el('span', { class: 'spinner' }), el('p', {}, this.waitText)));
    try {
      const create = await this.load();
      this.root.replaceChildren();
      const view = create();
      this.view = view;
      // On a pu changer d'onglet pendant le téléchargement.
      view.setActive(this.active);
    } catch (err) {
      console.error(err);
      this.root.replaceChildren(
        el(
          'div',
          { class: 'tab-wait', role: 'alert' },
          el('p', {}, 'Cette partie n’a pas pu être téléchargée : le réseau est trop faible, ou une nouvelle version vient de sortir.'),
          el('div', { class: 'buttons' }, button('Réessayer', 'Télécharger à nouveau', () => void this.open(), 'primary'), button('Recharger la page', 'Prendre la dernière version', () => location.reload())),
        ),
      );
    } finally {
      this.loading = false;
    }
  }
}
