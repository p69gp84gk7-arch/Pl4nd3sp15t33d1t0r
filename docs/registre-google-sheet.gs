/**
 * Plan des Pistes Editor — registre d'ouverture des pistes et sauvegardes dans Google Sheet.
 * Version du script : 4 (l'application vérifie ce numéro avec « Tester la liaison »).
 *
 * INSTALLATION (une seule fois, environ 5 minutes) :
 *  1. Créez un tableur Google Sheet vide (par ex. « Registre des pistes »).
 *  2. Menu Extensions → Apps Script. Effacez TOUT le contenu et collez tout ce fichier
 *     (bouton « Copier le script » de l'application, rubrique « Tableur »).
 *  3. Changez le mot de passe ci-dessous (MOT_DE_PASSE) et l'identifiant admin (IDENTIFIANT_ADMIN),
 *     puis enregistrez (icône disquette). Ce sont eux qui ouvrent l'application en admin.
 *  4. Bouton bleu « Déployer » → « Nouveau déploiement » → roue dentée → « Application Web » :
 *       - Exécuter en tant que : Moi
 *       - Qui peut accéder : Tout le monde   (PAS « Tout le monde avec un compte Google »)
 *     Cliquez sur « Déployer », puis autorisez l'accès quand Google le demande
 *     (« Paramètres avancés » → « Accéder à … (non sécurisé) » : c'est votre propre script).
 *  5. Copiez l'adresse « Application Web » (elle finit par /exec, PAS par /dev) et collez-la
 *     dans l'application, onglet « Ouverture des pistes » → « Tableur », avec le même mot de passe.
 *     Cliquez sur « Relier », puis sur « Tester la liaison ».
 *
 * MISE À JOUR DU SCRIPT (ou après avoir changé le mot de passe) :
 *  Collez le nouveau script, enregistrez, puis « Déployer » → « Gérer les déploiements » →
 *  crayon (Modifier) → Version : « Nouvelle version » → « Déployer ». L'adresse /exec ne change pas.
 *  Sans cette étape, Google continue d'utiliser l'ancienne version !
 *
 * Ce que le script crée dans le tableur :
 *  - « Registre » : une ligne par événement (ouverture, fermeture, remarque, modification de tracé).
 *  - « État <station> » : l'état actuel de chaque piste et remontée, en couleur.
 *  - « Projet actuel » : le dernier enregistrement du projet de chaque station (envoyé quelques
 *    secondes après chaque modification faite dans l'application).
 *  - « Sauvegardes » : la liste des sauvegardes du projet (date, opérateur, taille) : une toutes
 *    les 30 minutes pendant le travail, plus celles faites à la main.
 *  - « Sorties » : les sorties du Traqueur (date, durée, distance à ski, dénivelé, vitesse max…).
 *  - « Données », « Projet (données) », « Sauvegardes (données) » et « Sorties (données) » :
 *    contenu compressé (ne pas modifier).
 *
 * L'écriture et les sauvegardes demandent le mot de passe. La lecture de l'état des pistes et
 * du plan publié (pour les écrans) est publique pour qui connaît l'adresse.
 */
var MOT_DE_PASSE = 'changez-moi';
// Identifiant pour entrer dans l'application en admin (avec MOT_DE_PASSE). Majuscules indifférentes.
var IDENTIFIANT_ADMIN = 'admin';

var VERSION = 4;
var CHUNK = 45000; // une cellule contient au plus 50 000 caractères
var BACKUPS_KEPT = 20; // sauvegardes gardées par station (les plus anciennes sont effacées)
var HISTORY_SPACING = 30 * 60 * 1000; // une sauvegarde automatique au plus toutes les 30 minutes
var STATUS_COLORS = {
  Ouverte: '#c8e6c9',
  Ouvert: '#c8e6c9',
  'Partiellement ouverte': '#fff3c4',
  'Partiellement ouvert': '#fff3c4',
  'En cours d’ouverture': '#e1bee7',
  Fermée: '#ffcdd2',
  Fermé: '#ffcdd2',
};

function reply_(obj) {
  obj.version = VERSION;
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function sheet_(name, header) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (header && sh.getLastRow() === 0) {
    sh.appendRow(header);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, header.length).setFontWeight('bold');
  }
  return sh;
}

/** Découpe un long texte en morceaux de cellule. Le « x » devant évite qu'un morceau soit pris pour une formule. */
function chunks_(key, text) {
  var out = [];
  for (var i = 0, n = 0; i < text.length || n === 0; i += CHUNK, n++) out.push([key, n, 'x' + text.slice(i, i + CHUNK)]);
  return out;
}

