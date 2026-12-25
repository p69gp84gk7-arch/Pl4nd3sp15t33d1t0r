/** Les chiffres d'une sortie, mis en page : tuiles, couleurs de piste, pistes et remontées. */
import { LIFT_GROUPS, LIFT_TYPES, liftGroupOf, PISTE_DIFFICULTIES } from '../osm/categories';
import { el } from '../ui/dom';
import { glyphNode, icon, type IconName } from '../ui/glyphs';
import type { TrackSummary } from './recorder';
import { formatDistance, formatDuration, type TrackStats } from './track';

const nf = (n: number, d = 0) => n.toLocaleString('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: d });

/** Couleurs de piste comptées, dans l'ordre (l'espace débutant compte comme une verte). */
const KINDS = ['verte', 'bleue', 'rouge', 'noire'] as const;

export const summaryOf = (st: TrackStats): TrackSummary => ({
  distanceSki: Math.round(st.distanceSki),
  downSki: Math.round(st.downSki),
  runs: st.runs,
  pistes: st.pistes.length,
  maxSpeed: Math.round(st.maxSpeed),
  duration: st.duration,
});

export function tile(glyph: IconName, label: string, value: string, cls = ''): HTMLElement {
  return el('div', { class: `trk-tile ${cls}` }, el('span', { class: 'trk-tile-label' }, icon(glyph, 15), ` ${label}`), el('strong', {}, value));
}

/** Les morceaux des statistiques d'une sortie : tuiles, couleurs de piste, listes des pistes et remontées. */
function parts(st: TrackStats, live: boolean) {
  const byKind = { ...st.byKind };
  byKind.verte = (byKind.verte ?? 0) + (byKind.debutant ?? 0);
  const tiles = el(
    'div',
    { class: 'trk-tiles' },
    live ? tile('gauge', 'Vitesse', `${nf(st.speed)} km/h`, 'big') : '',
    tile('gauge', 'Vitesse max', `${nf(st.maxSpeed)} km/h`, live ? '' : 'big'),
    tile('trending-down', 'Dénivelé skié', `${nf(st.downSki)} m`, 'big'),
    tile('trending-up', 'Dénivelé monté', `${nf(st.up)} m`),
    tile('route', 'Distance à ski', formatDistance(st.distanceSki)),
    tile('mountain-snow', 'Descentes', nf(st.runs)),
    tile('cable-car', 'Remontées', nf(st.liftRides)),
    tile('map', 'Domaine skié', `${nf(st.coverage, 1)} %`),
    tile('timer', 'Durée', formatDuration(st.duration)),
    tile('timer', 'En mouvement', formatDuration(st.moving)),
    tile('gauge', 'Moyenne à ski', `${nf(st.avgSkiSpeed)} km/h`),
    tile('mountain', live ? 'Altitude' : 'Altitude max', st.altNow !== undefined || st.altMax !== undefined ? `${nf((live ? st.altNow : st.altMax) ?? 0)} m` : '—'),
  );
  const kinds = el(
    'div',
    { class: 'trk-kinds', title: 'Nombre de pistes différentes skiées, par couleur' },
    el('span', { class: 'trk-kinds-total' }, `${st.pistes.length} piste${st.pistes.length > 1 ? 's' : ''}`),
    ...KINDS.map((k) =>
      el('span', { class: 'trk-kind' }, el('i', { style: `background:${PISTE_DIFFICULTIES[k].color}` }), `${byKind[k] ?? 0} ${PISTE_DIFFICULTIES[k].label.toLowerCase()}${(byKind[k] ?? 0) > 1 ? 's' : ''}`),
    ),
  );
  const pistes = st.pistes.length
    ? el(
        'details',
        { class: 'trk-list', ...(live ? {} : { open: '' }) },
        el('summary', {}, 'Pistes skiées'),
        ...st.pistes.map((p) =>
          el(
            'div',
            { class: 'trk-row' },
            el('i', { class: 'trk-dot', style: `background:${PISTE_DIFFICULTIES[p.kind as keyof typeof PISTE_DIFFICULTIES]?.color ?? '#888'}` }),
            el('span', {}, p.name),
            el('small', {}, `${p.runs} descente${p.runs > 1 ? 's' : ''}`),
          ),
        ),
      )
    : '';
  const lifts = st.lifts.length
    ? el(
        'details',
        { class: 'trk-list', ...(live ? {} : { open: '' }) },
        el('summary', {}, 'Remontées prises'),
        ...st.lifts.map((l) =>
          el(
            'div',
            { class: 'trk-row' },
            glyphNode(LIFT_GROUPS[liftGroupOf(l.kind)].icon, 16),
            el('span', {}, l.name),
            el('small', {}, `${l.rides} fois · ${(LIFT_TYPES as Record<string, { label: string }>)[l.kind]?.label ?? ''}`),
          ),
        ),
      )
    : '';
  return { tiles, kinds, pistes, lifts };
}

/** Tout d'un coup (en direct). */
export function statsView(st: TrackStats): HTMLElement {
  const p = parts(st, true);
  return el('div', { class: 'trk-stats' }, p.tiles, p.kinds, p.pistes, p.lifts);
}

/** Pour une sortie passée : les chiffres d'un côté, les pistes et remontées de l'autre. */
export function dayViews(st: TrackStats): { summary: HTMLElement; places: HTMLElement } {
  const p = parts(st, false);
  return {
    summary: el('div', { class: 'trk-stats' }, p.tiles, p.kinds),
    places: el('div', { class: 'trk-stats' }, p.kinds.cloneNode(true), p.pistes || el('p', { class: 'status' }, 'Aucune piste du plan reconnue sur cette sortie.'), p.lifts),
  };
}
