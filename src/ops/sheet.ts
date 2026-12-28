/**
 * Liaison facultative avec un tableur Google Sheet, à travers un petit script
 * « Apps Script » que l'on installe soi-même dans le tableur (voir docs/registre-google-sheet.gs).
 *
 * - Envoi (POST, protégé par un mot de passe) : lignes du registre, état des pistes, plan publié.
 * - Lecture (GET, publique) : état des pistes et plan, pour les écrans de diffusion.
 *
 * Le corps est envoyé en « text/plain » : c'est ce qui permet au navigateur d'appeler
 * Google directement, sans demande d'autorisation préalable (CORS).
 */
import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import { DEFAULT_SHEET_URL } from '../stations';
import { LOG_COLUMNS, type LogEntry, logRow, type OpsState } from './status';

export interface SheetConfig {
  /** Adresse du script publié (https://script.google.com/macros/s/…/exec). */
  url: string;
  /** Mot de passe : celui du script pour l'admin, le sien pour un autre utilisateur. */
  key: string;
  /** Identifiant d'un utilisateur créé par l'admin (absent : l'admin). */
  login?: string;
}

const CONFIG_KEY = 'plan-des-pistes:sheet';

/** Marque « tableur délié volontairement » (on ne revient pas alors au tableur de la station). */
const UNLINKED = 'off';

/**
 * Tableur enregistré dans ce navigateur ; sinon celui de la station, relié d'office
 * (sans mot de passe : il reste à le taper une fois pour pouvoir écrire).
 */
export function loadSheetConfig(fallbackUrl: string | undefined = DEFAULT_SHEET_URL): SheetConfig | undefined {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (raw === UNLINKED) return undefined;
    const c = JSON.parse(raw ?? 'null') as SheetConfig | null;
    if (c && isSheetUrl(c.url)) return { url: c.url, key: c.key ?? '', ...(c.login ? { login: c.login } : {}) };
  } catch {
    /* rien d'enregistré de lisible */
  }
  return isSheetUrl(fallbackUrl) ? { url: fallbackUrl, key: '' } : undefined;
}

export function saveSheetConfig(c: SheetConfig | undefined): void {
  localStorage.setItem(CONFIG_KEY, c ? JSON.stringify(c) : UNLINKED);
}

/** Le mot de passe a été donné : on peut écrire dans le tableur. */
export const canWrite = (c: SheetConfig | undefined): boolean => !!c && c.key.length > 0;

/** Vérifie le mot de passe (sans rien écrire). */
export async function sheetPing(cfg: SheetConfig, fetchFn: typeof fetch = fetch): Promise<void> {
  await sheetPost(cfg, { action: 'ping' }, fetchFn);
}

/** Ce qui dit au script qui fait la demande. */
const signed = (cfg: SheetConfig, body: Record<string, unknown>) => JSON.stringify({ ...body, key: cfg.key, ...(cfg.login ? { login: cfg.login } : {}) });

/** On n'accepte que des adresses de scripts Google (rien d'autre ne reçoit les données). */
export function isSheetUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === 'script.google.com' || u.hostname === 'script.googleusercontent.com');
  } catch {
    return false;
  }
}

// ---------- Le tableur répond-il ? ----------

let reachable: boolean | undefined;
const reachListeners = new Set<(ok: boolean) => void>();

/**
 * Le tableur a-t-il répondu la dernière fois ? (undefined : pas encore demandé.) Plus sûr que
 * `navigator.onLine`, qui dit « en ligne » dès qu'un câble ou un wifi est branché, même sans Internet.
 */
export const sheetReachable = (): boolean | undefined => reachable;
/** Prévient quand le tableur redevient joignable, ou ne l'est plus. */
export const onReach = (fn: (ok: boolean) => void): void => void reachListeners.add(fn);

function setReach(ok: boolean): void {
  if (reachable === ok) return;
  reachable = ok;
  for (const fn of reachListeners) fn(ok);
}

/** Avec un réseau très faible, une demande peut rester sans fin : on l'abandonne et on réessaiera. */
const TIMEOUT = 120_000;

async function ask(fetchFn: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  try {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(TIMEOUT), ...init });
    setReach(true);
    return res;
  } catch (err) {
    setReach(false);
    throw err instanceof TypeError || (err instanceof DOMException && err.name === 'TimeoutError') ? new Error('pas de réseau') : err;
  }
}

interface Reply {
  ok: boolean;
  error?: string;
  [k: string]: unknown;
}

async function readReply(res: Response): Promise<Reply> {
  const text = await res.text();
  try {
    return JSON.parse(text) as Reply;
  } catch {
    // Google renvoie une page HTML quand le script n'est pas publié « pour tout le monde ».
    throw new Error('Réponse inattendue du tableur : vérifiez que le script est déployé en « Application Web », accès « Tout le monde ».');
  }
}

