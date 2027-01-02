# Plan des Pistes Editor

Application web pour créer des **plans des pistes** de stations de ski : récupérer les
données d'une station, choisir ce qu'on affiche (pistes, remontées, forêt, services…),
l'éditer, le styliser, l'imprimer en grand format, et suivre l'ouverture des pistes au
quotidien.

Domaine géré pour l'instant : **Luchon-Superbagnères** (avec la vallée de Luchon). Les
réglages du Mourtis et de Bourg-d'Oueil sont gardés dans `src/stations.ts` pour plus tard
(`active: true` les fait réapparaître).

## L'écran

- **En haut**, une barre avec le logo, les onglets (**Accueil**, **Éditeur**, **Perspective**,
  **Ouverture des pistes**, **Traqueur**, **Jeu**) et le domaine géré. Le bouton tout à gauche
  replie le panneau de gauche (pratique sur tablette). Sur un téléphone tenu droit, les onglets
  sont en bas de l'écran, sous le pouce.
- **À gauche**, le panneau est rangé en **sous-onglets**, pour ne voir qu'une chose à la fois :
  - dans l'éditeur : **Projet** (importer, copie dans un fichier, ouvrir, données OpenStreetMap),
    **Calques** (fond de carte, calques, filtres et couleurs), **Style**, **Vue** (3D,
    ambiance, cadrages, composer et imprimer) et **Bulles** (ouverture des pistes) ;
  - dans l'ouverture des pistes : **Pistes**, **Écrans** et **Tableur**.
- **À droite**, une barre verticale d'outils de dessin, rangés par groupes. Leur nom est écrit
  à côté sur un grand écran ; le bouton « T » le montre ou le cache. La ligne d'aide de l'outil
  choisi est en bas de la carte.
- **Sur téléphone**, la fiche d'un objet s'ouvre en bas, sous la carte.
- Pas d'emoji : tous les pictogrammes (outils, boutons, services sur la carte, légende)
  sont de petits dessins au trait, identiques sur tous les appareils.

## Accueil, recherche et raccourcis

- **Accueil** : une carte par partie de l'application, avec ce qu'on y a laissé (dernière
  modification du plan, pistes et remontées ouvertes, dernière sortie). On peut démarrer une
  sortie ou ouvrir la liste en plein écran directement. « À l'ouverture, afficher » choisit entre
  cette page et le dernier onglet utilisé. Une personne qui n'a accès qu'à une seule partie arrive
  directement dessus ; une sortie en cours rouvre le Traqueur.
- **Recherche** (en haut à gauche de la carte, dans l'Éditeur, l'Ouverture et le Traqueur) : une
  piste, une remontée, un bâtiment, un service, ou un canon par son numéro (« canon 57 »). Les
  accents et les majuscules ne comptent pas. La carte va sur l'objet et ouvre sa fiche (Éditeur)
  ou sa ligne dans la liste (Ouverture).
- **Raccourcis clavier** : la touche « ? » en montre la liste. « / » ou Ctrl + K cherche, une
  lettre choisit un outil (P pour piste, R pour remontée…), Ctrl + Z annule, Ctrl + D copie
  l'objet sélectionné juste à côté.
- **Suppression** : un message propose « Annuler » pendant quelques secondes.
- **Sans réseau** : après une première visite, l'application s'ouvre même sans connexion, avec le
  plan enregistré sur l'appareil. Les fonds de carte déjà vus restent souvent visibles ; les
  autres reviennent avec le réseau, comme le tableur.
- **Ce qui attend d'être envoyé** : sans réseau, une pastille jaune « Hors réseau · 3 à envoyer »
  s'affiche en haut. Tout continue de s'enregistrer sur l'appareil et part tout seul dans le
  tableur au retour du réseau. Un appui sur la pastille montre le détail, propose d'envoyer tout
  de suite, de télécharger le registre en CSV ou de reprendre un CSV (voir plus bas).
- **Sur l'écran d'accueil du téléphone** : sur iPhone, bouton Partager puis « Sur l'écran
  d'accueil » ; sur Android, menu du navigateur puis « Installer l'application ». Il faut se
  connecter une fois dans l'application ainsi ajoutée.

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

### Version en ligne (sans rien installer)

L'application est publiée automatiquement sur GitHub Pages à chaque mise à jour de la
branche `main` : <https://p69gp84gk7-arch.github.io/Pl4nd3sp15t33d1t0r/>.

