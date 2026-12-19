/**
 * Repères du panorama : les sommets (avec leur altitude) et les villages autour de la station,
 * lus dans OpenStreetMap et gardés dans le navigateur (téléchargés une seule fois).
 */
import { dbGet, dbPut } from '../db';
import { OVERPASS_ENDPOINTS } from '../osm/query';
import type { Bbox } from './terrain';

export interface Landmark {
  name: string;
  lng: number;
  lat: number;
  /** Altitude donnée par OpenStreetMap (absente : on prendra celle du relief). */
  ele?: number;
  /** Villages : importance (0 = ville, 1 = bourg, 2 = village, 3 = hameau). */
  rank?: number;
}

const PLACE_RANK: Record<string, number> = { city: 0, town: 1, village: 2, hamlet: 3 };

export interface Landmarks {
  peaks: Landmark[];
  places: Landmark[];
}

export const NO_LANDMARKS: Landmarks = { peaks: [], places: [] };

/** Requête Overpass : sommets nommés, villes et villages. */
export function landmarksQuery(b: Bbox): string {
  const box = [b[1], b[0], b[3], b[2]].map((v) => v.toFixed(4)).join(',');
  return `[out:json][timeout:60];
(
  node["natural"~"^(peak|volcano)$"]["name"](${box});
  node["place"~"^(city|town|village)$"]["name"](${box});
);
out body;`;
}

/** Altitude d'une étiquette OSM (« 3404 », « 3 404 m », « 2403,5 »…). */
export function parseEle(v: unknown): number | undefined {
  if (typeof v !== 'string') return undefined;
  const m = /^\s*(-?\d[\d\s]*(?:[.,]\d+)?)\s*(m)?\s*$/i.exec(v);
  if (!m) return undefined;
  const n = Number(m[1].replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > -500 && n < 9000 ? n : undefined;
}

/** Lit la réponse d'Overpass. Les doublons (même nom, très proches) sont fusionnés. */
export function parseLandmarks(json: unknown): Landmarks {
  const elements = ((json as { elements?: unknown[] })?.elements ?? []) as {
    type?: string;
    lat?: number;
    lon?: number;
    tags?: Record<string, string>;
  }[];
  const out: Landmarks = { peaks: [], places: [] };
  for (const e of elements) {
    if (e.type !== 'node' || typeof e.lat !== 'number' || typeof e.lon !== 'number' || !e.tags?.name) continue;
    const t = e.tags;
    const item: Landmark = { name: (t['name:fr'] ?? t.name).trim(), lng: e.lon, lat: e.lat };
    const ele = parseEle(t.ele);
    if (ele !== undefined) item.ele = ele;
    if (t.place) item.rank = PLACE_RANK[t.place] ?? 3;
    const list = t.place ? out.places : out.peaks;
    const twin = list.find((o) => o.name === item.name && Math.abs(o.lat - item.lat) < 0.01 && Math.abs(o.lng - item.lng) < 0.01);
    if (twin) {
      if (twin.ele === undefined && item.ele !== undefined) twin.ele = item.ele;
      continue;
    }
    list.push(item);
  }
  out.peaks.sort((a, b) => (b.ele ?? 0) - (a.ele ?? 0));
  out.places.sort((a, b) => (a.rank ?? 3) - (b.rank ?? 3));
  return out;
}

const KEY = (b: Bbox) => `reperes:${b.map((v) => v.toFixed(3)).join(',')}`;
const memory = new Map<string, Promise<Landmarks>>();

/**
 * Sommets et villages d'une zone : depuis le navigateur si on les a déjà, sinon depuis
 * OpenStreetMap. Sans connexion, la liste est simplement vide (le panorama est peint quand même).
 */
export function loadLandmarks(b: Bbox): Promise<Landmarks> {
  const key = KEY(b);
  let p = memory.get(key);
  if (!p) {
    p = (async () => {
      const cached = await dbGet<{ savedAt: number; data: Landmarks }>('osm-cache', key).catch(() => undefined);
      if (cached?.data) return cached.data;
      const body = 'data=' + encodeURIComponent(landmarksQuery(b));
      for (const endpoint of OVERPASS_ENDPOINTS) {
        try {
          const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
          if (!res.ok) continue;
          const data = parseLandmarks(await res.json());
          await dbPut('osm-cache', key, { savedAt: Date.now(), data }).catch(() => undefined);
          return data;
        } catch {
          /* serveur suivant */
        }
      }
      memory.delete(key);
      return NO_LANDMARKS;
    })();
    memory.set(key, p);
  }
  return p;
}
