/**
 * La trace sur la carte : orange quand on skie, violet (plus fin) sur les remontées,
 * et un point bleu à la position actuelle.
 */
import type { GeoJSONSource } from 'maplibre-gl';
import type { PlanMap } from '../map/planMap';
import { type TrackStats, traceParts } from './track';

const TRACE = 'tracker-trace';
const ME = 'tracker-me';
export const SKI_COLOR = '#ff5722';
export const LIFT_COLOR = '#7b1fa2';

export class TrackLayer {
  private ready = false;
  private visible = false;
  private pending: { st?: TrackStats; me?: [number, number] } = {};

  constructor(private planMap: PlanMap) {
    void planMap.whenReady().then(() => this.install());
  }

  private install(): void {
    const map = this.planMap.map;
    const empty = { type: 'FeatureCollection' as const, features: [] };
    map.addSource(TRACE, { type: 'geojson', data: empty });
    map.addSource(ME, { type: 'geojson', data: empty });
    map.addLayer({
      id: `${TRACE}-halo`,
      type: 'line',
      source: TRACE,
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
      paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 4, 17, 9], 'line-opacity': 0.85 },
    });
    map.addLayer({
      id: TRACE,
      type: 'line',
      source: TRACE,
      filter: ['==', ['get', 'mode'], 'ski'],
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
      paint: { 'line-color': SKI_COLOR, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 17, 6] },
    });
    map.addLayer({
      id: `${TRACE}-lift`,
      type: 'line',
      source: TRACE,
      filter: ['==', ['get', 'mode'], 'lift'],
      layout: { 'line-join': 'round', visibility: 'none' },
      paint: { 'line-color': LIFT_COLOR, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2, 17, 4.5], 'line-opacity': 0.85 },
    });
    map.addLayer({
      id: ME,
      type: 'circle',
      source: ME,
      layout: { visibility: 'none' },
      paint: { 'circle-radius': 8, 'circle-color': '#1e88e5', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 },
    });
    this.ready = true;
    this.setVisible(this.visible);
    this.show(this.pending.st, this.pending.me);
  }

  setVisible(on: boolean): void {
    this.visible = on;
    if (!this.ready) return;
    for (const id of [`${TRACE}-halo`, TRACE, `${TRACE}-lift`, ME]) this.planMap.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  }

  /** Dessine une trace (et la position actuelle, en direct). */
  show(st: TrackStats | undefined, me?: [number, number]): void {
    this.pending = { st, me };
    if (!this.ready) return;
    const map = this.planMap.map;
    (map.getSource(TRACE) as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: st
        ? traceParts(st).map((p) => ({ type: 'Feature', properties: { mode: p.mode }, geometry: { type: 'LineString', coordinates: p.coords } }))
        : [],
    });
    (map.getSource(ME) as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: me ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: me } }] : [],
    });
  }

  /** Cadre la carte sur une trace. */
  fit(st: TrackStats): void {
    const pts = st.points;
    if (!pts.length) return;
    const xs = pts.map((p) => p.lng);
    const ys = pts.map((p) => p.lat);
    this.planMap.map.fitBounds(
      [
        [Math.min(...xs), Math.min(...ys)],
        [Math.max(...xs), Math.max(...ys)],
      ],
      { padding: 50, maxZoom: 16, duration: 600 },
    );
  }

  follow(at: [number, number]): void {
    const map = this.planMap.map;
    map.easeTo({ center: at, zoom: Math.max(map.getZoom(), 14.5), duration: 500 });
  }
}
