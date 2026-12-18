/**
 * Téléchargement des données OpenStreetMap, avec une mémoire locale (cache)
 * dans le navigateur : une station déjà chargée s'affiche instantanément
 * la fois suivante, même hors connexion.
 */
import { buildOverpassQuery, OVERPASS_ENDPOINTS, type BBox } from './query';
import { convertOverpass, type PlanCollection } from './convert';

const DB_NAME = 'plan-des-pistes';
const STORE = 'osm-cache';

interface CacheEntry {
  savedAt: number;
  data: PlanCollection;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function cacheGet(key: string): Promise<CacheEntry | undefined> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result as CacheEntry | undefined);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return undefined;
  }
}

async function cachePut(key: string, entry: CacheEntry): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(entry, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Le cache est un bonus : s'il échoue, on continue sans lui.
  }
}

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
