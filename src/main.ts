/**
 * Point d'entrée : l'application (après la connexion admin),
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
else {
  // L'application elle-même : réservée à l'admin (identifiant et mot de passe du tableur).
  void import('./auth/admin').then((auth) => {
    const open = () => void import('./app');
    if (auth.adminSession()) {
      open();
      // Mot de passe changé dans le script entre-temps ? L'appareil est déconnecté.
      void auth.stillValid().then((ok) => {
        if (!ok) {
          auth.logOut();
          location.reload();
        }
      });
    } else auth.showLogin(open);
  });
}
