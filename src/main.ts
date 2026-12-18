import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import maplibregl from 'maplibre-gl';
import { PlanMap } from './map/planMap';
import { CALQUES } from './map/calques';
import { Panel } from './ui/panel';
import { loadArea } from './osm/fetch';
import type { BBox } from './osm/query';
import type { PlanCollection, PlanProperties } from './osm/convert';
import { EQUIPMENT, LIFT_TYPES, OTHER_ACTIVITIES, PISTE_DIFFICULTIES, POI_CATEGORIES } from './osm/categories';
import { findStation, STATIONS, type Station } from './stations';

const STORAGE_KEY = 'plan-des-pistes:station';
let station: Station = findStation(localStorage.getItem(STORAGE_KEY) ?? '') ?? STATIONS[0];
let currentData: PlanCollection = { type: 'FeatureCollection', features: [] };

const planMap = new PlanMap(document.getElementById('map')!, station);
const panel = new Panel(document.getElementById('panel')!, planMap, station.id, {
  onStation(id) {
    const s = findStation(id);
    if (!s) return;
    station = s;
    localStorage.setItem(STORAGE_KEY, s.id);
    planMap.flyTo(s);
    void load(s.bbox);
  },
  onReload: () => void load(station.bbox, true),
  onLoadView() {
    const b = planMap.map.getBounds();
    void load([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], true);
  },
  onExport() {
    const blob = new Blob([JSON.stringify(currentData)], { type: 'application/geo+json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `plan-${station.id}.geojson`;
    a.click();
    URL.revokeObjectURL(a.href);
  },
});

async function load(bbox: BBox, force = false): Promise<void> {
  panel.setStatus('Chargement des données…');
  try {
    const res = await loadArea(bbox, force, (m) => panel.setStatus(m));
    currentData = res.data;
    await planMap.whenReady();
    planMap.setData(res.data);
    panel.updateCounts(res.data);
    const date = new Date(res.savedAt).toLocaleString('fr-FR');
    panel.setStatus(
      `${res.data.features.length} objets ${res.fromCache ? `(mémoire du ${date})` : 'téléchargés'} — © OpenStreetMap`,
    );
  } catch (err) {
    panel.setStatus(err instanceof Error ? err.message : String(err), 'error');
  }
}

/** Libellé lisible de la sous-catégorie d'un objet. */
function kindLabel(p: PlanProperties): string {
  const tables: Record<string, Record<string, { label: string }>> = {
    pistes: PISTE_DIFFICULTIES,
    activities: OTHER_ACTIVITIES,
    lifts: { ...LIFT_TYPES, station: { label: 'Gare de remontée' } },
    pois: POI_CATEGORIES,
    equipment: EQUIPMENT,
  };
  const calque = CALQUES.find((c) => c.id === p.layer)?.label ?? p.layer;
  const sub = tables[p.layer]?.[p.kind]?.label;
  return sub ? `${calque} — ${sub}` : calque;
}

// Fiche d'information au clic sur un objet.
const clickable = CALQUES.flatMap((c) => c.layers.map((l) => l.id)).filter((id) => id !== 'hillshade');
planMap.map.on('click', (e) => {
  const layers = clickable.filter((id) => planMap.map.getLayer(id));
  const f = planMap.map.queryRenderedFeatures(e.point, { layers })[0];
  if (!f) return;
  const p = f.properties as PlanProperties;
  const box = document.createElement('div');
  box.className = 'popup';
  const title = document.createElement('strong');
  title.textContent = p.name ?? p.ref ?? 'Sans nom';
  const type = document.createElement('div');
  type.textContent = kindLabel(p) + (p.ele ? ` — ${p.ele} m` : '');
  box.append(title, type);
  if (p.osmId) {
    const link = document.createElement('a');
    link.href = `https://www.openstreetmap.org/${p.osmId}`;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = 'Voir sur OpenStreetMap';
    box.append(link);
  }
  new maplibregl.Popup({ maxWidth: '260px' }).setLngLat(e.lngLat).setDOMContent(box).addTo(planMap.map);
});
planMap.map.on('mousemove', (e) => {
  const layers = clickable.filter((id) => planMap.map.getLayer(id));
  const hit = planMap.map.queryRenderedFeatures(e.point, { layers }).length > 0;
  planMap.map.getCanvas().style.cursor = hit ? 'pointer' : '';
});

// Bouton pour replier le panneau (utile sur tablette).
const toggle = document.createElement('button');
toggle.type = 'button';
toggle.className = 'panel-toggle';
toggle.title = 'Afficher / masquer le panneau';
toggle.textContent = '☰';
toggle.addEventListener('click', () => {
  document.body.classList.toggle('panel-hidden');
  planMap.map.resize();
});
document.body.append(toggle);

void load(station.bbox);
