/**
 * L'application : onglet « Éditeur » (le plan) et onglet « Ouverture des pistes ».
 */
import { onPlan } from './map/offPlan';
import { PlanMap } from './map/planMap';
import { CALQUES, type CalqueId } from './map/calques';
import { findTheme } from './map/themes';
import { Panel } from './ui/panel';
import { loadArea } from './osm/fetch';
import type { BBox } from './osm/query';
import { ACTIVE_STATIONS, findStation, OPS_STATIONS, type Station } from './stations';
import { type EditableFeature, PlanStore, withOsmIds } from './editor/store';
import { Editor } from './editor/editor';
import { Toolbar } from './editor/toolbar';
import { SCHEMA } from './editor/schema';
import { showShortcuts, toolForKey } from './editor/shortcuts';
import { SearchBox } from './ui/searchBox';
import { Inspector } from './editor/inspector';
import { VertexPalette } from './editor/vertexPalette';
import { ViewSection } from './ui/viewSection';
import { StyleSection } from './ui/styleSection';
import { askImport } from './ui/importDialog';
import { forgetProject, loadSavedProject, makeProject, parseProject, saveProject, type GameEdits } from './editor/project';
import { OpsModel } from './ops/opsModel';
import { BubbleLayer } from './ops/bubbles';
import { StatusCard } from './ops/statusCard';
import { autoBackupOn, OpsPanel } from './ops/opsPanel';
import { BubbleSection } from './ops/bubbleSection';
import {
  canWrite,
  OldScript,
  packPlan,
  sheetBackup,
  sheetBackups,
  sheetCurrent,
  sheetPost,
  type SheetConfig,
  onReach,
  sheetReachable,
  sheetRestore,
  sheetSave,
  sheetTrackDelete,
  sheetTrackGet,
  sheetTrackPut,
  sheetTracks,
  type SheetBackup,
} from './ops/sheet';
import { syncTracks, type SyncedSession } from './tracker/trackSync';
import { changedHere, readerDecision, readMark, syncDecision, writeMark } from './ops/cloudSync';
import { logToBackup } from './ops/logBackup';
import { BackupFiles, inFolder } from './bureau/backupFiles';
import { bureau } from './bureau/bridge';
import { pendingCount, type PendingWork, SyncChip } from './ui/syncChip';
import type { Geometry, Point, Position } from 'geojson';
import { TrackerPanel } from './tracker/trackerPanel';
import { TrackLayer } from './tracker/trackLayer';
import { isClearing } from './map/clearings';
import type { TrackPlan, TrackWay } from './tracker/track';
import { bySector, EXTRA_MAX, extraSpot, type OpsTarget, sectorNames, sectorsOf, snapToLines, openPercent, statusLabel, statusOf, targetKey } from './ops/status';
import { shapeOf, statusImg } from './ops/bubbles';
import { askText } from './ui/ask';
import { button, el } from './ui/dom';
import { EQUIPMENT, POI_CATEGORIES } from './osm/categories';
import { icon } from './ui/glyphs';
import { OrientSection } from './orienteering/orientSection';
import { adminSession, logOut } from './auth/admin';
import { can, canAll, isAdmin, profileName, userKey, type Part } from './auth/space';
import { openUsers } from './auth/usersDialog';
import { newsCount, unread } from './game/news';
import type { GamePiste, GameSource } from './game/world';
import { type HomeCard, HomeView, openingText, startsAtHome } from './ui/home';
import { LazyTab } from './ui/lazyTab';
import { hideSplash } from './ui/splash';
import { listSessions, trackUnderWay } from './tracker/recorder';

const STORAGE_KEY = 'plan-des-pistes:station';
let station: Station = findStation(localStorage.getItem(STORAGE_KEY) ?? '') ?? ACTIVE_STATIONS[0];

const mapEl = document.getElementById('map')!;
const planMap = new PlanMap(mapEl, station);
const store = new PlanStore();

// ---------- Enregistrement automatique du projet ----------
let saveTimer: number | undefined;
let loading = false;
/** Dernier enregistrement du projet sur cet appareil (affiché sur l'accueil). */
let lastSaved: number | undefined;

/** Sans accès à l'Éditeur, on lit le plan du tableur mais on n'y envoie rien. */
const mayEdit = can('editor');
/** La carte du jeu est la même pour tous les joueurs : seul un compte qui a accès à tout la change. */
const mayMap = canAll();

/** Ce qui attend d'être envoyé au tableur (barre du haut), et les fichiers de la version Windows. */
let chip: SyncChip | undefined;
let files: BackupFiles | undefined;

/** Ce que le jeu change (snowparks, canons du nivoculteur, carte). Cela voyage avec le projet, donc aussi dans le tableur. */
type GamePart = keyof GameEdits;
const GAME_PARTS: Record<GamePart, string> = { snowparks: 'snowparks', guns: 'canons', gameMap: 'carte' };
const fromGame: Required<GameEdits> = { snowparks: {}, guns: {}, gameMap: {} };
/** Sans accès à l'Éditeur, cela reste sur cet appareil : le plan du tableur ne l'efface pas. */
const ownGameKey = (part: GamePart) => userKey(`plan-des-pistes:jeu-${GAME_PARTS[part]}:${station.id}`);
function readGame(project: GameEdits = {}): void {
  for (const part of Object.keys(GAME_PARTS) as GamePart[]) {
    fromGame[part] = project[part] ?? {};
    if (mayEdit || part === 'gameMap') continue;
    try {
      fromGame[part] = (JSON.parse(localStorage.getItem(ownGameKey(part)) ?? 'null') as GameEdits[GamePart] | null) ?? fromGame[part];
    } catch {
      /* illisible : ce que dit le plan */
    }
  }
}
/** Le jeu lit et change cette partie : enregistrée avec le projet, ou sur cet appareil. */
const gamePart = (part: GamePart) => ({
  read: () => fromGame[part],
  write: (edits: Record<string, unknown>) => {
    fromGame[part] = edits;
    if (!mayEdit) localStorage.setItem(ownGameKey(part), JSON.stringify(edits));
    // La page se ferme ou passe derrière : pas le temps d'attendre.
    else if (document.hidden) void saveNow();
    else scheduleSave();
  },
});

const currentProject = () => makeProject(station.id, store.serialize(), viewSection.current, styleSection.current, fromGame);

async function saveNow(): Promise<void> {
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  const ok = await saveProject(currentProject());
  if (!mayEdit) {
    // Rien à envoyer : la copie de cet appareil sert à travailler sans réseau.
  } else if (liveMode === false) {
    backupDirty = true;
    scheduleBackup();
  } else {
    liveDirty = true;
    scheduleLive();
  }
  if (ok) lastSaved = Date.now();
  files?.touch('plan');
  chip?.refresh();
  panel.setProjectStatus(
    ok ? `Enregistré automatiquement à ${new Date().toLocaleTimeString('fr-FR')}` : 'Enregistrement automatique impossible',
  );
}

// ---------- Enregistrement dans le tableur Google Sheet (relié d'office) ----------
/**
 * Chaque modification part dans le tableur quelques secondes après (onglet « Projet actuel »).
 * Le script du tableur garde lui-même une sauvegarde toutes les 30 minutes.
 * Avec un script ancien (version 3), on revient aux sauvegardes toutes les 5 minutes.
 */
let liveMode: boolean | undefined;
const OLD_SCRIPT =
  'Le script du tableur est une ancienne version : les modifications n’y partent que toutes les 5 minutes. Pour un envoi à chaque modification, mettez-le à jour (Ouverture des pistes → Tableur → « Copier le script », puis nouvelle version du déploiement).';
/** Le script est trop ancien : on revient aux sauvegardes toutes les 5 minutes, et on le dit une fois. */
function oldScript(): void {
  const first = liveMode !== false;
  liveMode = false;
  if (liveDirty) {
    liveDirty = false;
    backupDirty = true;
    scheduleBackup();
  }
  if (first) showNotice(OLD_SCRIPT, 20000);
}
let liveDirty = false;
let liveBusy = false;
let liveTimer: number | undefined;
const LIVE_DELAY = 3000;
const LIVE_RETRY = 60_000;

const liveReady = () => mayEdit && liveMode !== false && liveDirty && !loading && canWrite(opsModel.sheet) && autoBackupOn() && navigator.onLine;

function scheduleLive(delay = LIVE_DELAY): void {
  window.clearTimeout(liveTimer);
  liveTimer = window.setTimeout(() => void liveSave(), delay);
}

async function liveSave(): Promise<void> {
  if (!liveReady() || liveBusy || syncing) return;
  await sendLive();
}

