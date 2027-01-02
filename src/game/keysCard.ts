/**
 * La fenêtre où chaque joueur règle ses touches et ses boutons de souris. On choisit une case, puis on
 * appuie sur ce qu'on veut y mettre : une touche, un bouton de la souris ou la molette.
 */
import { el } from '../ui/dom';
import { icon, type IconName } from '../ui/glyphs';
import { mine, saveKeys, type Change } from './bindings';
import { ACTS, codeOf, type ActId } from './keys';

export type KeyTab = 'tous' | 'ski' | 'damage' | 'nivoculteur' | 'pisteur' | 'souris';
const TABS: Record<KeyTab, { label: string; glyph: IconName; acts: ActId[]; hint: string }> = {
  tous: { label: 'Tous les jeux', glyph: 'gamepad', acts: ['left', 'right', 'go', 'back', 'camera', 'restart'], hint: 'À skis, à la dameuse et en motoneige. Échap ouvre toujours la pause.' },
  ski: { label: 'Ski, snowboard', glyph: 'mountain-snow', acts: ['jump', 'grab', 'rewind', 'lift', 'map'], hint: 'Les chiffres 1 à 9 font toujours une figure précise, en l’air.' },
  damage: {
    label: 'Damage',
    glyph: 'tractor',
    acts: ['blade', 'up', 'down', 'angleLeft', 'angleRight', 'bite', 'glide', 'leftOpen', 'leftShut', 'rightOpen', 'rightShut', 'straight', 'set', 'tiller', 'free', 'flaps', 'rope', 'radar', 'park', 'confirm', 'faster', 'slower'],
    hint: 'Le curseur de vitesse se pousse aussi en tenant Maj, avec « Avancer » ou « Reculer ».',
  },
  nivoculteur: { label: 'Nivoculteur', glyph: 'snowflake', acts: ['act', 'next', 'pc', 'aim', 'turnLeft', 'turnRight', 'raise', 'lower', 'tow', 'list', 'swap', 'stop'], hint: 'À skis, les touches du ski marchent aussi. Les chiffres choisissent toujours dans la liste.' },
  pisteur: { label: 'Pisteur', glyph: 'siren', acts: ['act', 'next', 'tow', 'list', 'swap', 'stop'], hint: 'Les mêmes touches que le nivoculteur. À skis, celles du ski marchent aussi, et les chiffres choisissent dans la liste.' },
  souris: { label: 'Souris', glyph: 'mouse', acts: ['look'], hint: 'Les boutons et la molette peuvent aussi servir à toutes les autres commandes : choisissez une case dans un autre onglet, puis cliquez ou tournez la molette.' },
};

interface KeysDeps {
  tab: KeyTab;
  /** L'onglet regardé, pour y revenir. */
  seen(tab: KeyTab): void;
  /** Les touches ont changé : celles écrites à l'écran aussi. */
  changed(): void;
  close(): void;
  /** Les réglages de la souris qui ne sont pas des boutons (vitesse, sens). */
  mouse(redraw: () => void): HTMLElement[];
}

const quote = (id: ActId) => `«\u00a0${ACTS[id].name}\u00a0»`;
const quotes = (ids: ActId[]) => ids.map(quote).join(', ');