Réglage à faire une seule fois dans GitHub : **Settings → Pages → Source : GitHub Actions**.
(Avec « Deploy from a branch », la page reste blanche : le navigateur reçoit le code
source brut, qu'il ne sait pas lire.)

### Version Windows (.exe)

[Télécharger `Plan-des-Pistes-Installation.exe`](https://github.com/p69gp84gk7-arch/Pl4nd3sp15t33d1t0r/releases/latest/download/Plan-des-Pistes-Installation.exe),
puis l'ouvrir. Le programme s'installe sans droits d'administrateur, avec une icône sur le bureau.
Comme il n'est pas signé (un certificat est payant), Windows affiche la première fois « Windows a
protégé votre ordinateur » : « Informations complémentaires », puis « Exécuter quand même ».

C'est la même application que le site, dans sa propre fenêtre : même identifiant, même tableur,
même script, et toujours à jour sans rien réinstaller. La toute première ouverture a besoin
d'Internet (une minute) ; ensuite, elle s'ouvre et enregistre même sans réseau. Il faut se
connecter une fois ; le plan revient du tableur, mais pas les photos de « Composer le plan »
faites dans le navigateur.

Elle ajoute des **fichiers de sauvegarde** dans `Documents\Plan des Pistes`, réécrits à chaque
changement, avec ou sans réseau :

- `registre-superbagneres-2026-12.csv` : le registre du mois, à ouvrir avec Excel. La colonne
  « Envoyé au tableur » passe de « non » à « oui » quand la ligne est partie ;
- `etat-des-pistes-superbagneres.csv` : le statut de chaque piste et remontée ;
- `sorties.csv` : les sorties du Traqueur (sans les points GPS) ;
- `plan-superbagneres.json` et, dans `plans`, une copie par jour de travail (les 30 dernières) : le
  plan complet, à rouvrir dans l'Éditeur (**Projet** → **Ouvrir**).

Chaque utilisateur a son propre dossier ; l'admin, celui du haut. Un fichier ouvert dans Excel ne
peut pas être réécrit : l'application le signale et le met à jour dès qu'il est fermé.

**Reprendre un CSV** (pastille du haut, ou **Ouverture des pistes** → **Pistes** → « Sauvegarde sans
réseau ») : pour un PC qui n'a jamais de réseau, copiez son registre sur une clé et reprenez-le sur
un autre appareil. Les lignes qui manquent sont ajoutées, avec le statut des pistes s'il est plus
récent, puis envoyées ; aucune n'est comptée deux fois. Si la mémoire du programme est effacée, il
reprend lui-même les lignes de ses CSV.

**Deux appareils en même temps** : si un PC sans réseau ouvre une piste pendant qu'une tablette en
ferme une autre, les deux changements sont gardés ; pour la même piste, c'est le plus récent. Pour
le plan, la version la plus récente l'emporte et l'autre est rangée dans les sauvegardes du tableur.

L'impression passe par un PDF, qui s'ouvre dans le lecteur du PC : on y voit la page à sa vraie
taille avant de l'imprimer. Le GPS du Traqueur reste une affaire de téléphone.

Pour la fabriquer soi-même (sous Windows) : `cd bureau`, `npm ci`, `npm run exe`. GitHub le fait à
chaque changement du dossier `bureau/`, l'essaie sur un vrai Windows et la publie depuis `main`.

## Jeu : découvrir la station en skiant

L'onglet **Jeu** fait descendre un skieur en 3D sur le **vrai relief** de la station (LiDAR
de l'IGN), entre les **vraies bordures des pistes** (les zones de pistes du plan, par exemple
importées d'un KMZ Google Earth). Dès que le plan a les zones d'une bonne partie des pistes (au
moins un quart), seules ces zones comptent : une piste qui n'a qu'un tracé (sans zone) n'est pas dessinée dans le jeu, pour ne pas
ajouter de lignes en travers. Si le plan n'a pas ces zones (ou seulement un espace débutant), chaque piste prend une bande d'une
trentaine de mètres autour de son tracé. Toutes les zones de pistes du KMZ sont en **neige
damée** : le relief y est lissé, les fines rainures de la dameuse et les bandes de ses passages
suivent la piste, et le bord est net. Les quelques mètres de neige oubliés entre deux pistes
voisines sont damés aussi. Les zones marquées hors-piste ou randonnée restent en
neige non damée. Autour des pistes, la neige non damée est bosselée et un peu bleutée, et une
**bande bleu-gris** (le bourrelet laissé par la dameuse) marque de près le **bord de la piste**.
Si le plan n'a pas encore les zones des pistes, le menu du jeu le signale et explique comment
importer le KMZ des pistes dans l'Éditeur (bouton Importer). Une **couche de neige** recouvre les
mouvements de terrain de l'été : en moyenne 70 cm de plus que la neige naturelle d'à côté, jusqu'à
3,50 m dans les creux (fossés, chemins, terrassements), et elle finit en talus doux au bord. Les
petites bosses disparaissent ; les vraies ruptures de pente et le dévers restent. La neige est damée aussi
autour des **gares**, et jusqu'à la piste voisine. Les pistes sont **balisées par des jalons** comme sur le terrain : des piquets à la couleur de la piste plantés tous les
25 m juste à l'extérieur du bord ; ceux du bord droit (en descendant) ont le haut **orange
fluo**. De loin, les jalons sont dessinés plus épais pour rester visibles. Seul le bord du
domaine skiable est jalonné : jamais de jalon au milieu d'une piste, ni
entre deux pistes qui se touchent ou que séparent quelques mètres de neige.

- **Petit plan des pistes** : en haut à gauche, un plan autour du skieur (pistes, forêts,
  remontées, bâtiments, canons), le nord en haut, avec une flèche rouge pour le skieur. On le
  touche pour ouvrir la **carte des départs** (ci-dessous) ; en dameuse, il s'agrandit sur place.
- **Départs** : au début, la caméra tourne au-dessus du domaine et une liste propose de partir
  du **haut d'une remontée** ou du **haut d'une piste**, de la plus haute à la plus basse.
- **Placer le départ sur la carte** : une carte du domaine en plein écran, avec les noms des
  pistes et des remontées. On l'ouvre en touchant le petit plan (ou touche **M**), par le menu
  pause (**Départ sur la carte**) ou par l'onglet Départs.
  - On touche l'endroit voulu : une **épingle bleue** s'y pose, avec une flèche dans le sens de la
    descente, et le bas de l'écran donne la piste, l'altitude et la pente. On fait glisser
    l'épingle pour l'ajuster, puis **Partir d'ici**.
  - Un doigt (ou la souris) déplace la carte ; deux doigts, la molette ou **+ / −** l'agrandissent.
  - Le **hors-piste** est permis partout, jusqu'aux crêtes : les **sommets** du plan (le Pic de
    Céciré, par exemple) ont leur triangle et leur altitude ; toucher leur nom pose l'épingle en haut.
  - Dans un bâtiment, un arbre, un pylône ou sur un kick, l'épingle se pose juste à côté.
  - Le point est gardé dans l'appareil : **Recommencer** y ramène, et l'onglet Départs propose d'en
    repartir. Fermer la carte sans partir reprend la descente où elle en était.
- **Ski libre sur tout le domaine** : le hors-piste est permis ; la **poudreuse** et la **forêt**
  freinent un peu plus que la piste damée.
- **La glisse, comme l'enseignent les moniteurs** :
  - on **pivote** les skis (plus facilement lentement qu'à grande vitesse) ; la trace suit
    ensuite les skis autant que les **carres** tiennent. Virage court et rond : les carres
    tiennent et la vitesse reste (virage **coupé**). Virage trop sec : les skis **dérapent**, la
    neige gicle et l'on ralentit. Enchaîner les virages sert donc à garder sa vitesse en main ;
  - en **traversée**, les carres tiennent : on ne glisse pas vers le bas, sauf dans une pente très
    raide ou en poudreuse ;
  - **freiner** : on ralentit **droit devant soi**, en gardant sa trajectoire. À skis, c'est le
    **chasse-neige** à petite vitesse ; au-dessus de 20 km/h environ, c'est le **dérapage latéral** : les deux
    skis en travers, le buste vers la pente, la neige qui gicle devant, et toujours la même ligne. En snowboard,
    la planche se met en travers et la glisse reste droite ;
  - le skieur **s'incline** dans le virage selon sa force, **plie les genoux** (plus en virage et
    en vitesse), et garde le **haut du corps tourné vers la pente** ;
  - la caméra suit la trace, et non les skis.
- **Canons à neige**, en décor (ils ne soufflent pas) : les canons de l'Éditeur (couche
  Équipements, par exemple importés d'un KML) sont posés dans le jeu, tournés vers l'aval. Ce
  sont des **perches** (matelas rouge, coffret, tube incliné et tête à buses), sauf les numéros
  2, 7, 32, 33, 50, 57, 92, 120, 121, 179 et 221 : des **enneigeurs ventilateurs sur mât**, dans
  le style d'un TR8 (fût blanc, couronne de buses, grille du ventilateur, armoire électrique).
  Le numéro est celui du canon dans l'Éditeur (ou dans son nom, « BP179 »). On les voit en points
  bleus sur les plans.
- **Obstacles** : contre un mur, un filet, un pylône, un canon ou un **tronc de sapin**, on
  **glisse le long** en arrivant doucement ou en frôlant ; un choc de face, lancé, fait tomber.
  Même en l'air, on ne passe pas au travers d'un bâtiment, et la caméra reste dehors.
- **Bâtiments** : ceux de l'Éditeur (même contour, même hauteur si elle est notée), habillés
  selon leur type et leur taille : chalets en bois et pierre à toit à deux pans enneigé, balcons
  et cheminée ; résidences ; hangars ; et le **Grand Hôtel** avec ses rangées de fenêtres, son
  toit d'ardoise en pente raide et ses lucarnes. Ils sont **posés dans la neige** : les murs
  descendent sous le sol sur tout le tour, avec un petit talus de neige au pied ; le terrain est
  aplani autour des gares de remontées. On ne passe pas au travers, et il n'y a pas de
  sapins dedans ni sous les remontées.
- **Filets, barrières et panneaux du plan** : les **filets de protection** (rouges, sur piquets)
  et les **barrières à neige** (en bois) dessinés dans l'Éditeur (couche Équipements) sont à leur
  place dans le jeu. On ne les traverse pas : ils arrêtent le skieur. Les services proches des
  pistes (restaurants, toilettes, secours, point de vue…) et les locaux techniques ont leur
  **panneau** en bois.
- **Le skieur** : de taille moyenne (1,70 m environ avec le casque et les chaussures), sur des
  **skis freestyle à double spatule** : le talon est **rond et relevé** comme la spatule avant,
  la taille cintrée sous le pied. En **tenue rouge** par défaut : veste à capuche avec
  fermeture, poches et coutures, pantalon à poche et genoux articulés, casque à aérations,
  masque miroir qui reflète le ciel, gants, chaussures à boucles et fixations. Il skie comme un moniteur : le bas du corps
  s'incline dans le virage pendant que le buste reste droit et tourné vers la pente, il plante
  le bâton à chaque virage, se met en boule quand il accélère,
  fait le chasse-neige pour freiner doucement, et dérape skis en travers pour freiner lancé. Il laisse **ses traces** derrière lui. Ses gestes
  sont **souples** : chaque partie du corps suit avec son propre élan, les jambes encaissent le
  relief, le regard annonce le virage ; en l'air, il se déplie, se ramasse, puis tend les jambes
  vers la réception, qu'il amortit. Au téléski, il se laisse tirer, la perche entre les cuisses
  et une main dessus.
- **Repartir de n'importe où** : arrêté face à la montée, **Accélérer** le fait se tourner sur
  place vers la descente.
- **Pas du patineur** : à plat et au départ, il avance en patinant. Les skis s'ouvrent en V,
  une jambe pousse après l'autre, et les deux bâtons poussent ensemble **dans l'axe** de la
  marche, jamais de côté. La vitesse et les traces dans la neige suivent le même rythme. Dans
  la pente ou lancé, il se met en boule ; en snowboard, on garde la poussée simple.
- **Chemins et traversées à plat** : une piste étroite (moins de 40 m) est nivelée d'un bord à
  l'autre, comme le fait la dameuse, même en travers d'un versant raide. Sa pente en long ne
  change pas, et les pistes larges gardent leur vrai dévers.
- **Neige damée ferme** : sur les pistes, les skis glissent **sur** la neige sans s'enfoncer.
  En hors-piste, ils restent visibles à la surface, avec une trace plus large et plus de neige
  soulevée.
- **Rendu** : lumière d'un soleil d'hiver avec de vraies **ombres** (skieur, jalons, canons,
  bâtiments, remontées, et sapins sauf en finesse « Légère »), relief précis autour du skieur et
  allégé au loin, grain de la neige et paillettes visibles de près, cristaux et voile de poudre
  soulevés par les skis, traces en creux derrière eux.
- **Les vraies montagnes autour** : au-delà du domaine, le relief réel de la vallée sur une
  douzaine de kilomètres (mesures mondiales), avec ses forêts, ses crêtes enneigées et ses
  parois. On ne peut pas y skier : c'est le décor. Sans réseau, le ciel montre des montagnes
  peintes.
- **Sauts** : on tient **Sauter** pour s'élancer (le skieur se ramasse), on lâche pour sauter.
  L'impulsion des jambes s'ajoute à l'élan qu'on a déjà : dans la pente, le saut **suit la
  pente** (un à quatre mètres de haut, une à deux secondes en l'air) au lieu de s'envoler à
  l'horizontale. Pour aller plus loin, on saute sur les bosses et les ruptures de pente du vrai
  relief, ou sur les kicks des snowparks (les seuls tremplins ajoutés). Pendant un vrai saut, la
  caméra se rapproche un peu.
- **Deux snowparks** : **Snowpark Céciré**, sur l'espace ludique du plan le plus proche de la
  remontée du Céciré, et **Snowpark Téchous**, sur la piste du haut des Téchous. On y va par
  l'onglet Départs ; un portique marque l'entrée.
  - Des **kicks** (tremplins de neige) S, M puis L, avec leur table et leur réception, le bord
    marqué en bleu et des drapeaux : on file droit dessus ; tenir **Sauter** jusqu'au bord donne
    plus d'élan. Leur taille est calculée pour la pente de l'endroit.
  - Des **box** colorés, droits ou bombés : on les prend par leur petite rampe ; dessus,
    gauche / droite met les skis **en travers** (plus de points). Pris par le côté, un box arrête.
  - Le jeu les place seul, là où la piste est assez large, loin des canons, pylônes, filets et
    bâtiments. Pour choisir l'endroit : dessiner dans l'Éditeur un **Espace ludique** de type
    **Snowpark** ; il remplace celui des deux qui est à moins de 700 m. Pour les refaire soi-même :
    le **damage**, plus bas.
- **Rembobiner** : on tient le bouton (touche **B** ou **Retour arrière**, bouton **Select** de la
  manette), et la descente repasse à l'envers, de plus en plus vite, jusqu'à 20 secondes ; on
  relâche, et l'on repart de là, au ralenti la première seconde. Un petit appui revient d'environ
  deux secondes. Points et traces reviennent aussi en arrière ; le **chrono d'un défi**, non.
  Après une chute, le bouton devient jaune.
- **Réceptions** : retomber dans une pente est doux et garde la vitesse ; sur du plat, le choc
  freine. Un peu de travers ou très dur, le skieur **vacille** et se rattrape de justesse (moins
  de points) ; de travers, la tête en bas ou de vraiment trop haut, c'est la **chute**.
- **Freestyle**, en l'air :
  - **gauche / droite** : vrilles (180, 360, 540…) ; tourner en sautant lance déjà la vrille.
    **Accélérer / freiner** : salto avant / arrière. Les deux ensemble : un **misty** (vers
    l'avant), un **rodeo** ou un **cork** (vers l'arrière) ;
  - **neuf figures à skis** (safety, mute, japan, tail, nose, truck driver, spread eagle, daffy,
    back scratcher) et **neuf en snowboard** (indy, mute, method, tail, nose, stalefish, melon,
    japan air, shifty), chacune avec sa vraie pose : la main va chercher le ski ou la planche, et
    plus on la tient, plus elle est marquée. Le menu du jeu les explique toutes ;
  - pour les choisir : les touches **1** à **9** ; **Espace** (ou **G**) avec une ou deux flèches ;
    le **stick droit** de la manette ; sur téléphone et tablette, **neuf boutons**
    s'affichent dès que le skieur est en l'air pour un vrai saut : on en tient un, on glisse le
    doigt pour en changer (un appui bref suffit aussi). En même temps, les boutons Gauche et
    Droite deviennent **Vrille**, Accélérer et Freiner deviennent **Salto** avant et arrière ;
  - ramassé sur ses skis, on tourne plus vite ; bras et jambes ouverts, moins vite ;
  - un demi-tour (180, 540…) fait repartir en **switch** (en arrière), et une figure lancée en
    switch rapporte plus ;
  - la figure en cours s'affiche en haut ; en lâchant tout, le skieur finit de s'aligner seul, et
    un salto bien lancé se termine tout seul ;
  - une nouvelle figure dans les 7 secondes fait une **série** : points multipliés, jusqu'à 4 fois ;
  - sur une simple bosse, sans avoir sauté, la direction ou l'accélération déjà tenues ne lancent
    **pas** de figure : on la lâche puis on la reprend pour tourner en l'air.
- **Des clients sur les pistes**, en ski libre : des skieurs et des snowboardeurs de tous niveaux, en
  tenues variées, descendent vraiment les pistes vers le bas des remontées, en enchaînant leurs
  virages. Ils s'écartent des gares et des bords, s'arrêtent parfois sur le côté, et on les voit en
  orange sur le petit plan.
  - **En toucher un** le fait tomber dans la neige et rapporte **100 points**, multipliés par la série
    en cours, comme les figures. Il se relève tout seul quelques secondes plus tard. Sauter par-dessus
    ne compte pas.
  - Les **points** s'affichent en haut de l'écran, avec le record. Figures et clients s'ajoutent ; une
    remontée ne les enlève pas. **Une chute les remet à zéro** (rembobiner avant la chute les rend).
  - Combien il y en a : **aucun**, **quelques-uns** ou **beaucoup**, dans les réglages. La finesse du
    dessin compte aussi (30 au plus).
- **Pentes un peu plus raides** : le relief est étiré de 20 % vers le haut. Les altitudes et les
  dénivelés affichés restent les vrais. Le réglage **Pentes** permet de revenir au relief réel ou
  d'accentuer encore.
- **Sapins** à leur vraie hauteur, aux branches tombantes chargées de neige, rochers dans les
  pentes très raides.
- **Le sommet est toujours enneigé** : sur les 250 derniers mètres du Pic de Céciré, la neige tient
  même dans les faces raides ; les rochers ne percent que plus bas.
- **Les remontées tournent** : sièges des télésièges, cabines, perches des téléskis avancent
  sur leurs câbles, et les grandes roues des gares tournent. Elles sont détaillées :
  - le **câble** est bas dans les gares et porté par des **pylônes** posés là où le relief
    l'exige, avec une légère flèche entre deux pylônes ; ceux **dessinés sur le plan** sont
    tous là, à leur vraie place (sans relevé : un tous les cent mètres environ) ; les pylônes proches des gares sont plus
    bas, et la ligne passe au-dessus des bâtiments ;
  - si le bout de la ligne tombe sur un bâtiment du plan, la **gare est posée juste devant** ;
  - chaque remontée a l'allure de son **vrai modèle** à Superbagnères : cabines 10 places de la
    Crémaillère Express, sièges 6 places du Céciré Express, télésièges 4 et 3 places, téléskis à
    perches, fil neige, tapis ; avec leur vitesse et leur écart entre sièges réels ;
  - les **gares** aussi : halle en pierre pour la télécabine, gare vitrée et habillée de bois
    pour le six places, cabine blanche sur colonne pour les plus anciens, petite cabane en bois
    pour les téléskis ;
  - la télécabine monte de Luchon : seule sa partie haute est dans le jeu, on ne la prend pas.
- **Prendre une remontée** : en arrivant doucement près du départ d'une remontée, un bouton
  **Monter : Télésiège …** apparaît (touche **E** ou **Entrée** au clavier). On s'assoit sur
  le télésiège, on se fait tirer par la perche du téléski, ou on monte en cabine. Pendant la
  montée, le temps est accéléré (45 secondes de trajet environ), et **Arrivée directe** (ou **E**) saute à la fin.
  En haut, le skieur est posé sur la piste la plus proche, face à la pente, prêt à repartir.
- **À l'écran** : la vitesse, l'altitude, et la piste où l'on est (sa couleur et son nom),
  ou « Hors-piste » / « Forêt ».
- **Commandes** :
  - au clavier : flèches **← →** (ou **Q / D**) pour tourner, **↑** (ou **Z**) pour
    **accélérer** (pousser sur les bâtons, puis se mettre en boule une fois lancé), **↓** (ou
    **S**) pour freiner, **Espace** pour sauter, puis **1** à **9** pour les figures en l'air, **E** pour prendre une remontée, **R** pour
    repartir du même départ (ou recommencer le défi, chrono compris), **B** (ou **Retour arrière**, tenu) pour rembobiner, **M** pour la carte des départs, **C** pour changer de caméra, **Échap** pour la pause ;
  - sur tablette et téléphone : de gros boutons en bas de l'écran, **Gauche** et **Droite**
    sous le pouce gauche, **Accélérer**, **Freiner** et **Sauter** sous le pouce droit, **Rembobiner** à gauche, et
    les neuf figures à droite quand le skieur est en l'air ; on peut en tenir plusieurs à la fois, et taper deux fois vite n'agrandit pas la page ;
  - à la **manette** : stick gauche (ou croix) pour tourner, **A** pour sauter, gâchette
    droite pour accélérer, gâchette gauche pour freiner, **stick droit** (ou
    **X**, **LB / RB**) pour les figures en l'air, **B** pour changer de caméra, **Y** pour prendre une remontée, **Select** pour rembobiner, **Start** pour la pause.
- **Les remontées sont en dur** : on ne traverse ni les pylônes, ni les murs des gares, à skis comme avec
  les machines. En les frôlant, on glisse le long ; de face et vite, on tombe.
- **Menu pause** (bouton **Pause** ou **Échap**) : continuer, recommencer, placer le départ sur la carte, choisir un autre départ,
  les **touches et la souris** du mode en cours (ski libre, damage, nivoculteur, pisteur ; repliées sur tablette et
  téléphone), et les réglages, gardés dans l'appareil :
  - **Caméra** : proche, normale, éloignée, yeux du skieur ou de côté (aussi avec le bouton
    caméra en haut de l'écran) ;
  - **Taille du skieur** : petite (au départ), moyenne ou grande ;
  - **Clients sur les pistes** : aucun, quelques-uns ou beaucoup ;
  - **Virages** : doux, normaux ou vifs ;
  - **Pentes** : réelles, un peu plus raides ou très raides ;
  - **Finesse du dessin** : légère, normale (par défaut sur tablette et téléphone) ou fine (par
    défaut sur ordinateur) ; à baisser si le jeu saccade ou si l'appareil chauffe ;
  - **Petit plan des pistes** : affiché ou caché ;
  - **Lumière** (en damage) : nuit ou jour ;
  - **Conduite** (en damage) : simple ou complète (voir plus bas).
- **Chacun règle ses touches** : « Changer les touches et la souris », dans le menu pause ou l'onglet
  Réglages. On choisit une case, puis on appuie sur la touche, le bouton de la souris ou la molette à y
  mettre ; chaque commande peut en avoir plusieurs.
  - Une touche déjà prise s'**échange** avec celle de l'autre commande. Si c'est impossible, la commande
    restée sans touche est signalée en orange.
  - Les lettres écrites sur les boutons, la liste du menu pause et les conseils à l'écran suivent ces choix.
  - Onglet **Souris** : le bouton qui tourne la vue, sa vitesse et son sens de haut en bas.
  - « Annuler » revient sur le dernier changement ; « Touches d'origine » remet tout. **Échap**, et les
    chiffres du haut (figures, listes), ne se changent pas. Les touches citées dans cette page sont celles
    d'origine.
- Plus on va vite, plus l'angle de vue de la caméra s'ouvre.
- Le relief est gardé dans l'appareil : la deuxième partie démarre en quelques secondes.
- Une modification du plan (pistes, forêts, remontées) est reprise dans le jeu.

Le menu du jeu a neuf onglets (le dernier, **Réglages**, est celui du menu pause) :

- **Départs** : la liste des départs ci-dessus.
- **Damage** : prendre la dameuse (voir plus bas), et ce qui est déjà fait cette nuit.
- **Nivoculteur** : la neige de culture, en motoneige, à skis ou en snowboard (voir plus bas), avec la
  difficulté et le bilan.
- **Pisteur** : secours aux blessés et PIDA sur la crête (voir plus bas), avec la mission, la difficulté et
  la meilleure note de chacune.
- **Défis** : une descente chronométrée par piste nommée (assez longue), du haut jusqu'au
  bas de la piste. Une banderole rouge marque l'arrivée, le chrono part au premier mouvement.
  Médailles d'**or**, d'**argent** et de **bronze** selon le temps (calculé d'après la longueur
  de la piste), et le meilleur temps est gardé.
- **Découverte** : une piste est **découverte** quand on y a skié une centaine de mètres
  (un message s'affiche). L'onglet montre le nombre de pistes découvertes, le **pourcentage du
  domaine**, la liste des pistes (cochées ou non), la distance skiée, la vitesse maximale, le
  plus long saut, la meilleure figure, et des **exploits** à réussir (toutes les couleurs, la
  moitié du domaine, 80 km/h, un saut d'une seconde, un 360, un salto, cinq puis neuf figures tenues, une figure à 1 000
  points, 10 km skiés, 20 clients touchés, 2 000 points sans chuter, une médaille d'or…). Un bouton efface tout.
- **Carte** : refaire le domaine du jeu (voir juste après). Visible seulement par qui a accès à toute l'application.
- **Équipement** : **skis** ou **snowboard** (le snowboard va un peu moins vite sur piste
  damée mais mieux dans la poudreuse, et tourne plus large), et la tenue. Huit **personnages** tout
  prêts (Classique, Freestyle, Course, Années 80, Doudoune, Hors-piste, Tout noir, Pisteur), ou **à sa
  façon** : six **coupes** de tenue, casque, bonnet ou bandeau, masque ou lunettes de soleil, sac à dos,
  teinte de peau, et la couleur de la veste, des motifs, du pantalon, du casque et des skis (ou de la
  planche). Le personnage s'affiche en grand : on le fait tourner en glissant dessus.

À la fin d'une descente (quand on prend une remontée), un petit bilan s'affiche : distance,
temps, vitesse maximale, points de figures. La tenue et la progression sont gardées dans l'appareil (une
progression par domaine).

**L'éditeur de carte du jeu** s'ouvre par l'onglet **Carte** du menu, ou par « Modifier la carte » dans la pause.
Il est **réservé à l'admin et aux comptes dont toutes les parties sont cochées** : les autres joueurs jouent sur
cette carte, sans l'onglet, ni le bouton, ni l'annonce.
Il pose des retouches **par-dessus le plan** : l'Éditeur, la Perspective et l'impression ne changent pas.
Cinq outils :

- **Plats** : toucher un endroit, puis « Faire un plat ici ». On règle sa longueur, sa largeur, son sens, la
  **pente gardée** (0 à 15 %), sa **hauteur** (en déblai ou en remblai, ± 4 m) et la longueur du **talus** qui
  rejoint le terrain. On le glisse pour le déplacer, et ses deux flèches règlent sa taille. Les plats que le jeu fait
  seul au pied et en haut des **remontées** se règlent aussi. En vert : ce qui est déjà presque plat (moins de 5 %) ;
- **Pistes** : toucher une piste, puis choisir ce qu'on règle. Jalons, neige damée et forêt suivent toujours :
  - **Tracé** : des points violets le long de la piste ; en tirer un déplace la piste là, avec ses canons, sans changer
    sa largeur. Le plan d'origine reste en pointillé ;
  - **Longueur** : tirer la flèche d'un bout (ou son curseur) allonge la piste, même en tournant, ou la raccourcit ;
  - **Largeur** : élargir ou rétrécir **à cet endroit**, sur la longueur voulue, ou **toute la piste**. Tirer une seule
    flèche ne change qu'un bord ;
  - **Dévers** : de combien la neige penche d'un bord à l'autre (± 25 %). Le milieu de la piste garde son altitude,
    un talus rejoint le terrain, et des flèches montrent le côté bas. Trois façons de faire :
    - **Toute la piste** : un seul réglage, appliqué **d'un bout à l'autre** de la piste choisie. Il remplace ce qui
      avait été réglé par endroits ;
    - **Un endroit** : autour du point touché, sur la longueur voulue ;
    - **Pinceau** : on choisit le dévers et la taille du pinceau, puis on le **passe sur la piste**, à la souris ou au
      doigt. La **gomme** rend son dévers d'origine à l'endroit où elle passe.

    Le bouton **Vue 3D** montre la piste en relief, le bas au fond de l'image, colorée selon son dévers ; on y règle et
    on y peint comme sur le plan. On la tourne au bouton droit (ou à deux doigts), la molette zoome, Échap en sort.
    Là où deux pistes se superposent, on choisit laquelle régler, et le dernier réglage l'emporte ;
- **Canons** : glisser pour déplacer, tirer la flèche pour **tourner**, curseur pour l'**inclinaison**. La flèche est
  verte si la neige tombe sur une piste, orange sinon ; « Tourner vers la piste » la remet dessus, pour un canon ou
  pour tous. Toucher un endroit libre en ajoute un (perche ou ventilateur, numéro), « Enlever » l'enlève ;
- **Ancrages** : glisser, ajouter, enlever. Ce qu'on a enlevé reste marqué d'une croix et se remet ;
- **Avalancheur** : placer le **canon avalancheur** d'où le pisteur tire le PIDA. Les pentes à surveiller sont en
  rouge ; celles qu'il atteint de là passent au vert, et l'éditeur dit combien. On peut en poser plusieurs. Tant
  qu'on n'y touche pas, le jeu en propose un, bien placé.

Chaque changement **s'annule** (bouton ou Ctrl+Z) et s'enregistre aussitôt avec le plan, donc aussi dans le tableur,
d'où les autres joueurs la reçoivent. « Aller voir » rejoint l'endroit à
skis, « D'origine » défait une retouche, « Remettre la carte d'origine » les défait toutes. Au clavier : les flèches
déplacent d'un mètre (cinq avec Maj), Suppr enlève, Échap lâche puis ferme. Les retouches valent pour le ski, le
damage et le nivoculteur ; changer une piste ou la place des canons recommence la nuit de damage. Un canon tourné sur
la carte reste réglable par le nivoculteur ; si la carte le tourne de nouveau, elle l'emporte.
Une retouche dont la piste, le canon ou l'ancrage n'est plus sur le plan est simplement laissée de côté.

**Les nouveautés** sont annoncées aux joueurs. Tant qu'il y en a à lire, l'onglet **Jeu** porte un point
orange et sa carte de la page d'accueil dit combien. À l'ouverture du jeu, une fenêtre les présente, jeu
par jeu, avec un bouton pour essayer ; une fois lues, elles ne reviennent plus sur cet appareil. Le bouton
**Nouveautés**, en haut du menu et de la pause, les rouvre quand on veut. Qui découvre le jeu n'est pas
dérangé. Pour en annoncer une : l'ajouter en tête de la liste de `src/game/news.ts`.

### Damage : la dameuse à treuil

L'onglet **Damage** du menu met au volant d'une grande dameuse à treuil de 520 ch (sans marque ni
logo, dessinée d'après les cotes de la vraie machine : lame, fraise, chenilles, treuil tournant).
Elle part **du haut du Baby** ; on peut aussi l'emmener en haut d'une autre remontée. Le carburant
n'est pas compté.

- **Deux conduites au choix**, dans l'onglet Damage ou dans le menu pause, même en cours de nuit ; le choix
  est gardé dans l'appareil :
  - **Complet** (au départ) : tout ce qui suit, comme en vrai ;
  - **Simple** : on ne s'occupe que de la direction et de la vitesse. La lame, la fraise et les flaps se
    règlent seuls, la machine patine beaucoup moins et un gros tas s'étale en quelques passages. L'écran
    dit où est le prochain tas et l'affiche sur la neige. Trois boutons restent : **Damer** (ou rouler
    sans toucher la neige), **Radar**, et **Treuil** quand un ancrage est à portée.
- **Le curseur de vitesse**, à droite : vers le haut elle avance (jusqu'à 19 km/h), vers le bas elle
  recule (jusqu'à 14 km/h). Il **reste où on le met** et la machine tient cette vitesse, en montée comme
  en descente. Il se règle **au dixième** jusqu'à 10 km/h : boutons **−** et **+** (tenus, ils continuent) ou
  molette sur le curseur ; plus de la moitié de sa course sert aux petites vitesses. Le bouton **Stop**, un coup de
  frein ou un obstacle le ramènent à l'arrêt.
- **De nuit** : comme en vrai, on dame la nuit, aux projecteurs de la machine, avec les lampadaires de
  la station au loin. Les **remontées sont à l'arrêt**. Le menu pause remet le jour.
- **Les tas des canons** : chaque canon au bord d'une piste a laissé un tas de neige (un ventilateur
  plus qu'une perche). La **lame** le pousse et l'étale ; pleine (14 m³), elle déborde en cordons sur
  les côtés, et remonte sur un tas trop gros au lieu de passer au travers. La neige n'est ni créée ni
  perdue. Le tas est « étalé » quand il en reste moins de 45 cm
  (sans compter le pied du canon, où la lame n'entre pas).
- **La machine roule sur la neige, jamais dessous** : elle grimpe sur un tas, bascule au sommet et
  redescend de l'autre côté, posée sur ses chenilles. La lame et la fraise suivent le terrain.
- **La neige dans la lame** se voit et bouge : elle entre là où la lame la touche, roule devant, glisse
  du côté qui recule quand la lame est orientée, et se dépose peu à peu quand on la lève.
- **La lame se règle comme la vraie**, tout au **pavé numérique** : en bas de l'écran, chaque mouvement
  montre ses deux touches et sa valeur ; la touche tenue s'allume. Sans pavé numérique, des lettres font
  la même chose ; s'en servir les affiche à la place des chiffres. Le bouton **Réglages** ajoute un
  dessin et un curseur par mouvement (au doigt, c'est lui qui règle la lame) :
  - **l'orientation**, jusqu'à 25° à gauche ou à droite : la neige file en cordon du côté choisi ;
  - **le gavage**, son angle d'attaque : penchée vers l'avant, elle mord et creuse jusqu'à 14 cm sous
    la hauteur réglée, mais demande plus de force ; vers l'arrière, elle glisse sur la neige, la prend
    peu à peu et en garde un peu plus devant elle ;
  - **les oreilles**, chacune la sienne : ouvertes, la lame est plus large mais laisse filer la neige
    sur les côtés ; fermées, elles la retiennent (jusqu'à 18 m³).
- **Les creux** : les skieurs ont creusé les pistes par endroits. La neige des tas sert à les combler.
- **La fraise** : baissée, en marche avant, elle laisse la neige damée en fines rainures. Le haut de
  l'écran dit quelle part de la piste est faite, et le petit plan la colorie. Elle se conduit de deux
  façons, au choix (gardé dans l'appareil) : **fixe**, elle reste dans l'axe de la machine ; **libre**,
  elle pivote sur son attache et suit la machine dans les virages, comme une remorque. Relevée ou en
  marche arrière, elle revient dans l'axe. En conduite simple, elle est toujours libre.
- **Les flaps de fraise**, un volet de chaque côté, élargissent la trace. On les sort et on les replie ;
  contre un pylône ou un mur, ils se replient seuls, puis ressortent.
- **Le treuil** : sans lui, la machine patine au-delà de 50 % de pente environ, bien avant si la lame
  est pleine. Machine arrêtée à moins de 30 m d'un **poteau orange**, on accroche le câble (1 000 m) :
  elle tient, descend et remonte les pistes les plus raides.
  Le câble **pend**, se tend sous l'effort et se pose sur la neige ; il **contourne** les arbres, les
  pylônes, les canons et les bâtiments qu'il touche (un message le dit), et s'en dégage quand on revient.
- **Les ancrages** sont ceux du plan, avec leur numéro : dans l'Éditeur, on les pose un par un
  (« Ancrage de treuil ») ou on **importe** le fichier KMZ ou KML de la station, et le jeu les reprend.
  Tant qu'il n'y en a aucun, le jeu en place en haut des passages raides.
- **Les canons ne résistent pas** : touché par la machine, un canon tombe et casse. Il reste couché dans
  tous les modes, jusqu'à ce que le **nivoculteur** le relève.
- **Le radar** : la neige en trop en orange puis en rouge, les creux en bleu, le plat en blanc, avec
  une ligne tous les 25 cm. Des étiquettes donnent le volume de chaque tas et de chaque creux, la
  légende la hauteur juste devant la lame et ce qui reste à faire.
- **Les outils du snowpark** (seulement dans la zone d'un snowpark ; la vue monte) :
  - **casser une bosse** : elle redevient un tas de neige, à étaler ou à réutiliser ;
  - **former une bosse** S, M ou L : la préforme se place devant la lame (verte si la place convient,
    rouge sinon, avec la raison). On y pousse la neige demandée ; la machine reculée, la bosse se
    forme seule. Une réserve de neige attend en haut de chaque snowpark ;
  - **déplacer un box** : on le prend, on le conduit, on le pose.
- **De retour à ski**, les tas et les creux n'existent plus et les pistes sont damées. Les snowparks,
  eux, restent comme on les a refaits. Ils sont enregistrés **avec le plan**, donc aussi dans le
  tableur (sans accès à l'Éditeur : dans l'appareil seulement). « Remettre les snowparks d'origine »
  annule tout. Le damage des pistes, lui, dure jusqu'à la fermeture de la page, ou jusqu'à
  « Nouvelle nuit ».
- **Commandes** :
  - clavier et souris : flèches ou **ZQSD** pour conduire (elle pivote sur place), **Maj** avec **↑ / ↓**
    pour le curseur de vitesse (ou à la souris). La lame, au
    pavé numérique : **0** pour la poser ou la lever, **8 / 2** pour sa hauteur, **4 / 6** pour l'orienter,
    **+ / −** pour le gavage, **7 / 1** pour ouvrir et fermer l'oreille gauche, **9 / 3** la droite, **5**
    pour la remettre droite, **.** pour les flaps, **\*** pour libérer ou fixer la fraise ; ou, en lettres,
    **Espace**, **U / J** (ou Page haut / bas, ou la molette), **B / N**, **I / K**, **Y / H**, **O / L**,
    **X**, **E** et **M**. Puis **G** pour le panneau de réglage, **F** pour la fraise, **T** pour le treuil, **V** pour le radar, **P** pour les outils du snowpark, puis **1** à **5**, et
    **Entrée** pour poser. La souris tenue sur l'image tourne la vue ; **C** change de caméra
    (cabine comprise), **R** ramène au départ ;
  - tablette et téléphone : **Gauche / Droite** sous le pouce gauche, le **curseur de vitesse** et
    **Lame + / −** sous le pouce droit, les outils sur une ligne en bas. Ce qu'on ouvre (réglages de la
    lame, snowpark) se met en haut, pour garder la machine en vue. Téléphone couché, la barre de
    l'application se cache pendant qu'on conduit et revient en pause. Un doigt sur l'image tourne la vue ;
  - manette : stick gauche et gâchettes pour conduire, croix pour la hauteur (haut, bas) et
    l'orientation (gauche, droite) de la lame, stick gauche enfoncé pour les oreilles, stick droit
    enfoncé pour le gavage, **A** lame ou poser, **X** fraise, **Y** treuil, **LB** radar, **RB** snowpark, **B** caméra, stick droit
    pour la vue, **Start** pour la pause.

### Nivoculteur : la neige de culture

L'onglet **Nivoculteur** du menu ouvre la journée du nivoculteur, de 7 h à 15 h (une douzaine de
minutes de jeu), en motoneige, à skis ou en snowboard. Le but : **enneiger les pistes demandées** en
gérant les canons selon le froid et le vent, et **réparer les pannes** qui surviennent.

- **Les pistes du jour** : chaque journée demande de la neige sur quelques pistes (en m³). Seule compte
  la bonne neige **tombée sur la piste**. L'avancement s'affiche en haut de l'écran et sur l'ordinateur.
- **Le froid et l'ouverture** : chaque canon a trois ouvertures (couronnes d'une perche, débit d'un
  ventilateur), ou un réglage **automatique**. Plus il fait froid, plus on peut ouvrir ; trop ouvert pour le
  froid qu'il fait, le canon fait de la **neige humide**, puis de la **glace**, qui ne compte pas. Il fait meilleur à
  midi qu'au matin : ce qui allait à 8 h ne va plus à 13 h.
- **Le vent et l'orientation** : le vent pousse la neige, et il tourne dans la journée. Le jeu montre la
  part qui tombe sur la piste ; quand elle passe à côté, le canon est à **tourner**. Un repère orange et
  le bouton **À faire** mènent au prochain canon à régler ou à réparer.

- **Se déplacer**, au choix dans le menu, dans la pause, ou en jouant (à l'arrêt, bouton aux deux
  flèches ou touche **X**) :
  - la **motoneige** monte partout et tire les canons. La caméra est **basse, derrière le pilote** ;
  - les **skis** ou le **snowboard** ont la même glisse que le ski libre, avec les figures, le retour en
    arrière et les remontées pour monter ; une remorque, elle, demande la motoneige.
- **Les pannes** : une flèche rouge et le petit plan mènent à l'alarme choisie. Deux niveaux :
  - **Débutant** : l'alarme dit ce qui ne va pas ; près du canon, on garde le bouton appuyé ;
  - **Pro** : l'alarme ne dit pas tout. On **regarde** les signes (buses, filtre, coffret, turbine…),
    puis on **choisit la réparation** ; une erreur fait perdre du temps. Certaines pannes se
    **réarment depuis l'ordinateur**, sans se déplacer.
- **Les canons renversés** : une dameuse ou la motoneige qui touche un canon le couche et le casse. C'est
  une mission : on va jusqu'à lui, on le **relève** (bouton ou touche **E** tenus ; lâché trop tôt, il
  retombe), puis on répare ce que la chute a cassé. Ceux qu'on a renversés en damage attendent là.
- **Les canons** : ceux du plan, en perches (**Rubis**) ou en ventilateurs (**TR8**), dessinés d'après
  les vrais, sans logo. Arrêté tout près, on peut :
  - l'**allumer** ou l'**arrêter** : la neige sort vraiment, et le tas grossit à vue d'œil ;
  - l'**orienter** (direction et inclinaison) : un rond au sol montre où tombe la neige **avec le vent
    du moment**, vert sur une piste, orange à côté ;
  - régler son **ouverture** (**0** automatique, **1** à **3**) ;
  - le **déplacer** : il part avec son **regard** (la fosse où sont ses vannes). La vue passe au-dessus, les deux
    **suivent la souris** (ou le doigt), la molette les tourne, et un clic les pose au bord de n'importe quelle
    piste (pas en forêt, ni contre un bâtiment, un autre canon ou un module de snowpark). Le rond au sol dit où
    tombera la neige. Pour aller plus loin, on l'accroche derrière la motoneige.
- **L'installation** : l'eau part du lac, les pompes la mettent en pression, les compresseurs font
  l'air des perches (les ventilateurs ont le leur). Trop de canons allumés, et la pression tombe : les
  plus hauts s'arrêtent. La **température humide** décide de ce que chaque canon peut faire. Les
  débits et puissances sont des ordres de grandeur pour le jeu, pas ceux de la station.
- **Les salles des machines** : on y entre à pied. La salle 1 a **5 pompes, 5 compresseurs** et
  l'ordinateur ; la salle 2, **2 pompes** pour les canons du haut. Une machine aussi peut tomber en
  panne. Le jeu les place d'après les **repères du plan** nommés « SDM1 » et « SDM2 » (ou « Salle des
  machines ») : la porte se met sur le bâtiment le plus proche. Sans repère, pas de salle, et les
  machines ne tombent pas en panne.
- **L'ordinateur** (dans la salle 1, ou emporté partout) :
  - **Vue d'ensemble** : pistes du jour, prévision du froid et du vent pour les heures à venir, canons en marche, eau, neige,
    électricité, schéma de l'installation et courbes de la journée ;
  - **Carte** : tous les canons, à toucher pour les allumer ou les arrêter ;
  - **Enneigeurs** : la liste par piste, avec « tout allumer », « tout arrêter », et l'ouverture de toute la piste ou
    de chaque canon ; « Y aller » mène à un canon mal tourné ;
  - **Machines** : les pompes et compresseurs, à la main ou en **automatique**, et la pression ;
  - **Alarmes** : les pannes en cours, « J'y vais », et le réarmement à distance en Pro.
- **Le bilan** : de zéro à trois étoiles selon la neige faite sur les pistes du jour (pour les deux tiers), puis la part des pannes réparées, le temps moyen et les
  erreurs, avec la neige produite et la part tombée sur les pistes. La meilleure journée est gardée.
- **Dans les autres modes** : les canons restent **où on les a mis et tournés**, à ski comme à la
  dameuse, et la dameuse trouve **leurs tas** à étaler. C'est enregistré **avec le plan**, donc aussi
  dans le tableur (sans accès à l'Éditeur : dans l'appareil seulement). Un canon déplacé ensuite dans
  l'Éditeur reprend la place de l'Éditeur. « Remettre les canons d'origine » annule tout.
- **Commandes** :
  - clavier et souris : flèches ou **ZQSD** pour conduire, **E** pour agir (allumer, réparer, entrer),
    **O** pour orienter (**B / N** la direction, **I / K** l'inclinaison), **F** pour déplacer le canon à la
    souris (clic pour poser, **Échap** pour le remettre), **T** pour accrocher et poser, **P** pour l'ordinateur, **V** pour l'alarme suivante ; en Pro, **1** à **9** pour regarder ou
    réparer et **F** pour passer de l'un à l'autre quand il y a une panne. **X** change de motoneige à skis ou snowboard,
    **C** change de caméra, **R** ramène au départ. À skis, les autres touches sont celles du ski
    libre, et **Entrée** prend la remontée quand un canon est tout près ;
  - tablette et téléphone : **Gauche / Droite** à gauche, **Gaz / Frein** à droite, le reste en
    touchant les boutons ; un doigt sur l'image tourne la vue ;
  - manette : stick gauche et gâchettes pour conduire, **A** pour agir, **X** orienter (puis la croix),
    **Y** remorque, **LB** ordinateur, **RB** alarme suivante, **B** caméra ; en Pro, la croix choisit
    quoi regarder ou réparer.

### Pisteur secouriste : secours et PIDA

L'onglet **Pisteur** du menu ouvre la journée d'un pisteur secouriste, à skis, en snowboard ou en
motoneige pour les secours, à pied et à skis pour le PIDA. Pendant le service il porte l'**uniforme de pisteur** et
un **sac à dos** ; en mode ski, on retrouve la tenue choisie.
C'est un jeu, pas une formation aux premiers secours ni à l'artifice. Trois missions :

- **Secours** : trois victimes à secourir, l'une après l'autre ;
- **Matin : PIDA** : les plaques de neige à déclencher avant l'ouverture, **à la charge** ou **au canon
  avalancheur** ;
- **Journée complète** : le PIDA, puis le pisteur rechausse pour les secours, quand les pistes ouvrent et
  que les clients arrivent.

**Les secours**

- **Les postes de secours** sont ceux du plan (Éditeur, repère « Secours »). Si le plan n'en a pas, le jeu en
  met en haut des grandes remontées, et un point de remise au pied de la station.
- **L'appel** : la radio dit ce qui s'est passé et sur quelle piste ; la flèche y mène, en conseillant une
  remontée si elle évite de monter.
- **Sur place**, dans l'ordre : **baliser** (deux skis en croix, plus haut ; les clients s'écartent), **faire
  le bilan**, puis mettre **le matériel** : attelle, écharpe, pansement, couverture de survie, collier
  cervical, matelas coquille, oxygène. Douze situations, de l'entorse du genou à l'enfant perdu.
  - **Débutant** : le bilan se fait d'un geste, et dit ce qu'il faut ;
  - **Pro** : on regarde soi-même (parole, respiration, douleur, mains et pieds, peau), puis on choisit seul.
- **L'évacuation**, au choix :
  - **à skis, accompagné** : la personne suit ;
  - la **barquette**, tirée à skis. On en prend une au poste (deux par poste), ou on la demande par radio ;
  - le **traîneau**, derrière la motoneige ;
  - l'**hélicoptère**, s'il y a la place de se poser loin des câbles et si le vent le permet.
- **Les télésièges et les cabines montent les barquettes** ; les téléskis, non.
- **La descente** se fait en douceur : trop vite ou dans les bosses, le confort de la victime baisse.
- **La note** de chaque secours, sur 100 : arrivée, balisage, bilan, matériel, évacuation, descente.

**Le PIDA**

- Le jeu cherche **sur le relief** les pentes sous les crêtes d'où une coulée descendrait sur une piste. La
  neige de la nuit et le **vent** décident lesquelles sont chargées : sous le vent, pas face au vent.
- **À la charge**, sur **une seule crête**, la plus haute qui a au moins trois points ; les autres crêtes sont pour
  ses collègues :
  - le pisteur va d'un point au suivant **à pied, les skis sur le dos**, ou les **chausse** pour glisser (la même
    glisse que le ski libre, ou le snowboard) ;
  - au point, il **déchausse** : il observe, sonde et pose la charge **à pied**. On décide de **laisser** ou de
    **poser une charge**, on se met **à l'abri**, on **demande la zone** par radio et on déclenche.
- **Au canon avalancheur**, d'où il a été placé dans l'éditeur de carte (sinon, là où le jeu en propose un) : il
  lance des flèches à l'air comprimé. On observe chaque pente aux **jumelles**, on demande la zone, on pointe le
  tube et on tire ; le vent dévie la flèche, et leur nombre est compté.
  - **Débutant** : la courbe du tir et un rond sur la neige, vert quand il est sur la plaque ;
  - **Pro** : une fiche de tir sans vent (azimut, hausse, pression) ; on corrige d'après la flèche d'avant.
- La caméra suit la coulée ; avancer rend la main.
- La note compte les points bien jugés, les charges gaspillées ou les flèches à côté, et le temps.

**Commandes** : **E** pour agir (tenu pour baliser ou examiner), **1** à **9** pour choisir, **F** pour passer
du matériel à l'évacuation, **T** pour prendre ou poser la barquette, **V** pour ce qu'il y a à faire, **X** pour
changer de motoneige à skis ou snowboard (au PIDA : chausser ou déchausser). Au canon avalancheur, les flèches
ou la souris tenue pointent le tube, **B / N** et **K / I** au dixième de degré, **F** pour le quitter. Sur tablette et téléphone, tout est en boutons ; à la manette,
**A** pour agir et la croix pour choisir.

## Éditeur : pistes retirées du plan et ski de randonnée

- **Afficher sur le plan** : dans la fiche d'une piste, décochez cette case pour ne plus
  la dessiner. Elle disparaît du plan, des impressions (Composer), de la Perspective et
  des écrans, mais **reste dans la liste d'ouverture**. Dans l'éditeur, elle reste visible
  en pointillés gris : touchez-la pour rouvrir sa fiche et recocher la case.
- **Ski de rando** : nouveau bouton dans la barre d'outils (montagne enneigée). Il trace
  un itinéraire de ski de randonnée, rangé avec les pistes, dessiné en **tirets roses**
  et présent dans la légende. Une piste existante peut aussi passer en « Ski de
  randonnée » (Type, dans sa fiche). Les itinéraires d'OpenStreetMap
  (`piste:type=skitour`) et ceux des anciens projets y sont rangés automatiquement.
  Ils ne sont pas suivis d'office dans l'ouverture des pistes, ni comptés comme pistes
  par le Traqueur.

## Perspective : la grande vue peinte de toute la station

L'onglet **Perspective**, à côté de l'Éditeur, est l'atelier du grand plan des pistes : on
règle la vue peinte de la station, on y pose le titre, la légende, les logos et les textes,
puis on sort la **feuille prête à imprimer**. L'image se repeint pendant qu'on la touche, et
ce que l'on voit est exactement ce qui sera imprimé. **Annuler** et **Rétablir** (Ctrl+Z,
Ctrl+Y) reviennent sur chaque réglage. Les réglages sont rangés en cinq onglets.

- **Vue** : la zone peinte, la direction du regard, l'inclinaison, le zoom et le relief
  (hauteur, sommets rehaussés, fond resserré). Sur l'image, glisser déplace la vue, la
  molette ou deux doigts zooment, le bouton **Tourner** change l'angle. **Les pistes en
  grand** cadre l'image sur les pistes, le mieux pour lire tous les noms ; **Toute la zone**
  revient au cadrage complet.
- **Peinture** : deux styles prêts (« Gouache », « Neige claire ») et cinq couleurs à choisir,
  le soleil, puis :
  - la **forêt** : l'enlever ou la garder, forme des arbres (sapins, sapins élancés, arbres
    ronds), taille, nombre, mélange de petits et de grands, neige sur les branches, ombre au
    sol, sous-bois, **bande dégagée le long des pistes**, hauteur minimale des arbres gardés ;
  - l'**arrière-plan** : montagnes autour (jusqu'à une trentaine de kilomètres : Aneto,
    Maladeta…), leur hauteur et leurs forêts, brume au loin et dans les vallées, nuages,
    traits sur les crêtes.
- **Tracés** : ce qui est dessiné (pistes, remontées et pylônes, bâtiments, services, routes)
  et l'épaisseur ou la taille de chacun. Les couleurs sont celles du style de l'Éditeur.
- **Textes** : pour chaque famille (pistes, remontées, secteurs, sommets, villages, titre),
  la taille, l'écriture, la couleur, le contour ; les noms de pistes suivent leur tracé,
  s'écrivent à plat ou dans une **étiquette de couleur**. **Toucher un nom** sur l'image le
  change tout seul (texte, taille, rotation, couleur, cacher) ; le **glisser** le déplace :
  près du tracé il en suit la courbe, plus loin il reste à plat. La liste des noms montre
  ceux qui n'ont pas trouvé de place, et permet de les écrire quand même.
- **Feuille** :
  - le **papier** (A4 à A0, panneaux, en paysage ou en portrait), la marge, et un **bandeau**
    de couleur sur un côté pour la légende et les logos ;
  - la **légende** : elle part de ce qui est vraiment peint, et chaque ligne se modifie (texte,
    couleur, ordre, cacher), avec des lignes et des intertitres en plus. Taille, colonnes,
    écriture, couleurs et fond se règlent ; **Placer automatiquement** la fait tenir dans le
    bandeau, ou dans un coin de l'image ;
  - les **logos** (PNG, JPEG, SVG…) : bouton **Logo…** ou dépôt du fichier directement sur
    l'image ; on les glisse, les agrandit et les tourne avec leurs poignées, et on peut
    enlever leur fond uni ;
  - les **textes libres** (tarifs, horaires, numéro des secours…), à placer où l'on veut.
- **Sorties** : **PDF** à la taille exacte du papier (200 points par pouce au départ, 300 au
  plus), **Imprimer** directement, ou **Image** (PNG). La ligne des sources (IGN,
  OpenStreetMap) est écrite en tout petit au bas de l'image : elle est à garder sur un
  document diffusé.
- **Assembler avec d'autres vues…** (onglet Feuille) pose la feuille dans le Composer, pour y
  ajouter des vues de secteurs ou des encarts. Dans le Composer, « Ajouter une vue » propose
  aussi « La perspective ».

Le réglage est gardé avec le projet (et donc dans le tableur, sur tous les appareils).

## Connexion et utilisateurs

L'application s'ouvre sur un écran **Connexion** : identifiant et mot de passe.

### L'admin

- L'**identifiant** de l'admin est écrit dans le script du tableur (`IDENTIFIANT_ADMIN`, `admin` au
  départ ; majuscules sans importance). Le **mot de passe** est celui du tableur
  (`MOT_DE_PASSE`). C'est le script qui vérifie : rien de secret n'est dans le code public.
- Se connecter relie aussi l'appareil au tableur : plus de mot de passe à taper ailleurs.
- L'admin a accès à tout. L'appareil reste connecté (même sans Internet) jusqu'au bouton **Se déconnecter**, en
  haut à droite. Si le mot de passe est changé dans le script, les appareils déjà
  connectés sont renvoyés à l'écran de connexion à leur prochaine ouverture.
- Les **écrans de diffusion** (`?ecran=…`) et la page du **registre** (`?registre=…`)
  restent ouverts sans connexion.

### Donner accès à d'autres personnes

Bouton **Utilisateurs** (en haut à droite, visible par l'admin seulement) :

- **Ajouter un utilisateur** : un nom, un identifiant (proposé), un mot de passe (proposé, tiré
  au hasard), et un **profil**. Un message prêt à envoyer s'affiche ensuite.

  | Profil | Éditeur et Perspective | Ouverture des pistes | Traqueur | Jeu | Carte du jeu |
  | --- | :---: | :---: | :---: | :---: | :---: |
  | **Admin** | oui | oui | oui | oui | la modifie |
  | **Cartographe** | oui | | | | |
  | **Pisteur** | | oui | oui | | |
  | **Skieur** | | | oui | oui | joue dessus |
  | **Joueur** | | | | oui | joue dessus |

  **Sur mesure** laisse cocher les parties une à une. Quel que soit le profil, la gestion des comptes reste à la
  personne qui a le mot de passe du tableur. Les comptes créés avant les profils ont le leur d'après leurs accès ;
  rien ne change dans le tableur ni dans son script.
- Toucher quelqu'un dans la liste pour changer son profil, lui donner un **nouveau mot de
  passe**, le mettre **en pause** ou le **supprimer** (ses sorties restent dans le tableur). Les
  changements s'appliquent à sa prochaine ouverture ; le tableur, lui, les applique tout de suite.
- La personne ne voit que ses onglets. Sans l'Éditeur, elle voit le plan de la station mais
  ne peut rien y changer.
- **Chacun ses sorties** : au Traqueur, personne ne voit celles des autres. L'admin peut les lire
  dans le tableur (onglet « Sorties », colonne « Skieur ») ; c'est écrit dans l'application.
- Deux personnes sur le même appareil ont chacune leur espace (sorties, progrès du jeu).
- Les comptes sont dans l'onglet « Utilisateurs » du tableur, sans les mots de passe (seulement
  une empreinte, qui permet de les vérifier).

> Il faut la **version 5** du script. Si elle manque, le bouton « Utilisateurs » montre les étapes
> et copie le nouveau script, avec votre mot de passe et votre identifiant déjà écrits dedans.

> Pour la connexion de l'admin, il faut au moins la **version 3** du script (voir « Mettre à jour le script » plus bas).
> Avec un script plus ancien, seul le mot de passe est vérifié, et un message le rappelle.
>
> L'écran de connexion empêche d'ouvrir l'éditeur ; les vraies données (registre,
> sauvegardes, sorties) restent protégées par le script lui-même, qui vérifie à chaque demande
> le mot de passe et les droits de la personne.

## Liaison automatique avec le tableur

Le tableur Google Sheet de la station est **relié d'office** : son adresse est écrite dans
`src/stations.ts` (`sheetUrl`). Il n'y a plus rien à coller ni à importer.

- Le mot de passe du tableur est donné une seule fois, à la **connexion** ; il est
  gardé dans ce navigateur jusqu'à la déconnexion.
- À l'ouverture (et en revenant sur l'application), le plan **le plus récent** est repris
  du tableur s'il a été modifié sur un autre appareil ; l'état des pistes aussi.
