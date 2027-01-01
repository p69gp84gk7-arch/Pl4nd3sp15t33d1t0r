import { describe, expect, it } from 'vitest';
import { CUTS, DEFAULT_LOOK, PERSONAS, SKINS, parseLook, personaOf } from '../src/game/outfits';
import { SKIER_HEIGHT, SkierModel } from '../src/game/skierModel';
import * as THREE from 'three';

describe('jeu : les tenues', () => {
  it('une ancienne tenue enregistrée garde ses couleurs et prend la coupe d’origine', () => {
    const l = parseLook({ board: true, jacket: '#1f6fd1', pants: '#2b2b2b', helmet: '#d62828', skis: '#f5f5f5' });
    expect(l).toEqual({ ...DEFAULT_LOOK, board: true, jacket: '#1f6fd1', pants: '#2b2b2b', helmet: '#d62828', skis: '#f5f5f5' });
  });

  it('ce qui n’est pas valable est remplacé', () => {
    for (const bad of [undefined, null, 'x', 3, [], { jacket: 'red', cut: 'toString', head: 'constructor', eyes: 4, skin: 99, pack: 'oui', board: 1 }]) expect(parseLook(bad)).toEqual(DEFAULT_LOOK);
    expect(parseLook({ skin: SKINS.length - 1 }).skin).toBe(SKINS.length - 1);
  });

  it('chaque personnage est valable, différent des autres, et se reconnaît', () => {
    for (const p of PERSONAS) {
      const look = parseLook({ ...p.look, board: true, skin: 2 });
      expect(look).toEqual({ ...p.look, board: true, skin: 2 });
      expect(personaOf(look)?.id).toBe(p.id);
      expect(personaOf({ ...look, pants: '#123456' })).toBeUndefined();
    }
    expect(personaOf(DEFAULT_LOOK)?.id).toBe('rouge');
    expect(new Set(PERSONAS.map((p) => p.look.cut)).size).toBe(Object.keys(CUTS).length);
  });

  it('chaque tenue se coud, sans changer la taille du personnage', () => {
    const still = { x: 0, y: 0, z: 0, heading: 0, ground: () => 0, speed: 0, turnG: 0, toFall: 0, steep: 0, air: false, spin: 0, flip: 0, fakie: false, charge: 0, brake: false, push: false, fallen: 0, sink: 0 };
    for (const p of PERSONAS)
      for (const board of [false, true]) {
        const k = new SkierModel({ ...p.look, board }, 1);
        k.update(still, 0.016);
        k.root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(k.root);
        expect(Number.isFinite(box.min.y + box.max.y), p.name).toBe(true);
        // Un bonnet à pompon dépasse un peu ; personne ne change de taille.
        expect(box.max.y, p.name).toBeGreaterThan(SKIER_HEIGHT - 0.3);
        expect(box.max.y, p.name).toBeLessThan(SKIER_HEIGHT + 0.06);
        k.dispose();
      }
  });
});
