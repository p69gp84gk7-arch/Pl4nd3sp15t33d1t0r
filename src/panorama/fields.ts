/** Les petits champs de réglage de la Perspective : chacun lit et écrit une valeur, et se remet à jour tout seul. */
import { el } from '../ui/dom';
import { icon } from '../ui/glyphs';

export interface SliderOptions {
  min: number;
  max: number;
  step: number;
  /** Valeur d'origine : double-clic sur le nom du réglage pour y revenir. */
  def?: number;
  /** Comment écrire la valeur. */
  show?: (v: number) => string;
  /** Le curseur suit une autre échelle que la valeur (zoom). */
  to?: (v: number) => number;
  from?: (x: number) => number;
}

export const percent = (v: number) => `${Math.round(v * 100)} %`;
export const degrees = (v: number) => `${Math.round(v)}°`;
export const decimal = (v: number, d = 1) => v.toLocaleString('fr-FR', { maximumFractionDigits: d });

export class Fields {
  private syncs: (() => void)[] = [];

  /** Remet chaque champ à la valeur du réglage. */
  sync(): void {
    for (const f of this.syncs) f();
  }

  /** Fait quelque chose à chaque mise à jour (cacher un groupe, griser un bouton…). */
  on(f: () => void): void {
    this.syncs.push(f);
    f();
  }

  slider(label: string, get: () => number, set: (v: number) => void, o: SliderOptions): HTMLElement {
    const to = o.to ?? ((v: number) => v);
    const from = o.from ?? ((v: number) => v);
    const input = el('input', { type: 'range', min: String(o.min), max: String(o.max), step: String(o.step), 'aria-label': label });
    const out = el('output');
    const name = el('span', o.def === undefined ? {} : { title: 'Double-clic : valeur d’origine' }, label, out);
    input.addEventListener('input', () => set(from(Number(input.value))));
    if (o.def !== undefined) {
      const def = o.def;
      name.addEventListener('dblclick', (e) => {
        e.preventDefault();
        set(def);
      });
    }
    this.on(() => {
      input.value = String(to(get()));
      out.textContent = (o.show ?? percent)(get());
    });
    return el('label', { class: 'flat-row pf-slide' }, name, input);
  }

  check(label: string, get: () => boolean, set: (v: boolean) => void): HTMLElement {
    const input = el('input', { type: 'checkbox' });
    input.addEventListener('change', () => set(input.checked));
    this.on(() => (input.checked = get()));
    return el('label', { class: 'flat-check' }, input, el('span', {}, label));
  }

  pick(label: string, options: () => [value: string, label: string][], get: () => string, set: (v: string) => void): HTMLElement {
    const input = el('select', { 'aria-label': label });
    input.addEventListener('change', () => set(input.value));
    let shown = '';
    this.on(() => {
      const list = options();
      const key = JSON.stringify(list);
      if (key !== shown) {
        shown = key;
        input.replaceChildren(...list.map(([v, l]) => new Option(l, v)));
      }
      input.value = get();
    });
    return el('label', { class: 'flat-row' }, el('span', {}, label), input);
  }

  /** Couleur ; avec `auto`, un bouton rend la couleur d'origine (valeur vide). */
  color(label: string, get: () => string, set: (v: string) => void, auto?: { label: string; shown: () => string }): HTMLElement {
    const input = el('input', { type: 'color', 'aria-label': label });
    input.addEventListener('input', () => set(input.value));
    const row = el('label', { class: 'pano-color' }, input, el('span', {}, label));
    if (!auto) {
      this.on(() => (input.value = get()));
      return row;
    }
    const back = el('button', { type: 'button', class: 'pf-mini', title: auto.label, 'aria-label': `${label} : ${auto.label}` }, icon('rotate-ccw', 14));
    back.addEventListener('click', (e) => {
      e.preventDefault();
      set('');
    });
    this.on(() => {
      input.value = get() || auto.shown();
      back.hidden = !get();
    });
    row.append(back);
    return row;
  }

  text(label: string, get: () => string, set: (v: string) => void, o: { placeholder?: () => string; lines?: number } = {}): HTMLElement {
    const input = o.lines ? el('textarea', { rows: String(o.lines), 'aria-label': label }) : el('input', { type: 'text', 'aria-label': label });
    input.addEventListener('input', () => set(input.value));
    this.on(() => {
      if (document.activeElement !== input) input.value = get();
      if (o.placeholder) input.placeholder = o.placeholder();
    });
    return el('label', { class: 'flat-row' }, el('span', {}, label), input);
  }

  /** Une rangée de boutons dont un seul est enfoncé. */
  chips<T extends string>(label: string, options: [T, string][], get: () => T, set: (v: T) => void): HTMLElement {
    const row = el('div', { class: 'pf-chips', role: 'group', 'aria-label': label });
    const buttons = options.map(([v, l]) => {
      const b = el('button', { type: 'button' }, l);
      b.addEventListener('click', () => set(v));
      row.append(b);
      return [v, b] as const;
    });
    this.on(() => {
      for (const [v, b] of buttons) {
        const on = get() === v;
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      }
    });
    return row;
  }
}

/** Groupe repliable. */
export function group(title: string, open: boolean, ...children: (HTMLElement | string)[]): HTMLDetailsElement {
  const d = el('details', { class: 'pano-group' }, el('summary', {}, title), ...children);
  d.open = open;
  return d;
}

export function act(label: string, title: string, glyph: Parameters<typeof icon>[0], onClick: () => void, cls = ''): HTMLButtonElement {
  const b = el('button', { type: 'button', title, ...(cls ? { class: cls } : {}) }, icon(glyph), label);
  if (!label) b.setAttribute('aria-label', title);
  b.addEventListener('click', onClick);
  return b;
}
