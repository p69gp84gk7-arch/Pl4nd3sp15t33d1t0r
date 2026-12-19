/**
 * Rubrique « Bulles » du panneau de l'éditeur (bulles d'ouverture des pistes).
 *
 * C'est ici que l'on prépare le suivi : on choisit les pistes suivies (on peut en
 * ajouter ou en retirer), on place leurs bulles en les faisant glisser le long de la
 * piste, on règle leur taille et on renomme les pistes ou certains de leurs tronçons.
 * L'onglet « Ouverture des pistes » ne sert ensuite qu'à ouvrir et fermer.
 */
import type { PlanMap } from '../map/planMap';
import { button, el } from '../ui/dom';
import type { BubbleLayer } from './bubbles';
import type { OpsModel } from './opsModel';
import {
  BUBBLE_MAX,
  BUBBLE_MIN,
  bubbleVisible,
  isTracked,
  type ListOrder,
  listSections,
  type OpsTarget,
  targetKey,
} from './status';
import { loadOrder, orderSelect, sectionTitle, targetMark } from './targetUi';

export interface BubbleSectionDeps {
  planMap: PlanMap;
  bubbles: BubbleLayer;
  /** Nom actuel d'un tronçon du plan. */
  nameOf(id: string): string | undefined;
  /** Donne un nouveau nom à des tronçons (une seule étape « annuler »). */
  rename(ids: string[], name: string): void;
  /** Sélectionne un tronçon dans l'éditeur (sa fiche s'ouvre) et centre la carte dessus. */
  select(id: string): void;
  /** Affiche la rubrique (après un toucher sur une bulle). */
  reveal(): void;
  /** Ajoute une pastille de plus sur la piste. */
  addExtra(t: OpsTarget): void;
  /** Supprime la piste du plan (tous ses tronçons, après confirmation). */
  deleteTarget(t: OpsTarget): void;
}

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

export class BubbleSection {
  readonly root: HTMLElement;
  private active = false;
  private list = el('div', { class: 'bub-list' });
  private search = el('input', { type: 'search', placeholder: 'Chercher une piste…', class: 'ops-search' });
  private size = el('input', { type: 'range', min: String(BUBBLE_MIN), max: String(BUBBLE_MAX), step: '0.1' });
  private sizeOut = el('output');
  private liftSize = el('input', { type: 'range', min: String(BUBBLE_MIN), max: String(BUBBLE_MAX), step: '0.1' });
  private liftSizeOut = el('output');
  private labels = el('input', { type: 'checkbox' });
  private show = el('input', { type: 'checkbox' });
  private openKey: string | undefined;
  private order: ListOrder = loadOrder();

  constructor(
    private model: OpsModel,
    private deps: BubbleSectionDeps,
  ) {
    this.size.addEventListener('input', () => model.setDisplay({ size: Number(this.size.value) }));
    this.liftSize.addEventListener('input', () => model.setDisplay({ liftSize: Number(this.liftSize.value) }));
    this.labels.addEventListener('change', () => model.setDisplay({ labels: this.labels.checked }));
    this.show.addEventListener('change', () => model.setDisplay({ show: this.show.checked }));
    this.search.addEventListener('input', () => this.renderList());

    const all = (on: boolean) => {
      for (const t of this.visibleTargets())
        if (isTracked(model.state, t) && bubbleVisible(model.state, t) !== on) model.setBubble(t.key, { bubble: on });
    };
    this.root = el(
      'section',
      { class: 'bub-section' },
      el('h2', {}, 'Bulles d’ouverture des pistes'),
      el(
        'p',
        { class: 'hint' },
        'Tant que cette rubrique est affichée, les bulles des pistes suivies sont sur la carte : faites-les glisser le long de la piste pour les placer. Ouvrir et fermer les pistes se fait dans l’onglet « Ouverture des pistes ».',
      ),
      el('label', { class: 'slider', title: 'Taille des bulles rondes des pistes' }, 'Pistes (ronds) ', this.size, this.sizeOut),
      el('label', { class: 'slider', title: 'Taille des bulles carrées des remontées mécaniques' }, 'Remontées (carrés) ', this.liftSize, this.liftSizeOut),
      el('label', { class: 'ops-check' }, this.labels, ' Nom des pistes à côté des bulles'),
      el('label', { class: 'ops-check' }, this.show, ' Bulles visibles (onglet Ouverture et écrans)'),
      el(
        'div',
        { class: 'ops-search-row' },
        this.search,
        el(
          'label',
          { class: 'ops-order-label' },
          'Ranger ',
          orderSelect((o) => {
            this.order = o;
            this.renderList();
          }),
        ),
      ),
      el(
        'div',
        { class: 'buttons' },
        button('Toutes les bulles', 'Mettre une bulle sur chaque piste suivie de la liste', () => all(true)),
        button('Aucune bulle', 'Enlever les bulles de toutes les pistes suivies de la liste', () => all(false)),
      ),
      el(
        'p',
        { class: 'hint' },
        'Case cochée = la piste a une bulle. Changez un nom pour renommer la piste ; donner le nom d’une autre piste y rattache le tronçon. Les pistes non suivies sont en bas de la liste : « Suivre » les ajoute.',
      ),
      this.list,
    );
    model.onChange(() => {
      if (this.active) this.render();
    });
  }

