/** Les comptes des autres utilisateurs, gardés par le script du tableur (version 5). Réservé à l'admin. */
import SHEET_SCRIPT from '../../docs/registre-google-sheet.gs?raw';
import { type SheetConfig, sheetPostNew } from '../ops/sheet';
import { type Part, PART_IDS, readSession } from './space';

export interface Account {
  id: string;
  name: string;
  rights: Part[];
  active: boolean;
  created: string;
  last: string;
}

export interface AccountEdit {
  id: string;
  create?: boolean;
  name?: string;
  rights?: Part[];
  active?: boolean;
  password?: string;
}

function readAccounts(v: unknown): Account[] {
  if (!Array.isArray(v)) return [];
  return (v as Partial<Account>[]).flatMap((a) =>
    typeof a?.id === 'string'
      ? [
          {
            id: a.id,
            name: String(a.name ?? a.id),
            rights: PART_IDS.filter((p) => Array.isArray(a.rights) && a.rights.includes(p)),
            active: a.active === true,
            created: String(a.created ?? ''),
            last: String(a.last ?? ''),
          },
        ]
      : [],
  );
}

/** La liste des comptes. Lance `OldScript` si le script du tableur n'est pas à jour. */
export const listAccounts = async (cfg: SheetConfig, fetchFn?: typeof fetch): Promise<Account[]> =>
  readAccounts((await sheetPostNew(cfg, { action: 'users' }, fetchFn)).users);

export const saveAccount = async (cfg: SheetConfig, account: AccountEdit, fetchFn?: typeof fetch): Promise<Account[]> =>
  readAccounts((await sheetPostNew(cfg, { action: 'userSave', account }, fetchFn)).users);

export const deleteAccount = async (cfg: SheetConfig, id: string, fetchFn?: typeof fetch): Promise<Account[]> =>
  readAccounts((await sheetPostNew(cfg, { action: 'userDelete', id }, fetchFn)).users);

/** Un identifiant proposé à partir du nom : « Léa Martin » → « lea.martin ». */
export const suggestId = (name: string, taken: string[] = []): string => {
  const base =
    name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '.')
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 26)
      .replace(/\.+$/, '');
  if (base.length < 2) return '';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}${n}`;
  return id;
};

/** Un mot de passe tiré au hasard, facile à recopier (ni 0/o, ni 1/l/i). */
export function newPassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  const out: string[] = [];
  while (out.length < 12) {
    const [n] = crypto.getRandomValues(new Uint8Array(1));
    // On rejette la fin de l'intervalle : chaque signe a la même chance.
    if (n < letters.length * 8) out.push(letters[n % letters.length]);
  }
  return `${out.slice(0, 4).join('')}-${out.slice(4, 8).join('')}-${out.slice(8).join('')}`;
}

/**
 * Le script du tableur prêt à coller : le mot de passe et l'identifiant de l'admin y sont déjà
 * écrits (ceux de cet appareil), pour ne pas avoir à les remettre à la main.
 */
export function scriptToPaste(cfg: SheetConfig | undefined): string {
  const s = readSession();
  const quote = (v: string) => `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/[\r\n\u2028\u2029]/g, '')}'`;
  let out = SHEET_SCRIPT;
  if (!s || s.rights || !cfg?.key) return out;
  out = out.replace("var MOT_DE_PASSE = 'changez-moi';", () => `var MOT_DE_PASSE = ${quote(cfg.key)};`);
  if (!s.legacy) out = out.replace("var IDENTIFIANT_ADMIN = 'admin';", () => `var IDENTIFIANT_ADMIN = ${quote(s.id)};`);
  return out;
}

/** Copie le script ; s'il ne peut pas être copié, il est téléchargé. Renvoie ce qui a été fait. */
export async function copyScript(cfg: SheetConfig | undefined): Promise<'copied' | 'saved'> {
  const text = scriptToPaste(cfg);
  try {
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.download = 'registre-google-sheet.gs';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return 'saved';
  }
}
