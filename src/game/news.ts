/**
 * Les nouveautés du jeu, annoncées aux joueurs. Chaque ajout prend le numéro suivant, en tête de la
 * liste ; l'appareil retient le dernier numéro lu, et seul ce qui suit est annoncé.
 *
 * Ce fichier est aussi lu par la page d'accueil, avant le jeu : rien de lourd ici.
 */

import { canAll } from '../auth/space';

/** À quel jeu cela se rapporte ; `tous` : à tous. */
export type NewsMode = 'ski' | 'damage' | 'nivoculteur' | 'pisteur' | 'tous';

export interface News {
  n: number;
  /** Jour de la mise en ligne (AAAA-MM-JJ). */
  day: string;
  mode: NewsMode;
  title: string;
  /** Une phrase ou deux, pour quelqu'un qui n'a pas suivi. Sans nom de touche : chacun peut les changer. */
  text: string;
  /** Seulement pour qui a accès à toute l'application. */
  full?: boolean;
}

/** De la plus récente à la plus ancienne. */
export const NEWS: News[] = [
  { n: 41, day: '2027-01-02', mode: 'tous', title: 'Le canon avalancheur sur la carte', text: 'L’éditeur de carte montre les pentes à surveiller, et celles que le canon atteint de là où vous le posez.', full: true },
  { n: 40, day: '2027-01-02', mode: 'tous', title: 'Le dévers, toute la piste ou au pinceau', text: 'Dans l’éditeur de carte : un réglage pour la piste entière, un pinceau, et une vue en 3D pour voir la pente.', full: true },
  { n: 39, day: '2027-01-02', mode: 'damage', title: 'La nuit, les remontées dorment', text: 'Pendant le damage de nuit, les remontées sont à l’arrêt.' },
  { n: 38, day: '2027-01-02', mode: 'damage', title: 'Une vitesse plus précise', text: 'Le curseur se règle au dixième de km/h, avec un bouton pour aller un peu plus vite et un pour ralentir.' },
  { n: 37, day: '2027-01-02', mode: 'nivoculteur', title: 'Motoneige : la vue plus basse', text: 'La caméra passe au ras de la neige, derrière le pilote.' },
  { n: 36, day: '2027-01-02', mode: 'nivoculteur', title: 'Le canon suit la souris', text: 'Déplacez un canon avec son regard, à la souris ou au doigt : un rond montre où tombera la neige.' },
  { n: 35, day: '2027-01-02', mode: 'pisteur', title: 'L’uniforme des pisteurs', text: 'Le pisteur porte sa tenue de service. En mode ski, vous retrouvez la vôtre.' },
  { n: 34, day: '2027-01-02', mode: 'pisteur', title: 'Le PIDA à skis', text: 'Chaussez les skis pour aller d’un point à l’autre ; la charge, elle, se pose toujours à pied.' },
  { n: 33, day: '2027-01-02', mode: 'pisteur', title: 'Le canon avalancheur', text: 'Pour le PIDA, choisissez la charge ou le canon avalancheur : jumelles, zone à la radio, pointage, et la flèche part vers la plaque.' },
  { n: 32, day: '2027-01-02', mode: 'pisteur', title: 'Le PIDA se fait à pied', text: 'Le pisteur marche le long de la crête, les skis sur le dos. Une fois les pistes sûres, il rechausse et descend.' },
  { n: 31, day: '2027-01-02', mode: 'pisteur', title: 'Un sac à dos pour le pisteur', text: 'Il l’a toujours avec lui, à pied, à skis comme en motoneige.' },
  { n: 30, day: '2027-01-02', mode: 'ski', title: 'Freiner comme un vrai skieur', text: 'Chasse-neige à petite vitesse ; lancé, il met ses skis en travers et dérape. Il garde toujours la même ligne.' },
  { n: 29, day: '2027-01-01', mode: 'pisteur', title: 'PIDA sur la crête', text: 'Le matin, trouvez les plaques qui menacent les pistes, mettez-vous à l’abri et déclenchez-les avant l’ouverture.' },
  { n: 28, day: '2027-01-01', mode: 'pisteur', title: 'À vous de choisir l’évacuation', text: 'Barquette, traîneau, hélicoptère ou à skis accompagné. La barquette monte aussi sur les télésièges.' },
  { n: 27, day: '2027-01-01', mode: 'pisteur', title: 'Nouveau métier : pisteur secouriste', text: 'La radio appelle : rejoignez la victime, balisez, faites le bilan, mettez le bon matériel, et descendez en douceur.' },
  { n: 26, day: '2027-01-01', mode: 'tous', full: true, title: 'Tournez les canons sur la carte', text: 'Une flèche montre où tombe leur neige : verte sur la piste, orange à côté. Un bouton les tourne tous vers leur piste.' },
  { n: 25, day: '2027-01-01', mode: 'tous', full: true, title: 'Redessinez les pistes', text: 'Changez leur tracé, allongez-les ou raccourcissez-les, et réglez leur dévers : onglet « Carte », outil « Pistes ».' },
  { n: 24, day: '2027-01-01', mode: 'nivoculteur', title: 'Le froid et le vent décident', text: 'Le vent pousse la neige à côté ? Tournez le canon. Il fait moins froid ? Réduisez son ouverture, sinon il fait de la glace.' },
  { n: 23, day: '2027-01-01', mode: 'nivoculteur', title: 'Les pistes du jour', text: 'Chaque journée demande de la neige sur quelques pistes. Seule compte celle qui tombe vraiment dessus.' },
  { n: 22, day: '2027-01-01', mode: 'ski', title: 'Changez de tenue', text: 'Course, freestyle, années 80, doudoune, pisteur… Huit personnages, ou le vôtre, pièce par pièce : onglet « Équipement ».' },
  { n: 21, day: '2027-01-01', mode: 'ski', title: 'Freiner droit', text: 'Le skieur ne part plus en travers : il ralentit sur sa trajectoire.' },
  { n: 20, day: '2027-01-01', mode: 'damage', title: 'Un vrai câble de treuil', text: 'Il pend, se tend sous l’effort, et contourne les arbres, les pylônes et les canons au lieu de passer au travers.' },
  { n: 19, day: '2027-01-01', mode: 'tous', full: true, title: 'Refaites la carte du jeu', text: 'Plats, largeur des pistes, canons, ancrages : onglet « Carte ». Les autres joueurs ont votre carte, sans pouvoir y toucher.' },
  { n: 18, day: '2027-01-01', mode: 'tous', title: 'Vos touches, votre souris', text: 'Chaque commande peut aller sur la touche, le bouton de souris ou la molette de votre choix : menu pause, « Touches et souris ».' },
  { n: 17, day: '2027-01-01', mode: 'damage', title: 'Fraise libre ou fixe', text: 'Libre, elle pivote et suit la machine dans les virages. Fixe, elle reste dans l’axe. À choisir dans les réglages de la lame.' },
  { n: 16, day: '2027-01-01', mode: 'damage', title: 'La machine passe sur les tas', text: 'Elle grimpe sur le tas, bascule au sommet et redescend de l’autre côté.' },
  { n: 15, day: '2027-01-01', mode: 'damage', title: 'La neige bouge dans la lame', text: 'Elle roule devant, glisse du côté où la lame est tournée, et se dépose peu à peu quand on la lève.' },
  { n: 14, day: '2027-01-01', mode: 'ski', title: 'Des clients sur les pistes', text: 'Touchez-les pour gagner des points. Une chute, et les points repartent à zéro. Leur nombre se règle dans le menu pause.' },
  { n: 13, day: '2027-01-01', mode: 'damage', title: 'Conduite simple', text: 'Vous ne gérez que la direction et la vitesse : la lame et la fraise se règlent seules. À choisir avant de partir.' },
  { n: 12, day: '2027-01-01', mode: 'damage', title: 'Un curseur pour la vitesse', text: 'Il reste où vous le mettez, et la machine garde cette vitesse. Stop la ramène à l’arrêt.' },
  { n: 11, day: '2027-01-01', mode: 'damage', title: 'Le damage se fait de nuit', text: 'La machine allume ses projecteurs. Pour revenir au jour : menu pause, puis « Lumière ».' },
  { n: 10, day: '2027-01-01', mode: 'damage', title: 'Les vrais ancrages de treuil', text: 'Ceux du plan de la station, avec leur numéro. Arrêtez-vous à côté pour accrocher le câble.' },
  { n: 9, day: '2027-01-01', mode: 'nivoculteur', title: 'Des canons à relever', text: 'Un canon touché par une machine tombe et casse. Au nivoculteur d’aller le remettre en service.' },
  { n: 8, day: '2027-01-01', mode: 'tous', title: 'Attention aux pylônes', text: 'Les pylônes et les gares des remontées arrêtent maintenant les skieurs et les machines.' },
  { n: 7, day: '2026-12-31', mode: 'nivoculteur', title: 'À skis, en snowboard ou en motoneige', text: 'Choisissez comment vous allez d’un canon à l’autre.' },
  { n: 6, day: '2026-12-31', mode: 'nivoculteur', title: 'Le mode Nivoculteur', text: 'Salles des machines, pompes, compresseurs et canons : faites la neige, et réparez les pannes.' },
  { n: 5, day: '2026-12-31', mode: 'damage', title: 'Le mode Damage', text: 'Une dameuse à treuil pour étaler les tas des canons, combler les creux et refaire les snowparks.' },
  { n: 4, day: '2026-12-31', mode: 'ski', title: 'Partez d’où vous voulez', text: 'Placez le départ sur la carte, même hors piste.' },
  { n: 3, day: '2026-12-29', mode: 'ski', title: 'Rembobiner', text: 'Un saut raté ? Tenez le bouton pour revenir en arrière et recommencer.' },
  { n: 2, day: '2026-12-29', mode: 'ski', title: 'Deux snowparks', text: 'Des kicks et des box au Céciré et aux Téchous.' },
  { n: 1, day: '2026-12-29', mode: 'ski', title: 'Les figures au doigt', text: 'Sur téléphone et tablette, des boutons lancent les figures pendant les sauts.' },
];