/** Envoie le projet de cet appareil comme « projet actuel » du tableur. */
async function sendLive(): Promise<void> {
  const cfg = opsModel.sheet;
  if (!mayEdit || !cfg || !canWrite(cfg) || liveBusy) return;
  liveBusy = true;
  liveDirty = false;
  window.clearTimeout(liveTimer);
  const project = currentProject();
  try {
    const id = await sheetSave(cfg, station.id, project, { who: opsModel.who, count: project.features.length, base: readMark(station.id)?.id });
    liveMode = true;
    if (id) writeMark(project.stationId, { id, at: project.savedAt });
    panel.setProjectStatus(`Enregistré dans le tableur à ${new Date().toLocaleTimeString('fr-FR')}`);
  } catch (err) {
    if (err instanceof OldScript) {
      liveDirty = true;
      oldScript();
      panel.setProjectStatus(`Enregistré sur cet appareil. ${OLD_SCRIPT}`);
    } else {
      liveDirty = true;
      panel.setProjectStatus(
        `Enregistré sur cet appareil ; le tableur est injoignable pour l’instant (${err instanceof Error ? err.message : String(err)}). Nouvel essai dans une minute.`,
      );
      liveBusy = false;
      scheduleLive(LIVE_RETRY);
      return;
    }
  } finally {
    liveBusy = false;
    chip?.refresh();
  }
  // Modifié pendant l'envoi : on renvoie.
  if (liveDirty) scheduleLive();
}
// Retour du réseau : on se met d'accord avec le tableur (le plan a pu y changer pendant la coupure).
window.addEventListener('online', () => void syncWithSheet());
onReach((ok) => {
  chip?.refresh();
  if (ok && syncFailed) void syncWithSheet();
});

// ---------- Sorties du Traqueur dans le tableur ----------
let trackSyncing = false;
let trackAgain = false;
/** Envoie les sorties terminées, reprend celles des autres appareils, applique les suppressions. */
async function syncTracksNow(): Promise<void> {
  const cfg = opsModel.sheet;
  if (!can('tracker') || !cfg || !canWrite(cfg) || !navigator.onLine || liveMode === false) return;
  if (trackSyncing) {
    trackAgain = true;
    return;
  }
  trackSyncing = true;
  const id = station.id;
  try {
    const r = await syncTracks({
      list: () => sheetTracks(cfg, id),
      put: (row, s) => sheetTrackPut(cfg, id, row, s),
      get: (tid) => sheetTrackGet(cfg, id, tid),
      remove: (tid) => sheetTrackDelete(cfg, id, tid),
    });
    if (r.changedHere) tracker.refresh();
    if (r.changedHere || r.sent) files?.touch('tracks');
  } catch (err) {
    // Script ancien : le message est déjà donné ; réseau : nouvel essai à la prochaine ouverture.
    if (err instanceof OldScript) oldScript();
  } finally {
    trackSyncing = false;
    void countTracks();
  }
  if (trackAgain) {
    trackAgain = false;
    void syncTracksNow();
  }
}

/** Sorties de cet appareil pas encore dans le tableur (recompté quand elles changent : leurs points GPS sont lourds à relire). */
let tracksWaiting = 0;
async function countTracks(): Promise<void> {
  if (!can('tracker') || liveMode === false) tracksWaiting = 0;
  else tracksWaiting = ((await listSessions()) as SyncedSession[]).filter((t) => !t.synced).length;
  chip?.refresh();
}

// Sauvegardes (script ancien, ou bouton « Sauvegarder maintenant »).
let backupDirty = false;
/** Une sauvegarde part 2 minutes après la dernière modification (au plus une toutes les 5 minutes). */
const BACKUP_DELAY = 2 * 60_000;
const BACKUP_SPACING = 5 * 60_000;
let backupTimer: number | undefined;
let lastAutoBackup = 0;

/** Range le plan de cet appareil dans les sauvegardes du tableur. Lance une erreur s'il est injoignable. */
async function sendBackup(cfg: SheetConfig): Promise<void> {
  const project = currentProject();
  const id = await sheetBackup(cfg, station.id, project, { who: opsModel.who, count: project.features.length });
  backupDirty = false;
  // Avec l'enregistrement à chaque modification, la marque suit le « projet actuel », pas les sauvegardes.
  if (id && liveMode !== true) writeMark(project.stationId, { id, at: project.savedAt });
  chip?.refresh();
}

async function backupToSheet(): Promise<string> {
  const cfg = opsModel.sheet;
  if (!mayEdit) return 'Votre compte ne modifie pas le plan.';
  if (!cfg) return 'Reliez d’abord un tableur (adresse du script et mot de passe).';
  if (!canWrite(cfg)) return 'Tapez d’abord le mot de passe du tableur (une fois sur cet appareil).';
  try {
    await sendBackup(cfg);
    const msg = `Projet sauvegardé dans le tableur à ${new Date().toLocaleTimeString('fr-FR')}.`;
    panel.setProjectStatus(msg);
    return msg;
  } catch (err) {
    return `Sauvegarde dans le tableur impossible : ${err instanceof Error ? err.message : String(err)}`;
  }
}

const autoBackupReady = () => mayEdit && liveMode === false && backupDirty && !loading && canWrite(opsModel.sheet) && autoBackupOn() && navigator.onLine;

function scheduleBackup(): void {
  window.clearTimeout(backupTimer);
  if (!canWrite(opsModel.sheet) || !autoBackupOn()) return;
  const wait = Math.max(BACKUP_DELAY, lastAutoBackup + BACKUP_SPACING - Date.now());
  backupTimer = window.setTimeout(() => void autoBackup(), wait);
}

async function autoBackup(): Promise<void> {
  if (!autoBackupReady()) return;
  lastAutoBackup = Date.now();
  await backupToSheet();
  if (backupDirty) scheduleBackup();
}
// Filet de sécurité (nouvel essai après une coupure de réseau…).
window.setInterval(() => autoBackupReady() && Date.now() - lastAutoBackup > BACKUP_SPACING && void autoBackup(), 10 * 60_000);
window.setInterval(() => liveReady() && !liveBusy && void liveSave(), LIVE_RETRY);

/**
 * Met le plan de cet appareil d'accord avec le tableur : reprend la sauvegarde la plus récente
 * si elle vient d'un autre appareil, ou envoie la sienne. Aussi l'état des pistes (ouverture).
 */
let syncing = false;
let lastSync = 0;
/** La dernière mise d'accord a échoué (pas de réseau) : on la refait dès que le tableur répond. */
let syncFailed = false;
async function syncWithSheet(): Promise<void> {
  const cfg = opsModel.sheet;
  if (syncing || loading || !cfg) return;
  if (!navigator.onLine) {
    syncFailed = true;
    return;
  }
  syncing = true;
  lastSync = Date.now();
  try {
    syncTargets();
    // L'ouverture des pistes d'abord : c'est ce que les autres attendent.
    if (opsModel.readOnly || !canWrite(cfg)) await opsModel.pullState();
    else await opsModel.syncNow();
    if (!canWrite(cfg) || (mayEdit && !autoBackupOn())) {
      syncFailed = false;
      return;
    }
    if (saveTimer !== undefined) await saveNow();
    const id = station.id;
    // Le projet actuel du tableur (script version 4), sinon la sauvegarde la plus récente.
    let newest: SheetBackup | undefined;
    if (liveMode !== false) {
      try {
        newest = await sheetCurrent(cfg, id);
        liveMode = true;
      } catch (err) {
        if (!(err instanceof OldScript)) throw err;
        oldScript();
      }
    }
    if (mayEdit) newest ??= (await sheetBackups(cfg, id))[0];
    const local = await loadSavedProject(id);
    const action = mayEdit ? syncDecision(newest, local?.savedAt, readMark(id)) : readerDecision(newest, local?.savedAt, readMark(id));
    if (action === 'upload') {
      if (liveMode) {
        await sendLive();
      } else {
        backupDirty = true;
        lastAutoBackup = Date.now();
        await backupToSheet();
      }
    } else if (newest && (action === 'download' || action === 'upload-then-download')) {
      // Le plan de cet appareil est d'abord mis de côté dans le tableur : rien n'est perdu.
      const aside = action === 'upload-then-download';
      if (aside) await sendBackup(cfg);
      const project = parseProject(JSON.stringify(await sheetRestore(cfg, id, newest.id)));
      if (project.stationId !== station.id) return;
      await loadProject(project);
      backupDirty = false;
      window.clearTimeout(backupTimer);
      liveDirty = false;
      window.clearTimeout(liveTimer);
      writeMark(id, { id: newest.id, at: Date.now() });
      const who = newest.who ? ` par ${newest.who}` : '';
      const msg = `Plan mis à jour depuis le tableur (enregistré le ${newest.date}${who}).${
        aside ? ' Votre version, plus ancienne, est gardée dans les sauvegardes (Ouverture des pistes → Tableur).' : ''
      }`;
      panel.setProjectStatus(msg);
      if (mayEdit) showNotice(msg, aside ? 20000 : 8000);
    }
    syncFailed = false;
  } catch (err) {
    syncFailed = true;
    panel.setProjectStatus(`Tableur injoignable pour l’instant (${err instanceof Error ? err.message : String(err)}).`);
  } finally {
    syncing = false;
    chip?.refresh();
    void syncTracksNow();
  }
  if (liveDirty) scheduleLive();
}
window.setInterval(() => syncFailed && void syncWithSheet(), LIVE_RETRY);
// En revenant sur l'application (autre onglet, téléphone rallumé…) : on regarde si le plan a changé ailleurs.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - lastSync > 60_000) void syncWithSheet();
  // En quittant : on envoie tout de suite ce qui n'est pas encore parti.
  if (document.visibilityState === 'hidden') {
    void (async () => {
      if (saveTimer !== undefined) await saveNow();
      await liveSave();
      if (autoBackupReady()) await autoBackup();
    })();
  }
});

