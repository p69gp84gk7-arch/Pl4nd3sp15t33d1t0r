import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { PlanMap } from './map/planMap';
import { CALQUES } from './map/calques';
import { Panel } from './ui/panel';
import { loadArea } from './osm/fetch';
import type { BBox } from './osm/query';
import { findStation, STATIONS, type Station } from './stations';
import { PlanStore, withOsmIds } from './editor/store';
import { Editor } from './editor/editor';
import { Toolbar } from './editor/toolbar';
import { Inspector } from './editor/inspector';
import { VertexPalette } from './editor/vertexPalette';
import { ViewSection } from './ui/viewSection';
import { StyleSection } from './ui/styleSection';
import { askImport } from './ui/importDialog';
import { forgetProject, loadSavedProject, makeProject, parseProject, saveProject } from './editor/project';

const STORAGE_KEY = 'plan-des-pistes:station';
let station: Station = findStation(localStorage.getItem(STORAGE_KEY) ?? '') ?? STATIONS[0];

const mapEl = document.getElementById('map')!;
const planMap = new PlanMap(mapEl, station);
const store = new PlanStore();

// ---------- Enregistrement automatique du projet ----------
let saveTimer: number | undefined;
let loading = false;

async function saveNow(): Promise<void> {
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  const ok = await saveProject(makeProject(station.id, store.serialize(), viewSection.current, styleSection.current));
  panel.setProjectStatus(
    ok ? `Enregistré automatiquement à ${new Date().toLocaleTimeString('fr-FR')}` : 'Enregistrement automatique impossible',
  );
}

function scheduleSave(): void {
  if (loading) return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void saveNow(), 600);
}

store.onChange(() => {
  panel.updateCounts(store.toCollection());
  toolbar.setHistory(store.canUndo(), store.canRedo());
  inspector.render();
  scheduleSave();
});

// ---------- Chargement des données ----------
async function downloadOsm(bbox: BBox, force: boolean) {
  const res = await loadArea(bbox, force, (m) => panel.setStatus(m));
  const date = new Date(res.savedAt).toLocaleString('fr-FR');
  panel.setStatus(
    `${res.data.features.length} objets OpenStreetMap ${res.fromCache ? `(mémoire du ${date})` : 'téléchargés'} — © OpenStreetMap`,
  );
  return withOsmIds(res.data);
}

/** Ouvre la station : reprend le projet enregistré, sinon part des données OpenStreetMap. */
async function openStation(s: Station): Promise<void> {
  if (saveTimer !== undefined) await saveNow();
  station = s;
  localStorage.setItem(STORAGE_KEY, s.id);
  loading = true;
  try {
    await planMap.whenReady();
    editor.select(undefined);
    const saved = await loadSavedProject(s.id);
    viewSection.apply(saved?.settings);
    styleSection.apply(saved?.style);
    if (saved) {
      store.reset(saved.features, saved.deletedOsm);
      panel.setStatus(`${saved.features.length} objets`);
      panel.setProjectStatus(`Projet repris (modifié le ${new Date(saved.savedAt).toLocaleString('fr-FR')})`);
    } else {
      panel.setStatus('Chargement des données…');
      store.reset(await downloadOsm(s.bbox, false));
      panel.setProjectStatus('Nouveau projet : vos modifications seront enregistrées automatiquement.');
    }
  } catch (err) {
    panel.setStatus(err instanceof Error ? err.message : String(err), 'error');
  } finally {
    loading = false;
  }
}

/** Met à jour les données OpenStreetMap en gardant les modifications. */
async function refreshOsm(bbox: BBox): Promise<void> {
  try {
    panel.setStatus('Chargement des données…');
    store.mergeOsm(await downloadOsm(bbox, true));
  } catch (err) {
    panel.setStatus(err instanceof Error ? err.message : String(err), 'error');
  }
}