- **Chaque modification part dans le tableur quelques secondes après** (3 secondes après
  la dernière), quel que soit l'outil : tracés de l'Éditeur, fiches des pistes, Vue et
  cadrages, Style, Légende, Composer (même fenêtre encore ouverte), Perspective, parcours
  d'orientation. Tout de suite aussi quand on quitte la page. L'état des pistes (onglet
  Ouverture) part, lui, en moins de 2 secondes, comme avant.
- Dans le tableur, l'onglet **« Projet actuel »** montre le dernier enregistrement de
  chaque station (date, opérateur, nombre d'objets). Le script garde en plus une
  **sauvegarde toutes les 30 minutes** pendant le travail (onglet « Sauvegardes », les 20
  dernières), pour pouvoir revenir en arrière.
- Pas de réseau ? Le travail reste enregistré sur l'appareil, et part dès que la connexion
  revient (nouvel essai chaque minute).
- Modifié des deux côtés ? Le plus récent gagne, et l'autre version est d'abord rangée
  dans les sauvegardes (onglet Ouverture des pistes → Tableur → Voir les sauvegardes) :
  rien ne se perd.
- Les **sorties du Traqueur** partent dès qu'on appuie sur « Terminer » (onglet
  **« Sorties »** du tableur : début, fin, durée, distance à ski, dénivelé, descentes,
  pistes, vitesse max) ; on les retrouve dans « Mes sorties » sur les autres appareils. Une
  sortie supprimée l'est aussi dans le tableur.
