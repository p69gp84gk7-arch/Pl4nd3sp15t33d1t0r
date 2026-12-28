/**
 * Plan des Pistes pour Windows : le site, dans sa propre fenêtre. Il est donc toujours à jour, relié
 * au même tableur, et s'ouvre sans réseau grâce à sa mémoire hors réseau (sw.js). La fenêtre y ajoute
 * les fichiers de sauvegarde (files.cjs) dans « Documents\Plan des Pistes ».
 */
const { app, BrowserWindow, dialog, ipcMain, Menu, screen, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Folder } = require('./files.cjs');

const SITE = 'https://p69gp84gk7-arch.github.io/Pl4nd3sp15t33d1t0r/';
const option = (name) => (process.argv.find((a) => a.startsWith(`--${name}=`)) ?? '').slice(name.length + 3);

// Pour les essais : une copie du site sur ce PC, une mémoire et un dossier à part.
const local = option('adresse');
const HOME = /^http:\/\/(localhost|127\.0\.0\.1):\d+\/$/.test(local) ? local : SITE;
if (option('memoire')) app.setPath('userData', path.resolve(option('memoire')));

app.setAppUserModelId('fr.plan-des-pistes.bureau');
if (!app.requestSingleInstanceLock()) app.quit();
else start();

function start() {
  const files = new Folder(option('dossier') ? path.resolve(option('dossier')) : path.join(app.getPath('documents'), 'Plan des Pistes'));
  const boundsFile = path.join(app.getPath('userData'), 'fenetre.json');
  const OFFLINE = pathToFileURL(path.join(__dirname, 'hors-ligne.html')).href;
  let main;
  /** La page a demandé qu'on l'attende avant de fermer. */
  let waits = false;
  let closing = false;
  let reopen = false;

  /** Une page de l'application (et rien d'autre du même site). */
  const isOurs = (url) => {
    try {
      const u = new URL(url);
      const h = new URL(HOME);
      return u.origin === h.origin && (u.pathname === h.pathname || u.pathname === `${h.pathname}index.html`);
    } catch {
      return false;
    }
  };
  const openOutside = (url) => {
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
  };

  const webPreferences = {
    preload: path.join(__dirname, 'preload.cjs'),
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    spellcheck: false,
    additionalArguments: [`--pdp-version=${app.getVersion()}`],
  };

  function readBounds() {
    try {
      const b = JSON.parse(fs.readFileSync(boundsFile, 'utf8'));
      const seen = screen.getAllDisplays().some((d) => {
        const w = d.workArea;
        return b.x < w.x + w.width - 80 && b.x + b.width > w.x + 80 && b.y >= w.y - 10 && b.y < w.y + w.height - 80;
      });
      if (seen && b.width >= 400 && b.height >= 300) return b;
    } catch {
      // Première ouverture.
    }
    return { width: 1440, height: 900, max: true };
  }

  function createWindow() {
    const { max, ...bounds } = readBounds();
    waits = closing = false;
    const win = new BrowserWindow({
      ...bounds,
      minWidth: 380,
      minHeight: 480,
      title: 'Plan des Pistes',
      backgroundColor: '#12355b',
      autoHideMenuBar: true,
      show: false,
      webPreferences,
    });
    main = win;
    win.once('ready-to-show', () => {
      if (max) win.maximize();
      win.show();
    });

    // Première ouverture sans réseau : un mot d'explication, et on réessaie.
    let retry;
    win.webContents.on('did-fail-load', (_e, code, _text, url, isMain) => {
      if (!isMain || code === -3 || !isOurs(url)) return;
      void win.loadURL(OFFLINE);
    });
    // Page rechargée, déconnexion… : c'est à la nouvelle page de redemander qu'on l'attende.
    win.webContents.on('did-navigate', () => (waits = false));
    win.webContents.on('did-finish-load', () => {
      clearTimeout(retry);
      if (win.webContents.getURL() === OFFLINE) retry = setTimeout(() => !win.isDestroyed() && void win.loadURL(HOME).catch(() => {}), 10_000);
    });

    // Avant de fermer : la page finit d'enregistrer et d'envoyer (la fenêtre disparaît tout de suite).
    win.on('close', (e) => {
      fs.mkdirSync(path.dirname(boundsFile), { recursive: true });
      try {
        fs.writeFileSync(boundsFile, JSON.stringify({ ...win.getNormalBounds(), max: win.isMaximized() }));
      } catch {
        // Tant pis : elle s'ouvrira à la taille habituelle.
      }
      if (!waits || win.webContents.isCrashed()) return;
      e.preventDefault();
      if (closing) return;
      closing = true;
      win.hide();
      win.webContents.send('fermeture');
      setTimeout(() => !win.isDestroyed() && win.destroy(), 12_000);
    });
    win.on('closed', () => {
      clearTimeout(retry);
      main = undefined;
      // Rouverte pendant qu'elle finissait d'envoyer.
      if (reopen) createWindow();
      else if (process.platform !== 'darwin') app.quit();
      reopen = false;
    });
    win.webContents.on('render-process-gone', (_e, d) => {
      if (d.reason === 'clean-exit' || win.isDestroyed()) return;
      waits = false;
      if (closing) win.destroy();
      else win.webContents.reload();
    });
    void win.loadURL(HOME).catch(() => {});
  }

  // Toutes les fenêtres : on reste dans l'application ; le reste s'ouvre dans le navigateur du PC.
  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-navigate', (e, url) => {
      if (isOurs(url) || url === OFFLINE) return;
      e.preventDefault();
      openOutside(url);
    });
    contents.on('will-attach-webview', (e) => e.preventDefault());
    contents.setWindowOpenHandler(({ url }) => {
      // « about:blank » : la fiche d'un parcours, à imprimer. Sinon : un écran, le registre.
      if (url === 'about:blank' || url === '' || isOurs(url))
        return { action: 'allow', overrideBrowserWindowOptions: { width: 1200, height: 800, autoHideMenuBar: true, backgroundColor: '#ffffff', webPreferences } };
      openOutside(url);
      return { action: 'deny' };
    });
  });

  // ---------- Ce que la page peut demander ----------
  const allowed = (e) => {
    const f = e.senderFrame;
    if (!f) return false;
    return isOurs(f.url) || (f.url === 'about:blank' && f.origin === new URL(HOME).origin);
  };
  const handle = (name, fn) =>
    ipcMain.handle(name, (e, ...args) => {
      if (!allowed(e)) throw new Error('Demande refusée.');
      return fn(e, ...args);
    });
  handle('dossier', () => files.dir);
  handle('ouvrir-dossier', async () => {
    await fs.promises.mkdir(files.dir, { recursive: true });
    const err = await shell.openPath(files.dir);
    if (err) throw new Error(err);
  });
  handle('enregistrer', (_e, name, content) => files.save(name, content));
  handle('lire', (_e, name) => files.read(name));
  handle('liste', () => files.list());
  handle('imprimer', async (e) => {
    const pdf = await e.sender.printToPDF({ preferCSSPageSize: true, printBackground: true });
    const dir = path.join(app.getPath('temp'), 'plan-des-pistes');
    await fs.promises.mkdir(dir, { recursive: true });
    const file = path.join(dir, `impression-${Date.now()}.pdf`);
    await fs.promises.writeFile(file, pdf);
    if (option('sans-lecteur')) return;
    const err = await shell.openPath(file);
    if (err) throw new Error(err);
  });
  ipcMain.on('attendre-fermeture', (e) => {
    if (allowed(e) && main && e.sender === main.webContents) waits = true;
  });
  ipcMain.on('peut-fermer', (e) => {
    if (main && e.sender === main.webContents && closing) main.destroy();
  });
  ipcMain.on('focus', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (process.platform !== 'win32' || !w || !w.isFocused()) return;
    w.blur();
    w.focus();
  });

  app.on('second-instance', () => {
    if (closing) reopen = true;
    else if (main) {
      if (main.isMinimized()) main.restore();
      main.show();
      main.focus();
    }
  });
  app.on('window-all-closed', () => {
    if (!reopen) app.quit();
  });

  void app.whenReady().then(() => {
    const ok = new Set(['geolocation', 'fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'screen-wake-lock', 'persistent-storage']);
    const ours = (url) => !!url && url.startsWith(new URL(HOME).origin);
    session.defaultSession.setPermissionRequestHandler((_c, permission, done, d) => done(ok.has(permission) && ours(d.requestingUrl)));
    session.defaultSession.setPermissionCheckHandler((_c, permission, origin) => ok.has(permission) && ours(origin));
    // Essais : rien ne sort du PC, toutes les demandes vont à la copie locale (jamais au vrai tableur).
    if (HOME !== SITE)
      session.defaultSession.webRequest.onBeforeRequest({ urls: ['https://*/*'] }, (d, done) => done({ redirectURL: `${HOME}dehors?${encodeURIComponent(d.url)}` }));
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: 'Fichier',
          submenu: [
            {
              label: 'Ouvrir le dossier des sauvegardes',
              click: async () => {
                await fs.promises.mkdir(files.dir, { recursive: true });
                void shell.openPath(files.dir);
              },
            },
            { type: 'separator' },
            { label: 'Quitter', role: 'quit' },
          ],
        },
        {
          label: 'Affichage',
          submenu: [
            { label: 'Recharger', accelerator: 'F5', click: (_i, w) => w && (isOurs(w.webContents.getURL()) ? w.webContents.reload() : void w.loadURL(HOME).catch(() => {})) },
            { type: 'separator' },
            { label: 'Taille normale', role: 'resetZoom' },
            { label: 'Agrandir', role: 'zoomIn' },
            { label: 'Réduire', role: 'zoomOut' },
            { type: 'separator' },
            { label: 'Plein écran', role: 'togglefullscreen' },
          ],
        },
        {
          label: 'Aide',
          submenu: [
            {
              label: 'À propos',
              click: () =>
                void dialog.showMessageBox({
                  type: 'info',
                  title: 'Plan des Pistes',
                  message: `Plan des Pistes pour Windows, version ${app.getVersion()}`,
                  detail: `L’application elle-même se met à jour toute seule.\nSauvegardes : ${files.dir}`,
                }),
            },
          ],
        },
      ]),
    );
    createWindow();
  });
}