// ---------- Interface ----------
const panel = new Panel(document.getElementById('panel')!, planMap, station.id, {
  onStation(id) {
    const s = findStation(id);
    if (!s) return;
    planMap.flyTo(s);
    void openStation(s);
  },
  onReload: () => void refreshOsm(station.bbox),
  onLoadView() {
    const b = planMap.map.getBounds();
    void refreshOsm([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]);
  },
  onExport() {
    download(`plan-${station.id}.geojson`, JSON.stringify(store.toCollection()), 'application/geo+json');
  },
  onSaveFile() {
    const date = new Date().toISOString().slice(0, 10);
    download(
      `projet-${station.id}-${date}.json`,
      JSON.stringify(makeProject(station.id, store.serialize(), viewSection.current, styleSection.current)),
      'application/json',
    );
  },
  async onOpenFile(file) {
    try {
      const project = parseProject(await file.text());
      const s = findStation(project.stationId);
      if (s && s.id !== station.id) {
        station = s;
        localStorage.setItem(STORAGE_KEY, s.id);
        planMap.flyTo(s);
        (document.getElementById('station-select') as HTMLSelectElement).value = s.id;
      }
      editor.select(undefined);
      store.reset(project.features, project.deletedOsm);
      viewSection.apply(project.settings);
      styleSection.apply(project.style);
      await saveNow();
      panel.setProjectStatus(`Projet « ${file.name} » ouvert`);
    } catch (err) {
      panel.setProjectStatus(err instanceof Error ? err.message : String(err));
    }
  },
  async onImportFile(file) {
    try {
      const features = await askImport(file);
      if (!features) return;
      editor.select(undefined);
      store.addMany(features);
      fitTo(features);
      await saveNow();
      panel.setProjectStatus(
        `${features.length} objet${features.length > 1 ? 's' : ''} importé${features.length > 1 ? 's' : ''} depuis « ${file.name} » (Ctrl+Z pour annuler).`,
      );
    } catch (err) {
      panel.setProjectStatus(err instanceof Error ? err.message : String(err));
    }
  },
  async onResetProject() {
    if (!confirm('Effacer toutes les modifications de cette station et repartir des données OpenStreetMap ?')) return;
    window.clearTimeout(saveTimer);
    await forgetProject(station.id);
    await openStation(station);
  },
});

// Sections « Style du plan » et « Vue et ambiance », placées après « Projet ».
const viewSection = new ViewSection(planMap, () => scheduleSave());
const styleSection = new StyleSection(planMap, () => scheduleSave());
viewSection.beforeCapture = () => editor.select(undefined);
viewSection.storeKey = () => `compose/${station.id}`;
// Légende de la page composée : les éléments visibles qui existent vraiment sur le plan.
viewSection.legendEntries = () => {
  const present = new Set(store.toCollection().features.map((f) => `${f.properties.layer}/${f.properties.kind}`));
  return CALQUES.filter((c) => c.group !== 'Affichage' && planMap.isVisible(c.id)).flatMap((c) =>
    (c.items ?? [])
      .filter((i) => i.kind !== 'clearing' && planMap.isKindVisible(c.id, i.kind) && present.has(`${c.id}/${i.kind}`))
      .map((i) => ({ label: i.label, color: i.color, icon: i.icon, dashed: i.dashed })),
  );
};
document.querySelector('#panel section:nth-of-type(2)')?.after(styleSection.root, viewSection.root);
planMap.trees.onStatus = (msg) => panel.setViewStatus(msg);
planMap.onLegendChange(() => scheduleSave());

const toolbar = new Toolbar(mapEl, {
  onTool: (id) => editor.setTool(id),
  onUndo: () => store.undo(),
  onRedo: () => store.redo(),
});

const editor = new Editor(planMap, store, {
  onSelect: () => inspector.render(),
  onToolChange: (tool) => toolbar.setTool(tool),
  onShapeEdit: (editing) => {
    inspector.render();
    toolbar.root.classList.toggle('disabled', editing);
  },
  onMessage: (msg) => toolbar.setHint(msg),
  onVertex: (info) => vertexPalette.render(info),
});
const inspector = new Inspector(mapEl, store, editor);
const vertexPalette = new VertexPalette(mapEl, editor);
toolbar.setTool(editor.tool);
toolbar.setHistory(false, false);

/** Cadre la carte sur des objets importés. */
function fitTo(features: { geometry: import('geojson').Geometry }[]): void {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  const visit = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number') {
      w = Math.min(w, c[0] as number);
      e = Math.max(e, c[0] as number);
      s = Math.min(s, c[1] as number);
      n = Math.max(n, c[1] as number);
    } else if (Array.isArray(c)) c.forEach(visit);
  };
  for (const f of features) if ('coordinates' in f.geometry) visit(f.geometry.coordinates);
  if (!Number.isFinite(w)) return;
  planMap.map.fitBounds([w, s, e, n], { padding: 60, maxZoom: 16, freezeElevation: true });
}

function download(name: string, content: string, type: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---------- Raccourcis clavier ----------
document.addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement;
  if (target.closest('input, select, textarea')) return;
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    if (!editor.shapeEditId && !editor.tool.shape) store.undo();
    e.preventDefault();
  } else if (ctrl && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
    if (!editor.shapeEditId && !editor.tool.shape) store.redo();
    e.preventDefault();
  } else if (e.key === 'Escape') {
    if (editor.shapeEditId) editor.cancelShapeEdit();
    else if (editor.tool.shape) editor.setTool('select');
    else editor.select(undefined);
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && editor.selectedId && !editor.shapeEditId) {
    editor.deleteSelected();
    e.preventDefault();
  }
});
window.addEventListener('beforeunload', () => {
  if (saveTimer !== undefined) void saveNow();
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

void openStation(station);
