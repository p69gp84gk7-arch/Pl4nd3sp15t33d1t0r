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
import { LOG_COLUMNS, type LogEntry, logRow, type OpsState } from './status';

export interface SheetConfig {
  /** Adresse du script publié (https://script.google.com/macros/s/…/exec). */
  url: string;
  /** Mot de passe choisi dans le script (protège l'écriture). */
  key: string;
}

const CONFIG_KEY = 'plan-des-pistes:sheet';

export function loadSheetConfig(): SheetConfig | undefined {
  try {
    const c = JSON.parse(localStorage.getItem(CONFIG_KEY) ?? 'null') as SheetConfig | null;
    return c && isSheetUrl(c.url) ? { url: c.url, key: c.key ?? '' } : undefined;
  } catch {
    return undefined;
  }
}

export function saveSheetConfig(c: SheetConfig | undefined): void {
  if (c) localStorage.setItem(CONFIG_KEY, JSON.stringify(c));
  else localStorage.removeItem(CONFIG_KEY);
}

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
  const res = await fetchFn(cfg.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...body, key: cfg.key }),
    redirect: 'follow',
  });
  const r = await readReply(res);
  if (!r.ok) throw new Error(r.error ?? 'Le tableur a refusé l’envoi.');
  return r;
}

export async function sheetGet(url: string, params: Record<string, string>, fetchFn: typeof fetch = fetch): Promise<Reply> {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const r = await readReply(await fetchFn(u.toString(), { redirect: 'follow' }));
  if (!r.ok) throw new Error(r.error ?? 'Lecture du tableur impossible.');
  return r;
}

/** Message envoyé au tableur : nouvelles lignes du registre et état actuel des pistes. */
export function logPayload(station: string, entries: LogEntry[], state: OpsState, states: { name: string; status: string; since: string; note: string }[]) {
  return {
    action: 'log',
    station,
    columns: LOG_COLUMNS,
    rows: entries.map(logRow),
    state: JSON.stringify(state),
    table: states,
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
