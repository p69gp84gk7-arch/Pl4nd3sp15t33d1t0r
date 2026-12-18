/**
 * L'application : onglet « Éditeur » (le plan) et onglet « Ouverture des pistes ».
 */
import { PlanMap } from './map/planMap';
import { CALQUES } from './map/calques';
import { Panel } from './ui/panel';
import { loadArea } from './osm/fetch';
import type { BBox } from './osm/query';
import { findStation, OPS_STATIONS, STATIONS, type Station } from './stations';
import { PlanStore, withOsmIds } from './editor/store';
import { Editor } from './editor/editor';
import { Toolbar } from './editor/toolbar';
import { Inspector } from './editor/inspector';
import { VertexPalette } from './editor/vertexPalette';
import { ViewSection } from './ui/viewSection';
import { StyleSection } from './ui/styleSection';
import { askImport } from './ui/importDialog';
import { forgetProject, loadSavedProject, makeProject, parseProject, saveProject } from './editor/project';
import { OpsModel } from './ops/opsModel';
import { BubbleLayer } from './ops/bubbles';
import { StatusCard } from './ops/statusCard';
import { OpsPanel } from './ops/opsPanel';
import { BubbleSection } from './ops/bubbleSection';
import { packPlan, sheetPost } from './ops/sheet';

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
    await opsModel.open(s.id);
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

/** Change de station (depuis le panneau de l'éditeur ou le choix du domaine de l'onglet Ouverture). */
function changeStation(id: string): void {
  const s = findStation(id);
  if (!s || s.id === station.id) return;
  const select = document.getElementById('station-select') as HTMLSelectElement | null;
  if (select) select.value = s.id;
  planMap.flyTo(s);
  void openStation(s);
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
  onStation: (id) => changeStation(id),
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

// ---------- Onglet « Ouverture des pistes » ----------
const opsModel = new OpsModel();
const card: StatusCard = new StatusCard(mapEl, opsModel, {
  readOnly: false,
  onShowInList: (key) => opsPanel.showInList(key),
});
// Dans l'éditeur, les bulles se placent (rubrique « Bulles ») ; dans l'onglet Ouverture, on les touche pour changer le statut.
const bubbles = new BubbleLayer(planMap, {
  editable: false,
  onTap: (key, point) => (document.body.classList.contains('mode-ops') ? card.open(key, point) : bubbleSection.focus(key)),
  onMove: (key, at) => opsModel.setBubble(key, { at }),
});
const bubbleSection: BubbleSection = new BubbleSection(opsModel, {
  planMap,
  bubbles,
  nameOf: (id) => store.get(id)?.properties.name,
  rename(ids, name) {
    const list = ids.flatMap((id) => {
      const f = store.get(id);
      if (!f || (f.properties.name ?? '') === name) return [];
      const properties = { ...f.properties };
      if (name) properties.name = name;
      else delete properties.name;
      return [{ id, after: { ...f, properties } }];
    });
    store.batch(list);
  },
  select(id) {
    editor.select(id);
    const f = store.get(id);
    if (f) fitTo([f]);
  },
  onOpenChange(open) {
    if (!document.body.classList.contains('mode-ops')) bubbles.setVisible(open);
  },
});
viewSection.root.after(bubbleSection.root);
editor.blockPoint = (p) => bubbles.hit(p);
const opsPanel = new OpsPanel(document.getElementById('ops-panel')!, opsModel, {
  planMap,
  bubbles,
  stationId: () => station.id,
  stationName: () => station.name,
  domains: () => OPS_STATIONS,
  onDomain: (id) => changeStation(id),
  cadrages: () => viewSection.current.cadrages,
  async publishPlan() {
    const cfg = opsModel.sheet;
    if (!cfg) return 'Reliez d’abord un tableur (adresse du script et mot de passe).';
    try {
      const plan = packPlan(makeProject(station.id, store.serialize(), viewSection.current, styleSection.current));
      await sheetPost(cfg, { action: 'plan', station: station.id, plan });
      await opsModel.syncNow();
      return `Plan publié (${Math.round(plan.length / 1024)} ko) : les écrans des autres appareils l’affichent sous 15 minutes (ou en rechargeant la page).`;
    } catch (err) {
      return `Publication impossible : ${err instanceof Error ? err.message : String(err)}`;
    }
  },
});
opsModel.onChange(() => bubbles.update(opsModel.targets, opsModel.state));
// La liste des pistes suit le plan ; chaque modification d'une piste est notée au registre.
let targetsTimer: number | undefined;
store.onChange(() => {
  window.clearTimeout(targetsTimer);
  targetsTimer = window.setTimeout(() => opsModel.setFeatures(store.toCollection().features), 150);
});
store.onEdit((changes) => opsModel.logEdits(changes));

type Mode = 'editor' | 'ops';
const MODE_KEY = 'plan-des-pistes:onglet';
const tabs = document.getElementById('tabs')!;
const tabButtons = new Map<Mode, HTMLButtonElement>();
for (const [mode, label] of [
  ['editor', '🛠 Éditeur'],
  ['ops', '🚦 Ouverture des pistes'],
] as const) {
  const b = document.createElement('button');
  b.type = 'button';
  b.role = 'tab';
  b.textContent = label;
  b.addEventListener('click', () => setMode(mode));
  tabs.append(b);
  tabButtons.set(mode, b);
}

function setMode(mode: Mode): void {
  localStorage.setItem(MODE_KEY, mode);
  const ops = mode === 'ops';
  for (const [m, b] of tabButtons) {
    b.classList.toggle('on', m === mode);
    b.setAttribute('aria-selected', String(m === mode));
  }
  if (ops) {
    // L'ouverture des pistes ne concerne que les domaines prévus (pour l'instant Superbagnères).
    if (!station.ops && OPS_STATIONS[0]) changeStation(OPS_STATIONS[0].id);
    if (editor.shapeEditId) editor.cancelShapeEdit();
    if (editor.tool.id !== 'select') editor.setTool('select');
    editor.select(undefined);
  } else {
    card.close();
  }
  editor.active = !ops;
  bubbles.setEditable(!ops);
  document.body.classList.toggle('mode-ops', ops);
  document.getElementById('panel')!.hidden = ops;
  document.getElementById('ops-panel')!.hidden = !ops;
  bubbles.setVisible(ops || bubbleSection.isOpen);
  planMap.map.resize();
}
const startOps = localStorage.getItem(MODE_KEY) === 'ops';
// Ouvert directement sur l'onglet Ouverture : on va tout de suite sur un domaine géré.
if (startOps && !station.ops && OPS_STATIONS[0]) changeStation(OPS_STATIONS[0].id);
else void openStation(station);
setMode(startOps ? 'ops' : 'editor');

// Pour les essais automatiques : « ?debug » dans l'adresse donne accès aux objets de l'app.
if (new URLSearchParams(location.search).has('debug'))
  Object.assign(window, { __plan: { planMap, store, editor, opsModel, bubbles } });
