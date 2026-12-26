/**
 * La recherche sur la carte (en haut à gauche) : on tape un nom de piste, un numéro de canon,
 * un service… et la carte y va. Raccourcis : « / » ou Ctrl + K.
 */
import type { EditableFeature } from '../editor/store';
import { CALQUES } from '../map/calques';
import { el } from './dom';
import { glyphNode, icon } from './glyphs';
import { type PlanHit, searchIndex, searchPlan } from './planSearch';

/** La pastille de couleur d'un résultat, comme dans la légende. */
function mark(h: PlanHit): HTMLElement {
  const calque = CALQUES.find((c) => c.id === h.layer);
  const item = calque?.items?.find((i) => i.kind === h.kind);
  const s = el('span', { class: item?.icon ? 'search-mark glyph' : 'search-mark' }, ...(item?.icon ? [glyphNode(item.icon, 13)] : []));
  s.style.background = item?.color ?? calque?.swatch ?? '#677585';
  return s;
}

export class SearchBox {
  readonly root: HTMLElement;
  private input = el('input', {
    type: 'search',
    placeholder: 'Chercher une piste, un canon…',
    'aria-label': 'Chercher sur le plan',
    role: 'combobox',
    'aria-expanded': 'false',
    'aria-controls': 'search-list',
    autocomplete: 'off',
    autocapitalize: 'none',
    spellcheck: 'false',
    enterkeyhint: 'search',
  });
  private list = el('ul', { id: 'search-list', class: 'search-list', role: 'listbox' });
  private hits: PlanHit[] = [];
  private current = 0;
  private index: ReturnType<typeof searchIndex> | undefined;

  constructor(
    parent: HTMLElement,
    private features: () => EditableFeature[],
    private go: (hit: PlanHit) => void,
  ) {
    const open = el('button', { type: 'button', class: 'search-open', title: 'Chercher sur le plan ( / )', 'aria-label': 'Chercher sur le plan' });
    open.append(icon('search', 18));
    open.addEventListener('click', () => this.focus());
    this.list.hidden = true;
    this.root = el('div', { class: 'plan-search', role: 'search' }, open, this.input, this.list);
    parent.append(this.root);
    this.input.addEventListener('input', () => this.search());
    this.input.addEventListener('focus', () => {
      this.root.classList.add('open');
      if (this.input.value) this.search();
    });
    this.input.addEventListener('blur', () => {
      // Laisse le temps au toucher sur un résultat.
      setTimeout(() => {
        if (document.activeElement === this.input) return;
        this.show([]);
        this.root.classList.remove('open');
      }, 180);
    });
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        this.point(this.current + (e.key === 'ArrowDown' ? 1 : -1));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const h = this.hits[this.current];
        if (h) this.pick(h);
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        this.input.value = '';
        this.input.blur();
      }
    });
  }

  focus(): void {
    this.root.classList.add('open');
    this.input.focus();
    this.input.select();
  }

  /** Le plan a changé : la liste sera refaite à la prochaine recherche. */
  invalidate(): void {
    this.index = undefined;
  }

  private search(): void {
    this.index ??= searchIndex(this.features());
    this.show(searchPlan(this.index, this.input.value), !!this.input.value.trim());
  }

  private show(hits: PlanHit[], asked = false): void {
    this.hits = hits;
    this.list.hidden = !hits.length && !asked;
    this.input.setAttribute('aria-expanded', String(!this.list.hidden));
    this.list.replaceChildren(
      ...hits.map((h, i) => {
        const li = el(
          'li',
          { role: 'option', id: `search-hit-${i}` },
          mark(h),
          el('span', { class: 'search-name' }, h.label),
          el('small', {}, h.detail === h.label ? '' : h.detail),
        );
        // « mousedown » : avant que le champ ne perde la main et ne ferme la liste.
        li.addEventListener('mousedown', (e) => e.preventDefault());
        li.addEventListener('click', () => this.pick(h));
        return li;
      }),
      ...(hits.length || !asked ? [] : [el('li', { class: 'search-none' }, 'Rien de ce nom sur le plan.')]),
    );
    this.point(0);
  }

  private point(i: number): void {
    const n = this.hits.length;
    this.current = n ? (i + n) % n : 0;
    this.list.querySelectorAll('[role=option]').forEach((li, k) => li.setAttribute('aria-selected', String(k === this.current)));
    if (n) this.input.setAttribute('aria-activedescendant', `search-hit-${this.current}`);
    else this.input.removeAttribute('aria-activedescendant');
  }

  private pick(h: PlanHit): void {
    this.input.value = h.label;
    this.show([]);
    this.input.blur();
    this.root.classList.remove('open');
    this.go(h);
  }
}
