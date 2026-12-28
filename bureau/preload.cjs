/**
 * Ce que la fenêtre ajoute à la page : les fichiers de sauvegarde, et l'impression en passant par un PDF.
 */
const { contextBridge, ipcRenderer } = require('electron');

const arg = (name) => (process.argv.find((a) => a.startsWith(`--${name}=`)) ?? '').slice(name.length + 3);

contextBridge.exposeInMainWorld('planDesPistesBureau', {
  version: arg('pdp-version'),
  folder: () => ipcRenderer.invoke('dossier'),
  openFolder: () => ipcRenderer.invoke('ouvrir-dossier'),
  save: (name, content) => ipcRenderer.invoke('enregistrer', name, content),
  read: (name) => ipcRenderer.invoke('lire', name),
  list: () => ipcRenderer.invoke('liste'),
  onClosing(fn) {
    ipcRenderer.send('attendre-fermeture');
    ipcRenderer.on('fermeture', async () => {
      try {
        await fn();
      } finally {
        ipcRenderer.send('peut-fermer');
      }
    });
  },
});

contextBridge.executeInMainWorld({
  args: [() => ipcRenderer.invoke('imprimer'), () => ipcRenderer.send('focus')],
  func: (print, focus) => {
    // L'impression passe par un PDF ouvert dans le lecteur du PC : on voit la page avant, à la bonne taille.
    const direct = window.print.bind(window);
    window.print = () => {
      window.dispatchEvent(new Event('beforeprint'));
      print().then(
        () => window.dispatchEvent(new Event('afterprint')),
        () => direct(),
      );
    };
    // Sous Windows, après une question « OK / Annuler », la fenêtre ne reçoit plus le clavier.
    for (const name of ['alert', 'confirm']) {
      const ask = window[name].bind(window);
      window[name] = (text) => {
        const r = ask(text);
        focus();
        return r;
      };
    }
  },
});
