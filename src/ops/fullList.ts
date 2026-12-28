/**
 * Ouverture et fermeture « en grand » : toutes les pistes et remontées suivies sur tout
 * l'écran, en colonnes (une par secteur), chacune avec ses quatre boutons de statut.
 * Pensé pour la tablette : un seul toucher change le statut.
 */
import { askText } from '../ui/ask';
import { button, el } from '../ui/dom';
import { shapeOf, statusImg } from './bubbles';
import type { OpsModel } from './opsModel';
import {
  countStatuses,
  type Family,
  listSections,
  type ListOrder,
  openPercent,
  type OpsStatus,
  type OpsTarget,
  STATUS_ORDER,
  STATUSES,
  statusLabel,
  statusOf,
} from './status';
import { liftDetails, loadOrder, orderSelect, targetMark } from './targetUi';

const plain = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

type Filter = 'tout' | Family;
const FILTERS: [Filter, string][] = [
  ['tout', 'Tout'],
  ['piste', 'Pistes'],
  ['remontee', 'Remontées'],
  ['loisir', 'Luge, snowpark…'],
];

const hhmm = (t: number) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

export class FullList {
  readonly root = el('div', { class: 'ops-full', role: 'dialog', 'aria-label': 'Ouverture des pistes en plein écran' });
  private body = el('div', { class: 'ops-full-body' });
  private counts = el('div', { class: 'ops-full-counts' });
  private search = el('input', { type: 'search', placeholder: 'Chercher…', class: 'ops-search' });
  private filterBox = el('div', { class: 'ops-full-filters' });
  private filter: Filter = 'tout';
  private order: ListOrder = loadOrder();
  private opened = false;

  constructor(private model: OpsModel) {
    this.root.hidden = true;
    const who = el('input', { type: 'text', placeholder: 'Votre nom', value: model.who, class: 'ops-full-who' });
    who.addEventListener('change', () => (model.who = who.value));
    this.search.addEventListener('input', () => this.renderBody());
    const all = (s: OpsStatus) => {
      const keys = this.shown().map((t) => t.key);
      if (!keys.length) return;
      if (!confirm(`Passer les ${keys.length} pistes et remontées affichées en « ${STATUSES[s].label} » ?`)) return;
      model.setStatus(keys, s);
    };
    const head = el(
      'div',
      { class: 'ops-full-head' },
      el('h2', {}, 'Ouverture des pistes et remontées'),
      this.counts,
      el('label', { class: 'ops-full-label' }, 'Opérateur ', who),
      this.search,
      this.filterBox,
      el(
        'label',
        { class: 'ops-full-label' },
        'Ranger ',
        orderSelect((o) => {
          this.order = o;
          this.renderBody();
        }),
      ),
      button('Tout ouvrir', 'Ouvrir tout ce qui est affiché', () => all('open'), 'mini'),
      button('Tout fermer', 'Fermer tout ce qui est affiché', () => all('closed'), 'mini'),
      button('Fermer', 'Revenir à la carte (touche Échap)', () => this.close(), 'primary', 'x'),
    );
    this.root.append(head, this.body);
    document.body.append(this.root);
    document.addEventListener('keydown', (e) => {
      if (this.opened && e.key === 'Escape') this.close();
    });
    model.onChange(() => {
      if (this.opened) this.render();
    });
  }

  open(): void {
    this.opened = true;
    this.root.hidden = false;
    this.order = loadOrder();
    this.render();
  }

  close(): void {
    this.opened = false;
    this.root.hidden = true;
  }

  private shown(): OpsTarget[] {
    const q = plain(this.search.value);
    return this.model.tracked.filter(
      (t) => (this.filter === 'tout' || t.family === this.filter) && (!q || plain(`${t.name} ${t.kindLabel} ${t.sector ?? ''}`).includes(q)),
    );
  }

  private render(): void {
    const s = this.model.state;
    const tracked = this.model.tracked;
    const c = countStatuses(s, tracked);
    const pistes = tracked.filter((t) => t.family !== 'remontee');
    const lifts = tracked.filter((t) => t.family === 'remontee');
    this.counts.replaceChildren(
      ...STATUS_ORDER.map((st) => el('span', { title: STATUSES[st].label }, statusImg(st, 20), ` ${c[st]}`)),
      pistes.length ? el('span', { class: 'ops-pct' }, `Pistes ${openPercent(s, pistes)} %`) : '',
      lifts.length ? el('span', { class: 'ops-pct' }, `Remontées ${openPercent(s, lifts)} %`) : '',
    );
    this.filterBox.replaceChildren(
      ...FILTERS.filter(([f]) => f === 'tout' || tracked.some((t) => t.family === f)).map(([f, label]) =>
        button(label, `Afficher : ${label.toLowerCase()}`, () => {
          this.filter = f;
          this.render();
        }, f === this.filter ? 'mini on' : 'mini'),
      ),
    );
    this.renderBody();
  }

  private renderBody(): void {
    const scroll = this.body.scrollTop;
    const targets = this.shown();
    this.body.replaceChildren();
    if (!targets.length) {
      this.body.append(el('p', { class: 'status' }, this.model.tracked.length ? 'Rien ne correspond à la recherche.' : 'Aucune piste suivie.'));
      return;
    }
    const state = this.model.state;
    // Une colonne par secteur (ou par type) ; dans chaque colonne, les pistes puis les remontées.
    for (const sec of listSections(targets, this.order)) {
      const col = el('section', { class: 'ops-full-col' });
      const pct = openPercent(state, sec.targets);
      const open = sec.targets.filter((t) => ['open', 'partial'].includes(statusOf(state, t.key))).length;
      col.append(el('h3', {}, el('span', {}, sec.title), el('small', {}, `${pct} % · ${open}/${sec.targets.length}`)));
      const groups = sec.sector ? listSections(sec.targets, 'type') : [{ title: '', targets: sec.targets }];
      for (const g of groups) {
        if (g.title) col.append(el('h4', {}, g.title));
        for (const t of g.targets) col.append(this.row(t));
      }
      this.body.append(col);
    }
    this.body.scrollTop = scroll;
  }

  private row(t: OpsTarget): HTMLElement {
    const st = this.model.state.targets[t.key];
    const status = statusOf(this.model.state, t.key);
    const choices = el('div', { class: 'ops-full-choices' });
    for (const s of STATUS_ORDER) {
      const label = statusLabel(s, t.family);
      const b = button('', `${t.name} : ${label}`, () => {
        if (s !== status) this.model.setStatus([t.key], s);
      }, s === status ? 'ops-full-choice on' : 'ops-full-choice');
      b.append(statusImg(s, 30, shapeOf(t)));
      b.setAttribute('aria-pressed', String(s === status));
      choices.append(b);
    }
    const name = button('', 'Ajouter ou changer la remarque', async () => {
      const v = await askText(`Remarque pour « ${t.name} »`, st?.note ?? '', { hint: 'Laissez vide pour enlever la remarque.' });
      if (v !== null) this.model.setNote(t.key, v);
    }, 'ops-full-name');
    name.append(
      targetMark(t, 16),
      el('span', {}, t.name),
      el('small', {}, [t.family === 'remontee' ? liftDetails(t) : '', st?.since ? hhmm(st.since) : ''].filter(Boolean).join(' · ')),
    );
    const row = el('div', { class: `ops-full-row ${status}` }, choices, name);
    if (st?.note) row.append(el('p', { class: 'ops-full-note' }, st.note));
    return row;
  }
}
