import { icon, type IconName } from './glyphs';

/** Petit raccourci pour créer un élément HTML avec ses attributs et son contenu. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else e.setAttribute(k, v);
  }
  e.append(...children);
  return e;
}

/**
 * Bouton avec un texte, une bulle d'aide et, en option, un pictogramme devant.
 * Sans texte, le bouton ne montre que le pictogramme (l'aide sert d'étiquette).
 */
export function button(text: string, title: string, onClick: () => void, cls = '', glyph?: IconName): HTMLButtonElement {
  const b = el('button', { type: 'button', title, ...(cls ? { class: cls } : {}) });
  if (glyph) b.append(icon(glyph));
  if (text) b.append(glyph ? el('span', {}, text) : text);
  else b.setAttribute('aria-label', title);
  if (glyph && !text) b.classList.add('icon-only');
  b.addEventListener('click', onClick);
  return b;
}