export async function sheetPost(cfg: SheetConfig, body: Record<string, unknown>, fetchFn: typeof fetch = fetch): Promise<Reply> {
  const res = await ask(fetchFn, cfg.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: signed(cfg, body),
    redirect: 'follow',
  });
  const r = await readReply(res);
  if (!r.ok) throw new Error(r.error ?? 'Le tableur a refusé l’envoi.');
  return r;
}

export async function sheetGet(url: string, params: Record<string, string>, fetchFn: typeof fetch = fetch): Promise<Reply> {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const r = await readReply(await ask(fetchFn, u.toString(), { redirect: 'follow' }));
  if (!r.ok) throw new Error(r.error ?? 'Lecture du tableur impossible.');
  return r;
}

/** Message envoyé au tableur : nouvelles lignes du registre et état actuel des pistes. */
export function logPayload(
  station: string,
  entries: LogEntry[],
  state: OpsState,
  states?: { name: string; type: string; sector: string; status: string; since: string; note: string }[],
) {
  return {
    action: 'log',
    station,
    columns: LOG_COLUMNS,
    rows: entries.map(logRow),
    state: JSON.stringify(state),
    ...(states ? { table: states } : {}),
  };
}

/** Le plan (projet complet) compressé, pour qu'un écran sur un autre appareil puisse l'afficher. */
export function packPlan(project: unknown): string {
  const gz = gzipSync(strToU8(JSON.stringify(project)), { level: 9 });
  let bin = '';
  for (let i = 0; i < gz.length; i += 0x8000) bin += String.fromCharCode(...gz.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function unpackPlan(b64: string): unknown {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return JSON.parse(strFromU8(gunzipSync(bytes)));
}

// ---------- Test de la liaison ----------

/** Version du script attendue (voir docs/registre-google-sheet.gs). */
export const SCRIPT_VERSION = 5;

/** Ce qui ne va pas dans l'adresse collée (ou undefined si elle a la bonne forme). */
export function sheetUrlProblem(raw: string): string | undefined {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return 'Ce n’est pas une adresse web complète (elle doit commencer par https://script.google.com/).';
  }
  if (u.hostname === 'docs.google.com')
    return 'C’est l’adresse du tableur lui-même. Il faut celle du script : dans Apps Script, « Déployer » → « Gérer les déploiements » → copier l’adresse « Application Web ».';
  if (u.hostname !== 'script.google.com') return 'L’adresse doit commencer par https://script.google.com/macros/s/…';
  if (/\/dev\/?$/.test(u.pathname))
    return 'C’est l’adresse de test (elle finit par /dev) : elle ne marche que pour vous, connecté à Google. Prenez celle du déploiement, qui finit par /exec.';
  if (!u.pathname.includes('/macros/'))
    return 'C’est l’adresse de l’éditeur de script. Il faut celle du déploiement : « Déployer » → « Gérer les déploiements » → adresse « Application Web » (elle finit par /exec).';
  if (!/\/exec\/?$/.test(u.pathname)) return 'L’adresse du script doit finir par /exec.';
  return undefined;
}

export interface DiagnosisStep {
  ok: boolean;
  text: string;
}

const ACCESS_HELP =
  'Dans Apps Script : « Déployer » → « Gérer les déploiements » → crayon (Modifier) → « Qui peut accéder » : « Tout le monde » (et non « Tout le monde avec un compte Google ») → Version : « Nouvelle version » → « Déployer ».';
const UPDATE_HELP =
  'Copiez le nouveau script (bouton « Copier le script »), collez-le à la place de l’ancien dans Apps Script (votre mot de passe y est déjà), enregistrez, puis « Déployer » → « Gérer les déploiements » → crayon → Version : « Nouvelle version » → « Déployer ».';

/**
 * Vérifie la liaison pas à pas et dit en clair ce qui ne va pas : adresse, accès
 * « Tout le monde », version du script, mot de passe.
 */
export async function diagnoseSheet(cfg: SheetConfig, station: string, fetchFn: typeof fetch = fetch): Promise<DiagnosisStep[]> {
  const steps: DiagnosisStep[] = [];
  const urlProblem = sheetUrlProblem(cfg.url);
  if (urlProblem) return [{ ok: false, text: urlProblem }];
  steps.push({ ok: true, text: 'Adresse du script : bonne forme (…/exec).' });

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    steps.push({ ok: false, text: 'Pas de connexion Internet sur cet appareil.' });
    return steps;
  }

  // 1. Lecture publique : le script répond-il à tout le monde ?
  let version = 0;
  try {
    const res = await fetchFn(cfg.url, { redirect: 'follow' });
    const text = await res.text();
    let r: Reply;
    try {
      r = JSON.parse(text) as Reply;
    } catch {
      steps.push({ ok: false, text: `Google renvoie une page web au lieu d’une réponse du script : l’accès n’est pas ouvert à « Tout le monde », ou le script n’est pas autorisé. ${ACCESS_HELP}` });
      return steps;
    }
    version = typeof r.version === 'number' ? r.version : 1;
    steps.push({ ok: true, text: `Le script répond (version ${version}).` });
  } catch {
    steps.push({
      ok: false,
      text: `Google refuse de répondre à l’application. Le plus souvent, l’accès du déploiement n’est pas « Tout le monde ». ${ACCESS_HELP} Vérifiez aussi que l’adresse copiée est complète.`,
    });
    return steps;
  }

  // 2. Écriture : le mot de passe est-il le bon, le script est-il à jour ?
  try {
    const r = await readReply(
      await fetchFn(cfg.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'ping', station, key: cfg.key }),
        redirect: 'follow',
      }),
    );
    if (r.error === 'Mot de passe incorrect.') {
      steps.push({
        ok: false,
        text: 'Mot de passe refusé : il doit être exactement celui écrit dans le script (MOT_DE_PASSE, majuscules et espaces compris). Si vous l’avez changé dans le script, il faut redéployer une « Nouvelle version ».',
      });
      return steps;
    }
    if (!r.ok || version < SCRIPT_VERSION) {
      const lacks =
        r.ok && version === 4
          ? 'on ne peut pas encore créer d’utilisateurs'
          : r.ok && version === 3
          ? 'les modifications ne partent dans le tableur que toutes les 5 minutes, au lieu de quelques secondes après chacune'
          : r.ok && version === 2
            ? 'l’identifiant admin n’est pas vérifié à la connexion'
            : 'les sauvegardes ne marcheront pas';
      steps.push({ ok: false, text: `Le script du tableur est une ancienne version : ${lacks}. ${UPDATE_HELP}` });
      return steps;
    }
    steps.push({ ok: true, text: 'Mot de passe accepté : l’envoi du registre et les sauvegardes sont possibles.' });
  } catch (err) {
    steps.push({ ok: false, text: `L’envoi vers le tableur échoue (${err instanceof Error ? err.message : String(err)}). ${ACCESS_HELP}` });
  }
  return steps;
}