- Restent seulement sur l'appareil : les photos des vues du Composer (trop lourdes, on les
  reprend avec « Mettre à jour toutes les vues ») et la mise en page de chaque écran de
  diffusion.

> Il faut la **version 4** du script pour l'envoi à chaque modification. Avec la version 3,
> un message le rappelle à l'ouverture et les modifications partent toutes les 5 minutes.
> Pour mettre à jour : onglet Ouverture des pistes → Tableur → **Copier le script**,
> collez-le dans Apps Script à la place de l'ancien (votre mot de passe et votre identifiant
> y sont déjà écrits), enregistrez, puis **Déployer → Gérer les déploiements → crayon → Version :
> Nouvelle version → Déployer**. L'adresse ne change pas.

> L'adresse du script se trouve dans le code, qui est public : n'importe qui peut donc
> **lire** l'état des pistes et le plan publié (c'était déjà le cas pour les écrans). Pour
> **écrire** ou lire les sauvegardes, il faut le mot de passe. Pour délier un appareil,
> videz l'adresse dans l'onglet Tableur puis « Relier ».

## Traqueur (étape 9)

Troisième onglet, **Traqueur** : enregistrer ses sorties à ski avec le **GPS du téléphone**,
en direct, et voir ses statistiques.

- **En direct** : « Démarrer », « Pause », « Reprendre », « Terminer ». Pendant
  l'enregistrement, la carte suit votre position (point bleu) et dessine la trace : orange à
  ski, violette en remontée. Les chiffres se mettent à jour toutes les 2 secondes :
  - vitesse actuelle, vitesse max, moyenne à ski ;
  - dénivelé skié (descendu à ski) et dénivelé monté ;
  - distance à ski, nombre de descentes et de remontées prises ;
  - nombre de pistes différentes, par couleur (vertes, bleues, rouges, noires ; l'espace
    débutant compte comme une verte), et combien de fois chacune ;
  - **domaine skié** : la part de la longueur des pistes du domaine où vous êtes passé ;
  - durée, temps en mouvement, altitude.
