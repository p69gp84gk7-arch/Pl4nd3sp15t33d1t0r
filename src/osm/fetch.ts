/**
 * Téléchargement des données OpenStreetMap, avec une mémoire locale (cache)
 * dans le navigateur : une station déjà chargée s'affiche instantanément
 * la fois suivante, même hors connexion.
 */
import { buildOverpassQuery, OVERPASS_ENDPOINTS, type BBox } from './query';
import type { PlanCollection } from './convert';
import { dbGet, dbPut } from '../db';

interface CacheEntry {
  savedAt: number;
  data: PlanCollection;
}

const cacheGet = (key: string) => dbGet<CacheEntry>('osm-cache', key);
const cachePut = (key: string, entry: CacheEntry) => dbPut('osm-cache', key, entry);

export function cacheKey(bbox: BBox): string {
  return bbox.map((v) => v.toFixed(4)).join(',');
}

export interface LoadResult {
  data: PlanCollection;
  fromCache: boolean;
  savedAt: number;
}

/**
 * Charge les données d'une zone.
 * @param force true pour ignorer le cache et retélécharger.
 */
export async function loadArea(bbox: BBox, force = false, onStatus?: (msg: string) => void): Promise<LoadResult> {
  const key = cacheKey(bbox);
  if (!force) {
    const cached = await cacheGet(key);
    if (cached) return { data: cached.data, fromCache: true, savedAt: cached.savedAt };
  }

  const query = buildOverpassQuery(bbox);
  let lastError: unknown;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      onStatus?.(`Téléchargement depuis ${new URL(endpoint).host}…`);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(query),
      });
      if (!res.ok) throw new Error(`Réponse ${res.status}`);
      const json: unknown = await res.json();
      const { convertOverpass } = await import('./convert');
      const data = convertOverpass(json);
      const entry = { savedAt: Date.now(), data };
      await cachePut(key, entry);
      return { data, fromCache: false, savedAt: entry.savedAt };
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(`Impossible de télécharger les données OpenStreetMap (${String(lastError)})`);
}
