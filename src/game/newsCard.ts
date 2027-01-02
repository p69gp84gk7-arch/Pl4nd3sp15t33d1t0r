/** La fenêtre des nouveautés : ce qui est nouveau pour ce joueur, puis ce qui l'était avant. */
import { el } from '../ui/dom';
import { icon, type IconName } from '../ui/glyphs';
import { byMode, newsCount, newsFor, type News, type NewsMode } from './news';

const MODES: Record<NewsMode, { label: string; glyph: IconName }> = {
  ski: { label: 'Ski et snowboard', glyph: 'mountain-snow' },
  damage: { label: 'Damage', glyph: 'tractor' },
  nivoculteur: { label: 'Nivoculteur', glyph: 'snowflake' },
  pisteur: { label: 'Pisteur secouriste', glyph: 'siren' },
  tous: { label: 'Dans tous les jeux', glyph: 'gamepad' },
};

interface NewsDeps {
  /** Ce que le joueur n'a pas encore lu. */
  fresh: News[];
  /** Ferme la fenêtre. */
  close(): void;
  /** Ouvre le menu de ce jeu, pour essayer. */
  open(mode: Exclude<NewsMode, 'tous'>): void;
}

/** Combien de nouveautés sont en vue quand tout a déjà été lu. */
const LATEST = 5;

export function newsCard({ fresh, close, open }: NewsDeps): HTMLElement {
  const all = newsFor();
  const top = fresh.length ? fresh : all.slice(0, LATEST);
  const before = all.filter((x) => !top.includes(x));
  const groups = (list: News[], links: boolean) =>
    byMode(list).map(({ mode, items }) => {
      const head = el('h3', {}, icon(MODES[mode].glyph, 17), el('span', {}, MODES[mode].label));
      if (links && mode !== 'tous') {
        const go = el('button', { type: 'button', 'aria-label': `Essayer : ${MODES[mode].label}` }, 'Essayer', icon('chevron-right', 15));
        go.addEventListener('click', () => open(mode));
        head.append(go);
      }
      return el('div', {}, head, el('ul', {}, ...items.map((x) => el('li', {}, el('b', {}, x.title), el('span', {}, x.text)))));
    });
  const ok = el('button', { type: 'button', class: 'primary' }, icon('check'), 'J’ai compris');
  ok.addEventListener('click', close);
  return el(
    'div',
    { class: 'game-card game-news', role: 'dialog', 'aria-label': 'Nouveautés du jeu' },
    el('h2', {}, icon('sparkles', 22), 'Nouveautés du jeu'),
    el('p', { class: 'hint' }, fresh.length ? `${newsCount(fresh.length)} depuis votre dernière partie.` : 'Les dernières nouveautés. Vous les avez déjà lues.'),
    ...groups(top, true),
    before.length ? el('details', {}, el('summary', {}, 'Avant'), ...groups(before, false)) : '',
    el('div', { class: 'game-actions' }, ok),
  );
}
