/**
 * Retrouver un objet du plan d'après ce qu'on tape : « coumes », « canon 57 », « télésiège lac »,
 * « parking »… Calcul pur (sans page web), pour pouvoir être essayé automatiquement.
 */
import { kindsFor, SCHEMA, shapeOf } from '../editor/schema';
import type { EditableFeature } from '../editor/store';
import type { PlanLayerId } from '../osm/convert';

export interface PlanHit {
  /** Nom affiché (« Coumes », « Canon 57 »). */
  label: string;
  /** Ce que c'est (« Piste bleue », « Canon à neige »). */
  detail: string;
  layer: PlanLayerId;
  kind: string;
  /** Les objets du plan concernés : tous les tronçons d'une même piste. */
  ids: string[];
}

/** Sans accents ni majuscules, et sans tirets : « Hount-Estrète » se trouve en tapant « hount estrete ». */
export const plain = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[-’'_]/g, ' ')
    .trim();

/** Ce qu'on cherche le plus souvent passe avant (à ressemblance égale). */
const RANK: Partial<Record<PlanLayerId, number>> = { pistes: 0, lifts: 1, equipment: 2, pois: 3, fun: 3, skiArea: 4, buildings: 5, orienteering: 6, peaks: 6 };
/** Mots qu'on tape pour les canons, en plus de leur nom exact dans la légende. */
const ALSO: Record<string, string> = { snow_cannon: 'canon ventilateur enneigeur', snow_lance: 'canon perche enneigeur', pylon: 'poteau', winch_anchor: 'dameuse cable point', rando: 'randonnee' };

interface Entry extends PlanHit {
  words: string[];
  name: string;
  numbers: string[];
}

const digits = (s: string): string[] => (s.match(/\d+/g) ?? []).map((d) => String(Number(d)));

/** Prépare la liste des objets qu'on peut chercher (ceux qui ont un nom, un numéro, ou un service). */
export function searchIndex(features: EditableFeature[]): Entry[] {
  const groups = new Map<string, Entry>();
  for (const f of features) {
    const { id, layer, kind } = f.properties;
    const name = String(f.properties.name ?? '').trim();
    const ref = String(f.properties.ref ?? '').trim();
    if (!name && !ref && layer !== 'pois') continue;
    const known = kindsFor(layer, shapeOf(f.geometry.type)).find((k) => k.kind === kind)?.label ?? SCHEMA[layer]?.label ?? '';
    // « Bleue » tout seul ne dirait pas grand-chose : « Piste bleue ».
    const type = layer === 'pistes' && ['verte', 'bleue', 'rouge', 'noire'].includes(kind) ? `Piste ${known.toLowerCase()}` : known;
    const equipment = layer === 'equipment';
    const label = name || (ref ? `${equipment ? type.split(/[ (]/)[0] : type} ${ref}` : type);
    // Les tronçons d'une même piste (ou d'une même remontée) ne font qu'un résultat.
    const key = name && !equipment && layer !== 'pois' ? `${layer}|${layer === 'pistes' ? '' : kind}|${plain(name)}` : id;
    const g = groups.get(key);
    if (g) {
      g.ids.push(id);
      continue;
    }
    const detail = ref && name && ref !== name ? `${type} n° ${ref}` : type;
    const text = plain(`${name} ${ref} ${type} ${ALSO[kind] ?? ''} ${layer === 'pistes' ? 'piste' : ''} ${layer === 'lifts' ? 'remontee' : ''}`);
    groups.set(key, { label, detail, layer, kind, ids: [id], words: text.split(/[\s/(),.…]+/).filter(Boolean), name: plain(label), numbers: ref ? digits(ref) : digits(name) });
  }
  return [...groups.values()];
}

/** Note d'un mot tapé pour un objet : 0 = parfait, plus grand = moins bon, undefined = ne correspond pas. */
function match(word: string, e: Entry): number | undefined {
  if (/^\d+$/.test(word)) {
    const n = String(Number(word));
    if (e.numbers.includes(n)) return 0;
    return e.numbers.some((x) => x.startsWith(n)) ? 3 : undefined;
  }
  if (e.words.includes(word)) return 0.5;
  if (e.words.some((w) => w.startsWith(word))) return 1;
  return e.words.some((w) => w.includes(word)) ? 2.5 : undefined;
}

/** Les objets qui correspondent, le plus ressemblant d'abord. */
export function searchPlan(index: Entry[], query: string, max = 8): PlanHit[] {
  const q = plain(query);
  const words = q.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const found: { e: Entry; score: number }[] = [];
  for (const e of index) {
    let score = 0;
    let ok = true;
    for (const w of words) {
      const m = match(w, e);
      if (m === undefined) {
        ok = false;
        break;
      }
      score += m;
    }
    if (!ok) continue;
    // Le nom entier, ou son début, vaut mieux qu'un mot au milieu.
    if (e.name === q) score -= 3;
    else if (e.name.startsWith(q)) score -= 1.5;
    found.push({ e, score: score + (RANK[e.layer] ?? 7) * 0.1 });
  }
  found.sort((a, b) => a.score - b.score || a.e.name.localeCompare(b.e.name, 'fr', { numeric: true }));
  return found.slice(0, max).map(({ e: { label, detail, layer, kind, ids } }) => ({ label, detail, layer, kind, ids }));
}
