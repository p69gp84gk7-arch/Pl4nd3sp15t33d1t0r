/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

export default defineConfig({
  // Chemins relatifs : l'app fonctionne aussi ouverte depuis un sous-dossier.
  base: './',
  test: {
    environment: 'node',
  },
});
