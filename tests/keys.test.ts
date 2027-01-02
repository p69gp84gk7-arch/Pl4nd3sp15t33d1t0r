import { describe, expect, it } from 'vitest';
import { Bindings, clash } from '../src/game/bindings';
import { keyHelp, type KeyMode } from '../src/game/keyHelp';
import { ACT_IDS, ACTS, BLADE_ACTS, codeOf, EASY_TOOLS, GRAB_KEYS, GROOM_KEYS, GROOM_TAPS, PATROL_TAPS, SKI_KEYS, SNOW_KEYS, SNOW_TAPS, tokenOf, type ActId } from '../src/game/keys';
import { parseSettings } from '../src/game/settings';

const MODES: KeyMode[] = ['ski', 'groom', 'groomEasy', 'sled', 'snowski', 'aid', 'aidski', 'foot', 'footski', 'blaster'];
const shown = (m: KeyMode, b = new Bindings()) => new Set(keyHelp(m, b).flatMap((g) => g.rows.flatMap((r) => r.caps.flat(2).flatMap((c) => c.codes))));
/** Les commandes sans touche d'origine ne sont écrites que si le joueur leur en donne une. */
const real = (codes: string[]) => codes.filter((k) => !k.startsWith('Act:'));
const easyTaps = real(Object.entries(GROOM_TAPS).flatMap(([k, tool]) => (EASY_TOOLS.includes(tool!) ? [k] : [])));
const SCREEN = ['KeyC', 'KeyR', 'Escape'];
const VIEW = ['Mouse0'];

describe('jeu : les touches du menu pause', () => {
  it('une lettre est celle écrite sur la touche, sur un clavier français comme américain', () => {
    const at = (code: string, key: string) => codeOf({ code, key });
    // Le M et la virgule d'un clavier français sont à la place du point-virgule et du M américains.
    expect([at('Semicolon', 'm'), at('Semicolon', 'M'), at('KeyM', ','), at('KeyM', '?'), at('KeyM', 'm')]).toEqual(['KeyM', 'KeyM', 'Char,', 'Char?', 'KeyM']);
    expect([at('KeyA', 'q'), at('KeyW', 'z'), at('KeyS', 's')]).toEqual(['KeyQ', 'KeyZ', 'KeyS']);
    // Le reste garde sa place : pavé, chiffres (avec ou sans Maj), flèches, alphabets non latins.
    expect([at('Numpad7', '7'), at('Digit1', '&'), at('ArrowUp', 'ArrowUp'), at('Space', ' '), at('KeyF', 'а')]).toEqual(['Numpad7', 'Digit1', 'ArrowUp', 'Space', 'KeyF']);
  });

  it('chaque touche qui marche est écrite, dans tous les modes', () => {
    const works: Record<KeyMode, string[]> = {
      ski: [...Object.values(SKI_KEYS).flat(), ...GRAB_KEYS.filter((k) => /[19]$/.test(k)), 'KeyE', 'Enter', 'KeyM'],
      groom: [...Object.values(GROOM_KEYS).flat(), ...real(Object.keys(GROOM_TAPS)), ...VIEW],
      groomEasy: [GROOM_KEYS.go, GROOM_KEYS.back, GROOM_KEYS.left, GROOM_KEYS.right, easyTaps].flat(),
      sled: [...Object.values(SNOW_KEYS).flat(), ...Object.keys(SNOW_TAPS)],
      snowski: [...Object.values(SKI_KEYS).flat(), 'KeyE', 'Enter', ...Object.keys(SNOW_TAPS).filter((k) => k !== 'KeyT')],
      aid: [SNOW_KEYS.go, SNOW_KEYS.back, SNOW_KEYS.left, SNOW_KEYS.right, SNOW_KEYS.act, Object.keys(PATROL_TAPS)].flat(),
      foot: [SNOW_KEYS.go, SNOW_KEYS.back, SNOW_KEYS.left, SNOW_KEYS.right, SNOW_KEYS.act, 'KeyV', 'KeyX'].flat(),
      footski: [...Object.values(SKI_KEYS).flat(), 'KeyE', 'Enter', 'KeyV', 'KeyX'],
      blaster: [SNOW_KEYS.go, SNOW_KEYS.back, SNOW_KEYS.left, SNOW_KEYS.right, SNOW_KEYS.act, 'KeyV', 'KeyF', 'KeyB', 'KeyN', 'KeyI', 'KeyK'].flat(),
      aidski: [...Object.values(SKI_KEYS).flat(), 'KeyE', 'Enter', ...Object.keys(PATROL_TAPS)],
    };
    for (const m of MODES) {
      const on = shown(m);
      expect([...works[m], ...SCREEN].filter((k) => !on.has(k))).toEqual([]);
    }
  });

  it('chaque touche écrite marche, et rien n’est écrit deux fois dans un groupe', () => {
    const groom = new Set([...Object.values(GROOM_KEYS).flat(), ...Object.keys(GROOM_TAPS), ...SCREEN, ...VIEW, 'ShiftLeft', 'ShiftRight']);
    expect([...shown('groom')].filter((k) => !groom.has(k))).toEqual([]);
    // En mode simple, rien de ce qui règle la lame.
    const easy = new Set([GROOM_KEYS.go, GROOM_KEYS.back, GROOM_KEYS.left, GROOM_KEYS.right, easyTaps, SCREEN, VIEW, 'ShiftLeft', 'ShiftRight'].flat());
    expect([...shown('groomEasy')].filter((k) => !easy.has(k))).toEqual([]);
    for (const m of MODES)
      for (const g of keyHelp(m, new Bindings())) {
        const what = g.rows.map((r) => r.what);
        expect(new Set(what).size).toBe(what.length);
        for (const r of g.rows) expect(r.caps.flat().every((c) => c.text && c.codes.length)).toBe(true);
      }
  });

  it('toute la lame est au pavé numérique, et garde une autre touche', () => {
    for (const k of BLADE_ACTS) {
      expect(GROOM_KEYS[k][0]).toMatch(/^Numpad/);
      expect(GROOM_KEYS[k][1]).toMatch(/^Key[A-Z]$/);
    }
  });

  it('à l’origine, une touche n’a qu’un effet à la fois', () => {
    for (const a of ACT_IDS) for (const b of ACT_IDS) if (clash(a, b)) expect(ACTS[a].keys.flat().filter((c) => ACTS[b].keys.flat().includes(c)), `${a}, ${b}`).toEqual([]);
    // Aucune commande ne prend le nom d'une autre.
    for (const a of ACT_IDS) expect(new Bindings().read(ACTS[a].in[0], tokenOf(a))).toBe(tokenOf(a));
  });

  it('le damage se fait de nuit, sauf si l’on choisit le jour', () => {
    expect(parseSettings(null, false).night).toBe(true);
    expect(parseSettings('{"night":false}', false).night).toBe(false);
    expect(parseSettings('{"night":"non"}', true).night).toBe(true);
  });
});