/** Petit message en bas de l'écran, qui s'efface tout seul (avec un bouton, si on en donne un). */
function showNotice(text: string, ms = 8000, action?: { label: string; run(): void }): HTMLElement {
  document.querySelector('.sync-notice')?.remove();
  const n = el('div', { class: 'sync-notice', role: 'status' }, icon('history', 16), el('span', {}, text));
  if (action)
    n.append(
      button(action.label, action.label, () => {
        n.remove();
        action.run();
      }),
    );
  document.body.append(n);
  setTimeout(() => n.remove(), ms);
  return n;
}

/** Après une suppression : « Annuler » à portée de main, tant qu'on n'a rien modifié d'autre. */
let undoNotice: HTMLElement | undefined;
function offerUndo(name: string): void {
  undoNotice = showNotice(`« ${name} » supprimé du plan.`, 9000, { label: 'Annuler', run: () => store.undo() });
}
store.onEdit(() => {
  undoNotice?.remove();
  undoNotice = undefined;
});


/** Ouvre un projet complet (fichier ou sauvegarde du tableur). */
async function loadProject(project: ReturnType<typeof makeProject>): Promise<void> {
  const s = findStation(project.stationId);
  if (s && s.id !== station.id) {
    station = s;
    localStorage.setItem(STORAGE_KEY, s.id);
    planMap.flyTo(s);
    (document.getElementById('station-select') as HTMLSelectElement).value = s.id;
  }
  editor.select(undefined);
  readGame(project);
  store.reset(project.features, project.deletedOsm);
  viewSection.apply(project.settings);
  perspective.view?.apply(viewSection.perspective);
  styleSection.apply(project.style);
  await saveNow();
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
  syncBubbles();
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
    // Version Windows : les lignes du registre gardées en fichier, si cet appareil ne les a plus.
    await files?.restore().catch(() => 0);
    const saved = await loadSavedProject(s.id);
    readGame(saved);
    viewSection.apply(saved?.settings);
    perspective.view?.apply(viewSection.perspective);
    styleSection.apply(saved?.style);
    lastSaved = saved?.savedAt;
    if (saved) {
      store.reset(saved.features, saved.deletedOsm);
      panel.setStatus(`${saved.features.length} objets`);
      panel.setProjectStatus(`Projet repris (modifié le ${new Date(saved.savedAt).toLocaleString('fr-FR')})`);
    } else if (!mayEdit && canWrite(opsModel.sheet) && navigator.onLine) {
      // Le plan vient du tableur, juste après (les données OpenStreetMap seulement s'il n'y en a pas).
      panel.setStatus('Chargement du plan…');
      store.reset([]);
    } else {
      panel.setStatus('Chargement des données…');
      store.reset(await downloadOsm(s.bbox, false));
      panel.setProjectStatus('Nouveau projet : vos modifications seront enregistrées automatiquement.');
    }
  } catch (err) {
    panel.setStatus(err instanceof Error ? err.message : String(err), 'error');
  } finally {
    loading = false;
    // La vue en perspective attendait peut-être la station.
    perspective.invalidate();
  }
  // Le plan de la station a peut-être changé sur un autre appareil : on le reprend du tableur.
  await syncWithSheet();
  if (!mayEdit && station === s && !store.toCollection().features.length) {
    try {
      loading = true;
      store.reset(await downloadOsm(s.bbox, false));
    } catch (err) {
      showNotice(`Le plan n’a pas pu être chargé (${err instanceof Error ? err.message : String(err)}). Rechargez la page.`);
    } finally {
      loading = false;
    }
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
      JSON.stringify(currentProject()),
      'application/json',
    );
  },
  async onOpenFile(file) {
    try {
      await loadProject(parseProject(await file.text()));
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

// Rubriques « Style » et « Vue » du panneau de l'éditeur.
const viewSection = new ViewSection(planMap, () => scheduleSave());
const styleSection = new StyleSection(planMap, () => scheduleSave());
viewSection.beforeCapture = () => editor.select(undefined);
viewSection.storeKey = () => `compose/${station.id}`;
// Légende de la page composée : les éléments visibles qui existent vraiment sur le plan.
viewSection.legendEntries = () => {
  const present = new Set(onPlan(store.toCollection()).features.map((f) => `${f.properties.layer}/${f.properties.kind}`));
  return CALQUES.filter((c) => c.group !== 'Affichage' && planMap.isVisible(c.id)).flatMap((c) =>
    // Parcours d'orientation : une ligne par parcours affiché, dans sa couleur.
    c.id === 'orienteering' ? orient.legendEntries() : (c.items ?? [])
      .filter((i) => i.kind !== 'clearing' && planMap.isKindVisible(c.id, i.kind) && present.has(`${c.id}/${i.kind}`))
      .map((i) => ({ label: i.label, color: i.color, icon: i.icon, dashed: i.dashed })),
  );
};
// « Plan des secteurs » (impression) : l'emprise de chaque secteur dessiné.
viewSection.domainOf = () => station.bbox;
viewSection.sectorBoxes = () => {
  const drawn = sectorsOf(store.toCollection().features).map((sec) => {
    const pts = (sec.geometry.type === 'Polygon' ? [sec.geometry.coordinates] : sec.geometry.type === 'MultiPolygon' ? sec.geometry.coordinates : []).flat(2);
    return { name: sec.name, pts: pts.map((p) => [p[0], p[1]] as [number, number]) };
  });
  // Sans zone dessinée : l'emprise des pistes et remontées de chaque secteur préréglé.
  const sectors = drawn.length
    ? drawn
    : bySector(opsModel.targets.filter((t) => t.named && t.sector)).map((g) => ({
        name: g.sector,
        pts: g.targets.flatMap((t) => t.featureIds.flatMap((id) => coordsOf(store.get(id)?.geometry))),
      }));
  return sectors
    .filter((s) => s.pts.length)
    .map((s) => {
      const xs = s.pts.map((p) => p[0]);
      const ys = s.pts.map((p) => p[1]);
      return { name: s.name, bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as [number, number, number, number] };
    });
};
/** Tous les points d'une géométrie. */
function coordsOf(g: Geometry | undefined): [number, number][] {
  const out: [number, number][] = [];
  const walk = (c: unknown): void => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === 'number') out.push([c[0], c[1] as number]);
    else c.forEach(walk);
  };
  if (g && g.type !== 'GeometryCollection') walk(g.coordinates);
  return out;
}
panel.tabs.add({ id: 'style', label: 'Style', title: 'Thème graphique, couleurs, taille des textes et des pictos', icon: 'palette' }, styleSection.root);
panel.tabs.add({ id: 'vue', label: 'Vue', title: 'Vue 3D, ambiance, cadrages, composer et imprimer le plan', icon: 'camera' }, viewSection.root);
planMap.onTreesStatus = (msg) => panel.setViewStatus(msg);
planMap.onLegendChange(() => scheduleSave());

const toolbar = new Toolbar(mapEl, {
  onTool: (id) => editor.setTool(id),
  onUndo: () => store.undo(),
  onRedo: () => store.redo(),
  onHelp: showShortcuts,
});

