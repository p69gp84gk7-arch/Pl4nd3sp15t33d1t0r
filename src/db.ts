/**
 * Petite mémoire locale du navigateur (IndexedDB) : données téléchargées
 * et projets en cours. Si elle est indisponible, l'app continue sans elle.
 */
import { userKey } from './auth/space';

/** Une mémoire par utilisateur : les sorties de l'un ne se mélangent pas à celles de l'autre. */
const dbName = () => userKey('plan-des-pistes');
const DB_VERSION = 6;
/** « images » : les photos des vues de la composition (trop lourdes pour le projet lui-même). */
/** « ops » : l'état d'ouverture des pistes ; « ops-log » : le registre (une ligne par clé). */
/** « tracks » : les sorties enregistrées par le traqueur. */
/** « relief » : les grilles d'altitudes IGN déjà téléchargées (pour ne pas les attendre deux fois). */
export type StoreName = 'osm-cache' | 'projects' | 'images' | 'ops' | 'ops-log' | 'tracks' | 'relief';

let dbPromise: Promise<IDBDatabase> | undefined;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName(), DB_VERSION);
    req.onupgradeneeded = () => {
      for (const name of ['osm-cache', 'projects', 'images', 'ops', 'ops-log', 'tracks', 'relief']) {
        if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

export async function dbGet<T>(store: StoreName, key: string): Promise<T | undefined> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const req = db.transaction(store).objectStore(store).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return undefined;
  }
}

export async function dbPut(store: StoreName, key: string, value: unknown): Promise<boolean> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

export async function dbDelete(store: StoreName, key: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // rien à faire
  }
}

/** Toutes les valeurs dont la clé commence par `prefix`, dans l'ordre des clés. */
export async function dbPrefix<T>(store: StoreName, prefix: string): Promise<T[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      const req = db.transaction(store).objectStore(store).getAll(range);
      req.onsuccess = () => resolve(req.result as T[]);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

/** Enregistre plusieurs valeurs d'un coup. */
export async function dbPutMany(store: StoreName, items: [string, unknown][]): Promise<boolean> {
  if (items.length === 0) return true;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      for (const [k, v] of items) tx.objectStore(store).put(v, k);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

/** Nombre de valeurs gardées dans un magasin (0 si la mémoire est indisponible). */
export async function dbCount(store: StoreName): Promise<number> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const req = db.transaction(store).objectStore(store).count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return 0;
  }
}

/** Vide un magasin. */
export async function dbClear(store: StoreName): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // rien à faire
  }
}
