/**
 * Point d'entrée : l'application (onglets Éditeur et Ouverture des pistes),
 * un écran de diffusion si l'adresse contient « ?ecran=… »,
 * ou le registre des pistes si elle contient « ?registre=<station> ».
 */
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { parseScreen } from './ops/screenUrl';

const screen = parseScreen(location.search);
const register = new URLSearchParams(location.search).get('registre');
if (screen) void import('./ops/screen').then((m) => m.startScreen(screen));
else if (register) void import('./ops/registerPage').then((m) => m.startRegister(register));
else void import('./app');