/** Enregistre un long texte sous une clé (remplace l'ancien). */
function writeBlob_(key, text) {
  writeBlobTo_('Données', key, text);
}

function writeBlobTo_(name, key, text) {
  var sh = sheet_(name, ['Clé', 'Partie', 'Contenu']);
  var last = sh.getLastRow();
  var kept = last > 1 ? sh.getRange(2, 1, last - 1, 3).getValues().filter(function (r) { return r[0] !== key; }) : [];
  kept = kept.concat(chunks_(key, text));
  if (last > 1) sh.getRange(2, 1, last - 1, 3).clearContent();
  if (kept.length) sh.getRange(2, 1, kept.length, 3).setValues(kept);
}

function readBlobFrom_(name, key) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return '';
  return sh
    .getRange(2, 1, sh.getLastRow() - 1, 3)
    .getValues()
    .filter(function (r) { return r[0] === key; })
    .sort(function (a, b) { return Number(a[1]) - Number(b[1]); })
    .map(function (r) { return String(r[2]).slice(1); })
    .join('');
}

function readBlob_(key) {
  return readBlobFrom_('Données', key);
}

function cleanStation_(s) {
  return String(s || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 40);
}

// ---------- Sauvegardes du projet ----------

var BACKUP_HEADER = ['Date', 'Station', 'Opérateur', 'Taille (ko)', 'Objets', 'Identifiant'];

function newId_() {
  return new Date().toISOString() + '-' + Math.random().toString(36).slice(2, 7);
}

/** Date (ms) d'un identifiant de sauvegarde (il commence par la date ISO). */
function idTime_(id) {
  var t = new Date(String(id).slice(0, 24)).getTime();
  return isNaN(t) ? 0 : t;
}

function backup_(station, data) {
  if (typeof data.data !== 'string' || !data.data) return { ok: false, error: 'Sauvegarde vide.' };
  var id = newId_();
  var store = sheet_('Sauvegardes (données)', ['Identifiant', 'Partie', 'Contenu']);
  var rows = chunks_(id, data.data);
  store.getRange(store.getLastRow() + 1, 1, rows.length, 3).setValues(rows);
  var index = sheet_('Sauvegardes', BACKUP_HEADER);
  var date = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
  index
    .getRange(index.getLastRow() + 1, 1, 1, 6)
    .setNumberFormat('@')
    .setValues([[date, station, String(data.who || ''), String(Math.round(data.data.length / 1024)), String(data.count || ''), id]]);
  prune_(station);
  return { ok: true, id: id };
}

/** Garde les BACKUPS_KEPT dernières sauvegardes de la station. */
function prune_(station) {
  var index = sheet_('Sauvegardes', BACKUP_HEADER);
  var last = index.getLastRow();
  if (last < 2) return;
  var rows = index.getRange(2, 1, last - 1, 6).getValues();
  var mine = rows.filter(function (r) { return r[1] === station; });
  if (mine.length <= BACKUPS_KEPT) return;
  var drop = {};
  mine.slice(0, mine.length - BACKUPS_KEPT).forEach(function (r) { drop[r[5]] = true; });
  var keep = rows.filter(function (r) { return !drop[r[5]]; });
  index.getRange(2, 1, last - 1, 6).clearContent();
  if (keep.length) index.getRange(2, 1, keep.length, 6).setNumberFormat('@').setValues(keep);
  var store = sheet_('Sauvegardes (données)', ['Identifiant', 'Partie', 'Contenu']);
  var sl = store.getLastRow();
  if (sl < 2) return;
  var data = store.getRange(2, 1, sl - 1, 3).getValues().filter(function (r) { return !drop[r[0]]; });
  store.getRange(2, 1, sl - 1, 3).clearContent();
  if (data.length) store.getRange(2, 1, data.length, 3).setValues(data);
}

function backups_(station) {
  var index = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Sauvegardes');
  if (!index || index.getLastRow() < 2) return [];
  return index
    .getRange(2, 1, index.getLastRow() - 1, 6)
    .getValues()
    .filter(function (r) { return r[1] === station; })
    .reverse()
    .map(function (r) { return { date: String(r[0]), who: String(r[2]), size: Number(r[3]) || 0, count: Number(r[4]) || 0, id: String(r[5]) }; });
}

