/**
 * Plan des Pistes Editor — registre d'ouverture des pistes dans Google Sheet.
 *
 * INSTALLATION (une seule fois, environ 5 minutes) :
 *  1. Créez un tableur Google Sheet vide (par ex. « Registre des pistes »).
 *  2. Menu Extensions → Apps Script. Effacez le contenu et collez tout ce fichier.
 *  3. Changez le mot de passe ci-dessous (MOT_DE_PASSE), puis enregistrez (icône disquette).
 *  4. Bouton « Déployer » → « Nouveau déploiement » → type « Application Web » :
 *       - Exécuter en tant que : Moi
 *       - Qui peut accéder : Tout le monde
 *     Autorisez l'accès quand Google le demande (c'est votre propre script).
 *  5. Copiez l'adresse « Application Web » (elle finit par /exec) et collez-la dans
 *     l'application, onglet « Ouverture des pistes » → « Tableur Google Sheet »,
 *     avec le même mot de passe. Cliquez sur « Relier ».
 *
 * Ce que le script crée dans le tableur :
 *  - « Registre » : une ligne par événement (ouverture, fermeture, remarque, modification de tracé).
 *  - « État <station> » : l'état actuel de chaque piste, en couleur.
 *  - « Données » : l'état et le plan publiés pour les écrans de diffusion (ne pas modifier).
 *
 * L'écriture demande le mot de passe. La lecture (état des pistes et plan, pour les
 * écrans) est publique pour qui connaît l'adresse : n'y mettez rien de confidentiel.
 */
var MOT_DE_PASSE = 'changez-moi';

var CHUNK = 45000; // une cellule contient au plus 50 000 caractères
var STATUS_COLORS = {
  Ouverte: '#c8e6c9',
  'Partiellement ouverte': '#fff3c4',
  'En cours d’ouverture': '#e1bee7',
  Fermée: '#ffcdd2',
};

function reply_(obj) {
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

/** Enregistre un long texte, découpé en morceaux, sous une clé. */
function writeBlob_(key, text) {
  var sh = sheet_('Données', ['Clé', 'Partie', 'Contenu']);
  var last = sh.getLastRow();
  var kept = last > 1 ? sh.getRange(2, 1, last - 1, 3).getValues().filter(function (r) { return r[0] !== key; }) : [];
  for (var i = 0, n = 0; i < text.length || n === 0; i += CHUNK, n++) {
    // Le « x » devant évite qu'un morceau commençant par « = » ou « + » soit pris pour une formule.
    kept.push([key, n, 'x' + text.slice(i, i + CHUNK)]);
  }
  if (last > 1) sh.getRange(2, 1, last - 1, 3).clearContent();
  if (kept.length) sh.getRange(2, 1, kept.length, 3).setValues(kept);
}

function readBlob_(key) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Données');
  if (!sh || sh.getLastRow() < 2) return '';
  return sh
    .getRange(2, 1, sh.getLastRow() - 1, 3)
    .getValues()
    .filter(function (r) { return r[0] === key; })
    .sort(function (a, b) { return Number(a[1]) - Number(b[1]); })
    .map(function (r) { return String(r[2]).slice(1); })
    .join('');
}

function cleanStation_(s) {
  return String(s || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 40);
}

function doPost(e) {
  var data;
  try {
    data = JSON.parse(e.postData.contents);
  } catch (err) {
    return reply_({ ok: false, error: 'Message illisible.' });
  }
  if (data.key !== MOT_DE_PASSE) return reply_({ ok: false, error: 'Mot de passe incorrect.' });
  var station = cleanStation_(data.station);
  if (!station) return reply_({ ok: false, error: 'Station manquante.' });

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (data.action === 'log') {
      var added = 0;
      var rows = data.rows || [];
      if (rows.length) {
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
        var table = [['Piste', 'Type', 'Statut', 'Depuis', 'Remarque']].concat(
          data.table.map(function (t) { return [t.name, t.type, t.status, t.since, t.note]; }),
        );
        st.getRange(1, 1, table.length, 5).setNumberFormat('@').setValues(table);
        st.getRange(1, 1, 1, 5).setFontWeight('bold');
        st.getRange(1, 3, table.length, 1).setBackgrounds(
          table.map(function (r, i) { return [i === 0 ? null : STATUS_COLORS[r[2]] || null]; }),
        );
      }
      return reply_({ ok: true, added: added });
    }
    if (data.action === 'plan') {
      if (typeof data.plan !== 'string') return reply_({ ok: false, error: 'Plan manquant.' });
      writeBlob_('plan:' + station, data.plan);
      return reply_({ ok: true });
    }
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
