/**
 * Point d'entrée : l'application (après la connexion),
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
  // L'application elle-même : réservée à l'admin et aux utilisateurs qu'il a créés.
  void import('./auth/admin').then((auth) => {
    const open = () => void import('./app');
    if (auth.adminSession()) {
      open();
      const rights = () => JSON.stringify(auth.adminSession()?.rights ?? null);
      const before = rights();
      // Mot de passe changé, compte en pause ? L'appareil est déconnecté. Accès changés ? On recharge.
      void auth.stillValid().then((ok) => {
        if (!ok) auth.logOut();
        // Une sortie en cours d'enregistrement n'est pas perdue : elle est gardée et reprend en pause.
        if (!ok || rights() !== before) location.reload();
      });
    } else auth.showLogin(open);
  });
}