const editor = new Editor(planMap, store, {
  onSelect: () => {
    inspector.render();
    syncBubbles();
  },
  onToolChange: (tool) => {
    toolbar.setTool(tool);
    const hint = orient.hintFor(tool);
    if (hint) toolbar.setHint(hint);
  },
  onShapeEdit: (editing) => {
    inspector.render();
    toolbar.root.classList.toggle('disabled', editing);
  },
  onMessage: (msg) => toolbar.setHint(msg),
  onVertex: (info) => vertexPalette.render(info),
  onDelete: (f) => {
    const { name, layer, kind } = f.properties;
    offerUndo(name || (SCHEMA[layer].kinds.find((k) => k.kind === kind)?.label ?? SCHEMA[layer].label));
  },
});
const inspector = new Inspector(mapEl, store, editor);
// Parcours d'orientation : numérotation des balises posées et rubrique du panneau.
const orient = new OrientSection(store, editor, planMap);
editor.prepare = (f) => orient.prepare(f);
inspector.orientFields = (id, field) => orient.inspectorFields(id, field);
orient.onHint = (text) => toolbar.setHint(text);
panel.tabs.add({ id: 'orientation', label: 'Orientation', title: 'Parcours d’orientation : balises numérotées, départ, arrivée, fiche', icon: 'compass' }, orient.root);
const vertexPalette = new VertexPalette(mapEl, editor);
toolbar.setTool(editor.tool);
toolbar.setHistory(false, false);

/** Cadre la carte sur des objets importés. */
function fitTo(features: { geometry: import('geojson').Geometry }[], maxZoom = 16): void {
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
  planMap.map.fitBounds([w, s, e, n], { padding: 60, maxZoom, freezeElevation: true });
}

// ---------- Recherche sur la carte ----------
const search = new SearchBox(
  mapEl,
  () => store.toCollection().features as EditableFeature[],
  (hit) => {
    const features = hit.ids.flatMap((id) => store.get(id) ?? []);
    if (!features.length) return;
    // Un objet dans un calque masqué : on le remontre, sinon la carte irait vers du vide.
    const layer = hit.layer as CalqueId;
    if (!planMap.isVisible(layer)) planMap.setVisible(layer, true);
    if (!planMap.isKindVisible(layer, hit.kind)) planMap.setKindVisible(layer, hit.kind, true);
    fitTo(features, features[0].geometry.type === 'Point' ? 17 : 16);
    if (editor.active) {
      if (editor.shapeEditId) return;
      if (editor.tool.id !== 'select') editor.setTool('select');
      editor.select(hit.ids[0]);
      return;
    }
    const key = document.body.classList.contains('mode-ops') ? targetKey(features[0].properties) : undefined;
    if (key && opsModel.isTracked(key)) opsPanel.showInList(key);
    // Ailleurs, l'objet est surligné quelques secondes.
    planMap.highlight(hit.ids[0]);
    window.setTimeout(() => editor.selectedId === undefined && planMap.highlight(undefined), 5000);
  },
);
store.onChange(() => search.invalidate());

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
  const ctrl = e.ctrlKey || e.metaKey;
  // Une fenêtre est ouverte par-dessus (mise en page, utilisateurs…) : elle a la main.
  if (document.querySelector('dialog[open], .flat-dialog, .ops-full:not([hidden])')) return;
  const onMap = ['mode-home', 'mode-perspective', 'mode-game'].every((m) => !document.body.classList.contains(m));
  if (onMap && ((ctrl && e.key.toLowerCase() === 'k') || (e.key === '/' && !target.closest('input, select, textarea')))) {
    search.focus();
    e.preventDefault();
    return;
  }
  if (target.closest('input, select, textarea') || !editor.active) return;
  if (ctrl && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    if (!editor.shapeEditId && (!editor.tool.shape || editor.tool.keep)) store.undo();
    e.preventDefault();
  } else if (ctrl && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
    if (!editor.shapeEditId && (!editor.tool.shape || editor.tool.keep)) store.redo();
    e.preventDefault();
  } else if (e.key === 'Escape') {
    if (editor.shapeEditId) editor.cancelShapeEdit();
    else if (editor.tool.shape) editor.setTool('select');
    else editor.select(undefined);
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && editor.selectedId && !editor.shapeEditId) {
    editor.deleteSelected();
    e.preventDefault();
  } else if (ctrl && e.key.toLowerCase() === 'd' && editor.selectedId) {
    editor.duplicateSelected();
    e.preventDefault();
  } else if (e.key === '?') showShortcuts();
  else if (!ctrl && !e.altKey && !editor.shapeEditId) {
    const tool = toolForKey(e.key);
    if (tool) editor.setTool(tool);
  }
});
window.addEventListener('beforeunload', () => {
  if (saveTimer !== undefined) void saveNow();
});

// ---------- Barre du haut ----------
// Bouton pour replier le panneau de gauche (utile sur tablette), logo, onglets, domaine.
const topbar = document.getElementById('topbar')!;
const toggle = button('', 'Afficher / masquer le panneau de gauche', () => {
  document.body.classList.toggle('panel-hidden');
  planMap.map.resize();
}, 'panel-toggle', 'panel-left');
const logo = el('span', { class: 'logo' }, icon('mountain-snow', 22));
const brand = el('button', { type: 'button', class: 'brand', title: 'Accueil', 'aria-label': 'Accueil' }, logo, el('strong', {}, 'Plan des Pistes'), el('span', {}, 'Editor'));
brand.addEventListener('click', () => setMode('home'));
const tabs = el('nav', { id: 'tabs', role: 'tablist', 'aria-label': 'Onglets' });
const domainChip = el('span', { class: 'domain-chip', title: 'Domaine skiable géré' }, icon('map-pin', 15), el('span', {}, station.name));
const session = adminSession();
const logout = button('', `Se déconnecter${session ? ` (${session.name ?? session.id}${session.rights ? `, ${profileName(session.rights)}` : ''})` : ''}`, () => {
  const waits = chip?.waiting && !linked() ? ' Ce qui n’est pas encore envoyé au tableur reste sur cet appareil et partira à votre prochaine connexion.' : '';
  if (!confirm(`Se déconnecter de cet appareil ? Il faudra l’identifiant et le mot de passe pour revenir.${waits}`)) return;
  void (async () => {
    // Ce qui n'est pas encore parti dans le tableur part avant la déconnexion.
    if (saveTimer !== undefined) await saveNow();
    await syncTracksNow();
    if (backupDirty && canWrite(opsModel.sheet) && navigator.onLine) await backupToSheet();
    logOut();
    location.reload();
  })();
}, 'logout-btn', 'log-out');
topbar.append(
  toggle,
  brand,
  tabs,
  el('div', { class: 'topbar-space' }),
  domainChip,
  ...(isAdmin(session)
    ? [button('', 'Utilisateurs : donner accès à d’autres personnes', () => (canWrite(opsModel.sheet) ? openUsers(opsModel.sheet!) : showNotice('Reliez d’abord le tableur (Ouverture des pistes → Tableur).')), 'logout-btn', 'users')]
    : []),
  logout,
);
if (session?.legacy)
  setTimeout(
    () =>
      showNotice(
        'Le script du tableur est ancien : seul le mot de passe est vérifié, pas l’identifiant. Mettez-le à jour (Ouverture des pistes → Tableur → Copier le script).',
        15000,
      ),
    1500,
  );

// ---------- Onglet « Ouverture des pistes » ----------
const opsModel = new OpsModel(!can('ops') && !mayEdit);

// ---------- Sans réseau : ce qui attend d'être envoyé, et les fichiers de la version Windows ----------
/** Le tableur est-il joignable (d'après le dernier essai) ? */
const linked = (): boolean => navigator.onLine && sheetReachable() !== false;
const allSessions = async () => (await listSessions()) as SyncedSession[];
const desktop = bureau();
if (desktop) {
  // Chaque utilisateur a son dossier ; l'admin, celui du haut.
  files = new BackupFiles(inFolder(desktop, session?.rights ? session.id : ''), {
    station: () => opsModel.station,
    entries: () => (opsModel.readOnly ? Promise.resolve([]) : opsModel.entries()),
    importLog: (csv) => opsModel.importLog(csv),
    state: () => (opsModel.readOnly ? [] : opsModel.stateRows()),
    tracks: allSessions,
    plan: () => (mayEdit && !loading ? JSON.stringify(currentProject()) : undefined),
  });
  opsModel.onLog(() => files?.touch('log'));
  opsModel.onChange(() => files?.touch('state'));
  if (can('tracker')) files.touch('tracks');
  desktop.onClosing(async () => {
    if (saveTimer !== undefined) await saveNow();
    await files?.flush();
    if (!linked() || !(await pendingWork().then(pendingCount))) return;
    // Quelques secondes pour envoyer ; sinon, ce sera à la prochaine ouverture.
    await Promise.race([sendAll(), new Promise((r) => setTimeout(r, 8000))]);
    await files?.flush();
  });
}
async function pendingWork(): Promise<PendingWork> {
  if (!canWrite(opsModel.sheet)) return { lines: 0, plan: false, tracks: 0 };
  return {
    lines: opsModel.readOnly ? 0 : (await opsModel.entries()).filter((e) => !e.synced).length,
    plan: mayEdit && autoBackupOn() && (liveDirty || liveBusy || changedHere(lastSaved, readMark(station.id))),
    tracks: tracksWaiting,
  };
}
async function sendAll(): Promise<void> {
  if (saveTimer !== undefined) await saveNow();
  await syncWithSheet();
  await syncTracksNow();
}
chip = new SyncChip({
  pending: pendingWork,
  linked,
  send: sendAll,
  importLog: (csv) => opsModel.importLog(csv),
  downloadLog: async () => download(`registre-${station.id}-complet.csv`, logToBackup(await opsModel.entries()), 'text/csv;charset=utf-8'),
  bureau: desktop,
  files,
});
logout.before(chip.element);
opsModel.onLog(() => chip?.refresh());
opsModel.onSync(() => chip?.refresh());
void countTracks();