/** Ce qui était déjà là quand l'annonce a commencé : un joueur d'avant n'a pas à le relire. */
const BEFORE = 7;
const GAME = 'plan-des-pistes:jeu-';
const KEY = `${GAME}nouveautes`;

/** Ce que l'appareil garde (le stockage du navigateur ; un faux dans les tests). */
export type Kept = Pick<Storage, 'getItem' | 'setItem' | 'key' | 'length'>;

/** Le dernier numéro lu ; rien si l'appareil n'a jamais ouvert le jeu. */
function lastRead(store: Kept): number | undefined {
  const v = Number(store.getItem(KEY) ?? NaN);
  if (Number.isInteger(v) && v >= 0) return v;
  for (let i = 0; i < store.length; i++) if (store.key(i)?.startsWith(GAME) && store.key(i) !== KEY) return BEFORE;
  return undefined;
}

/** Celles qui concernent cette personne. */
export const newsFor = (full = canAll()): News[] => NEWS.filter((x) => full || !x.full);

/** Les nouveautés que ce joueur n'a pas encore lues (aucune pour qui découvre le jeu). */
export function unread(store: Kept = localStorage, all = newsFor()): News[] {
  const last = lastRead(store);
  return last === undefined ? [] : all.filter((x) => x.n > last);
}

/** Tout est lu. */
export const markRead = (store: Kept = localStorage, all = NEWS): void => store.setItem(KEY, String(all[0]?.n ?? 0));

/** « 3 nouveautés ». */
export const newsCount = (n: number): string => `${n} nouveauté${n > 1 ? 's' : ''}`;

const ORDER: NewsMode[] = ['ski', 'damage', 'nivoculteur', 'pisteur', 'tous'];

/** Rangées par jeu, celui qui a la plus récente en premier ; ce qui vaut pour tous, à la fin. */
export function byMode(list: News[]): { mode: NewsMode; items: News[] }[] {
  const groups = ORDER.map((mode) => ({ mode, items: list.filter((x) => x.mode === mode) })).filter((g) => g.items.length);
  return groups.sort((a, b) => Number(a.mode === 'tous') - Number(b.mode === 'tous') || b.items[0].n - a.items[0].n);
}