// ---------- Sauvegardes du projet dans le tableur ----------

export interface SheetBackup {
  id: string;
  date: string;
  who: string;
  /** Taille en ko. */
  size: number;
  /** Nombre d'objets du plan. */
  count: number;
}

/** Envoie une sauvegarde du projet (compressée) ; les 20 dernières sont gardées par station. */
export async function sheetBackup(cfg: SheetConfig, station: string, project: unknown, meta: { who?: string; count?: number }, fetchFn: typeof fetch = fetch): Promise<string> {
  const r = await sheetPost(cfg, { action: 'backup', station, data: packPlan(project), who: meta.who ?? '', count: meta.count ?? 0 }, fetchFn);
  return String(r.id ?? '');
}

export async function sheetBackups(cfg: SheetConfig, station: string, fetchFn: typeof fetch = fetch): Promise<SheetBackup[]> {
  const r = await sheetPost(cfg, { action: 'backups', station }, fetchFn);
  return Array.isArray(r.backups) ? (r.backups as SheetBackup[]) : [];
}

export async function sheetRestore(cfg: SheetConfig, station: string, id: string, fetchFn: typeof fetch = fetch): Promise<unknown> {
  const r = await sheetPost(cfg, { action: 'restore', station, id }, fetchFn);
  if (typeof r.data !== 'string') throw new Error('Sauvegarde vide.');
  return unpackPlan(r.data);
}

/** Le script du tableur est trop ancien pour l'enregistrement à chaque modification (version 3 ou moins). */
export class OldScript extends Error {
  constructor() {
    super('Le script du tableur est une ancienne version.');
  }
}

/** Une demande que les anciennes versions du script ne connaissent pas : lance alors `OldScript`. */
export async function sheetPostNew(cfg: SheetConfig, body: Record<string, unknown>, fetchFn: typeof fetch = fetch): Promise<Reply> {
  const res = await ask(fetchFn, cfg.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: signed(cfg, body),
    redirect: 'follow',
  });
  const r = await readReply(res);
  // Une version d'avant ne connaît pas l'action (sans station, elle la réclame d'abord).
  if (!r.ok && (r.error === 'Action inconnue.' || r.error === 'Station manquante.')) throw new OldScript();
  if (!r.ok) throw new Error(r.error ?? 'Le tableur a refusé l’envoi.');
  return r;
}

/**
 * Enregistre le projet actuel dans le tableur (à chaque modification).
 * `base` : l'identifiant de la version du tableur dont cet appareil est parti ; si le tableur a
 * entre-temps une autre version, il la range dans ses sauvegardes avant de la remplacer.
 * Lance `OldScript` si le script n'est pas encore en version 4.
 */
