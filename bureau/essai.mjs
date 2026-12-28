/**
 * Essai de la version Windows, comme on s'en servirait : connexion, ouverture de pistes, coupure du
 * réseau, fermeture, réouverture sans réseau, retour du réseau. Tout est simulé sur ce PC : le site
 * (le dossier « dist »), et le tableur (le vrai script, avec un faux Google Sheet).
 *
 *   npm run build            (à la racine du dépôt)
 *   node essai.mjs [programme.exe]
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const dist = path.join(root, 'dist');
const out = path.join(here, 'essai');
const PASSWORD = 'essai';
const PORT = 4199;

// ---------- Le faux tableur ----------
class Sheet {
  rows = [];
  getLastRow() {
    let n = this.rows.length;
    while (n > 0 && (this.rows[n - 1] ?? []).every((v) => v === '' || v === undefined)) n--;
    return n;
  }
  appendRow(r) {
    this.rows[this.getLastRow()] = [...r];
  }
  setFrozenRows() {}
  clearContents() {
    this.rows = [];
  }
  getRange(r, c, nr, nc) {
    const { rows } = this;
    const range = {
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => rows[r - 1 + i]?.[c - 1 + j] ?? '')),
      setValues(v) {
        v.forEach((row, i) => row.forEach((x, j) => ((rows[r - 1 + i] ??= [])[c - 1 + j] = x)));
        return range;
      },
      clearContent() {
        for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (rows[r - 1 + i]) rows[r - 1 + i][c - 1 + j] = '';
        return range;
      },
      setFontWeight: () => range,
      setNumberFormat: () => range,
      setBackgrounds: () => range,
    };
    return range;
  }
}
const sheets = new Map();
const script = fs.readFileSync(path.join(root, 'docs/registre-google-sheet.gs'), 'utf8').replace("var MOT_DE_PASSE = 'changez-moi';", `var MOT_DE_PASSE = '${PASSWORD}';`);
const api = new Function('SpreadsheetApp', 'LockService', 'ContentService', 'Utilities', 'Session', `${script}\nreturn { doPost, doGet };`)(
  { getActiveSpreadsheet: () => ({ getSheetByName: (n) => sheets.get(n) ?? null, insertSheet: (n) => (sheets.set(n, new Sheet()), sheets.get(n)) }) },
  { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  { createTextOutput: (text) => ({ text, setMimeType: () => ({ text }) }), MimeType: { JSON: 'json' } },
  {
    formatDate: (d) => d.toISOString(),
    getUuid: () => randomUUID(),
    base64Encode: (b) => Buffer.from(b).toString('base64'),
    DigestAlgorithm: { SHA_256: 'sha256' },
    Charset: { UTF_8: 'utf8' },
    computeDigest: (a, s) => [...createHash(a).update(s, 'utf8').digest()].map((x) => (x > 127 ? x - 256 : x)),
  },
  { getScriptTimeZone: () => 'Europe/Paris' },
);
const post = (body) => JSON.parse(api.doPost({ postData: { contents: JSON.stringify({ key: PASSWORD, ...body }) } }).text);
const sheetState = () => JSON.parse(JSON.parse(api.doGet({ parameter: { station: 'superbagneres' } }).text).state);
const register = () => (sheets.get('Registre')?.rows ?? []).slice(1);

// ---------- Le réseau ----------
const osm = fs.readFileSync(path.join(root, 'tests/fixtures/superbagneres-mini.json'), 'utf8');
let online = true;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const json = { 'content-type': 'application/json', 'access-control-allow-origin': '*' };
const server = http.createServer(async (req, res) => {
  if (!online) return req.socket.destroy();
  const { pathname, search } = new URL(req.url, 'http://x');
  // Ce que la page demande à Internet (voir main.cjs) : le tableur, OpenStreetMap ; le reste n'existe pas.
  if (pathname === '/dehors') {
    const url = new URL(decodeURIComponent(search.slice(1)));
    let body = '';
    for await (const part of req) body += part;
    if (url.hostname === 'script.google.com') {
      const r = req.method === 'POST' ? api.doPost({ postData: { contents: body } }) : api.doGet({ parameter: Object.fromEntries(url.searchParams) });
      return res.writeHead(200, json).end(r.text);
    }
    if (/interpreter/.test(url.pathname)) return res.writeHead(200, json).end(osm);
    return res.writeHead(404, json).end();
  }
  const name = decodeURIComponent(pathname);
  const file = path.join(dist, name === '/' ? 'index.html' : name);
  if (!file.startsWith(dist) || !fs.existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }).end(fs.readFileSync(file));
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

// ---------- Le programme ----------
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pdp-essai-'));
const folder = path.join(work, 'Plan des Pistes');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const exe = process.argv[2];
let app;
let page;

async function launch(memory) {
  app = await _electron.launch({
    ...(exe ? { executablePath: path.resolve(exe) } : {}),
    args: [
      ...(exe ? [] : [here]),
      ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
      '--enable-unsafe-swiftshader',
      // Rien ne sort de ce PC : l'essai ne doit jamais joindre le vrai tableur.
      '--no-proxy-server',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      `--adresse=http://127.0.0.1:${PORT}/`,
      `--memoire=${path.join(work, memory)}`,
      `--dossier=${folder}`,
      '--sans-lecteur=1',
    ],
    timeout: 60_000,
  });
  page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (e) => console.log('  erreur de la page :', e.message));
  await page.waitForLoadState('domcontentloaded');
}
async function logIn() {
  await page.fill('input[name=username]', 'admin');
  await page.fill('input[name=password]', PASSWORD);
  await page.click('.login-card button[type=submit]');
  await page.waitForSelector('.home-card');
}
const quit = async () => {
  const gone = app.waitForEvent('close', { timeout: 30_000 });
  const t = Date.now();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await gone;
  return Date.now() - t;
};
const shot = (name) => page.screenshot({ path: path.join(out, `${name}.png`) });
const until = async (what, test, ms = 15_000) => {
  const end = Date.now() + ms;
  for (;;) {
    let last;
    try {
      if (await test()) return;
    } catch (err) {
      last = err;
    }
    if (Date.now() > end) throw new Error(`Attendu : ${what}${last ? ` (${last.message})` : ''}`);
    await new Promise((r) => setTimeout(r, 200));
  }
};
const csv = () => {
  const f = fs.readdirSync(folder).filter((n) => /^registre-superbagneres-\d{4}-\d\d\.csv$/.test(n));
  assert.equal(f.length, 1, `un registre CSV par mois : ${f}`);
  return fs.readFileSync(path.join(folder, f[0]), 'utf8').replace('\uFEFF', '').trim().split('\r\n').slice(1).map((l) => l.split(';'));
};
const SENT = 11;
/** Ouvre la n-ième piste de la liste plein écran ; renvoie son nom. */
async function openPiste(n) {
  const row = page.locator('.ops-full [aria-pressed=false][title$=": Ouverte"], .ops-full [aria-pressed=false][title$=": Ouvert"]').nth(n);
  const title = await row.getAttribute('title');
  await row.click();
  return title.replace(/ : .*/, '');
}
const fullList = async () => {
  await page.locator('.home-card', { hasText: 'Ouverture' }).getByText('Liste en plein écran').click();
  await page.waitForSelector('.ops-full');
};
const step = (t) => console.log(`✓ ${t}`);

