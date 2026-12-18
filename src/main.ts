/**
 * Point d'entrée : l'application (onglets Éditeur et Ouverture des pistes),
 * ou un écran de diffusion si l'adresse contient « ?ecran=… ».
 */
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { parseScreen } from './ops/screenUrl';

const screen = parseScreen(location.search);
if (screen) void import('./ops/screen').then((m) => m.startScreen(screen));
else void import('./app');