// ---------- Projet actuel (enregistré à chaque modification) ----------

var CURRENT_HEADER = ['Station', 'Date', 'Opérateur', 'Objets', 'Taille (ko)', 'Identifiant'];

function current_(station) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Projet actuel');
  if (!sh || sh.getLastRow() < 2) return null;
  var rows = sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues();
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (r[0] === station) return { date: String(r[1]), who: String(r[2]), count: Number(r[3]) || 0, size: Number(r[4]) || 0, id: String(r[5]), row: i + 2 };
  }
  return null;
}

/**
 * Remplace le projet actuel de la station. Rien ne se perd :
 *  - si le projet du tableur venait d'un autre appareil (`base` différent), il est d'abord
 *    rangé dans les sauvegardes ;
 *  - une sauvegarde est faite au plus toutes les 30 minutes, pour pouvoir revenir en arrière.
 */
function save_(station, data) {
  if (typeof data.data !== 'string' || !data.data) return { ok: false, error: 'Enregistrement vide.' };
  var cur = current_(station);
  var key = 'projet:' + station;
  if (cur && cur.id !== String(data.base || '')) {
    var old = readBlobFrom_('Projet (données)', key);
    if (old) backup_(station, { data: old, who: cur.who, count: cur.count });
  }
  var last = backups_(station)[0];
  if (!last || Date.now() - idTime_(last.id) >= HISTORY_SPACING) backup_(station, data);
  var id = newId_();
  writeBlobTo_('Projet (données)', key, data.data);
  var sh = sheet_('Projet actuel', CURRENT_HEADER);
  var date = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss');
  var row = [station, date, String(data.who || ''), String(data.count || ''), String(Math.round(data.data.length / 1024)), id];
  sh.getRange(cur ? cur.row : sh.getLastRow() + 1, 1, 1, 6).setNumberFormat('@').setValues([row]);
  return { ok: true, id: id };
}

// ---------- Sorties du Traqueur ----------

var TRACK_HEADER = ['Début', 'Fin', 'Station', 'Durée', 'À ski (km)', 'Dénivelé descendu (m)', 'Descentes', 'Pistes', 'Vitesse max (km/h)', 'Points', 'Identifiant'];

function trackIds_() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Sorties');
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 11, sh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); }).filter(function (id) { return id; });
}

/** Ajoute une sortie terminée (une seule fois : la renvoyer ne la double pas). */
function trackPut_(station, data) {
  var t = data.track || {};
  var id = String(t.id || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 60);
  if (!id || typeof data.data !== 'string' || !data.data) return { ok: false, error: 'Sortie vide.' };
  if (trackIds_().indexOf(id) >= 0) return { ok: true, id: id };
  var store = sheet_('Sorties (données)', ['Identifiant', 'Partie', 'Contenu']);
  var rows = chunks_(id, data.data);
  store.getRange(store.getLastRow() + 1, 1, rows.length, 3).setValues(rows);
  var index = sheet_('Sorties', TRACK_HEADER);
  index
    .getRange(index.getLastRow() + 1, 1, 1, TRACK_HEADER.length)
    .setNumberFormat('@')
    .setValues([[
      String(t.start || ''), String(t.end || ''), String(t.station || station), String(t.duration || ''), String(t.km || ''),
      String(t.down || ''), String(t.runs || ''), String(t.pistes || ''), String(t.maxSpeed || ''), String(t.points || ''), id,
    ]]);
  return { ok: true, id: id };
}

/** Efface une sortie (ses lignes dans « Sorties » et « Sorties (données) »). */
function trackDelete_(id) {
  ['Sorties', 'Sorties (données)'].forEach(function (name) {
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
    if (!sh || sh.getLastRow() < 2) return;
    var width = name === 'Sorties' ? TRACK_HEADER.length : 3;
    var col = name === 'Sorties' ? width - 1 : 0;
    var last = sh.getLastRow();
    var all = sh.getRange(2, 1, last - 1, width).getValues();
    var keep = all.filter(function (r) { return String(r[col]) !== id; });
    if (keep.length === all.length) return;
    sh.getRange(2, 1, last - 1, width).clearContent();
    if (keep.length) sh.getRange(2, 1, keep.length, width).setValues(keep);
  });
  return { ok: true };
}

// ---------- Entrées du script ----------

