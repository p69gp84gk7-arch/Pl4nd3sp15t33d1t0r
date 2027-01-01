import { describe, expect, it } from 'vitest';
import { BLADE_KEYS, BLADE_PAD, padCode, type BladeKey } from '../src/game/bladePanel';
import { GRAB_KEYS, GROOM_KEYS, GROOM_TAPS, keyHelp, SKI_KEYS, SNOW_KEYS, SNOW_TAPS, type KeyMode } from '../src/game/keys';
import { parseSettings } from '../src/game/settings';

const MODES: KeyMode[] = ['ski', 'groom', 'sled', 'snowski'];
const shown = (m: KeyMode) => new Set(keyHelp(m).flatMap((g) => g.rows.flatMap((r) => r.caps.flat(2).flatMap((c) => c.codes))));
const SCREEN = ['KeyC', 'KeyR', 'Escape'];

describe('jeu : les touches du menu pause', () => {
  it('chaque touche qui marche est écrite, dans les quatre modes', () => {
    const works: Record<KeyMode, string[]> = {
      ski: [...Object.values(SKI_KEYS).flat(), ...GRAB_KEYS.filter((k) => /[19]$/.test(k)), 'KeyE', 'Enter', 'KeyM'],
      groom: [...Object.values(GROOM_KEYS).flat(), ...Object.keys(GROOM_TAPS)],
      sled: [...Object.values(SNOW_KEYS).flat(), ...Object.keys(SNOW_TAPS)],
      snowski: [...Object.values(SKI_KEYS).flat(), 'KeyE', 'Enter', ...Object.keys(SNOW_TAPS).filter((k) => k !== 'KeyT')],
    };
    for (const m of MODES) {
      const on = shown(m);
      expect([...works[m], ...SCREEN].filter((k) => !on.has(k))).toEqual([]);
    }
  });

  it('chaque touche écrite marche, et rien n’est écrit deux fois dans un groupe', () => {
    const groom = new Set([...Object.values(GROOM_KEYS).flat(), ...Object.keys(GROOM_TAPS), ...SCREEN]);
    expect([...shown('groom')].filter((k) => !groom.has(k))).toEqual([]);
    for (const m of MODES)
      for (const g of keyHelp(m)) {
        const what = g.rows.map((r) => r.what);
        expect(new Set(what).size).toBe(what.length);
        for (const r of g.rows) expect(r.caps.flat().every((c) => c.text && c.codes.length)).toBe(true);
      }
  });

  it('toute la lame est au pavé numérique, et garde ses lettres', () => {
    for (const k of Object.keys(BLADE_KEYS) as BladeKey[]) expect(GROOM_KEYS[k]).toEqual(expect.arrayContaining([padCode(BLADE_PAD[k]), `Key${BLADE_KEYS[k]}`]));
    expect([padCode('+'), padCode('−'), padCode('.'), padCode('8')]).toEqual(['NumpadAdd', 'NumpadSubtract', 'NumpadDecimal', 'Numpad8']);
    // Une touche, un seul effet.
    const all = [...Object.values(GROOM_KEYS).flat(), ...Object.keys(GROOM_TAPS)];
    expect(new Set(all).size).toBe(all.length);
  });

  it('le damage se fait de nuit, sauf si l’on choisit le jour', () => {
    expect(parseSettings(null, false).night).toBe(true);
    expect(parseSettings('{"night":false}', false).night).toBe(false);
    expect(parseSettings('{"night":"non"}', true).night).toBe(true);
  });
});