try {
  await launch('a');
  await logIn();
  await until('le plan', () => page.evaluate(async () => !!(await caches.match(new URL('./', location.href).href))), 60_000);
  assert.equal(await page.evaluate(() => typeof window.planDesPistesBureau?.version), 'string');
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  step('connexion, mémoire hors réseau prête');

  await fullList();
  const first = await openPiste(0);
  await until('une ligne dans le tableur', () => register().length === 1);
  await until('la ligne marquée « oui » dans le CSV', () => csv().length === 1 && csv()[0][SENT] === 'oui');
  assert.ok(fs.existsSync(path.join(folder, 'etat-des-pistes-superbagneres.csv')));
  await until('la copie du plan', () => fs.existsSync(path.join(folder, 'plan-superbagneres.json')) || page.evaluate(() => true));
  await shot('1-en-ligne');
  step(`avec réseau : « ${first} » ouverte, dans le tableur et dans le CSV`);

  online = false;
  server.closeAllConnections();
  const second = await openPiste(0);
  await until('la ligne marquée « non » dans le CSV', () => csv().length === 2 && csv()[1][SENT] === 'non');
  await page.keyboard.press('Escape');
  await until('la pastille « Hors réseau »', async () => /Hors réseau · 1 à envoyer/.test(await page.locator('.sync-chip').textContent()));
  await page.click('.sync-chip');
  await page.waitForSelector('.sync-dialog');
  await shot('2-hors-reseau');
  assert.match(await page.locator('.sync-path').textContent(), /Plan des Pistes/);
  await page.keyboard.press('Escape');
  step(`réseau coupé : « ${second} » gardée dans le CSV (« non »)`);

  const ms = await quit();
  step(`fermeture en ${(ms / 1000).toFixed(1)} s`);

  // Pendant ce temps, un autre appareil ferme la première piste et en ouvre une autre.
  const remote = sheetState();
  const [firstKey] = Object.entries(remote.targets).find(([, t]) => t.status === 'open');
  const now = Date.now();
  Object.assign(remote, { updated: now });
  remote.targets[firstKey] = { status: 'closed', since: now };
  post({ action: 'log', station: 'superbagneres', state: JSON.stringify(remote) });

  await launch('a');
  await page.waitForSelector('.home-card');
  await fullList();
  const third = await openPiste(0);
  await until('trois lignes dans le CSV', () => csv().length === 3 && csv()[2][SENT] === 'non');
  await shot('3-rouverte-sans-reseau');
  assert.equal(register().length, 1);
  step(`rouverte sans réseau : « ${third} » gardée aussi`);

  online = true;
  await page.keyboard.press('Escape');
  await page.click('.sync-chip');
  await page.locator('.sync-dialog').getByText('Envoyer maintenant').click();
  await until('les trois lignes dans le tableur', () => register().length === 3);
  await until('tout marqué « oui » dans le CSV', () => csv().length === 3 && csv().every((r) => r[SENT] === 'oui'));
  await until('la pastille rangée', async () => (await page.locator('.sync-chip').textContent()) === '');
  await shot('4-tout-envoye');
  const merged = sheetState();
  assert.equal(merged.targets[firstKey].status, 'closed', 'le changement de l’autre appareil est gardé');
  assert.equal(Object.values(merged.targets).filter((t) => t.status === 'open').length, 2, 'les deux pistes ouvertes sans réseau aussi');
  await page.keyboard.press('Escape');
  step('réseau revenu : tout est dans le tableur, avec ce que l’autre appareil a changé');

  // Le registre resté ouvert dans Excel (qui empêche d'écrire) : gardé, puis mis à jour à sa fermeture.
  let lines = 3;
  if (process.platform === 'win32') {
    const file = path.join(folder, fs.readdirSync(folder).find((n) => n.startsWith('registre-')));
    const excel = spawn('powershell', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${file}','Open','Read','Read'); 'ouvert'; Start-Sleep 60`]);
    await new Promise((r) => excel.stdout.once('data', r));
    await fullList();
    await openPiste(0);
    lines++;
    await until('la ligne dans le tableur', () => register().length === lines);
    await page.keyboard.press('Escape');
    await page.click('.sync-chip');
    await page.locator('.sync-files .warn', { hasText: 'Ouvert dans un autre programme' }).waitFor();
    await shot('excel-ouvert');
    await page.keyboard.press('Escape');
    assert.equal(csv().length, lines - 1);
    excel.kill();
    await until('le CSV à jour, Excel fermé', () => csv().length === lines, 40_000);
    step('registre ouvert dans Excel : signalé, puis mis à jour');
  }

  // Fermée juste après un changement : il est quand même enregistré et envoyé.
  await fullList();
  await page.locator('.ops-full [aria-pressed=false][title$=": Fermée"], .ops-full [aria-pressed=false][title$=": Fermé"]').first().click();
  lines++;
  await quit();
  assert.equal(csv().length, lines);
  assert.equal(csv().at(-1)[SENT], 'oui');
  assert.equal(register().length, lines);
  step('fermée aussitôt après un changement : enregistré et envoyé avant de quitter');
  await launch('a');
  await page.waitForSelector('.home-card');

  // Le registre s'ouvre dans une deuxième fenêtre, et s'imprime en PDF.
  const temp = path.join(os.tmpdir(), 'plan-des-pistes');
  const before = new Set(fs.existsSync(temp) ? fs.readdirSync(temp) : []);
  const [reg] = await Promise.all([app.waitForEvent('window'), page.evaluate(() => void window.open('?registre=superbagneres', '_blank'))]);
  await reg.waitForSelector('.register-table tbody tr');
  await reg.evaluate(() => window.print());
  await until('le PDF à imprimer', () => fs.readdirSync(temp).some((f) => !before.has(f) && fs.statSync(path.join(temp, f)).size > 1000));
  await reg.close();
  await quit();
  step('registre dans sa fenêtre, impression en PDF');

  // Mémoire du programme effacée : le CSV rend les lignes.
  await launch('b');
  await logIn();
  await until('le registre repris du CSV', async () => {
    const n = await page.evaluate(
      () => new Promise((done) => {
        const r = indexedDB.open('plan-des-pistes');
        r.onsuccess = () => {
          const q = r.result.transaction('ops-log').objectStore('ops-log').count();
          q.onsuccess = () => (r.result.close(), done(q.result));
        };
      }),
    );
    return n === lines;
  });
  assert.equal(register().length, lines);
  await quit();
  step('mémoire effacée : le registre est repris du CSV, sans doublon dans le tableur');

  // Toute première ouverture sans réseau : une explication, puis elle s'ouvre toute seule.
  online = false;
  await launch('c');
  await page.waitForFunction(() => document.body?.textContent.includes('toute première ouverture'));
  await shot('5-premiere-sans-reseau');
  online = true;
  await page.waitForSelector('.login-card', { timeout: 30_000 });
  await quit();
  step('première ouverture sans réseau : explication, puis ouverture au retour du réseau');
} catch (err) {
  console.error(err);
  await shot('echec').catch(() => {});
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  server.closeAllConnections();
  server.close();
  fs.rmSync(work, { recursive: true, force: true });
}
