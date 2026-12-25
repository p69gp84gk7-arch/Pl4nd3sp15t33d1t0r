/**
 * Le décor de l'accueil et de la connexion : des montagnes enneigées en aplats, quelques
 * sapins, une piste et une cabine qui glisse lentement sur son câble (à l'arrêt si l'appareil
 * demande de réduire les animations).
 */

/** Un sapin en trois étages, de `h` pixels de haut, dont le pied est en (x, y). */
function fir(x: number, y: number, h: number): string {
  const tier = (top: number, bottom: number, half: number) => `M${x} ${y - h * top}l${half * h} ${h * (top - bottom)}h${-2 * half * h}z`;
  return tier(1, 0.62, 0.15) + tier(0.78, 0.35, 0.21) + tier(0.55, 0.06, 0.27) + `M${x - h * 0.03} ${y - h * 0.07}h${h * 0.06}v${h * 0.07}h${-h * 0.06}z`;
}

/** Places des sapins (x, pied, hauteur) : deux bosquets qui laissent la piste libre. */
const FIRS: [number, number, number][] = [
  [40, 392, 92],
  [98, 384, 70],
  [150, 396, 104],
  [214, 390, 64],
  [262, 398, 84],
  [330, 398, 52],
  [880, 398, 58],
  [946, 392, 88],
  [1004, 398, 68],
  [1062, 386, 108],
  [1124, 394, 78],
  [1172, 388, 96],
];

export function scenerySvg(): string {
  return `<svg class="scenery" viewBox="0 0 1200 400" preserveAspectRatio="xMidYMax slice" aria-hidden="true" focusable="false">
  <path fill="#5f93d3" opacity=".55" d="M0 236 110 150l74 58 98-112 92 96 66-52 118 104 92-138 104 124 84-74 96 82 88-104 90 88 88-70v248H0z"/>
  <path fill="#fff" opacity=".5" d="M282 96l-52 60 26-8 20 16 18-22 26 18 22-6zM650 106l-48 72 24-12 20 18 22-24 26 14 12-6zM1022 134l-44 52 22-8 18 12 20-16 20 10z"/>
  <path fill="#3b76c1" d="M0 304 128 214l96 66 122-136 118 118 86-58 132 96 116-124 128 118 90-64 90 70 94-58v158H0z"/>
  <path fill="#eef5fd" d="M346 144l-72 80 34-10 26 24 24-30 34 26 40-6zM798 176l-64 68 32-8 22 18 26-24 28 18 26-6zM1106 230l-34 24 22 0 14 12 20-14 20 6z"/>
  <path fill="#dbe8f7" d="M0 352c120-46 250-60 380-28 130 32 240 26 350-10 150-48 320-34 470 18v68H0z"/>
  <path fill="#fff" d="M0 380c180-34 330-30 470-10 190 26 420 8 730-14v44H0z"/>
  <path fill="none" stroke="#e05252" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 13" d="M806 262c-34 26-96 34-120 58s-14 44-52 72"/>
  <path fill="none" stroke="#e05252" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 13" d="M838 268c-22 28-84 38-104 62s-8 40-28 62"/>
  <path fill="none" stroke="#16375d" stroke-width="2.5" d="M-10 300 560 196 1210 92"/>
  <g class="scenery-cabin"><path d="M0 0v16" stroke="#16375d" stroke-width="3"/><rect x="-15" y="15" width="30" height="27" rx="7" fill="#d9363e"/><rect x="-11" y="19" width="22" height="11" rx="3" fill="#d4ecff"/></g>
  <path fill="#1c4a3c" d="${FIRS.map(([x, y, h]) => fir(x, y, h)).join('')}"/>
</svg>`;
}