  /** La rubrique est affichée (ses bulles sont alors sur la carte). */
  setActive(on: boolean): void {
    this.active = on;
    if (on) this.render();
  }

  /** Montre une piste dans la liste (après un toucher sur sa bulle). */
  focus(key: string): void {
    this.search.value = '';
    this.openKey = key;
    this.deps.reveal();
    this.render();
    this.list.querySelector(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  private visibleTargets(): OpsTarget[] {
    const q = plain(this.search.value.trim());
    return q ? this.model.targets.filter((t) => plain(`${t.name} ${t.kindLabel} ${t.sector ?? ''}`).includes(q)) : this.model.targets;
  }

  private render(): void {
    const s = this.model.state;
    this.size.value = String(s.size);
    this.sizeOut.textContent = `${Math.round(s.size * 100)} %`;
    this.liftSize.value = String(s.liftSize);
    this.liftSizeOut.textContent = `${Math.round(s.liftSize * 100)} %`;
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
      this.list.append(el('p', { class: 'status' }, 'Aucune piste, luge ou espace ludique du domaine sur le plan.'));
      return;
    }
    const s = this.model.state;
    for (const sec of listSections(
      targets.filter((t) => isTracked(s, t)),
      this.order,
    )) {
      this.list.append(sectionTitle(sec, s));
      for (const t of sec.targets) this.list.append(this.row(t));
    }
    const others = targets.filter((t) => !isTracked(s, t));
    if (others.length) {
      const d = el('details', { class: 'ops-unnamed' }, el('summary', {}, `Autres pistes et tronçons, non suivis (${others.length})`));
      if (others.some((t) => t.key === this.openKey) || this.search.value.trim()) d.open = true;
      for (const t of others) d.append(this.otherRow(t));
      this.list.append(d);
    }
  }

  /** Une piste non suivie : un bouton pour l'ajouter au suivi. */
  private otherRow(t: OpsTarget): HTMLElement {
    const dot = targetMark(t);
    const add = button('Suivre', 'Ajouter cette piste au suivi de l’ouverture (sa bulle apparaît)', () => {
      this.openKey = t.key;
      this.model.setIncluded(t.key, true);
    }, 'mini add', 'plus');
    const look = button('', 'Montrer sur la carte (sa fiche s’ouvre)', () => this.deps.select(t.featureIds[0]), 'mini', 'map-pin');
    const del = button('', 'Supprimer du plan (tous ses tronçons)', () => this.deps.deleteTarget(t), 'mini danger', 'trash');
    return el(
      'div',
      { class: 'bub-row', 'data-key': t.key },
      el('div', { class: 'bub-line' }, dot, el('span', { class: 'bub-other' }, t.name, el('small', {}, ` · ${t.kindLabel}`)), look, add, del),
    );
  }

  private row(t: OpsTarget): HTMLElement {
    const check = el('input', { type: 'checkbox', title: 'Bulle sur la carte' });
    check.checked = bubbleVisible(this.model.state, t);
    check.addEventListener('change', () => this.model.setBubble(t.key, { bubble: check.checked }));
    const dot = targetMark(t);
    const name = el('input', { type: 'text', class: 'bub-name', value: t.named ? t.name : '', placeholder: t.name, title: 'Nom de la piste' });
    name.addEventListener('change', () => this.renameTarget(t, name.value));
    name.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') name.blur();
    });
    const look = button(
      '',
      'Voir la bulle sur la carte',
      () => {
        const at = this.deps.bubbles.positionOf(t.key) ?? t.anchor;
        const map = this.deps.planMap.map;
        map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 15), duration: 1000, freezeElevation: true });
      },
      'mini',
      'map-pin',
    );
    const reset = button('', 'Remettre la bulle au milieu de la piste', () => this.model.setBubble(t.key, { at: null }), 'mini', 'rotate-ccw');
    const drop = button('', 'Ne plus suivre (quitte la liste de l’onglet Ouverture, reste sur le plan)', () => {
      if (confirm(`Ne plus suivre « ${t.name} » ? Elle ne sera plus dans la liste de l’onglet Ouverture des pistes (elle reste sur le plan).`))
        this.model.setIncluded(t.key, false);
    }, 'mini', 'eye-off');
    const n = this.model.bubbleCount(t.key);
    const more = button('', 'Ajouter une pastille sur ce même tracé', () => this.deps.addExtra(t), 'mini', 'plus');
    const less = button('', 'Enlever la dernière pastille ajoutée', () => this.model.removeExtra(t.key), 'mini', 'x');
    less.disabled = n < 2;
    const del = button('', 'Supprimer du plan (tous ses tronçons)', () => this.deps.deleteTarget(t), 'mini danger', 'trash');
    const row = el(
      'div',
      { class: this.openKey === t.key ? 'bub-row focus' : 'bub-row', 'data-key': t.key },
      el('div', { class: 'bub-line' }, check, dot, name, look, reset, drop),
      el(
        'div',
        { class: 'bub-line bub-tools' },
        el('small', { class: 'bub-count' }, `${n} pastille${n > 1 ? 's' : ''}${t.sector ? ` · ${t.sector}` : ''}`),
        more,
        less,
        del,
      ),
    );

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
            button('', 'Montrer ce tronçon (sa fiche s’ouvre)', () => this.deps.select(id), 'mini', 'map-pin'),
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