export async function sheetSave(
  cfg: SheetConfig,
  station: string,
  project: unknown,
  meta: { who?: string; count?: number; base?: string },
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const r = await sheetPostNew(cfg, { action: 'save', station, data: packPlan(project), who: meta.who ?? '', count: meta.count ?? 0, base: meta.base ?? '' }, fetchFn);
  return String(r.id ?? '');
}

/** Le projet actuel du tableur (sans son contenu), ou undefined s'il n'y en a pas encore. Lance `OldScript`. */
export async function sheetCurrent(cfg: SheetConfig, station: string, fetchFn: typeof fetch = fetch): Promise<SheetBackup | undefined> {
  const r = await sheetPostNew(cfg, { action: 'current', station }, fetchFn);
  const c = r.current as SheetBackup | null | undefined;
  return c && typeof c.id === 'string' && c.id ? c : undefined;
}

// ---------- Sorties du Traqueur ----------

/** Ce qu'on lit d'une sortie dans l'onglet « Sorties » du tableur. */
export interface SheetTrackRow {
  id: string;
  start: string;
  end: string;
  station: string;
  duration: string;
  km: string;
  down: string;
  runs: string;
  pistes: string;
  maxSpeed: string;
  points: string;
}

/** Les identifiants des sorties gardées dans le tableur. Lance `OldScript`. */
export async function sheetTracks(cfg: SheetConfig, station: string, fetchFn: typeof fetch = fetch): Promise<string[]> {
  const r = await sheetPostNew(cfg, { action: 'tracks', station }, fetchFn);
  return Array.isArray(r.tracks) ? r.tracks.map(String) : [];
}

/** Envoie une sortie terminée (une seule fois : la renvoyer ne la double pas). */
export async function sheetTrackPut(cfg: SheetConfig, station: string, row: SheetTrackRow, session: unknown, fetchFn: typeof fetch = fetch): Promise<void> {
  await sheetPostNew(cfg, { action: 'trackPut', station, track: row, data: packPlan(session) }, fetchFn);
}

export async function sheetTrackGet(cfg: SheetConfig, station: string, id: string, fetchFn: typeof fetch = fetch): Promise<unknown> {
  const r = await sheetPostNew(cfg, { action: 'track', station, id }, fetchFn);
  if (typeof r.data !== 'string') throw new Error('Sortie vide.');
  return unpackPlan(r.data);
}

export async function sheetTrackDelete(cfg: SheetConfig, station: string, id: string, fetchFn: typeof fetch = fetch): Promise<void> {
  await sheetPostNew(cfg, { action: 'trackDelete', station, id }, fetchFn);
}

/** Date d'une sauvegarde (en millisecondes), lue au début de son identifiant ; 0 si illisible. */
export function backupTime(id: string): number {
  const t = Date.parse(id.slice(0, 24));
  return Number.isFinite(t) ? t : 0;
}

// ---------- Connexion ----------

/** Le tableur a répondu « non » (et pas : pas de réseau). */
export class LoginRefused extends Error {}

export interface LoginReply {
  legacy: boolean;
  /** Un utilisateur créé par l'admin (absent : c'est l'admin). */
  user?: { id: string; name: string; rights: string[] };
}

/**
 * Vérifie l'identifiant et le mot de passe auprès du script du tableur.
 * Avec un script plus ancien (version 2), seul le mot de passe est vérifié : `legacy` le signale.
 * Lance `LoginRefused` si c'est refusé, une autre erreur si le tableur est injoignable.
 */
export async function adminLogin(cfg: SheetConfig, id: string, fetchFn: typeof fetch = fetch): Promise<LoginReply> {
  const res = await ask(fetchFn, cfg.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'login', id: id.trim(), key: cfg.key }),
    redirect: 'follow',
  });
  const r = await readReply(res);
  if (r.ok && r.admin === false)
    return { legacy: false, user: { id: String(r.id ?? id.trim()), name: String(r.name ?? ''), rights: Array.isArray(r.rights) ? r.rights.map(String) : [] } };
  if (r.ok) return { legacy: false };
  const version = typeof r.version === 'number' ? r.version : 1;
  // Ancien script : le mot de passe est passé (il réclame ensuite une station).
  if (version < 3 && r.error === 'Station manquante.') return { legacy: true };
  if (r.error === 'Mot de passe incorrect.' || r.error === 'Identifiant ou mot de passe incorrect.')
    throw new LoginRefused('Identifiant ou mot de passe incorrect.');
  // Autre souci (script en panne…) : ce n'est pas un refus, on ne déconnecte personne.
  throw new Error(r.error ?? 'Le tableur n’a pas pu vérifier la connexion.');
}
