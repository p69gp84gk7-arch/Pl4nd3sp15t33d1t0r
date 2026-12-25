/**
 * Point d'entrée : l'application (après la connexion),
 * un écran de diffusion si l'adresse contient « ?ecran=… »,
 * ou le registre des pistes si elle contient « ?registre=<station> ».
 */
import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import { parseScreen } from './ops/screenUrl';
import { registerOffline } from './pwa/register';
import { hideSplash, splashError } from './ui/splash';

const screen = parseScreen(location.search);
const register = new URLSearchParams(location.search).get('registre');
if (screen) {
  void import('./ops/screen').then((m) => {
    hideSplash();
    return m.startScreen(screen);
  }, splashError);
} else if (register) {
  void import('./ops/registerPage').then((m) => {
    hideSplash();
    return m.startRegister(register);
  }, splashError);
} else {
  // L'application elle-même : réservée à l'admin et aux utilisateurs qu'il a créés.
  void import('./auth/admin').then((auth) => {
    const open = () => import('./app');
    if (auth.adminSession()) {
      open().catch(splashError);
      const rights = () => JSON.stringify(auth.adminSession()?.rights ?? null);
      const before = rights();
      // Mot de passe changé, compte en pause ? L'appareil est déconnecté. Accès changés ? On recharge.
      void auth.stillValid().then((ok) => {
        if (!ok) auth.logOut();
        // Une sortie en cours d'enregistrement n'est pas perdue : elle est gardée et reprend en pause.
        if (!ok || rights() !== before) location.reload();
      });
    } else {
      hideSplash();
      auth.showLogin(open);
    }
  }, splashError);
}
registerOffline();