const card: StatusCard = new StatusCard(mapEl, opsModel, {
  readOnly: false,
  onShowInList: (key) => opsPanel.showInList(key),
});
// Dans l'éditeur, les bulles se placent (rubrique « Bulles ») ; dans l'onglet Ouverture, on les touche pour changer le statut.
const bubbles = new BubbleLayer(planMap, {
  editable: false,
  onTap: (key, point) => (document.body.classList.contains('mode-ops') ? card.open(key, point) : bubbleSection.focus(key)),
  onMove: (key, at, idx) => opsModel.moveBubble(key, idx, at),
  // La bulle glisse le long du tracé de la piste (pour une zone : là où on la lâche).
  snap: (key, at) => snapToLines(geomsOf(opsModel.target(key)), at),
});
function geomsOf(t: OpsTarget | undefined) {
  return (t?.featureIds ?? []).flatMap((id) => {
    const f = store.get(id);
    return f ? [f.geometry] : [];
  });
}
/** Ajoute une pastille de plus sur la piste (en haut, en bas, puis entre les deux). */
function addExtraBubble(t: OpsTarget): void {
  const n = opsModel.state.targets[t.key]?.extra?.length ?? 0;
  if (!opsModel.addExtra(t.key, extraSpot(geomsOf(t), n, opsModel.state.targets[t.key]?.at ?? t.anchor)))
    alert(`${EXTRA_MAX + 1} pastilles au plus sur une même piste.`);
}
/** Supprime tous les tronçons d'une piste du plan (une seule étape « annuler »). */
/** Le secteur choisi à la main pour toute une piste (tous ses tronçons). */
function setSector(t: OpsTarget, sector: string | undefined): void {
  const list = t.featureIds.flatMap((id) => {
    const f = store.get(id);
    if (!f || (f.properties.sector ?? undefined) === sector) return [];
    const properties = { ...f.properties };
    if (sector) properties.sector = sector;
    else delete properties.sector;
    return [{ id, after: { ...f, properties } }];
  });
  if (list.length) store.batch(list);
}

/** Menu « Secteur » de la fiche : automatique (d'après la carte) ou choisi à la main. */
function sectorPicker(t: OpsTarget): HTMLElement {
  const manual = t.featureIds.map((id) => store.get(id)?.properties.sector).find((s) => s);
  const names = sectorNames(store.toCollection().features, station.sectors);
  if (manual && !names.includes(manual)) names.push(manual);
  const sel = el('select', { title: 'Secteur où cette piste est rangée dans les listes' });
  const auto = manual ? 'Automatique' : `Automatique${t.sector ? ` (${t.sector})` : ''}`;
  sel.append(el('option', { value: '' }, auto), ...names.map((n) => el('option', { value: n }, n)), el('option', { value: '*' }, 'Autre…'));
  sel.value = manual ?? '';
  sel.addEventListener('change', async () => {
    let v: string | undefined = sel.value;
    if (v === '*') v = (await askText('Nom du secteur'))?.trim() ?? '';
    if (v === '*' || (sel.value === '*' && !v)) {
      sel.value = manual ?? '';
      return;
    }
    setSector(t, v || undefined);
  });
  return el('label', { class: 'inspector-sector' }, el('span', {}, 'Secteur'), sel);
}

function deleteTarget(t: OpsTarget): void {
  const n = t.featureIds.length;
  const what = t.family === 'remontee' ? 'la remontée' : 'la piste';
  if (!confirm(`Supprimer ${what} « ${t.name} » du plan${n > 1 ? ` (ses ${n} tronçons)` : ''} ? (« Annuler » la remet.)`)) return;
  if (editor.selectedId && t.featureIds.includes(editor.selectedId)) editor.select(undefined);
  store.batch(t.featureIds.map((id) => ({ id, after: null })));
  offerUndo(t.name);
}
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
  reveal() {
    document.body.classList.remove('panel-hidden');
    panel.tabs.show('bulles');
  },
  addExtra: addExtraBubble,
  deleteTarget,
});
panel.tabs.add({ id: 'bulles', label: 'Bulles', title: 'Bulles d’ouverture des pistes : pistes suivies, place des bulles', icon: 'circle-check' }, bubbleSection.root);
/** Les bulles sont toutes sur la carte dans la rubrique « Bulles » (et dans l'onglet Ouverture). */
function bubblesShown(): boolean {
  if (document.body.classList.contains('mode-tracker')) return false;
  const ops = document.body.classList.contains('mode-ops');
  return ops || (panel.tabs.current === 'bulles' && !document.body.classList.contains('panel-hidden'));
}
function syncBubbles(): void {
  const all = bubblesShown();
  bubbles.setVisible(all);
  bubbleSection.setActive(!document.body.classList.contains('mode-ops') && panel.tabs.current === 'bulles');
  // Dans l'éditeur, la piste sélectionnée montre sa bulle (on peut la faire glisser).
  const id = editor.selectedId;
  const f = id ? store.get(id) : undefined;
  const focus = !all && f && editor.active ? targetKey(f.properties) : undefined;
  bubbles.setFocus(focus);
  if (focus && focus !== lastFocus && opsModel.isTracked(focus)) requestAnimationFrame(() => revealBubble(focus));
  lastFocus = focus;
}
let lastFocus: string | undefined;

/** Si la fiche cache la bulle (écran étroit, tablette), on décale la carte pour la montrer à côté. */
function revealBubble(key: string): void {
  const at = bubbles.positionOf(key);
  if (!at || inspector.root.hidden) return;
  const map = planMap.map;
  const p = map.project(at);
  const box = inspector.root.getBoundingClientRect();
  const m = mapEl.getBoundingClientRect();
  // Téléphone : la fiche est en bas, sur toute la largeur. Panneau replié, elle couvre le bas de la carte.
  if (box.width > m.width - 20) {
    const free = box.top - m.top;
    if (p.y > free - 40) map.panBy([0, p.y - free / 2], { duration: 500 });
    return;
  }
  const left = box.left - m.left - 30;
  const right = box.right - m.left + 30;
  const bottom = box.bottom - m.top + 30;
  if (p.x < left || p.x > right || p.y > bottom) return;
  // Place libre à gauche de la fiche (sinon en dessous).
  const target = left > 80 ? { x: left / 2, y: p.y } : { x: p.x, y: Math.min(m.height - 60, bottom + 40) };
  map.panBy([p.x - target.x, p.y - target.y], { duration: 500 });
}
panel.tabs.onChange(() => syncBubbles());
toggle.addEventListener('click', () => syncBubbles());