describe('jeu : chacun règle ses touches', () => {
  const caps = (b: Bindings, id: ActId) => b.slots(id).map((s) => s[0]);

  it('une touche changée fait la même chose, et l’ancienne ne fait plus rien', () => {
    const b = new Bindings();
    expect(b.set('radar', 0, 'KeyW')).toEqual({ moved: [] });
    expect([b.read('damage', 'KeyW'), b.read('damage', 'KeyV'), b.cap('radar')]).toEqual(['KeyV', '', 'W']);
    // Le W faisait aussi avancer, sans être écrit : le Z reste.
    expect([b.read('damage', 'KeyZ'), b.read('damage', 'ArrowUp'), b.cap('go')]).toEqual(['KeyZ', 'ArrowUp', '↑']);
    // Ailleurs, rien n'a bougé : V reste « Alarme suivante », et ce que personne n'a pris passe tel quel.
    expect([b.read('nivoculteur', 'KeyV'), b.read('ski', 'Digit3'), b.read('damage', 'Escape')]).toEqual(['KeyV', 'Digit3', 'Escape']);
  });

  it('une touche déjà prise s’échange', () => {
    const b = new Bindings();
    expect(b.set('tiller', 0, 'KeyV')).toEqual({ moved: [{ id: 'radar', to: 'KeyF' }] });
    expect([b.read('damage', 'KeyV'), b.read('damage', 'KeyF')]).toEqual(['KeyF', 'KeyV']);
    // Pour tous les jeux à la fois : chacun de ceux qui l'avaient reçoit l'ancienne.
    const all = new Bindings();
    const c = all.set('left', 0, 'KeyB');
    expect(c).toEqual({ moved: [{ id: 'rewind', to: 'ArrowLeft' }, { id: 'angleLeft', to: 'ArrowLeft' }, { id: 'turnLeft', to: 'ArrowLeft' }] });
    for (const board of ['ski', 'damage', 'nivoculteur', 'pisteur'] as const) expect(all.owner(board, 'KeyB')?.id).toBe('left');
  });

  it('si l’échange est impossible, on sait quelle commande n’a plus de touche', () => {
    const b = new Bindings();
    // « Espace » relève aussi la lame : la caméra ne peut pas la prendre.
    expect(b.set('jump', 0, 'KeyC')).toEqual({ moved: [{ id: 'camera' }] });
    expect(b.missing()).toEqual(['camera']);
    expect(shown('ski', b).has('KeyC')).toBe(true);
    expect(keyHelp('ski', b).flatMap((g) => g.rows).find((r) => r.what === 'Changer de caméra')?.caps).toEqual([]);
    b.set('camera', 0, 'KeyW');
    expect(b.missing()).toEqual([]);
  });

  it('une case de plus, ou deux cases échangées', () => {
    const b = new Bindings();
    b.set('jump', 1, 'Mouse2');
    expect(caps(b, 'jump')).toEqual(['Space', 'Mouse2']);
    b.set('jump', 0, 'Mouse2');
    expect(caps(b, 'jump')).toEqual(['Mouse2', 'Space']);
    expect([b.read('ski', 'Mouse2'), b.say('jump')]).toEqual(['Space', 'Clic droit ou Espace']);
  });

  it('la molette et la souris se donnent comme une touche, et la vue garde un bouton', () => {
    const b = new Bindings();
    expect(b.set('faster', 0, 'WheelUp')).toEqual({ moved: [{ id: 'up' }] });
    expect([b.read('damage', 'WheelUp'), caps(b, 'up').length]).toEqual([tokenOf('faster'), 3]);
    expect(b.set('blade', 0, 'Mouse0')).toEqual({ moved: [{ id: 'look' }] });
    expect(b.set('look', 0, 'KeyA')).toHaveProperty('why');
    b.set('look', 0, 'Mouse2');
    expect(b.missing()).toEqual([]);
  });

  it('certaines touches ne se donnent pas', () => {
    const b = new Bindings();
    for (const c of ['Escape', 'Digit4', 'F5', 'Tab', 'ControlLeft', 'AltRight', 'MetaLeft', '']) expect(b.set('jump', 0, c)).toHaveProperty('why');
    expect(b.set('go', 0, 'ShiftLeft')).toHaveProperty('why');
    expect(b.set('jump', 0, 'ShiftLeft')).toEqual({ moved: [] });
    // À skis, le nivoculteur a les deux jeux de touches : on ne lui prend pas le saut.
    expect(b.set('next', 0, 'ShiftLeft')).toEqual({ moved: [{ id: 'jump', to: 'KeyV' }] });
  });

  it('les choix se relisent, et se remettent à l’origine', () => {
    const b = new Bindings();
    b.set('jump', 0, 'Semicolon', ';');
    b.set('tiller', 0, 'KeyV');
    const again = new Bindings(b.save());
    expect(again.save()).toBe(b.save());
    expect([again.cap('jump'), again.cap('radar'), again.changed()]).toEqual([';', 'F', true]);
    // Revenir à la main aux touches d'origine ne laisse pas de trace.
    again.set('tiller', 0, 'KeyF');
    again.set('jump', 0, 'Space');
    expect(again.changed()).toBe(false);
    b.reset();
    expect([b.changed(), b.cap('jump')]).toEqual([false, 'Espace']);
  });

  it('un enregistrement abîmé, ou d’une autre version, ne bloque rien', () => {
    for (const raw of ['pas du json', '{"keys":3}', '{"keys":{"jump":"Space","inconnu":[["KeyA"]]}}', '[]']) expect(new Bindings(raw).changed()).toBe(false);
    expect(caps(new Bindings('{"keys":{"jump":[["Escape"],["KeyW"]]}}'), 'jump')).toEqual(['KeyW']);
    // Une commande ajoutée après coup ne reprend pas la touche que le joueur a donnée à une autre.
    const b = new Bindings('{"keys":{"jump":[["KeyC"]]}}');
    expect([b.owner('ski', 'KeyC')?.id, b.missing()]).toEqual(['jump', ['camera']]);
  });

  it('tout ce qui est écrit marche encore après des changements', () => {
    const b = new Bindings();
    b.set('left', 1, 'KeyK');
    b.set('act', 0, 'Mouse2');
    b.set('up', 0, 'KeyT');
    for (const m of MODES)
      for (const c of shown(m, b)) {
        const boards = m === 'ski' ? (['ski'] as const) : m.startsWith('groom') ? (['damage'] as const) : m === 'sled' ? (['nivoculteur'] as const) : (['nivoculteur', 'ski'] as const);
        expect(boards.some((x) => b.read(x, c)), `${m} ${c}`).toBe(true);
      }
    for (const a of ACT_IDS) for (const o of ACT_IDS) if (clash(a, o)) expect(b.slots(a).flat().filter((c) => b.slots(o).flat().includes(c))).toEqual([]);
  });
});