function doPost(e) {
  var data;
  try {
    data = JSON.parse(e.postData.contents);
  } catch (err) {
    return reply_({ ok: false, error: 'Message illisible.' });
  }
  // Connexion admin : identifiant et mot de passe (sans dire lequel des deux est faux).
  if (data.action === 'login') {
    var id = String(data.id || '').trim().toLowerCase();
    var good = id === String(IDENTIFIANT_ADMIN).trim().toLowerCase() && data.key === MOT_DE_PASSE;
    return reply_(good ? { ok: true, info: 'Bienvenue.' } : { ok: false, error: 'Identifiant ou mot de passe incorrect.' });
  }
  if (data.key !== MOT_DE_PASSE) return reply_({ ok: false, error: 'Mot de passe incorrect.' });
  if (data.action === 'ping') return reply_({ ok: true, info: 'Mot de passe accepté.' });
  var station = cleanStation_(data.station);
  if (!station) return reply_({ ok: false, error: 'Station manquante.' });

  // Lectures protégées par le mot de passe (pas besoin de verrou).
  if (data.action === 'backups') return reply_({ ok: true, backups: backups_(station) });
  if (data.action === 'tracks') return reply_({ ok: true, tracks: trackIds_() });
  if (data.action === 'track') {
    var track = readBlobFrom_('Sorties (données)', String(data.id || ''));
    return track ? reply_({ ok: true, data: track }) : reply_({ ok: false, error: 'Sortie introuvable.' });
  }
  if (data.action === 'current') {
    var cur = current_(station);
    if (cur) delete cur.row;
    return reply_({ ok: true, current: cur });
  }
  if (data.action === 'restore') {
    var now = current_(station);
    var text = now && now.id === String(data.id || '')
      ? readBlobFrom_('Projet (données)', 'projet:' + station)
      : readBlobFrom_('Sauvegardes (données)', String(data.id || ''));
    return text ? reply_({ ok: true, data: text }) : reply_({ ok: false, error: 'Sauvegarde introuvable.' });
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (data.action === 'log') {
      var added = 0;
      var rows = data.rows || [];
      if (rows.length && data.columns) {
        var reg = sheet_('Registre', data.columns);
        var width = data.columns.length;
        // La dernière colonne est l'identifiant : une ligne renvoyée deux fois n'est notée qu'une fois.
        var seen = {};
        if (reg.getLastRow() > 1) {
          reg.getRange(2, width, reg.getLastRow() - 1, 1).getValues().forEach(function (r) { seen[r[0]] = true; });
        }
        var fresh = rows.filter(function (r) { return r.length === width && !seen[r[width - 1]]; });
        if (fresh.length) {
          reg.getRange(reg.getLastRow() + 1, 1, fresh.length, width).setNumberFormat('@').setValues(fresh);
          added = fresh.length;
        }
      }
      if (typeof data.state === 'string') writeBlob_('state:' + station, data.state);
      if (data.table) {
        var st = sheet_('État ' + station, null);
        st.clearContents();
        var table = [['Nom', 'Type', 'Secteur', 'Statut', 'Depuis', 'Remarque']].concat(
          data.table.map(function (t) { return [t.name, t.type, t.sector || '', t.status, t.since, t.note]; }),
        );
        st.getRange(1, 1, table.length, 6).setNumberFormat('@').setValues(table);
        st.getRange(1, 1, 1, 6).setFontWeight('bold');
        st.getRange(1, 4, table.length, 1).setBackgrounds(
          table.map(function (r, i) { return [i === 0 ? null : STATUS_COLORS[r[3]] || null]; }),
        );
      }
      return reply_({ ok: true, added: added });
    }
    if (data.action === 'plan') {
      if (typeof data.plan !== 'string') return reply_({ ok: false, error: 'Plan manquant.' });
      writeBlob_('plan:' + station, data.plan);
      return reply_({ ok: true });
    }
    if (data.action === 'backup') return reply_(backup_(station, data));
    if (data.action === 'save') return reply_(save_(station, data));
    if (data.action === 'trackPut') return reply_(trackPut_(station, data));
    if (data.action === 'trackDelete') return reply_(trackDelete_(String(data.id || '')));
    return reply_({ ok: false, error: 'Action inconnue.' });
  } finally {
    lock.releaseLock();
  }
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  var station = cleanStation_(p.station);
  if (!station) return reply_({ ok: true, info: 'Registre des pistes : script en service.' });
  if (p.what === 'plan') return reply_({ ok: true, plan: readBlob_('plan:' + station) });
  return reply_({ ok: true, state: readBlob_('state:' + station) });
}
