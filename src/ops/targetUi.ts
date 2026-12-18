/**
 * Petits morceaux d'interface communs aux listes de pistes (onglet Ouverture,
 * rubrique « Bulles », écrans) : la marque d'une piste (pastille de couleur ou
 * pictogramme de remontée), le choix du rangement et le titre d'un paquet.
 */
import { LIFT_GROUPS } from '../osm/categories';
import { el } from '../ui/dom';
import { glyphNode } from '../ui/glyphs';
import { countStatuses, type ListOrder, type ListSection, type OpsState, type OpsTarget, openPercent } from './status';

/** Pastille de couleur (piste) ou pictogramme (télésiège, téléski, télécabine…). */
export function targetMark(t: OpsTarget, size = 16): HTMLElement {
  if (t.family === 'remontee') {
    const g = LIFT_GROUPS[t.liftGroup ?? 'autre'];
    const s = el('span', { class: 'ops-lift', title: t.kindLabel });
    s.append(glyphNode(g.icon, size));
    return s;
  }
  const dot = el('span', { class: 'ops-dot', title: t.kindLabel });
  dot.style.background = t.color;
  return dot;
}

/** Précisions affichées sous le nom d'une remontée (type, places). */
export function liftDetails(t: OpsTarget): string {
  if (t.family !== 'remontee') return t.kindLabel;
  return t.seats ? `${t.kindLabel} · ${t.seats} place${t.seats > 1 ? 's' : ''}` : t.kindLabel;
}

const ORDER_KEY = 'plan-des-pistes:rangement';

/** Rangement des listes : par secteur, sauf si on a choisi « par type ». */
export function loadOrder(): ListOrder {
  return localStorage.getItem(ORDER_KEY) === 'type' ? 'type' : 'secteur';
}

/** Menu « Ranger par : type / secteur » (mémorisé). */
export function orderSelect(onChange: (o: ListOrder) => void): HTMLSelectElement {
  const s = el('select', { class: 'ops-order', title: 'Ranger la liste' });
  s.append(el('option', { value: 'type' }, 'par type'), el('option', { value: 'secteur' }, 'par secteur'));
  s.value = loadOrder();
  s.addEventListener('change', () => {
    localStorage.setItem(ORDER_KEY, s.value);
    onChange(s.value as ListOrder);
  });
  return s;
}

/** Titre d'un paquet de la liste, avec la part ouverte pour un secteur. */
export function sectionTitle(sec: ListSection, state: OpsState, tag: 'h3' | 'h4' = 'h3'): HTMLElement {
  const h = el(tag, { class: sec.sector ? 'ops-sector' : '' });
  if (sec.glyph) h.append(glyphNode(sec.glyph, 16), ' ');
  h.append(sec.title);
  if (sec.sector) {
    const c = countStatuses(state, sec.targets);
    h.append(
      el('small', { class: 'ops-percent' }, ` ${openPercent(state, sec.targets)} % ouvert · ${c.open + c.partial}/${sec.targets.length}`),
    );
  }
  return h;
}