// Fiche d'une piste : la suivre (ou non) dans l'onglet « Ouverture des pistes ».
inspector.extra = (id) => {
  const f = store.get(id);
  const key = f ? targetKey(f.properties) : undefined;
  if (!f || !key) return null;
  const t = opsModel.target(key);
  if (!t) {
    return el(
      'div',
      { class: 'inspector-ops' },
      el('p', { class: 'inspector-help' }, `Hors du domaine ${OPS_STATIONS[0]?.name ?? ''} : l’ouverture de cette piste n’est pas gérée ici.`),
    );
  }
  const lift = t.family === 'remontee';
  const what = lift ? 'cette remontée' : 'cette piste';
  // Supprimer la piste entière (tous ses tronçons), pas seulement le tronçon touché.
  const delAll =
    t.featureIds.length > 1
      ? button(
          `Supprimer toute ${lift ? 'la remontée' : 'la piste'} (${t.featureIds.length} tronçons)`,
          `Supprimer du plan tous les tronçons « ${t.name} »`,
          () => deleteTarget(t),
          'danger',
          'trash',
        )
      : '';
  if (!opsModel.isTracked(key)) {
    return el(
      'div',
      { class: 'inspector-ops' },
      button(
        `Suivre l’ouverture de ${what}`,
        'Ajouter la piste à l’onglet « Ouverture des pistes » : sa bulle apparaît sur la carte',
        () => {
          opsModel.setIncluded(key, true);
          requestAnimationFrame(() => revealBubble(key));
        },
        'primary',
        'circle-check',
      ),
      t.featureIds.length > 1 ? el('p', { class: 'inspector-help' }, `Les ${t.featureIds.length} tronçons « ${t.name} » sont suivis ensemble.`) : '',
      sectorPicker(t),
      delAll ? el('div', { class: 'inspector-actions' }, delAll) : '',
    );
  }
  const status = opsModel.state.targets[key]?.status ?? 'closed';
  const count = opsModel.bubbleCount(key);
  return el(
    'div',
    { class: 'inspector-ops' },
    sectorPicker(t),
    el(
      'p',
      { class: 'inspector-ops-status' },
      statusImg(status, 20, shapeOf(t)),
      el('span', {}, `Suivi${lift ? '' : 'e'} : ${statusLabel(status, t.family).toLowerCase()}`),
    ),
    el(
      'p',
      { class: 'inspector-help' },
      count > 1
        ? `${count} pastilles sur la carte : faites-les glisser le long du tracé pour les placer.`
        : 'Sa pastille est sur la carte : faites-la glisser le long du tracé pour la placer.',
    ),
    el(
      'div',
      { class: 'inspector-actions' },
      button('Pastille en plus', 'Ajouter une pastille sur ce même tracé (longue piste)', () => addExtraBubble(t), '', 'plus'),
      count > 1 ? button('Pastille en moins', 'Enlever la dernière pastille ajoutée', () => opsModel.removeExtra(key), '', 'x') : '',
      button('Remettre au milieu', 'Remettre la pastille principale au milieu du tracé', () => opsModel.setBubble(key, { at: null }), '', 'rotate-ccw'),
      button('Ne plus suivre', `Retirer ${what} de l’onglet « Ouverture des pistes »`, () => opsModel.setIncluded(key, false), '', 'eye-off'),
      delAll,
    ),
  );
};
opsModel.onChange(() => inspector.refreshExtra());
editor.blockPoint = (p) => bubbles.hit(p);
// ---------- Traqueur ----------
/** Les pistes (par nom) et remontées du domaine, avec leurs tracés, pour reconnaître la sortie. */
function trackPlan(): TrackPlan {
  return {
    // Les tronçons sans nom (liaisons) ne comptent pas comme des pistes.
    pistes: opsModel.targets.filter((t) => t.layer === 'pistes' && t.named && t.kind !== 'horspiste' && t.kind !== 'rando').map(wayOf),
    lifts: opsModel.targets.filter((t) => t.layer === 'lifts').map(wayOf),
  };
}
/** Une piste ou une remontée avec ses tracés (lignes). */
function wayOf(t: OpsTarget): TrackWay {
  const lines = t.featureIds.flatMap((id): Position[][] => {
    const g = store.get(id)?.geometry;
    if (!g) return [];
    if (g.type === 'LineString') return [g.coordinates];
    if (g.type === 'MultiLineString') return g.coordinates;
    // Une piste dessinée en zone (espace débutant) : son contour.
    if (g.type === 'Polygon') return g.coordinates.slice(0, 1);
    if (g.type === 'MultiPolygon') return g.coordinates.map((p) => p[0]);
    return [];
  });
  return { key: t.key, name: t.name, kind: t.kind, lines };
}
/** Panorama peint : le domaine, la vue de la carte, et ce qu'on peint sur le relief. */
viewSection.panoramaSource = () => ({
  domain: station.bbox,
  mapBounds: () => planMap.map.getBounds().toArray().flat() as [number, number, number, number],
  mapBearing: () => (planMap.map.getPitch() > 5 ? planMap.map.getBearing() : 180),
  // Le domaine skiable : l'emprise des pistes et remontées, avec une petite marge.
  skiArea: () => {
    syncTargets();
    let [w, so, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
    const [W, S, E, N] = station.bbox;
    for (const t of opsModel.targets) {
      if (t.layer !== 'pistes' && t.layer !== 'lifts') continue;
      for (const l of wayOf(t).lines)
        for (const [x, y] of l) {
          if (x < W || x > E || y < S || y > N) continue;
          w = Math.min(w, x);
          e = Math.max(e, x);
          so = Math.min(so, y);
          n = Math.max(n, y);
        }
    }
    if (!Number.isFinite(w)) return undefined;
    const mx = (e - w) * 0.12;
    const my = (n - so) * 0.12;
    return [w - mx, so - my, e + mx, n + my];
  },
  scene: (area) => {
    const fc = onPlan(store.toCollection());
    // Pistes et remontées retirées du plan (« Afficher sur le plan » décoché) : pas peintes.
    const drawn = (t: OpsTarget) => !t.featureIds.every((id) => store.get(id)?.properties.offPlan);
    const inArea = (lines: Position[][]) =>
      lines.some((l) => l.some((p) => p[0] >= area[0] && p[0] <= area[2] && p[1] >= area[1] && p[1] <= area[3]));
    const way = (t: OpsTarget) => {
      const w = wayOf(t);
      return { name: t.named ? t.name : '', kind: t.kind, lines: w.lines };
    };
    const polys = (f: (typeof fc.features)[number]): Position[][][] =>
      f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
    const lines = (f: (typeof fc.features)[number]): Position[][] =>
      f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [];
    const pointIn = (p: Position) => p[0] >= area[0] && p[0] <= area[2] && p[1] >= area[1] && p[1] <= area[3];
    const of = (layer: string) => fc.features.filter((f) => f.properties.layer === layer);
    const theme = findTheme(planMap.currentThemeId);
    // Les éléments masqués dans l'éditeur (calque ou sous-catégorie décochés) le sont aussi ici.
    const shown = (layer: CalqueId, kind: string) => planMap.isVisible(layer) && planMap.isKindVisible(layer, kind);
    return {
      area,
      pistes: opsModel.targets.filter((t) => t.layer === 'pistes' && drawn(t)).map(way).filter((w) => inArea(w.lines)),
      lifts: opsModel.targets.filter((t) => t.layer === 'lifts' && drawn(t)).map(way).filter((w) => inArea(w.lines)),
      forests: fc.features.filter((f) => f.properties.layer === 'forest' && !isClearing(f)).flatMap(polys),
      clearings: fc.features.filter(isClearing).flatMap(polys),
      sectors: sectorCenters(),
      ...(station.resort ? { resort: station.resort } : {}),
      buildings: of('buildings')
        .flatMap((f) => polys(f).map((p) => ({ ring: p[0], ...(f.properties.height ? { height: f.properties.height } : {}) })))
        .filter((b) => b.ring?.some(pointIn)),
      pois: of('pois')
        .filter((f) => f.geometry.type === 'Point' && shown('pois', f.properties.kind))
        .map((f) => ({ kind: f.properties.kind, at: (f.geometry as Point).coordinates }))
        .filter((p) => pointIn(p.at)),
      roads: of('roads').flatMap(lines).filter((l) => l.some(pointIn)),
      pylons: of('equipment')
        .filter((f) => f.properties.kind === 'pylon' && f.geometry.type === 'Point')
        .map((f) => (f.geometry as Point).coordinates),
      style: { casing: theme.casingColor, width: theme.pisteWidth },
    };
  },
});

/** Centre de chaque secteur (moyenne des points des pistes qui en font partie), dans l'ordre des listes. */
function sectorCenters(): { name: string; at: [number, number] }[] {
  const sums = new Map<string, { x: number; y: number; n: number; rank: number }>();
  for (const t of opsModel.targets) {
    if (t.layer !== 'pistes' || !t.sector) continue;
    const e = sums.get(t.sector) ?? { x: 0, y: 0, n: 0, rank: t.sectorRank ?? 99 };
    e.x += t.anchor[0];
    e.y += t.anchor[1];
    e.n++;
    sums.set(t.sector, e);
  }
  return [...sums.entries()]
    .sort((a, b) => a[1].rank - b[1].rank)
    .map(([name, e]) => ({ name, at: [e.x / e.n, e.y / e.n] }));
}

// ---------- Onglet Perspective ----------
const perspective = new LazyTab(
  document.getElementById('perspective')!,
  async () => {
    const { PerspectiveView } = await import('./panorama/perspectiveView');
    return () => {
      const view = new PerspectiveView(document.getElementById('perspective')!, {
        source: () => (loading ? undefined : viewSection.panoramaSource()),
        onChange: (s) => (viewSection.perspective = s),
        onCompose: (s) => {
          viewSection.perspective = s;
          void viewSection.openComposer(true);
        },
        fileName: () => `perspective-${station.id}`,
      });
      view.apply(viewSection.perspective);
      return view;
    };
  },
  'La vue en perspective se prépare…',
);
store.onChange(() => perspective.invalidate());

// ---------- Onglet Jeu ----------
/** Le domaine pour le jeu : pistes (zones et tracés), espaces ludiques, remontées, forêts. */
function gameSource(): GameSource | undefined {
  const fc = store.toCollection();
  if (!fc.features.length) return undefined;
  const groups = new Map<string, GamePiste>();
  let anon = 0;
  for (const f of fc.features) {
    const { layer, kind, name } = f.properties;
    const g = f.geometry;
    const fun = layer === 'fun';
    if (layer !== 'pistes' && !fun) continue;
    // Les itinéraires de ski de randonnée se montent : pas une descente.
    if (kind === 'rando') continue;
    const areas = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    const lines = fun ? [] : g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    if (!areas.length && !lines.length) continue;
    const k = fun ? `fun:${kind}` : kind;
    const key = name ? `${k}|${name}` : `#${anon++}`;
    const p = groups.get(key) ?? { name: name ?? '', kind: k, areas: [], lines: [] };
    p.areas.push(...areas);
    p.lines.push(...lines);
    groups.set(key, p);
  }
  const lineOf = (g: Geometry): Position[] | undefined =>
    g.type === 'LineString' ? g.coordinates : g.type === 'MultiLineString' ? g.coordinates.flat() : undefined;
  return {
    area: station.bbox,
    pistes: [...groups.values()],
    lifts: fc.features
      .filter((f) => f.properties.layer === 'lifts')
      .flatMap((f) => {
        const line = lineOf(f.geometry);
        const seats = Number(f.properties.seats);
        return line ? [{ name: f.properties.name ?? '', kind: f.properties.kind, line, ...(seats > 0 ? { seats } : {}) }] : [];
      }),
    forests: fc.features
      .filter((f) => f.properties.layer === 'forest' && !isClearing(f))
      .flatMap((f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [])),
    cannons: fc.features.flatMap((f) => {
      const { layer, kind, height, name, ref } = f.properties;
      if (layer !== 'equipment' || (kind !== 'snow_cannon' && kind !== 'snow_lance') || f.geometry.type !== 'Point') return [];
      // Le numéro du canon (« 57 ») est gardé à part ; sinon dans son nom (« BP179 »).
      const label = ref !== undefined && ref !== '' ? String(ref) : typeof name === 'string' ? name : undefined;
      return [{ coord: f.geometry.coordinates, kind, height: typeof height === 'number' ? height : undefined, name: label }];
    }),
    // Les ancrages de treuil : là où la dameuse accroche son câble.
    anchors: fc.features.flatMap((f) => {
      const { layer, kind, name, ref, note } = f.properties;
      if (layer !== 'equipment' || kind !== 'winch_anchor' || f.geometry.type !== 'Point') return [];
      const label = ref !== undefined && ref !== '' ? String(ref) : typeof name === 'string' ? name : '';
      return [{ coord: f.geometry.coordinates, name: label, ...(typeof note === 'string' && note ? { note } : {}) }];
    }),
    // Les filets de protection et les barrières à neige dessinés sur le plan.
    fences: fc.features.flatMap((f) => {
      const { layer, kind } = f.properties;
      if (layer !== 'equipment' || (kind !== 'net' && kind !== 'snow_fence')) return [];
      const g = f.geometry;
      const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : g.type === 'Polygon' ? g.coordinates : [];
      return lines.filter((l) => l.length > 1).map((line) => ({ line, kind }));
    }),
    // Les services et locaux techniques du plan : un panneau à leur emplacement.
    signs: fc.features.flatMap((f) => {
      const { layer, kind, name } = f.properties;
      if (f.geometry.type !== 'Point') return [];
      const type =
        layer === 'pois'
          ? (POI_CATEGORIES as Record<string, { label: string; color: string }>)[kind]
          : layer === 'equipment' && (kind === 'snow_plant' || kind === 'transformer')
            ? EQUIPMENT[kind]
            : undefined;
      return type ? [{ coord: f.geometry.coordinates, label: name || type.label, color: type.color, kind }] : [];
    }),
    // Les sommets et les cols : des repères sur la carte des départs.
    peaks: fc.features.flatMap((f) => {
      const { layer, name, ele } = f.properties;
      if (layer !== 'peaks' || !name || f.geometry.type !== 'Point') return [];
      return [{ coord: f.geometry.coordinates, name, ...(Number(ele) > 0 ? { ele: Number(ele) } : {}) }];
    }),
    // Les bâtiments de l'Éditeur, avec leur hauteur.
    buildings: fc.features
      .filter((f) => f.properties.layer === 'buildings')
      .flatMap((f) => {
        const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
        const h = Number(f.properties.height);
        const { kind, name } = f.properties;
        return polys.map((p) => ({ ring: p[0], kind, ...(name ? { name } : {}), ...(h > 0 ? { height: h } : {}) }));
      }),
  };
}
const game = new LazyTab(
  document.getElementById('game')!,
  async () => {
    const { GameView } = await import('./game/gameView');
    return () => new GameView(document.getElementById('game')!, {
      source: gameSource,
      stationId: () => station.id,
      snowparks: gamePart('snowparks'),
      guns: gamePart('guns'),
      map: { read: gamePart('gameMap').read, ...(mayMap ? { write: gamePart('gameMap').write } : {}) },
      newsRead: () => flagNews(),
    });
  },
  'Le jeu se prépare…',
);
let gameTimer: number | undefined;
store.onChange(() => {
  window.clearTimeout(gameTimer);
  gameTimer = window.setTimeout(() => game.invalidate(), 1500);
});
let planCache: { at: number; plan: TrackPlan } | undefined;
const tracker = new TrackerPanel(document.getElementById('tracker-panel')!, {
  layer: new TrackLayer(planMap),
  // Le plan change rarement pendant une sortie : on le garde une minute.
  plan: () => {
    if (!planCache || Date.now() - planCache.at > 60_000) planCache = { at: Date.now(), plan: trackPlan() };
    return planCache.plan;
  },
  stationId: () => station.id,
  sessionsChanged: () => {
    files?.touch('tracks');
    void countTracks();
    void syncTracksNow();
  },
});
store.onChange(() => (planCache = undefined));

const opsPanel = new OpsPanel(document.getElementById('ops-panel')!, opsModel, {
  planMap,
  bubbles,
  stationId: () => station.id,
  stationName: () => station.name,
  cadrages: () => viewSection.current.cadrages,
  async publishPlan() {
    const cfg = opsModel.sheet;
    if (!cfg) return 'Reliez d’abord un tableur (adresse du script et mot de passe).';
    try {
      const plan = packPlan(currentProject());
      await sheetPost(cfg, { action: 'plan', station: station.id, plan });
      await opsModel.syncNow();
      return `Plan publié (${Math.round(plan.length / 1024)} ko) : les écrans des autres appareils l’affichent sous 15 minutes (ou en rechargeant la page).`;
    } catch (err) {
      return `Publication impossible : ${err instanceof Error ? err.message : String(err)}`;
    }
  },
  backupNow: backupToSheet,
  openBackups: () => void chip?.open(),
  async restoreBackup(id) {
    const cfg = opsModel.sheet;
    if (!cfg) return 'Reliez d’abord un tableur.';
    try {
      const project = parseProject(JSON.stringify(await sheetRestore(cfg, station.id, id)));
      // Le projet actuel est d'abord mis de côté dans le tableur (on peut revenir en arrière).
      if (mayEdit) await sendBackup(cfg);
      await loadProject(project);
      if (liveMode) {
        // Elle devient le projet actuel du tableur (envoyée dans quelques secondes).
        liveDirty = true;
        scheduleLive();
      } else {
        // Cet appareil a maintenant cette sauvegarde : on ne la renvoie pas.
        backupDirty = false;
        window.clearTimeout(backupTimer);
        writeMark(station.id, { id, at: Date.now() });
      }
      return `Sauvegarde reprise (${project.features.length} objets).`;
    } catch (err) {
      return `Reprise impossible : ${err instanceof Error ? err.message : String(err)}`;
    }
  },
});
opsModel.onChange(() => bubbles.update(opsModel.targets, opsModel.state));
// La liste des pistes suit le plan ; chaque modification d'une piste est notée au registre.
let targetsTimer: number | undefined;
const readTargets = () => {
  targetsTimer = undefined;
  opsModel.setFeatures(store.toCollection().features);
};
store.onChange(() => {
  window.clearTimeout(targetsTimer);
  targetsTimer = window.setTimeout(readTargets, 150);
});
/** Met la liste des pistes à jour tout de suite, si le plan vient de changer. */
function syncTargets(): void {
  if (targetsTimer === undefined) return;
  window.clearTimeout(targetsTimer);
  readTargets();
}
store.onEdit((changes) => opsModel.logEdits(changes));

// ---------- Page d'accueil ----------
const homeCards: Record<Exclude<Mode, 'home'>, Omit<HomeCard, 'id' | 'icon' | 'title'>> = {
  editor: {
    text: 'Dessiner les pistes, les remontées, les canons, les filets et les bâtiments du plan.',
    info: () => (lastSaved ? { text: `Plan enregistré ${whenText(lastSaved)}` } : undefined),
  },
  perspective: { text: 'La grande vue peinte de toute la station, à régler puis à imprimer.' },
  ops: {
    text: 'Ouvrir et fermer les pistes, tenir le registre et animer les écrans de la station.',
    action: { label: 'Liste en plein écran', icon: 'expand', run: () => opsPanel.openFull() },
    info: () => {
      const tracked = opsModel.tracked;
      const count = (list: OpsTarget[]) => ({ all: list.length, open: list.filter((t) => ['open', 'partial'].includes(statusOf(opsModel.state, t.key))).length });
      const text = openingText(count(tracked.filter((t) => t.family !== 'remontee')), count(tracked.filter((t) => t.family === 'remontee')));
      return text ? { text, percent: openPercent(opsModel.state, tracked) } : undefined;
    },
  },
  tracker: {
    text: 'Enregistrer une sortie avec le GPS du téléphone, la revoir et suivre ses statistiques.',
    action: {
      label: 'Démarrer une sortie',
      icon: 'play',
      run: () => {
        setMode('tracker');
        tracker.startNow();
      },
    },
    info: async () => {
      if (trackUnderWay()) return { text: 'Une sortie est en cours sur cet appareil', live: true };
      const last = (await listSessions())[0];
      if (!last) return undefined;
      const km = last.summary ? ` · ${(last.summary.distanceSki / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km skiés` : '';
      return { text: `Dernière sortie ${whenText(last.start, false)}${km}` };
    },
  },
  game: {
    text: 'Skier, damer ou produire la neige en 3D, sur tout le domaine et ses remontées.',
    info: () => {
      const n = unread().length;
      return n ? { text: `${newsCount(n)} à découvrir`, fresh: true } : undefined;
    },
  },
};

/** « aujourd'hui à 14:32 », « hier », « le 24 décembre ». */
function whenText(t: number, hour = true): string {
  const d = new Date(t);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(new Date()) - day(d)) / 86_400_000);
  const at = hour ? ` à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : '';
  if (ago === 0) return `aujourd’hui${at}`;
  if (ago === 1) return `hier${at}`;
  return `le ${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', ...(ago > 300 ? { year: 'numeric' } : {}) })}${at}`;
}

