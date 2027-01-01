/**
 * « Utilisateurs » (admin) : créer un identifiant pour quelqu'un et choisir son profil (ou, sur
 * mesure, les parties de l'application qui lui sont ouvertes) ; changer ses accès, son mot de
 * passe, le mettre en pause.
 */
import { OldScript, type SheetConfig } from '../ops/sheet';
import { button, el } from '../ui/dom';
import { icon } from '../ui/glyphs';
import { type Account, type AccountEdit, copyScript, deleteAccount, listAccounts, newPassword, saveAccount, suggestId } from './users';
import { CUSTOM, type Part, PART_IDS, PARTS, type Profile, PROFILE_IDS, profileName, profileOf, PROFILES } from './space';

const appUrl = () => location.origin + location.pathname;

export function openUsers(cfg: SheetConfig): void {
  const dialog = el('dialog', { class: 'users-dialog', 'aria-label': 'Utilisateurs' });
  const body = el('div', { class: 'users-body' });
  dialog.append(el('div', { class: 'users-head' }, el('h2', {}, 'Utilisateurs'), button('', 'Fermer', () => dialog.close(), 'users-close', 'x')), body);
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();

  let accounts: Account[] = [];
  const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

  const load = async () => {
    body.replaceChildren(el('p', { class: 'status' }, 'Lecture des comptes…'));
    try {
      accounts = await listAccounts(cfg);
      showList();
    } catch (err) {
      if (err instanceof OldScript) showOldScript();
      else body.replaceChildren(el('p', { class: 'status error' }, `Les comptes ne peuvent pas être lus pour l’instant (${message(err)}).`), el('div', { class: 'buttons' }, button('Réessayer', 'Relire la liste', () => void load(), '', 'refresh')));
    }
  };

  /** Le script du tableur n'est pas à jour : ce qu'il faut faire, et le bouton pour le copier. */
  const showOldScript = () => {
    const copy = button('Copier le script', 'Copier le nouveau script (votre mot de passe y est déjà)', () => {
      void copyScript(cfg).then((r) => copy.replaceChildren(icon('check'), el('span', {}, r === 'copied' ? 'Script copié' : 'Script téléchargé')));
    }, 'primary', 'file-text');
    body.replaceChildren(
      el('p', {}, 'Pour créer des utilisateurs, le script de votre tableur doit d’abord être mis à jour (une seule fois).'),
      el(
        'ol',
        { class: 'users-steps' },
        el('li', {}, 'Copiez le nouveau script. ', copy, el('small', {}, 'Votre mot de passe et votre identifiant y sont déjà écrits : ne le partagez pas.')),
        el('li', {}, 'Dans le tableur Google Sheet : menu Extensions → Apps Script. Effacez tout, collez, puis enregistrez (disquette).'),
        el('li', {}, '« Déployer » → « Gérer les déploiements » → crayon → Version : « Nouvelle version » → « Déployer ».'),
        el('li', {}, 'Revenez ici et touchez « C’est fait ».'),
      ),
      el('div', { class: 'buttons' }, button('C’est fait', 'Vérifier le script et ouvrir la liste', () => void load(), '', 'check')),
    );
  };

  const chips = (rights: Part[]) =>
    el('span', { class: 'users-chips' }, ...(rights.length ? rights.map((p) => el('span', {}, icon(PARTS[p].icon, 13), PARTS[p].label)) : [el('span', { class: 'none' }, 'Aucun accès')]));

  const showList = () => {
    body.replaceChildren(
      button('Ajouter un utilisateur', 'Créer un identifiant pour quelqu’un', () => showForm(), 'primary users-add', 'user-plus'),
      ...(accounts.length
        ? accounts.map((a) => {
            const b = button('', `Modifier ${a.name}`, () => showForm(a), a.active ? 'users-row' : 'users-row off');
            b.replaceChildren(
              el(
                'span',
                { class: 'users-who' },
                el('strong', {}, a.name, el('em', { class: 'users-profile' }, profileName(a.rights))),
                el('small', {}, `${a.id} · ${!a.active ? 'en pause' : a.last ? `dernière connexion le ${frDate(a.last)}` : 'pas encore venu'}`),
                chips(a.rights),
              ),
              icon('chevron-right', 16),
            );
            return b;
          })
        : [el('p', { class: 'status' }, 'Personne d’autre que vous pour l’instant.')]),
      el('p', { class: 'hint' }, 'Vous avez accès à tout, et la gestion des comptes reste à vous. Chacun a ses propres sorties du Traqueur ; elles sont enregistrées dans votre tableur, onglet « Sorties ».'),
    );
  };

  /** Créer (sans compte) ou modifier un compte. */
  const showForm = (a?: Account) => {
    const name = el('input', { type: 'text', maxlength: '60', autocomplete: 'off', required: '' });
    const id = el('input', { type: 'text', maxlength: '30', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', required: '' });
    const pass = el('input', { type: 'text', minlength: '8', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', required: '' });
    name.value = a?.name ?? '';
    if (!a) {
      pass.value = newPassword();
      let typed = false;
      id.addEventListener('input', () => (typed = id.value !== ''));
      name.addEventListener('input', () => {
        if (!typed) id.value = suggestId(name.value, accounts.map((x) => x.id));
      });
    }
    const boxes = PART_IDS.map((p) => {
      const box = el('input', { type: 'checkbox', value: p });
      box.checked = a ? a.rights.includes(p) : false;
      return { p, box, row: el('label', { class: 'users-part' }, box, icon(PARTS[p].icon, 18), el('span', {}, PARTS[p].label, el('small', {}, PARTS[p].hint))) };
    });
    const own = el('fieldset', { class: 'users-own' }, el('legend', {}, 'Il ou elle peut ouvrir'), ...boxes.map((b) => b.row));
    /** Choisir un profil coche ses parties ; « Sur mesure » les montre, telles qu'elles étaient. */
    const pick = (id: Profile | 'custom') => {
      own.hidden = id !== 'custom';
      if (id === 'custom') return;
      const rights: readonly Part[] = PROFILES[id].rights;
      for (const b of boxes) b.box.checked = rights.includes(b.p);
    };
    const first = a ? (profileOf(a.rights) ?? 'custom') : 'joueur';
    const profiles = ([...PROFILE_IDS, 'custom'] as const).map((id) => {
      const p = id === 'custom' ? CUSTOM : PROFILES[id];
      const dot = el('input', { type: 'radio', name: 'profil', value: id });
      dot.checked = id === first;
      dot.addEventListener('change', () => pick(id));
      return el('label', { class: 'users-part' }, dot, icon(p.icon, 18), el('span', {}, p.label, el('small', {}, p.hint)));
    });
    pick(first);
    const msg = el('p', { class: 'status', role: 'alert' });
    const busy = (on: boolean) => form.querySelectorAll('button').forEach((b) => (b.disabled = on));
    const send = async (edit: AccountEdit, after: () => void) => {
      busy(true);
      msg.className = 'status';
      msg.textContent = 'Enregistrement…';
      try {
        accounts = await saveAccount(cfg, edit);
        after();
      } catch (err) {
        msg.className = 'status error';
        msg.textContent = message(err);
      } finally {
        busy(false);
      }
    };
    const form = el('form', { class: 'users-form' });
    form.append(
      el('label', {}, 'Nom ou prénom', name),
      ...(a ? [el('p', { class: 'users-id' }, 'Identifiant : ', el('strong', {}, a.id))] : [el('label', {}, 'Identifiant', id), el('label', {}, 'Mot de passe', pass)]),
      el('fieldset', { class: 'users-profiles' }, el('legend', {}, 'Son profil'), ...profiles),
      own,
      el('p', { class: 'hint' }, 'Quel que soit le profil, la gestion des comptes reste à vous.'),
      msg,
      el('div', { class: 'buttons' }, button('Retour', 'Revenir à la liste', () => showList(), '', 'chevron-left'), el('button', { type: 'submit', class: 'primary' }, a ? 'Enregistrer' : 'Créer le compte')),
    );
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const rights = boxes.filter((b) => b.box.checked).map((b) => b.p);
      if (!rights.length) {
        msg.className = 'status error';
        msg.textContent = 'Cochez au moins une partie.';
        return;
      }
      if (a) void send({ id: a.id, name: name.value.trim(), rights }, showList);
      else {
        const [who, password] = [id.value.trim().toLowerCase(), pass.value];
        void send({ create: true, id: who, name: name.value.trim(), rights, password }, () => showCard(name.value.trim(), who, password));
      }
    });
    if (a) {
      const renew = button('Nouveau mot de passe', 'L’ancien ne marchera plus', () => {
        if (!confirm(`Donner un nouveau mot de passe à ${a.name} ? L’ancien ne marchera plus.`)) return;
        const password = newPassword();
        void send({ id: a.id, password }, () => showCard(a.name, a.id, password));
      }, '', 'key');
      const pause = button(a.active ? 'Mettre en pause' : 'Réactiver', a.active ? 'Le compte reste, mais ne peut plus se connecter' : 'Le compte peut de nouveau se connecter', () => void send({ id: a.id, active: !a.active }, showList), '', a.active ? 'pause' : 'play');
      const del = button('Supprimer', 'Supprimer ce compte', async () => {
        if (!confirm(`Supprimer le compte de ${a.name} ? Ses sorties enregistrées restent dans votre tableur.`)) return;
        busy(true);
        try {
          accounts = await deleteAccount(cfg, a.id);
          showList();
        } catch (err) {
          msg.className = 'status error';
          msg.textContent = message(err);
          busy(false);
        }
      }, 'danger', 'trash');
      form.append(el('div', { class: 'buttons users-more' }, renew, pause, del));
    }
    body.replaceChildren(el('h3', {}, a ? a.name : 'Nouvel utilisateur'), form);
    if (!a) name.focus();
  };

  /** Le compte est prêt : ce qu'il faut envoyer à la personne (le mot de passe ne sera plus montré). */
  const showCard = (name: string, id: string, password: string) => {
    const text = `Bonjour ${name}, voici ton accès :\n${appUrl()}\nIdentifiant : ${id}\nMot de passe : ${password}`;
    const copy = button('Copier', 'Copier ce message', () => {
      void navigator.clipboard.writeText(text).then(
        () => copy.replaceChildren(icon('check'), el('span', {}, 'Copié')),
        () => getSelection()?.selectAllChildren(card),
      );
    }, 'primary', 'file-text');
    const card = el('pre', { class: 'users-card' }, text);
    const share = 'share' in navigator ? button('Envoyer…', 'Envoyer par message ou courriel', () => void navigator.share({ text }).catch(() => undefined), 'primary', 'send') : '';
    body.replaceChildren(
      el('h3', {}, 'C’est prêt'),
      el('p', {}, 'Envoyez-lui ce message. Notez le mot de passe si besoin : il ne sera plus affiché.'),
      card,
      el('div', { class: 'buttons' }, share, copy, button('Terminé', 'Revenir à la liste', () => showList())),
    );
  };

  void load();
}

/** « 2026-12-24 09:12:00 » → « 24 déc. à 09:12 ». */
function frDate(s: string): string {
  const d = new Date(s.replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return s;
  return `${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
}
