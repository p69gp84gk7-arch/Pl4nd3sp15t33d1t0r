/// <reference types="vitest/config" />
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** Écrit « sw.js » avec la liste des fichiers de cette version : ceux qu'on garde pour ouvrir l'app sans réseau. */
function offlineFiles(): Plugin {
  return {
    name: 'fichiers-hors-reseau',
    apply: 'build',
    writeBundle(options) {
      const dir = options.dir ?? 'dist';
      const files = readdirSync(join(dir, 'assets')).map((f) => `assets/${f}`);
      const code = readFileSync(new URL('./src/pwa/sw.js', import.meta.url), 'utf8');
      if (!code.includes('/* fichiers */ []')) throw new Error('sw.js : place de la liste des fichiers introuvable');
      writeFileSync(join(dir, 'sw.js'), code.replace('/* fichiers */ []', JSON.stringify(files)));
    },
  };
}

export default defineConfig({
  // Chemins relatifs : l'app fonctionne aussi ouverte depuis un sous-dossier.
  base: './',
  plugins: [offlineFiles()],
  test: {
    environment: 'node',
  },
});