type Mode = 'home' | 'editor' | 'perspective' | 'ops' | 'tracker' | 'game';
const MODE_KEY = 'plan-des-pistes:onglet';
const tabButtons = new Map<Mode, HTMLButtonElement>();
/** La partie de l'application dont dépend chaque onglet (droits de l'utilisateur). */
const MODE_PART: Record<Exclude<Mode, 'home'>, Part> = { editor: 'editor', perspective: 'editor', ops: 'ops', tracker: 'tracker', game: 'game' };
const MODES = [
  // [onglet, nom, nom court (téléphone), pictogramme]
  ['editor', 'Éditeur', 'Éditeur', 'pencil'],
  ['perspective', 'Perspective', 'Vue', 'mountain-snow'],
  ['ops', 'Ouverture des pistes', 'Pistes', 'circle-check'],
  ['tracker', 'Traqueur', 'Traqueur', 'locate'],
  ['game', 'Jeu', 'Jeu', 'gamepad'],
] as const;
const myModes = MODES.filter(([mode]) => can(MODE_PART[mode]));
/** L'accueil n'a de sens que s'il y a au moins deux parties entre lesquelles choisir. */
const hasHome = myModes.length > 1;
for (const [mode, label, short, glyph] of [...(hasHome ? [['home', 'Accueil', 'Accueil', 'house'] as const] : []), ...myModes]) {
  const b = el('button', { type: 'button', role: 'tab', 'aria-label': label, title: label, 'data-mode': mode });
  b.append(icon(glyph, 17), el('span', { class: 'tab-long' }, label), el('span', { class: 'tab-short' }, short));
  b.addEventListener('click', () => setMode(mode));
  tabs.append(b);
  tabButtons.set(mode, b);
}
const home = new HomeView(document.getElementById('home')!, {
  name: () => session?.name ?? '',
  place: station.name,
  open: (id) => setMode(id as Mode),
  cards: myModes.map(([id, title, , glyph]) => ({ id, title, icon: glyph, ...homeCards[id] })),
});
opsModel.onChange(() => home.refresh());
/** Un point sur l'onglet du jeu tant que ses nouveautés ne sont pas lues. */
function flagNews(): void {
  const b = tabButtons.get('game');
  if (!b) return;
  const n = unread().length;
  b.classList.toggle('fresh', n > 0);
  b.setAttribute('aria-label', n ? `Jeu, ${newsCount(n)}` : 'Jeu');
}
flagNews();

