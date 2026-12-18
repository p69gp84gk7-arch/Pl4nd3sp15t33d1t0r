/**
 * Rubrique « Bulles d'ouverture des pistes » du panneau de l'éditeur.
 *
 * C'est ici (et seulement ici) que l'on prépare les bulles : on les place en les faisant
 * glisser sur la carte, on règle leur taille, on en ajoute ou on en enlève, et on renomme
 * les pistes ou certains de leurs tronçons. L'onglet « Ouverture des pistes » ne sert
 * ensuite qu'à ouvrir et fermer.
 */
import type { PlanMap } from '../map/planMap';
import { button, el } from '../ui/dom';
import type { BubbleLayer } from './bubbles';
import type { OpsModel } from './opsModel';
import { BUBBLE_MAX, BUBBLE_MIN, bubbleVisible, FAMILY_LABELS, type Family, type OpsTarget, targetKey } from './status';

export interface BubbleSectionDeps {
  planMap: PlanMap;
  bubbles: BubbleLayer;
  /** Nom actuel d'un tronçon du plan. */
  nameOf(id: string): string | undefined;
  /** Donne un nouveau nom à des tronçons (une seule étape « annuler »). */
  rename(ids: string[], name: string): void;
  /** Sélectionne un tronçon dans l'éditeur (sa fiche s'ouvre) et centre la carte dessus. */
  select(id: string): void;
  /** La rubrique s'ouvre ou se ferme : les bulles apparaissent ou disparaissent de la carte. */
  onOpenChange(open: boolean): void;
}

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

export class BubbleSection {
  readonly root: HTMLElement;
  private details: HTMLDetailsElement;
  private list = el('div', { class: 'bub-list' });
  private search = el('input', { type: 'search', placeholder: 'Chercher une piste…', class: 'ops-search' });
  private size = el('input', { type: 'range', min: String(BUBBLE_MIN), max: String(BUBBLE_MAX), step: '0.1' });
  private sizeOut = el('output');
  private labels = el('input', { type: 'checkbox' });
  private show = el('input', { type: 'checkbox' });
  private openKey: string | undefined;

  constructor(
    private model: OpsModel,
    private deps: BubbleSectionDeps,
  ) {
    this.size.addEventListener('input', () => model.setDisplay({ size: Number(this.size.value) }));
    this.labels.addEventListener('change', () => model.setDisplay({ labels: this.labels.checked }));
    this.show.addEventListener('change', () => model.setDisplay({ show: this.show.checked }));
    this.search.addEventListener('input', () => this.renderList());

    const all = (on: boolean) => {
      for (const t of this.visibleTargets()) if (bubbleVisible(model.state, t) !== on) model.setBubble(t.key, { bubble: on });
    };
    this.details = el(
      'details',
      { class: 'bub-details' },
      el('summary', {}, el('h2', {}, '🚦 Bulles d’ouverture des pistes')),
      el(
        'p',
        { class: 'hint' },
        'Tant que cette rubrique est ouverte, les bulles sont sur la carte : faites-les glisser pour les placer. Ouvrir et fermer les pistes se fait dans l’onglet « Ouverture des pistes ».',
      ),
      el('label', { class: 'slider' }, 'Taille ', this.size, this.sizeOut),
      el('label', { class: 'ops-check' }, this.labels, ' Nom des pistes à côté des bulles'),
      el('label', { class: 'ops-check' }, this.show, ' Bulles visibles (onglet Ouverture et écrans)'),
      this.search,
      el(
        'div',
        { class: 'buttons' },
        button('Toutes les bulles', 'Mettre une bulle sur chaque piste de la liste', () => all(true)),
        button('Aucune bulle', 'Enlever les bulles de toutes les pistes de la liste', () => all(false)),
      ),
      el(
        'p',
        { class: 'hint' },
        'Case cochée = la piste a une bulle. Changez un nom pour renommer la piste ; donner le nom d’une autre piste y rattache le tronçon.',
      ),
      this.list,
    );
    this.details.addEventListener('toggle', () => {
      deps.onOpenChange(this.details.open);
      if (this.details.open) this.render();
    });
    this.root = el('section', { class: 'bub-section' }, this.details);
    model.onChange(() => {
      if (this.details.open) this.render();
    });
  }

  get isOpen(): boolean {
    return this.details.open;
  }