- **Statistiques** : on choisit **Saison**, **Mois** ou **Semaine**, et les flèches passent à la
  période d'avant ou d'après. On y trouve les totaux, un graphique (dénivelé, distance,
  descentes, vitesse max ou temps), les **records**, les **pistes** les plus skiées, les remontées et
  les sorties. Tout se touche pour entrer dans le détail : une barre ouvre le mois puis la sortie,
  un record ouvre sa sortie, une piste montre les jours où elle a été skiée. Sur un téléphone,
  cette rubrique prend tout l'écran.
- **Mes sorties** : les sorties terminées, rangées par mois. En ouvrir une montre la trace sur la
  carte et trois parties, **Chiffres**, **Relecture** et **Pistes** ; les flèches passent à la sortie
  précédente ou suivante ; « Fichier GPX » télécharge la trace (lisible par les
  applications de sport) ; « Supprimer ».
- **Revoir la journée** (partie « Relecture » d'une sortie) : un **curseur** parcourt la journée. En le
  glissant, un point noir avance sur la trace de la carte, un trait vertical avance sur les
  graphiques **altitude** et **vitesse** (couleur de la courbe : orange à ski, violet en
  remontée, gris à l'arrêt), et les chiffres de l'instant s'affichent : heure, piste ou
  remontée, vitesse, altitude, distance parcourue et dénivelé skié depuis le matin.
  - on peut aussi glisser le doigt sur un graphique, ou toucher la trace sur la carte ;
  - « Lire » rejoue la journée en accéléré (×60, ×300 ou ×1200 ; les longues pauses sont
    sautées) ; « Suivre sur la carte » recentre la carte quand le point sort de l'écran ;
  - **chiffres clés** : vitesse max, plus grande descente (dénivelé), plus longue descente,
    point le plus haut ; les toucher amène le curseur à ce moment ;
  - **déroulé de la journée** : chaque remontée et chaque descente dans l'ordre, avec
    l'heure, les pistes, le dénivelé, la distance, la vitesse max et la durée ; en toucher une
    la surligne en jaune sur la carte et cadre la carte dessus.
- **Mode poche** : à utiliser **à la place du verrouillage**. L'écran devient entièrement noir
  après 6 secondes et ignore les touchers ; la carte n'est plus dessinée et les chiffres ne sont
  recalculés que toutes les 20 secondes, pour économiser la batterie. Un toucher remontre les
  chiffres un instant, un appui long revient à l'application.

Comment ça marche :
- une **remontée** est reconnue quand on suit sa ligne en montant (au moins 40 % de sa
  longueur, pendant au moins 30 secondes) ; une **descente** est le ski entre deux remontées ;
- un passage sur une piste compte s'il fait au moins 150 m à moins de 35 m de son tracé (ou la
  moitié d'une piste courte) ; les tronçons sans nom ne comptent pas comme des pistes ;
- les points GPS trop imprécis (plus de 50 m) ou impossibles (plus de 160 km/h) sont écartés ;
  le dénivelé ne compte que les variations de plus de 4 m (le GPS « tremble » en altitude).

À savoir : **ne verrouillez pas le téléphone**. iPhone et Android coupent le GPS des pages web
dès que l'écran est verrouillé ou qu'on change d'application ; aucun réglage ne permet de
l'éviter. Seule une application installée (App Store, Play Store ou fichier APK) en a le droit.
Si cela arrive, un message dit au retour combien de minutes manquent, l'enregistrement reprend
et aucun trait n'est inventé pendant l'absence. L'application garde l'écran allumé pendant
l'enregistrement (case à cocher). Les points sont gardés sur le téléphone au fur et à
mesure, même sans réseau : si la page se recharge, la sortie revient en pause, prête à
reprendre. Le navigateur demande l'autorisation d'utiliser la position la première fois.

## Secteurs, liste en plein écran, bulles des remontées

- **Secteurs du domaine** : les pistes et remontées sont rangées d'office dans les secteurs
  **Téchous**, **Lac** et **Céciré**. Chacune va dans le secteur de la remontée la plus
  proche (Téchous : Téchous, Crabioules ; Lac : Lac, Arbesquens ; Céciré : Céciré Express,
  Hount-Estrete), réglé dans `src/stations.ts`. Pour corriger une piste : sa fiche dans
  l'éditeur → menu **Secteur**. Une zone dessinée avec l'outil « Secteur » passe aussi avant.
  Les listes sont rangées par secteur (menu « Ranger » pour revenir au rangement par type).
- **Liste en plein écran** (onglet Ouverture → Pistes) : une colonne par secteur, quatre
  boutons par piste ou remontée pour changer le statut d'un seul toucher, filtres (pistes,
  remontées…), recherche, « Tout ouvrir » / « Tout fermer ». Toucher un nom ajoute une
  remarque. Échap ou « Fermer » revient à la carte.
- **Bulles des remontées** : carrées (les pistes gardent des ronds), avec leur propre
  réglage de taille dans l'éditeur → Bulles.
- **Écrans** (mode « Aménager ») : « Pistes affichées dans la liste… » pour cocher les pistes
  et remontées à montrer ; « colonnes automatiques » ajuste le nombre de colonnes et la taille
  du texte pour que toute la liste tienne dans son cadre.

## Nouveautés (étape 8)

**Éditeur**
- Nouveaux outils dans la barre de droite : **Espace débutant** (une zone, comptée comme une
  piste verte), **Point info** et **Secteur** (une zone qui délimite un secteur du domaine ;
  donnez-lui son nom dans sa fiche).
- Le bouton **T** en bas de la barre d'outils affiche le **nom des outils** à côté des
  icônes (le choix est gardé).
- Fiche d'une **remontée** : type (téléski, télésiège, télécabine…), avec son logo sur la
  carte, et **nombre de places** par siège ou cabine.
- Fiche d'une piste suivie : **« Pastille en plus »** pour mettre plusieurs bulles sur une
  même piste (jusqu'à 9, chacune se déplace le long de la piste), **« Pastille en moins »**,
  et **« Supprimer toute la piste »** (tous ses tronçons d'un coup ; « Annuler » la remet).
- Les **canons à neige** en 3D sont des perches grises avec un matelas rouge à leur base.
- Les réglages de la légende et des calques (case décochée, intensité) restent en mémoire.

**Ouverture des pistes**
- Les **remontées mécaniques** sont suivies comme les pistes (ouvert, fermé, en cours
  d'ouverture, partiellement ouvert), classées par type : télécabines, télésièges,
  téléskis, tapis.
- Bouton **Ranger** : par type ou **par secteur**, avec le **pourcentage d'ouverture** de
  chaque secteur.
- **Écrans** : le bouton **Aménager** ouvre l'écran en mode réglage. On y déplace et
  redimensionne chaque bloc (titre, heure, compteurs, pourcentages, liste, légende), on les
  affiche ou non et on choisit leurs options (liste seulement des pistes visibles à l'écran,
  avec un bouton « Mettre à jour », rangement par secteur, pourcentages par secteur…). Ces
  réglages partent avec l'adresse de l'écran.
- **Tableur** : nouveau script (version 2), bouton **Tester la liaison** qui dit ce qui ne
  va pas, **sauvegardes du projet** dans le tableur (automatiques toutes les 10 minutes si
  le plan a changé, ou à la demande) et bouton « Reprendre » pour revenir à une sauvegarde.

**Composer le plan** : « Plan des secteurs (tous côte à côte) » photographie chaque
secteur en vue inclinée et les pose en éventail sur une page paysage, pour voir tous les
secteurs sur un même plan. Sans secteurs dessinés, le domaine est coupé en trois.

## Ouverture des pistes (étape 7)

L'application a **deux onglets**, dans la barre du haut : **Éditeur** (le plan) et
**Ouverture des pistes**.

### Le domaine

On gère l'ouverture du domaine **Luchon-Superbagnères** seulement (de Superbagnères jusqu'à
Luchon). Les pistes d'une autre station présentes sur le plan (par exemple **Peyragudes**,
chargée avec « Zone affichée ») sont **écartées** : elles n'apparaissent ni dans la liste,
ni en bulles. La zone du domaine se règle dans `src/stations.ts` (`domain`).

### La liste et les bulles

- Le sous-onglet **Pistes** liste les **pistes suivies** avec leur statut. D'office : les
  pistes de ski, pistes de luge, snowparks et espaces ludiques **qui ont un nom**. Les
  tronçons qui portent le même nom sont regroupés en une seule piste. On peut **ajouter**
  une autre piste (tronçon sans nom, piste de fond, raquettes…) ou en **retirer** une :
  voir « Préparer les bulles » ci-dessous.
- Quatre statuts, qui apparaissent aussi en **bulles sur la carte** :
  - ✓ rond **vert** : piste ouverte ;
  - ✕ rond **rouge** : piste fermée (statut de départ) ;
  - horloge dans un rond **violet** : en cours d'ouverture ;
  - rond **moitié vert, moitié rouge** : partiellement ouverte.
- Toucher une piste dans la liste (ou sa bulle sur la carte) permet de changer son statut
  et d'ajouter une **remarque** (« fermée en bas »…).
- « Tout changer d'un coup » ouvre ou ferme toutes les pistes de la liste (pratique le soir).

Cet onglet ne sert **qu'à ouvrir et fermer** : les bulles s'y touchent, mais ne s'y
déplacent pas.

### Préparer les bulles (dans l'éditeur)

Les bulles se préparent dans l'onglet **Éditeur**, de deux façons.

**Depuis la fiche d'une piste** : touchez une piste sur la carte (outil Sélection). Sa fiche
s'ouvre avec un bouton **« Suivre l'ouverture de cette piste »** : la piste rejoint la liste
de l'onglet Ouverture et **sa bulle apparaît sur la carte**. Faites-la glisser : elle
**glisse le long de la piste** (pour un espace ludique, elle se pose où on la lâche).
La fiche d'une piste déjà suivie montre son statut, et les boutons « Remettre au milieu »
et « Ne plus suivre ». Si la fiche cache la bulle (tablette), la carte se décale toute seule.

**Dans le sous-onglet Bulles** du panneau. Tant qu'il est affiché, toutes les bulles sont
sur la carte :
- on les **place** en les faisant glisser le long de la piste (le bouton « remettre » les
  ramène au milieu) ;
- on **ajoute une piste** au suivi : en bas de la liste, « Autres pistes et tronçons, non
  suivis », bouton **Suivre** ; la croix d'une piste suivie la **retire** du suivi ;
- on règle leur **taille** (de 40 % à 300 %) et l'affichage du nom des pistes à côté ;
- on **ajoute ou enlève** la bulle d'une piste (case à cocher), ou de toutes d'un coup ;
- on **renomme** une piste, ou un seul de ses **tronçons** (« 5 tronçons »). Donner à un
  tronçon le nom d'une autre piste le rattache à celle-ci ; donner un nom à un tronçon sans
  nom en fait une piste suivie. Le statut et la bulle suivent le nouveau nom, et le
  changement est noté au registre.

### Le registre

Chaque ouverture, fermeture, remarque, **et chaque modification d'une piste dans l'éditeur**
suivie (tracé, nom, couleur, ajout, suppression, ajout ou retrait du suivi) est notée avec la date, l'heure et le nom de
l'opérateur (à saisir en haut de la liste). Le registre est gardé dans le navigateur, même
sans Internet.

Le sous-onglet Pistes n'affiche que les derniers événements du jour. Le bouton **Ouvrir le
registre** l'ouvre **dans une autre page**, en grand tableau :
- filtres par dates (du… au…), piste ou remarque, type d'événement (ouvertures et
  fermetures, remarques, modifications du plan) et opérateur ;
- téléchargement en **fichier CSV** (s'ouvre directement dans Excel) de ce qui est affiché
  ou de tout le registre ;
- impression ;
- mise à jour automatique quand on change un statut dans l'onglet.

### Registre dans un tableur Google Sheet

Facultatif, mais conseillé pour garder le registre à l'abri et le consulter de partout.
L'application écrit directement dans **votre** tableur, grâce à un petit script :

1. Créez un tableur Google Sheet vide.
2. Menu **Extensions → Apps Script**. Effacez ce qui s'y trouve et collez le contenu du
   fichier [`docs/registre-google-sheet.gs`](docs/registre-google-sheet.gs).
3. Dans ce script, remplacez `changez-moi` par un **mot de passe** de votre choix (et, si
   vous voulez, `admin` par l'**identifiant** de la connexion admin), puis enregistrez.
4. **Déployer → Nouveau déploiement → Application Web**, avec « Exécuter en tant que :
   Moi » et « Qui peut accéder : Tout le monde ». Acceptez l'autorisation demandée par
   Google (c'est votre propre script).
5. Copiez l'adresse obtenue (elle finit par `/exec`) dans l'onglet Ouverture des pistes →
   **Tableur Google Sheet**, avec le mot de passe, puis **Relier**.
6. Cliquez sur **Tester la liaison** : chaque étape s'affiche en vert ou en rouge, avec ce
   qu'il faut corriger.

**Mettre à jour le script** (si le test dit « ancienne version ») : bouton **Copier le
script**, collez-le à la place de l'ancien dans Apps Script (remettez votre mot de passe
et votre identifiant),
enregistrez, puis **Déployer → Gérer les déploiements → crayon → Version : Nouvelle
version → Déployer**. L'adresse ne change pas.

Le tableur reçoit alors une feuille **Registre** (une ligne par événement), une feuille
**État** par station (en couleur) et une feuille **Données** (à ne pas modifier). Si
Internet coupe, les lignes attendent dans le navigateur et partent au retour du réseau,
sans doublon.

> Le mot de passe protège l'écriture. La lecture de l'état des pistes et du plan publié
> (pour les écrans) est possible pour qui connaît l'adresse du script : n'y mettez rien de
> confidentiel.

### Écrans de diffusion

Chaque **cadrage enregistré** (onglet Éditeur → sous-onglet Vue) devient un écran avec
**sa propre adresse** : plein écran, avec les bulles, l'heure, le nombre de pistes
ouvertes et, si on le souhaite, un bandeau avec la liste des pistes. L'écran reste
**interactif** (on peut déplacer la carte, toucher une bulle pour lire la remarque) et
revient tout seul à son cadrage au bout d'un moment.

- Sur le **même appareil** (second écran branché à l'ordinateur) : l'écran suit les
  changements instantanément.
- Sur un **autre appareil** (télévision, panneau, autre ordinateur) : reliez le tableur,
  cliquez sur **Publier le plan pour les écrans**, puis ouvrez l'adresse de l'écran
  (bouton « maillon » pour la copier). L'état des pistes s'y met à jour toutes les 30 secondes.

## Parcours d'orientation (pastilles numérotées)

Pour préparer une course d'orientation sur le fond du plan des pistes.

- **Poser les balises** : l'outil **Balise numérotée** (boussole, dans la barre
  d'outils à droite) ou l'onglet **Orientation** du panneau. Chaque toucher sur la
  carte pose une pastille : 1, 2, 3… L'outil reste actif ; **Échap** ou
  **Sélection** pour arrêter. **Ctrl+Z** retire la dernière.
- **Départ** (triangle) et **Arrivée** (double rond) : boutons de l'onglet
  Orientation. Poser un second départ déplace le premier.
- **Trait** : les points sont reliés dans l'ordre (départ → 1 → 2 … → arrivée).
  Case à cocher pour le cacher.
- **Ordre** : flèches ▲▼ dans la liste. Dans la fiche d'une balise, on peut aussi
  taper un **numéro** : elle prend cette place et les autres se décalent.
  **Renuméroter** remet les numéros à la suite après une suppression.
- **Plusieurs parcours** : **Nouveau** crée un autre parcours, avec une autre
  couleur. On peut le renommer. **Montrer seulement ce parcours** cache les autres
  pour imprimer un parcours à la fois.
- **Apparence** (pour chaque parcours) : couleur, taille des pastilles, forme
  (rond ou carré), couleur des numéros (blanc, noir ou autre), épaisseur du trait,
  trait continu ou en pointillés.
- **Fiche de chaque balise** : description du poste (ex. « pylône 12 ») et remarque.
- **Fiche du parcours** : une page à imprimer avec le numéro, la description,
  la distance de chaque tronçon, le cumul (à vol d'oiseau) et la position GPS.
- **Carte du parcours** : par **Vue › Composer le plan et imprimer** (PDF compris).
  La légende montre chaque parcours dans sa couleur.

Les parcours sont enregistrés avec le projet, comme les autres objets.

## Déplacer un canon (ou un autre point)

Dans l'éditeur, touchez le canon pour le sélectionner, puis **faites-le glisser** à sa
nouvelle place. Cela marche pour tous les points : canons, pylônes, services, pastilles…
(« Annuler » le remet en place.)

## Composer le plan et l'imprimer

Sur un vrai plan des pistes, chaque versant est dessiné sous son meilleur angle, puis tous
sont assemblés sur une seule feuille. Dans le sous-onglet **Vue**, le bouton **Composer le
plan et imprimer…** fait la même chose :

- **la page** : papier A4 à A0, **portrait ou paysage**, titre, couleur du fond ;
- **les vues** : une par secteur. **Ajouter une vue** cache la fenêtre le temps de régler
  la carte (déplacer, tourner, incliner, 3D…), puis **Photographier** ; les **cadrages
  enregistrés** se photographient d'un seul geste ;
- **chaque vue** se fait glisser au doigt ; le rond bleu (ou deux doigts) la tourne et
  l'agrandit ; **Fondu des bords** la mêle à ses voisines ; **Recadrer** coupe le ciel ou
  un bord ; **Déformer comme un plan peint** redresse la perspective, arrondit l'horizon
  et donne une grille de points jaunes à tirer à la main ; **Devant / Derrière** règle
  l'ordre ; **Nouvelle photo** la reprend avec le même cadrage après des modifications ;
- **Image (PNG)** ou **Imprimer…** (le navigateur propose aussi « Enregistrer en PDF »),
  avec le titre et les mentions obligatoires sur la page.

**Titre, légende et ce qui est affiché** :

- le **titre** se **glisse** sur la page, où l'on veut ; un curseur règle sa taille et
  « Titre en haut au milieu » le remet à sa place ;
- **Lignes de la légende** : une case par ligne, pour garder seulement ce qu'on veut
  montrer ;
- **Ce qui est affiché sur le plan** : les mêmes calques que dans l'Éditeur (pistes,
  remontées, noms, forêt, routes…). Les vues gardent leur photo : après un changement,
  **Mettre à jour toutes les vues** les reprend. Une vue en perspective suit ses propres
  choix (onglet Perspective, « Ce qui est affiché »).

La composition est enregistrée avec le projet, et les photos dans la mémoire du
navigateur. Chaque vue garde la position de sa caméra : le plan reste relié aux vraies
coordonnées GPS. Les mises à plat de l'étape 5 deviennent une composition d'une vue.

### Panorama peint

Dans **Ajouter une vue**, **Panorama peint (carte alpine à la gouache)…** repeint le relief
comme un plan des pistes panoramique peint à la main, au lieu de photographier la carte :

- **plusieurs perspectives à la fois** : le premier plan est vu presque d'en haut (on y lit
  les pistes), puis le regard se relève peu à peu, si bien que les versants du fond
  s'ouvrent et se dressent face au lecteur ; le relief est rehaussé, et les sommets un peu
  plus que les fonds de vallée ; le fond se resserre légèrement (profondeur). Les crêtes,
  vallées et l'organisation du domaine restent celles du vrai relief (LiDAR IGN) ;
- **la peinture** : neige ensoleillée lumineuse, ombres bleues nettes (y compris les ombres
  portées par les montagnes), parois rocheuses texturées là où c'est trop raide pour la
  neige (strates, couloirs, vires enneigées), forêts de sapins sombres peints un par un
  avec leur ombre sur la neige (d'après la hauteur des arbres mesurée par l'IGN, moins les
  zones de forêt effacées), brume bleutée sur les lointains, ciel dégradé à l'aérographe,
  crêtes cernées d'un trait, grain du papier ;
- **par-dessus** : les pistes à leur couleur, les remontées et leurs noms, cachés derrière
  les crêtes comme sur un vrai plan ;
- **les réglages** : les mêmes que ceux de l'onglet Perspective (vue, peinture, tracés,
  textes, feuille), avec la direction du regard de la vue 3D au départ.

**La caméra du panorama**, pour mettre toute la station sur une seule feuille :

- **zone** : le domaine skiable (pistes et remontées, par défaut), toute la station et ses
  environs, ou la zone visible sur la carte ;
- **orientation** (direction du regard), **inclinaison** (de côté ou d'en haut) et
  **multi-perspective** (« Premier plan d'en haut, fond de face ») ;
- **zoom** et **position** : sur l'aperçu, glisser déplace la caméra, la molette ou deux
  doigts zooment autour du point visé ; avec **Tourner**, glisser de gauche à
  droite tourne la caméra et de haut en bas l'incline ; boutons + et −, **Les pistes en
  grand** et **Toute la zone** pour revenir au cadrage complet ; une boussole montre le nord ;
- **format de l'image** : par défaut celui de la feuille du plan composé (le panorama
  remplit alors la page sous le titre), ou A paysage, A portrait, panoramique 2 : 1, carré,
  ou automatique.

Le panorama devient une vue de la page comme les autres (déplacer, agrandir, recadrer,
imprimer, PDF). **Régler le panorama…** le rouvre avec ses réglages ; **Nouvelle photo** le
repeint à l'identique après des modifications du plan. Les montagnes autour viennent du
relief mondial « Terrarium », plus grossier que le LiDAR, ce qui suffit pour des lointains.

## PDF haute définition, panneaux et encarts (étape 6)

Dans la fenêtre **Composer le plan** :

- **Papier** : A4 à A0, panneaux 120 × 80 cm, 200 × 120 cm, 300 × 200 cm, ou **sur
  mesure** (de 10 cm à 5 m de côté), en portrait ou en paysage ;
- **Ajouter un encart (zoom)** : on zoome sur un endroit (front de neige, snowpark…) puis
  on le photographie ; l'encart arrive encadré dans un coin de la page. Sa forme
  (rectangle, coins arrondis, rond façon médaillon), la couleur et l'épaisseur du cadre et
  son **étiquette** se règlent dans « Encart ». N'importe quelle vue peut devenir un encart ;
- **Légende** sur la page (dans un coin, taille réglable) : seulement les éléments
  affichés qui existent vraiment sur le plan, avec leur couleur ou leur pictogramme ;
- **Finesse des prochaines photos** : plus fine = plus de détails dans les grands formats,
  mais plus lent ;
- **PDF haute définition** : finesse de 72 à 300 points par pouce (150 conseillé pour une
  affiche, 72 à 100 pour un grand panneau vu de loin). La taille en pixels est annoncée
  avant ; au-delà de 400 millions de pixels, la finesse est baissée d'elle-même. La page
  est fabriquée morceau par morceau pour ne pas saturer la mémoire d'une tablette.

Le PDF fait exactement la taille du papier ou du panneau choisi, avec le titre, la
légende, les encarts et les mentions obligatoires.

## Légende : réglages élément par élément

Dans **Calques**, ouvrez **Détail** : à côté de chaque élément (canon, WC, piste bleue…),
- le bouton **étiquette** **affiche ou masque son nom** ou son numéro (par exemple les numéros des canons) ;
- le bouton **flèche double** ouvre un curseur de **taille** pour son icône et son nom, de 30 % à 300 %.

Ces réglages, et les éléments masqués, sont enregistrés avec le projet.

## Nouveautés de l'éditeur (étape 5)

- **Sur tablette** : pendant la modification d'une forme, toucher un point ouvre une
  palette : **supprimer le point**, **ajouter un point**, **prolonger** le tracé depuis
  un bout, **couper** la piste en deux.
- **Effacer forêt** (barre d'outils) : entourez une zone ; la forêt, les arbres du LiDAR
  et les arbres 3D y disparaissent. Supprimer la zone fait revenir la forêt.
- **Espaces ludiques** : snowpark, luge, boardercross, piste ludique, espace enfants,
  débutants, zone zen, stade de slalom, freeride, big airbag, point photo… Outil
  **Espace ludique** (une zone avec sa pastille au milieu) ou **Pastille** (un point).
  Le nom et la **remarque** de la fiche s'affichent sous la pastille
  (ex. « Ouvert de 10 h à 16 h »).
- **Taille des informations** (Style du plan) : un curseur pour les noms, un autre pour
  les pictogrammes et pastilles.
- **3D plus détaillée** : remontées avec deux câbles, sièges ou cabines, traverses en haut
  des pylônes, gares avec un toit (enneigé en hiver) ; **canons à neige** et perches en
  volume. Dans la fiche, **Hauteur en 3D** règle la hauteur d'un bâtiment, d'un canon,
  ou des pylônes d'une remontée.

## Style du plan (étape 4)

Le sous-onglet **Style** du panneau de gauche change l'allure de toute la carte d'un clic :

- **Classique** : fond neige, relief ombré en bleu, forêt en aplat.
- **Dessiné** : papier clair, montagnes ombrées en bleu, sapins dessinés (façon plan peint).
- **Simplifié** : très lisible, peu de relief, pistes plus épaisses.
- **Réaliste** : relief détaillé et naturel, arbres un par un.
- **Photo aérienne** : photo IGN, pistes et remontées par-dessus.
- **Photo + dessin** : photo atténuée, relief bleu et sapins dessinés.
- **Contraste fort** : pour un écran en plein soleil ou une impression en noir et blanc.

Sous les thèmes, **Ombrage du relief** règle les ombres des montagnes :

- **Couleur des ombres** : bleu par défaut (comme sur les plans des pistes peints), bleu
  nuit, violet, gris, brun, vert… ou n'importe quelle couleur.
- **Force** du relief et **Détails fins** (petites bosses, ruisseaux, talus du LiDAR HD).
- **Lumière du…** : d'où vient le soleil (nord-ouest par défaut, comme sur les cartes).
- **Éclairage** : « plusieurs côtés » (par défaut) éclaire chaque versant, pour qu'aucun
  secteur ne reste illisible dans l'ombre.

En **vue 3D** :

- les **bâtiments** sont en volume, à leur hauteur réelle quand OpenStreetMap la connaît
  (sinon 8 m) ;
- les **remontées** ont leurs pylônes, leurs gares et un câble qui pend un peu entre deux
  pylônes. La hauteur des pylônes dépend du type de remontée (téléski, télésiège,
  télécabine…) ;
- les **arbres 3D** ne sont plus posés sur les toits : on écarte ceux qui tombent dans un
  bâtiment, ou là où la carte des classes du LiDAR HD de l'IGN voit un bâtiment.

## Importer un fichier KMZ, KML, GPX ou GeoJSON

Bouton **Importer KMZ…** dans la section **Projet**. Formats acceptés :

- **KMZ / KML** : Google Earth, Google My Maps, et la plupart des logiciels de carte ;
- **GPX** : traces GPS (montre, téléphone…) ;
- **GeoJSON** : format standard de carte.

Une fenêtre montre ce que contient le fichier (lignes, points, zones) et propose, pour
chacun, où le ranger. Par défaut, l'application **devine** :

- une ligne **verte, bleue, rouge ou noire** devient une piste de cette couleur ;
- une ligne nommée « Télésiège… », « Téléski… », « Télécabine… » devient une remontée ;
- « Sentier… », « Chemin… » devient un chemin ;
- un point nommé « Restaurant… », « Parking… », « WC… » devient le service correspondant ;
- un point nommé « Ancrage… » ou « Treuil… », ou un simple numéro dans un dossier « Ancrages », devient un
  **ancrage de treuil** (pour les dameuses, et le damage du jeu) ;
- une zone nommée « Forêt… » devient de la forêt ;
- **zones de pistes de Google Earth** (les vraies bordures des pistes) : une zone remplie
  d'une couleur vive **verte, bleue, rouge ou noire** devient une piste en zone de cette
  couleur. C'est la couleur du **remplissage** qui compte, pas celle du contour (Google
  Earth met souvent le même contour rouge partout). Une zone « Luge… », « Ludique… »,
  « Débutant… » ou « Enfants… » devient l'espace correspondant, « Raquette… » un itinéraire
  raquettes, « Fond… » / « Nordique… » du ski de fond ; un vert sombre (forêt) ou une
  zone « Parking… » ne deviennent pas des pistes ;
- **neige de culture** : l'application s'aide aussi du nom des dossiers du fichier
  (« canons », « transfo », « dialogue »…). Les points deviennent des **canons à neige**
  (un nom comme « 318 » devient leur numéro, affiché de près), « SDM1 » une **salle des
  machines**, « T1 » ou « transfo » un **poste de transformation** ; les lignes deviennent
  le **réseau neige**, les **câbles électriques** ou les **câbles de dialogue**, chacune
  avec sa couleur d'origine.

Le format est reconnu d'après le contenu du fichier (et non son nom), et le bouton
accepte tous les fichiers : sur iPad, les fichiers .kml / .kmz ne sont plus grisés.
Les points aberrants (à « 0, 0 », que Google Earth laisse parfois dans un tracé) sont
écartés : ils faisaient dézoomer la carte sur le monde entier.

Les objets importés s'ajoutent au plan comme des objets dessinés : on peut ensuite changer
leur type ou leur couleur en cliquant dessus. **Annuler** (Ctrl+Z) retire tout l'import
d'un coup.

## Vue 3D et ambiance (étape 3)

Le sous-onglet **Vue** du panneau de gauche permet de :

- **Vue 3D avec le relief** : la carte s'incline et les montagnes prennent leur vraie
  forme. Les altitudes viennent du LiDAR HD de l'IGN (précision de l'ordre du mètre), et
  du RGE ALTI là où le LiDAR manque.
- **Orientation** : tourner la carte (0° = nord en haut, 180° = sud en haut). Le bouton
  **Nord** remet le nord en haut.
- **Inclinaison** : de 0° (vu du ciel) à 85° (presque à l'horizontale).
- **Hauteur du relief** : exagérer les montagnes (×1 = réel, ×1,3 par défaut, jusqu'à ×3),
  comme sur les plans des pistes peints à la main.
- **Hiver / Été** : sol enneigé ou prairie, couleurs de la forêt, de l'eau, des rochers,
  du ciel et des arbres.
- **Cadrages enregistrés** : garder un point de vue (position, angle, inclinaison) pour y
  revenir d'un clic, et plus tard pour l'imprimer.

**Relief enregistré** : les altitudes téléchargées à l'IGN sont gardées dans l'appareil
(compressées). À la visite suivante, la vue 3D, les arbres et le
panorama s'affichent sans les retélécharger : bien plus vite, et même avec un réseau faible.
La réserve se vide d'elle-même si elle devient trop grosse (au-delà de 3 000 morceaux).

Le calque **Arbres 3D** (groupe Terrain) dessine chaque arbre à sa vraie hauteur, repéré
dans le modèle de hauteur de la végétation du LiDAR HD. Il n'apparaît qu'en vue 3D et
de près (zoom 14,5 ou plus). Le chargement des arbres prend quelques secondes ; le
panneau indique l'avancement.

Tous ces réglages sont enregistrés avec le projet.

## L'éditeur (étape 2)

La barre d'outils verticale, à droite de la carte, permet de dessiner (de haut en bas) :

| Outil | Ce qu'il fait |
| --- | --- |
| Sélection (flèche) | touche un objet pour ouvrir sa fiche |
| Piste (courbe) | trace une piste point par point |
| Remontée (cabine) | gare du bas, puis gare du haut |
| Chemin (pas) | trace un chemin ou un sentier |
| Service (repère) | place un restaurant, des toilettes, un parking… |
| Canon, pylône (flocon) | place un équipement |
| Filet, barrière | trace un filet de protection ou une barrière à neige |
| Espace ludique, Pastille | dessine un espace (snowpark, luge…) ou pose sa pastille |
| Effacer forêt (hache) | entoure une forêt à effacer |
| Zone (arbres) | dessine une zone (forêt, rochers, lac, bâtiment…) |
| Flèches courbes | annuler / rétablir (aussi Ctrl+Z / Ctrl+Y) |

- **Terminer un tracé** : toucher à nouveau le dernier point (ou la touche Entrée).
  Pour une zone, toucher le premier point. Échap annule.
- **La fiche d'un objet** permet de changer :
  - sa catégorie, par exemple transformer un chemin en piste ;
  - son type : couleur de piste, type de remontée, type de service…
  - son nom, son numéro et son altitude.
- **Modifier la forme** : faire glisser les points ; les petits points au milieu des
  segments en ajoutent un ; un clic droit sur un point le supprime.
- **Supprimer** : bouton de la fiche, ou touche Suppr.
- **Projet** : chaque station a son projet, **enregistré automatiquement** dans le
  navigateur. « Copie fichier » le télécharge dans un fichier, « Ouvrir » le recharge
  (pour changer d'ordinateur ou garder une copie). « Tout recommencer… » puis « Repartir de
  zéro » efface les modifications.
- **Retélécharger** (dans « Mettre à jour ou exporter… ») met à jour les données OpenStreetMap **sans perdre le travail** :
  les objets dessinés ou modifiés sont gardés, les objets supprimés ne reviennent pas.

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
- **Ordinateur et tablette** : le panneau se replie avec le bouton en haut à gauche, et les cases sont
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
2. ✅ Éditeur : tracer et modifier les pistes, remontées, chemins et services, puis enregistrer
   ou ouvrir un projet
3. ✅ Vue 3D avec le relief de l'IGN (altitudes au mètre près, issues en grande partie du
   LiDAR), arbres en 3D à leur vraie hauteur, choix de l'angle de cadrage, ambiance hiver
   ou été
4. ✅ Thèmes graphiques (classique, dessiné, simplifié, réaliste, photo, mixte, contraste),
   ombrage du relief en bleu et réglable, bâtiments et remontées en 3D, import KMZ / KML /
   GPX
5. ✅ Mise à plat de la vue 3D avec déformation et impression, palette d'outils sur
   tablette, effacer la forêt, espaces ludiques, objets 3D détaillés, neige de culture
   (canons, réseaux) ; puis composition de plusieurs secteurs sur une page portrait ou
   paysage, taille et nom de chaque élément de la légende ; les cadres de zoom (encarts)
   viendront avec l'export PDF
6. ✅ Export PDF en haute résolution, en plusieurs tailles : A4, A3, A2, A1, A0, et
   formats personnalisés pour les panneaux ; encarts (zooms) et légende sur la page
7. ✅ Ouverture des pistes : onglet dédié, statuts en bulles sur la carte, registre
   (CSV et Google Sheet), écrans de diffusion ; déplacement des canons dans l'éditeur ;
   puis barre du haut, sous-onglets, outils à droite, pictogrammes sans emoji, domaine
   Luchon-Superbagnères seul, suivi d'une piste depuis sa fiche
8. Sur le terrain : le plan sur téléphone, même sans réseau, avec la position GPS du
   skieur et le suivi de ses descentes (tracking)

Le plan garde toujours les vraies coordonnées GPS de chaque objet. Même quand la vue est
déformée ou stylisée (étape 5), on saura donc placer la position d'un skieur au bon
endroit (étape 8).

## Sources des données et mentions obligatoires

- Données des pistes et services : © contributeurs [OpenStreetMap](https://www.openstreetmap.org/copyright),
  licence ODbL. **La mention « © OpenStreetMap » doit figurer sur tout plan publié ou imprimé.**
- Plan et photos aériennes : © IGN – Géoplateforme (données ouvertes).
- Relief et arbres : LiDAR HD © IGN (données ouvertes, licence Etalab 2.0) ; relief de
  secours RGE ALTI © IGN. La carte des classes du LiDAR HD (sol, végétation, bâtiments)
  sert à ne pas poser d'arbres sur les toits.
- Relief mondial de secours : tuiles d'altitude « Terrarium » (Mapzen / AWS Open Data).

## Organisation du code

```
src/
  main.ts            point d'entrée : l'application (après connexion), un écran de diffusion ou le registre
  app.ts             l'application et ses onglets (la vue 3D, la Perspective et le Jeu sont chargés au premier besoin)
  pwa/               ouverture sans réseau (sw.js, register.ts)
  bureau/            version Windows : lien avec le programme, fichiers de sauvegarde (CSV, plan)
  stations.ts        stations préréglées (centre, zone à télécharger)
  auth/
    admin.ts         connexion (vérifiée par le script du tableur), déconnexion
    space.ts         qui est connecté, ses droits, son espace sur l'appareil
    users.ts         comptes des autres utilisateurs, script prêt à coller
    usersDialog.ts   fenêtre « Utilisateurs » de l'admin
  osm/               récupération et tri des données OpenStreetMap
    query.ts         requête envoyée au serveur
    categories.ts    couleurs des pistes, types de remontées, services
    convert.ts       range chaque objet dans un calque
    fetch.ts         téléchargement et mémoire locale
  map/               la carte
    basemaps.ts      fonds de carte
    calques.ts       dessin de chaque calque (couleurs, épaisseurs, noms)
    legend.ts        taille et nom de chaque élément de la légende
    icons.ts         pictogrammes des services
    lidar.ts         ombrage du relief et des arbres (LiDAR HD de l'IGN)
    lidarClass.ts    classes du LiDAR HD (sol, végétation, bâtiments)
    shading.ts       réglages de l'ombrage (couleur, force, lumière)
    themes.ts        thèmes graphiques
    ignElevation.ts  altitudes IGN pour le relief 3D
    reliefCache.ts   relief enregistré dans l'appareil (chargement plus rapide)
    trees3d.ts       arbres en 3D
    layers3d.ts      regroupe les objets 3D, chargés à la première vue 3D
    lifts3d.ts       remontées et canons à neige en 3D (pylônes, gares, câbles, sièges)
    clearings.ts     forêt effacée
    threeShared.ts   outils communs aux objets 3D
    ambiance.ts      couleurs hiver / été
    planMap.ts       affichage, masquage, filtrage, vue 3D
    offPlan.ts       pistes retirées du plan (fantômes dans l'éditeur)
  game/              l'onglet Jeu
    physics.ts       la glisse (pente, neige, air, virages coupés ou dérapés, sauts, figures)
    world.ts         le domaine : altitudes, pistes, forêt, remontées, départs
    lifts.ts         les remontées qui tournent (câble, sièges, trajet du skieur)
    progress.ts      pistes découvertes, défis chronométrés, médailles, figures, exploits
    terrainLoad.ts   relief et hauteur des arbres de l'IGN sur la grille du jeu
    collide.ts       les chocs : glisser le long ou tomber
    bump.ts          ce que touchent les machines : canons, pylônes, sapins, murs
    solids.ts        les murs des gares, qu'on ne traverse pas
    scene.ts         le décor 3D (relief, pistes, jalons, canons)
    snow.ts          la matière de la neige (damée, poudreuse, rocher)
    effects.ts       neige soulevée, traces des skis et traces de pas
    trees.ts         les sapins, de près et de loin
    surround.ts      les vraies montagnes autour du domaine
    planDetails.ts   filets, barrières à neige et panneaux du plan
    settings.ts      les réglages du menu pause (caméra, finesse, pentes…)
    news.ts          les nouveautés annoncées aux joueurs (newsCard.ts : leur fenêtre)
    sky.ts           le ciel, le soleil, les reflets
    skierModel.ts    le skieur : corps, squelette, gestes
    clients.ts       les clients sur les pistes : chemins, virages, pauses, chutes
    clientModel.ts   leur dessin, d'après le skieur du joueur
    airPoses.ts      les poses des figures de freestyle, à skis et en snowboard
    liftModels.ts    sièges, cabines, pylônes et gares d'après les vrais modèles
    buildings.ts     les bâtiments (chalets, résidences, Grand Hôtel)
    plan.ts          le plan vu de dessus (petit plan et carte des départs)
    bigMap.ts        la carte en plein écran : zoom, doigts, souris
    startMap.ts      celle où l'on place le départ
    mapEditor.ts     l'éditeur de carte : plats, pistes, canons, ancrages, avalancheur (mapDraw.ts : son dessin)
    mapEdit.ts       ses retouches : limites, enregistrement, et ce qu'elles changent
    rings.ts         calcul des contours : largeur d'une piste, élargir, rétrécir
    course.ts        le tracé d'une piste : trouver son axe, le déplacer, l'allonger, le raccourcir
    bank.ts          le dévers : le mesurer, et pencher la neige d'un bord à l'autre
    tilts.ts         le dévers dans l'éditeur : coups de pinceau, mesures, couleurs (tiltView.ts : la vue 3D)
    outfits.ts       les tenues : coupes, personnages tout prêts (portrait.ts : leur photo dans le menu)
    park.ts          les snowparks : kicks et box (parkModels.ts : leur dessin)
    parkEdit.ts      refaire un snowpark : préformes, place libre, enregistrement
    snowpack.ts      la neige à travailler : tas, creux, volumes, part damée
    groomer.ts       la dameuse : conduite, adhérence, lame, fraise, treuil et ancrages
    winchRope.ts     le câble du treuil : il contourne ce qu'il touche et pend entre deux appuis
    stance.ts        comment la machine se pose sur la neige, et bascule sur un tas
    bladeLoad.ts     la neige dans la lame (bladeSnow.ts : son dessin)
    groomerModel.ts  la dameuse en 3D
    throttle.ts      le curseur de vitesse de la dameuse
    bladePanel.ts    le panneau de réglage de la lame (dessin et curseurs)
    packMesh.ts      le dessin de la neige travaillée
    night.ts         la nuit du damage : projecteurs de la machine, lampadaires
    keys.ts          les commandes au clavier et à la souris, et leurs touches d'origine
    bindings.ts      les touches choisies par le joueur : échanges, refus, enregistrement
    keysCard.ts      la fenêtre où il les choisit (keyCaps.ts : celles écrites sur les boutons ;
                     keyHelp.ts : la liste du menu pause)
    groomMode.ts     le mode damage : commandes, radar, outils du snowpark, caméra
    guns.ts          les canons : place, orientation, tas, et leur enregistrement
    gunModels.ts     les canons en 3D (perche, ventilateur, remorque, regard)
    gunMove.ts       déplacer un canon et son regard à la souris ou au doigt
    plumes.ts        le jet de neige des canons
    snowmaking.ts    l'installation : froid, eau, air, pompes, compresseurs, débits
    faults.ts        les pannes : alarmes, signes, réparations, bilan
    sled.ts          la motoneige : conduite, sauts, remorque (sledModel.ts : son dessin)
    plantRoom.ts     les salles des machines, visitées à pied, et leur porte
    plantPc.ts       l'ordinateur de l'installation
    sitePanel.ts     le panneau de ce qu'on a devant soi
    fieldMode.ts     ce que partagent les métiers de terrain : motoneige, skis ou marche, caméra, écran
    walk.ts          la marche à pied : allure selon la pente, et place de chaque pied
    snowMode.ts      le mode nivoculteur : commandes, caméra, écran
    rescue.ts        les secours : postes, victimes, matériel, évacuation, note
    pida.ts          le PIDA : pentes qui menacent une piste, neige de la nuit, coulée
    blaster.ts       le canon avalancheur : où le mettre, ce qu'il atteint, le vol de la flèche
    blasterDuty.ts   le tir : viser, observer, caméra (blasterModel.ts : son dessin)
    patrolModels.ts  victime, barquette, traîneau, hélicoptère et coulée en 3D
    patrolMode.ts    le mode pisteur : commandes, caméra, écran
    gameView.ts      l'onglet : menu des départs, commandes, caméra, affichage
  editor/            l'éditeur
    store.ts         liste des objets, annuler / rétablir, mise à jour OSM
    schema.ts        ce qu'on peut dessiner (catégories, types, champs)
    editor.ts        outils de dessin et modification des formes
    toolbar.ts       barre d'outils
    shortcuts.ts     raccourcis clavier et leur liste
    inspector.ts     fiche d'un objet
    project.ts       projets (enregistrement automatique, fichiers)
    importGeo.ts     lecture des fichiers KMZ, KML, GPX, GeoJSON
    vertexTools.ts   modifications point par point (supprimer, ajouter, couper…)
    vertexPalette.ts palette d'outils sur un point (tablette)
  flatten/           composition du plan (mise à plat)
    page.ts          la page et les vues posées dessus (papier, orientation, positions)
    warp.ts          déformation par grille de points
    pieceRenderer.ts dessin d'une vue déformée, recadrée, aux bords fondus
    compose.ts       dessin de la page entière (vues, encarts, légende, titre, mentions)
    pdf.ts           fabrication du PDF, morceau par morceau
    flatDialog.ts    fenêtre « Composer le plan », image et impression
  panorama/          panorama peint
    projection.ts    vue à plusieurs perspectives (sol courbé, relief rehaussé)
    terrain.ts       relief IGN et mondial, hauteur des arbres, ombres portées
    engine.ts        peinture (WebGL) : relief, sapins, ciel ; esquisse pendant les gestes, puis image fine
    shaders.ts       les programmes de la carte graphique (neige, rochers, forêts, crêtes, nuages)
    painter.ts       la feuille entière : relief peint, tracés, noms, légende, logos
    planLayer.ts     pistes, remontées, bâtiments, routes, services, noms le long des tracés, titre
    landmarkLayer.ts sommets, secteurs et villages nommés
    labels.ts        aspect d'un nom (famille + retouches), contour, étiquette
    landmarks.ts     sommets et villages autour (OpenStreetMap)
    looks.ts         réglages des textes, des tracés, de la forêt et de l'arrière-plan
    pageItems.ts     papier, bandeau, légende modifiable, logos et textes libres
    legendOf.ts      lignes de légende de ce qui est vraiment peint
    logos.ts         lecture d'un logo, fond uni enlevé
    exportSheet.ts   PDF, PNG et impression à la taille du papier
    panoramaEditor.ts aperçu et gestes (partagés par la fenêtre et l'onglet)
    settingsPanel.ts panneau des réglages (cinq onglets)
    fields.ts        curseurs, cases, listes et couleurs du panneau
    history.ts       annuler et rétablir
    panoramaDialog.ts fenêtre « Panorama peint » du Composer
    perspectiveView.ts onglet « Perspective » : PDF, impression, image
  orienteering/      parcours d'orientation
    course.ts        ordre et numéros des balises, tracé, distances, apparence
    orientSection.ts onglet « Orientation » et numérotation des balises posées
    sheet.ts         fiche du parcours à imprimer
  ops/               ouverture des pistes
    status.ts        statuts, pistes suivies, registre, fichier CSV
    opsModel.ts      état du jour, enregistrement, envoi au tableur
    bubbles.ts       bulles de statut sur la carte (dessin, déplacement)
    bubbleSection.ts sous-onglet « Bulles » de l'éditeur (suivre, placer, renommer)
    statusCard.ts    fiche d'une bulle
    opsPanel.ts      panneau de gauche de l'onglet (Pistes, Écrans, Tableur)
    sheet.ts         liaison avec le tableur Google Sheet
    cloudSync.ts     plan le plus récent entre appareils (tableur)
    mergeOps.ts      état des pistes changé sur deux appareils : on garde les deux
    logBackup.ts     registre gardé en CSV, et repris (csv.ts : lecture et écriture)
    screenUrl.ts     adresse d'un écran de diffusion
    screen.ts        écran de diffusion
    registerPage.ts  page du registre (tableau, filtres, CSV, impression)
  db.ts              mémoire locale du navigateur
  ui/dom.ts          petits outils pour créer la page
  ui/ask.ts          petites questions (un texte, un choix)
  ui/syncChip.ts     « Hors réseau · 3 à envoyer » et la fenêtre des sauvegardes
  ui/home.ts         page d'accueil (une carte par partie)
  ui/scenery.ts      paysage dessiné de l'accueil et de la connexion
  ui/splash.ts       écran affiché pendant le chargement
  ui/lazyTab.ts      onglet chargé la première fois qu'on l'ouvre
  ui/planSearch.ts   recherche d'un objet du plan (calcul)
  ui/searchBox.ts    champ de recherche sur la carte
  ui/panel.ts        panneau de gauche de l'éditeur (Projet, Calques)
  ui/subTabs.ts      sous-onglets du panneau de gauche
  ui/glyphs.ts       pictogrammes (dessins au trait Lucide, pour la page et la carte)
  ui/viewSection.ts  réglages de vue (3D, angle, ambiance, cadrages)
  ui/styleSection.ts thèmes et ombrage du relief
  ui/importDialog.ts fenêtre d'import d'un fichier
tests/               tests automatiques
bureau/                 version Windows (.exe) : fenêtre, fichiers de sauvegarde, essai complet
docs/registre-google-sheet.gs  script à coller dans le tableur Google Sheet
```