function setMode(mode: Mode): void {
  if (!tabButtons.has(mode)) return;
  localStorage.setItem(MODE_KEY, mode);
  const ops = mode === 'ops';
  const tracking = mode === 'tracker';
  const persp = mode === 'perspective';
  const playing = mode === 'game';
  const atHome = mode === 'home';
  for (const [m, b] of tabButtons) {
    b.classList.toggle('on', m === mode);
    b.setAttribute('aria-selected', String(m === mode));
  }
  if (mode !== 'editor') {
    // L'ouverture des pistes ne concerne que les domaines prévus (pour l'instant Superbagnères).
    if (ops && !station.ops && OPS_STATIONS[0]) changeStation(OPS_STATIONS[0].id);
    if (editor.shapeEditId) editor.cancelShapeEdit();
    if (editor.tool.id !== 'select') editor.setTool('select');
    if (editor.selectedId) editor.select(undefined);
  }
  if (!ops) card.close();
  editor.active = mode === 'editor';
  planMap.showGhosts(mode === 'editor');
  bubbles.setEditable(mode === 'editor');
  document.body.classList.toggle('mode-ops', ops);
  document.body.classList.toggle('mode-tracker', tracking);
  document.body.classList.toggle('mode-perspective', persp);
  document.body.classList.toggle('mode-game', playing);
  document.body.classList.toggle('mode-home', atHome);
  document.getElementById('panel')!.hidden = mode !== 'editor';
  document.getElementById('ops-panel')!.hidden = !ops;
  document.getElementById('tracker-panel')!.hidden = !tracking;
  tracker.setActive(tracking);
  perspective.setActive(persp);
  game.setActive(playing);
  home.setActive(atHome);
  syncBubbles();
  planMap.map.resize();
}
const savedMode = localStorage.getItem(MODE_KEY) as Mode | null;
// À l'ouverture : l'accueil (ou le dernier onglet utilisé, au choix) ; en rechargeant la page, on reste où l'on était.
const VISIT_KEY = 'plan-des-pistes:visite';
const firstVisit = !sessionStorage.getItem(VISIT_KEY);
sessionStorage.setItem(VISIT_KEY, '1');
const startMode: Mode | undefined =
  // Une sortie en cours : droit au traqueur.
  firstVisit && trackUnderWay() && tabButtons.has('tracker')
    ? 'tracker'
    : firstVisit && startsAtHome() && hasHome
      ? 'home'
      : savedMode && tabButtons.has(savedMode)
        ? savedMode
        : [...tabButtons.keys()][0];
// Une seule partie ouverte : pas besoin d'onglets ni de choix du domaine (à faire avant que la carte ne prenne sa taille).
document.body.classList.toggle('one-part', tabButtons.size <= 1);
const startOps = startMode === 'ops';
// Ouvert directement sur l'onglet Ouverture : on va tout de suite sur un domaine géré.
if (startOps && !station.ops && OPS_STATIONS[0]) changeStation(OPS_STATIONS[0].id);
else void openStation(station).finally(hideSplash);
if (startMode) setMode(startMode);
// L'accueil est prêt tout de suite ; une carte, quand le plan est chargé (6 secondes au plus).
if (startMode === 'home' || !startMode) hideSplash();
else setTimeout(hideSplash, 6000);
if (!startMode) {
  // Compte sans aucune partie ouverte : un mot d'explication, et rien d'autre.
  document.getElementById('side')!.hidden = true;
  showNotice('Votre compte n’a accès à aucune partie pour l’instant : demandez à la personne qui gère l’application.', 3_600_000);
}
// Pour les essais automatiques : « ?debug » dans l'adresse donne accès aux objets de l'app.
if (new URLSearchParams(location.search).has('debug'))
  Object.assign(window, {
    __plan: {
      planMap, store, editor, opsModel, bubbles, tracker, viewSection,
      get game() {
        return game.view;
      },
    },
  });