  /** Montre une piste dans la liste (après un toucher sur sa bulle). */
  focus(key: string): void {
    this.search.value = '';
    this.openKey = key;
    this.details.open = true;
    this.render();
    this.list.querySelector(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  private visibleTargets(): OpsTarget[] {
    const q = plain(this.search.value.trim());
    return q ? this.model.targets.filter((t) => plain(`${t.name} ${t.kindLabel}`).includes(q)) : this.model.targets;
  }

  private render(): void {
    const s = this.model.state;
    this.size.value = String(s.size);
    this.sizeOut.textContent = `${Math.round(s.size * 100)} %`;
    this.labels.checked = s.labels;
    this.show.checked = s.show;
    this.renderList();
  }

  private renderList(): void {
    // On ne redessine pas la liste pendant qu'on tape un nom.
    if (this.list.contains(document.activeElement) && (document.activeElement as HTMLElement).tagName === 'INPUT' && (document.activeElement as HTMLInputElement).type === 'text') return;
    const targets = this.visibleTargets();
    this.list.replaceChildren();
    if (!this.model.targets.length) {
      this.list.append(el('p', { class: 'status' }, 'Aucune piste, luge ou espace ludique sur le plan.'));
      return;
    }
    for (const fam of ['piste', 'loisir'] as Family[]) {
      const items = targets.filter((t) => t.named && t.family === fam);
      if (!items.length) continue;
      this.list.append(el('h3', {}, FAMILY_LABELS[fam]));
      for (const t of items) this.list.append(this.row(t));
    }
    const unnamed = targets.filter((t) => !t.named);
    if (unnamed.length) {
      const d = el(
        'details',
        { class: 'ops-unnamed' },
        el('summary', {}, `Tronçons sans nom (${unnamed.length}) — donnez-leur un nom pour les suivre`),
      );
      if (unnamed.some((t) => t.key === this.openKey)) d.open = true;
      for (const t of unnamed) d.append(this.row(t));
      this.list.append(d);
    }
  }

  private row(t: OpsTarget): HTMLElement {
    const check = el('input', { type: 'checkbox', title: 'Bulle sur la carte' });
    check.checked = bubbleVisible(this.model.state, t);
    check.addEventListener('change', () => this.model.setBubble(t.key, { bubble: check.checked }));
    const dot = el('span', { class: 'ops-dot' });
    dot.style.background = t.color;
    const name = el('input', { type: 'text', class: 'bub-name', value: t.named ? t.name : '', placeholder: t.name, title: 'Nom de la piste' });
    name.addEventListener('change', () => this.renameTarget(t, name.value));
    name.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') name.blur();
    });
    const look = button('📍', 'Voir la bulle sur la carte', () => {
      const at = this.deps.bubbles.positionOf(t.key) ?? t.anchor;
      const map = this.deps.planMap.map;
      map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 15), duration: 1000, freezeElevation: true });
    }, 'mini');
    const reset = button('↺', 'Remettre la bulle au milieu de la piste', () => this.model.setBubble(t.key, { at: null }), 'mini');
    const row = el('div', { class: this.openKey === t.key ? 'bub-row focus' : 'bub-row', 'data-key': t.key }, el('div', { class: 'bub-line' }, check, dot, name, look, reset));

    // Une piste en plusieurs tronçons : chacun peut être renommé à part.
    if (t.featureIds.length > 1) {
      const seg = el('details', { class: 'bub-segments' }, el('summary', {}, `${t.featureIds.length} tronçons`));
      t.featureIds.forEach((id, i) => {
        const input = el('input', { type: 'text', class: 'bub-name', value: this.deps.nameOf(id) ?? '', title: `Nom du tronçon ${i + 1}` });
        input.addEventListener('change', () => this.deps.rename([id], input.value.trim()));
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') input.blur();
        });
        seg.append(
          el(
            'div',
            { class: 'bub-line' },
            el('small', {}, `${i + 1}.`),
            input,
            button('📍', 'Montrer ce tronçon (sa fiche s’ouvre)', () => this.deps.select(id), 'mini'),
          ),
        );
      });
      row.append(seg);
    }
    return row;
  }

  /** Renomme tous les tronçons d'une piste ; son statut et sa bulle suivent le nouveau nom. */
  private renameTarget(t: OpsTarget, raw: string): void {
    const name = raw.trim();
    if (name === (t.named ? t.name : '')) return;
    const newKey = targetKey({ id: t.featureIds[0], layer: t.layer, kind: t.kind, ...(name ? { name } : {}) });
    this.deps.rename(t.featureIds, name);
    if (newKey) this.model.renameKey(t.key, newKey);
    this.openKey = newKey;
  }
}
