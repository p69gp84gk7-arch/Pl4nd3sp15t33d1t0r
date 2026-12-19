/**
 * Connexion admin : l'application ne s'ouvre qu'après un identifiant et un mot de passe,
 * vérifiés par le script du tableur Google Sheet (rien de secret dans le code, qui est public).
 * Le mot de passe est celui du tableur : se connecter relie aussi l'appareil au tableur.
 *
 * Une fois connecté, l'appareil le reste (même sans Internet) jusqu'à « Se déconnecter ».
 * Les écrans de diffusion et la page du registre restent ouverts sans connexion.
 */
import { DEFAULT_SHEET_URL } from '../stations';
import { adminLogin, canWrite, loadSheetConfig, LoginRefused, saveSheetConfig, type SheetConfig } from '../ops/sheet';

const ADMIN_KEY = 'plan-des-pistes:admin';
const WHO_KEY = 'plan-des-pistes:operateur';

export interface AdminSession {
  id: string;
  /** Le script du tableur est ancien : seul le mot de passe a été vérifié. */
  legacy?: boolean;
}

export function adminSession(): AdminSession | undefined {
  try {
    const s = JSON.parse(localStorage.getItem(ADMIN_KEY) ?? 'null') as AdminSession | null;
    return s && typeof s.id === 'string' && canWrite(loadSheetConfig()) ? s : undefined;
  } catch {
    return undefined;
  }
}

/** Adresse du tableur où vérifier la connexion : celle de cet appareil, sinon celle de la station. */
const sheetUrl = (): string | undefined => loadSheetConfig()?.url ?? DEFAULT_SHEET_URL;

/** Vérifie identifiant et mot de passe ; s'ils sont bons, l'appareil est connecté et relié au tableur. */
export async function logIn(id: string, password: string, fetchFn: typeof fetch = fetch): Promise<AdminSession> {
  const url = sheetUrl();
  if (!url) throw new Error('Aucun tableur n’est relié : la connexion est impossible.');
  const cfg: SheetConfig = { url, key: password };
  const { legacy } = await adminLogin(cfg, id, fetchFn);
  const session: AdminSession = { id: id.trim(), ...(legacy ? { legacy } : {}) };
  saveSheetConfig(cfg);
  localStorage.setItem(ADMIN_KEY, JSON.stringify(session));
  // Le nom d'opérateur du registre, s'il n'a pas encore été choisi.
  if (!localStorage.getItem(WHO_KEY)) localStorage.setItem(WHO_KEY, session.id);
  return session;
}

/** Déconnecte cet appareil (le mot de passe du tableur est oublié ; l'adresse reste). */
export function logOut(): void {
  localStorage.removeItem(ADMIN_KEY);
  const cfg = loadSheetConfig();
  if (cfg) saveSheetConfig({ url: cfg.url, key: '' });
}

/**
 * Revérifie la connexion en arrière-plan (mot de passe changé dans le script ?).
 * Renvoie false seulement si le tableur la refuse ; sans réseau, on reste connecté.
 */
export async function stillValid(fetchFn: typeof fetch = fetch): Promise<boolean> {
  const s = adminSession();
  const cfg = loadSheetConfig();
  if (!s || !cfg) return false;
  try {
    const { legacy } = await adminLogin(cfg, s.id, fetchFn);
    // Le script a pu être mis à jour depuis : on retient ce qui a vraiment été vérifié.
    if (!!s.legacy !== legacy) localStorage.setItem(ADMIN_KEY, JSON.stringify({ id: s.id, ...(legacy ? { legacy } : {}) }));
    return true;
  } catch (err) {
    return !(err instanceof LoginRefused);
  }
}

/** Écran de connexion. `done` est appelé une fois connecté. */
export function showLogin(done: () => void): void {
  const page = document.createElement('div');
  page.className = 'login-page';
  page.innerHTML = `
    <form class="login-card" autocomplete="on">
      <div class="login-brand">
        <span class="logo" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M3 19 9.5 8l3.5 5.5 2-3L21 19z" fill="currentColor"/></svg></span>
        <div><strong>Plan des Pistes</strong> <span>Editor</span></div>
      </div>
      <h1>Connexion admin</h1>
      <label>Identifiant<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
      <label>Mot de passe<input name="password" type="password" autocomplete="current-password" required></label>
      <p class="login-msg" role="alert"></p>
      <button type="submit" class="primary">Se connecter</button>
      <p class="login-hint">Le mot de passe est celui du tableur Google Sheet de la station. L’identifiant est écrit dans son script (IDENTIFIANT_ADMIN).</p>
    </form>`;
  document.body.append(page);
  const form = page.querySelector('form')!;
  const id = form.querySelector<HTMLInputElement>('input[name=username]')!;
  const pw = form.querySelector<HTMLInputElement>('input[name=password]')!;
  const msg = form.querySelector<HTMLElement>('.login-msg')!;
  const btn = form.querySelector<HTMLButtonElement>('button')!;
  id.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!navigator.onLine) {
      msg.textContent = 'Pas de connexion Internet : la première connexion sur un appareil a besoin d’Internet.';
      return;
    }
    btn.disabled = true;
    msg.classList.add('wait');
    msg.textContent = 'Vérification…';
    try {
      await logIn(id.value, pw.value);
      page.remove();
      done();
    } catch (err) {
      msg.textContent =
        err instanceof LoginRefused ? err.message : `Tableur injoignable pour l’instant (${err instanceof Error ? err.message : String(err)}). Réessayez.`;
      pw.select();
    } finally {
      msg.classList.remove('wait');
      btn.disabled = false;
    }
  });
}
