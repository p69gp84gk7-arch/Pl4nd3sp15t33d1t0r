# Plan des Pistes Editor

Application web pour créer des **plans des pistes** de stations de ski : récupérer les
données d'une station, choisir ce qu'on affiche (pistes, remontées, forêt, services…),
puis, dans les prochaines étapes, éditer, styliser et imprimer le plan en grand format.

Stations préréglées : **Superbagnères**, **Le Mourtis**, **Bourg-d'Oueil**.

## Lancer l'application

Il faut [Node.js](https://nodejs.org) (version 20 ou plus).

```bash
npm install      # installe les dépendances (une seule fois)
npm run dev      # lance l'app, puis ouvrir l'adresse affichée (http://localhost:5173)
```

Autres commandes :

| Commande            | À quoi ça sert                                  |
| ------------------- | ----------------------------------------------- |
| `npm test`          | lance les tests automatiques                    |
| `npm run build`     | fabrique la version finale dans le dossier `dist/` |
| `npm run preview`   | affiche cette version finale                    |

## Ce que fait la version actuelle (étape 1)

- **Choix de la station** : la carte se place dessus et télécharge ses données.
- **Données OpenStreetMap** (la carte libre et collaborative) : pistes avec leur couleur,
  remontées par type, chemins, routes, forêt, rochers, lacs et ruisseaux, bâtiments,
  sommets, limite du domaine, et une vingtaine de types de services (restaurants,
  toilettes, secours, parkings, caisses, location, école de ski…).
- **Équipements du domaine**, des repères utiles au skieur : canons et perches à neige,
  pistes équipées en neige de culture (liseré bleu clair), filets de protection,
  barrières à neige, pylônes des remontées avec leur numéro.
- **Calques** : chaque élément s'affiche ou se masque d'un clic, par exemple la forêt.
  Le bouton « Détail » permet de masquer une seule sous-catégorie, comme les pistes
  noires ou les toilettes.
- **LiDAR HD de l'IGN** (relevé laser public, très précis) :
  - **relief** du terrain, détaillé au mètre près ;
  - **arbres en relief** : on voit chaque arbre, d'après leur hauteur mesurée ;
  - **carte des classes** (sol, végétation, bâtiments), masquée par défaut.

  Chacun a un réglage d'intensité, et ils se posent par-dessus n'importe quel fond de carte.
- **Fonds de carte** : neutre, plan IGN, photo aérienne IGN, OpenStreetMap, avec un
  réglage de transparence. Un relief mondial de secours est disponible pour les stations
  hors de France.
- **Ordinateur et tablette** : le panneau se replie avec le bouton ☰, et les cases sont
  plus grandes sur écran tactile.
- **Fiche au clic** sur un objet : nom, type, lien vers OpenStreetMap.
- **Mémoire locale** : une station déjà chargée se réaffiche instantanément.
  « Retélécharger » force une mise à jour.
- **Zone affichée** : télécharge les données de la zone visible à l'écran (pour
  explorer une autre station).
- **Exporter** : enregistre les données au format GeoJSON (format standard de carte).

## Feuille de route

Chaque étape fait l'objet d'une *pull request* séparée.

1. ✅ Données, calques et fonds de carte
2. Éditeur : tracer et modifier les pistes, remontées, chemins et services, puis enregistrer
   ou ouvrir un projet
3. Vue 3D avec le relief de l'IGN (altitudes au mètre près, issues en grande partie du
   LiDAR), arbres en 3D à leur vraie hauteur, choix de l'angle de cadrage, ambiance hiver
   ou été
4. Thèmes graphiques : simplifié, dessiné, réaliste, photo, mixte…
5. Cadres de zoom (encarts) et mise à plat de la vue en 2D
6. Export PDF en haute résolution, en plusieurs tailles : A4, A3, A2, A1, A0, et
   formats personnalisés pour les panneaux
7. Sur le terrain : le plan sur téléphone, même sans réseau, avec la position GPS du
   skieur et le suivi de ses descentes (tracking)

Le plan garde toujours les vraies coordonnées GPS de chaque objet. Même quand la vue est
déformée ou stylisée (étape 5), on saura donc placer la position d'un skieur au bon
endroit (étape 7).

## Sources des données et mentions obligatoires

- Données des pistes et services : © contributeurs [OpenStreetMap](https://www.openstreetmap.org/copyright),
  licence ODbL. **La mention « © OpenStreetMap » doit figurer sur tout plan publié ou imprimé.**
- Plan et photos aériennes : © IGN – Géoplateforme (données ouvertes).
- Relief et arbres : LiDAR HD © IGN (données ouvertes, licence Etalab 2.0).
- Relief mondial de secours : tuiles d'altitude « Terrarium » (Mapzen / AWS Open Data).

## Organisation du code

```
src/
  stations.ts        stations préréglées (centre, zone à télécharger)
  osm/               récupération et tri des données OpenStreetMap
    query.ts         requête envoyée au serveur
    categories.ts    couleurs des pistes, types de remontées, services
    convert.ts       range chaque objet dans un calque
    fetch.ts         téléchargement et mémoire locale
  map/               la carte
    basemaps.ts      fonds de carte
    calques.ts       dessin de chaque calque (couleurs, épaisseurs, noms)
    icons.ts         pictogrammes des services
    lidar.ts         relief et arbres LiDAR HD de l'IGN
    planMap.ts       affichage, masquage et filtrage
  ui/panel.ts        panneau de gauche
tests/               tests automatiques
```
