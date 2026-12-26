/** Les lignes de légende de départ : seulement ce qui est vraiment peint sur la perspective. */
import type { LegendEntry } from '../flatten/compose';
import { LIFT_GROUPS, type LiftGroup, liftGroupOf, PISTE_DIFFICULTIES, POI_CATEGORIES } from '../osm/categories';
import type { PanoramaScene } from './painter';
import type { PanoramaSettings } from './projection';

const PISTES: Partial<Record<keyof typeof PISTE_DIFFICULTIES, string>> = {
  verte: 'Piste verte',
  debutant: 'Espace débutant',
  bleue: 'Piste bleue',
  rouge: 'Piste rouge',
  noire: 'Piste noire',
  horspiste: 'Itinéraire / hors-piste',
  rando: 'Ski de randonnée',
};
const LIFT_INK = '#1b1b1f';

export function legendOf(scene: Pick<PanoramaScene, 'pistes' | 'lifts' | 'pois'>, S: Pick<PanoramaSettings, 'pistes' | 'lifts' | 'services'>): LegendEntry[] {
  const out: LegendEntry[] = [];
  const kinds = (list: { kind: string }[] | undefined) => new Set((list ?? []).map((x) => x.kind));
  if (S.pistes) {
    const has = kinds(scene.pistes);
    for (const [k, label] of Object.entries(PISTES)) if (has.has(k)) out.push({ label, color: PISTE_DIFFICULTIES[k as keyof typeof PISTES].color, dashed: k === 'rando' });
  }
  if (S.lifts) {
    const has = new Set(scene.lifts.map((l) => liftGroupOf(l.kind)));
    for (const g of Object.keys(LIFT_GROUPS) as LiftGroup[]) if (has.has(g)) out.push({ label: LIFT_GROUPS[g].short, color: LIFT_INK, icon: LIFT_GROUPS[g].icon });
  }
  if (S.services) {
    const has = kinds(scene.pois);
    for (const [k, c] of Object.entries(POI_CATEGORIES)) if (has.has(k)) out.push({ label: c.label, color: c.color, icon: c.icon });
  }
  return out;
}