export function keysCard(o: KeysDeps): HTMLElement {
  let tab = o.tab;
  /** La case qui attend une touche. */
  let wait: { id: ActId; slot: number } | undefined;
  let note: { text: string; bad?: boolean; undo?: string } | undefined;

  const tabs = el('div', { class: 'keys-tabs', role: 'tablist' });
  const hint = el('p', { class: 'hint' });
  const list = el('div', { class: 'keys-rows' });
  const say = el('div', { class: 'keys-note', role: 'status' });
  const done = el('button', { type: 'button', class: 'primary' }, icon('check'), 'Terminé');
  const reset = el('button', { type: 'button' }, icon('rotate-ccw'), 'Touches d’origine') as HTMLButtonElement;
  const root = el(
    'div',
    { class: 'game-card game-touches', role: 'dialog', 'aria-label': 'Régler les touches et la souris' },
    el('h2', {}, icon('keyboard', 22), 'Touches et souris'),
    el('p', { class: 'hint' }, 'Choisissez une case, puis appuyez sur la touche, le bouton de la souris ou la molette à y mettre. Vos choix restent sur cet appareil.'),
    tabs,
    list,
    hint,
    el('div', { class: 'keys-foot' }, say, el('div', { class: 'game-actions' }, done, reset)),
  );

  const draw = () => {
    const lost = mine.missing();
    tabs.replaceChildren(
      ...(Object.keys(TABS) as KeyTab[]).map((k) => {
        const t = TABS[k];
        const b = el('button', { type: 'button', role: 'tab', 'aria-selected': String(k === tab), class: lost.some((id) => t.acts.includes(id)) ? 'lost' : '' }, icon(t.glyph, 16), t.label);
        b.addEventListener('click', () => {
          tab = k;
          o.seen(k);
          stop();
          root.scrollTop = 0;
        });
        return b;
      }),
    );
    hint.textContent = TABS[tab].hint;
    list.replaceChildren(
      ...TABS[tab].acts.map((id) => {
        const slots = mine.slots(id);
        // Une case de plus que les touches, tant qu'il y en a moins de deux.
        const count = Math.max(slots.length, ACTS[id].mouse ? 1 : 2);
        return el(
          'div',
          { class: `keys-row${lost.includes(id) ? ' lost' : ''}` },
          el('span', {}, ACTS[id].name),
          el(
            'span',
            { class: 'keys-slots' },
            ...Array.from({ length: count }, (_, i) => {
              const on = wait?.id === id && wait.slot === i;
              const text = slots[i] ? mine.text(slots[i][0], true) : '+';
              const b = el('button', { type: 'button', class: `${on ? 'wait' : ''}${slots[i] ? '' : ' none'}`, 'aria-label': `${ACTS[id].name} : ${on ? 'appuyez sur une touche' : slots[i] ? text : 'ajouter une touche'}` }, on ? 'Appuyez…' : text);
              b.addEventListener('click', () => {
                b.blur();
                wait = { id, slot: i };
                note = { text: ACTS[id].mouse ? 'Cliquez ici avec le bouton voulu. Échap : ne rien changer.' : 'Appuyez sur une touche ou un bouton de la souris, ou tournez la molette. Pour le clic gauche, cliquez dans la case. Échap : ne rien changer.' };
                draw();
              });
              return b;
            }),
          ),
        );
      }),
      ...(tab === 'souris' ? o.mouse(draw) : []),
    );
    say.className = `keys-note${note?.bad ? ' bad' : ''}`;
    say.replaceChildren();
    if (note) {
      say.append(el('span', {}, note.text));
      const back = note.undo;
      if (back !== undefined) {
        const b = el('button', { type: 'button' }, 'Annuler');
        b.addEventListener('click', () => {
          mine.restore(back);
          note = undefined;
          keep();
        });
        say.append(b);
      }
    } else if (lost.length) {
      say.classList.add('bad');
      say.append(el('span', {}, `Sans touche : ${quotes(lost)}.`));
    }
    reset.disabled = !mine.changed();
  };
  const keep = () => {
    saveKeys();
    o.changed();
    draw();
  };
  const stop = () => {
    wait = undefined;
    note = undefined;
    draw();
  };

  const told = (c: Change, code: string): string => {
    const key = mine.text(code, true);
    const first = `${quote(wait!.id)} : ${key}.`;
    if (c.why !== undefined || !c.moved.length) return first;
    const got = c.moved.filter((m) => m.to);
    const left = c.moved.filter((m) => !m.to);
    const bare = left.filter((m) => !mine.slots(m.id).length);
    const ids = (list: typeof left) => quotes(list.map((m) => m.id));
    return [
      first,
      got.length ? `En échange, ${mine.text(got[0].to!, true)} va à ${ids(got)}.` : '',
      left.length > bare.length ? `Elle quitte ${ids(left.filter((m) => !bare.includes(m)))}.` : '',
      bare.length ? `Plus de touche pour ${ids(bare)} : choisissez-en une.` : '',
    ]
      .filter(Boolean)
      .join(' ');
  };
  /** Ce que le joueur vient d'actionner va dans la case qui attend. */
  const take = (code: string, name?: string) => {
    if (!wait) return;
    const before = mine.save();
    const c = mine.set(wait.id, wait.slot, code, name);
    if (c.why !== undefined) {
      note = { text: c.why, bad: true };
      return draw();
    }
    note = { text: told(c, code), bad: c.moved.some((m) => !mine.slots(m.id).length), ...(mine.save() === before ? {} : { undo: before }) };
    wait = undefined;
    keep();
  };

  done.addEventListener('click', () => o.close());
  reset.addEventListener('click', () => {
    const before = mine.save();
    mine.reset();
    wait = undefined;
    note = { text: 'Toutes les touches sont comme à l’origine.', undo: before };
    keep();
  });

  // La fenêtre écoute avant le jeu : ce qu'on y règle ne fait rien d'autre.
  const quiet = (e: Event) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  /** La touche prise se relâche encore : elle ne doit pas appuyer sur un bouton de la fenêtre. */
  let held = '';
  const listen: { [K in 'keydown' | 'keyup' | 'mousedown' | 'mouseup' | 'contextmenu' | 'wheel']: (e: WindowEventMap[K]) => void } = {
    keydown: (e) => {
      if (e.code === 'Escape') {
        quiet(e);
        if (wait) stop();
        else if (!e.repeat) o.close();
        return;
      }
      if (!wait) return;
      quiet(e);
      if (e.repeat) return;
      held = e.code;
      const code = codeOf(e);
      take(code, e.key.length === 1 && e.key.trim() ? e.key.toUpperCase() : undefined);
    },
    keyup: (e) => {
      if (!held || e.code !== held) return;
      held = '';
      quiet(e);
    },
    mousedown: (e) => {
      if (!wait) return;
      const box = (e.target as Element | null)?.closest?.('.keys-slots button.wait');
      if (e.button === 0 && !box) {
        // Un clic ailleurs : on renonce. S'il vise une autre case, son propre clic la choisira.
        if (!(e.target as Element | null)?.closest?.('.keys-slots button')) stop();
        return;
      }
      quiet(e);
      button = e.button;
      // Le clic gauche se termine sur la case : elle ne doit pas se remettre à attendre.
      take(`Mouse${e.button}`);
    },
    mouseup: (e) => {
      if (button !== e.button) return;
      button = -1;
      quiet(e);
    },
    contextmenu: (e) => {
      if (root.contains(e.target as Node)) quiet(e);
    },
    wheel: (e) => {
      if (!wait || !e.deltaY) return;
      quiet(e);
      take(e.deltaY > 0 ? 'WheelDown' : 'WheelUp');
    },
  };
  let button = -1;
  const types = Object.keys(listen) as (keyof typeof listen)[];
  const on = (e: Event) => {
    // La fenêtre n'est plus là : elle rend le clavier.
    if (root.isConnected) return (listen[e.type as keyof typeof listen] as (e: Event) => void)(e);
    for (const t of types) window.removeEventListener(t, on, true);
  };
  for (const t of types) window.addEventListener(t, on, { capture: true, passive: false });
  draw();
  return root;
}
