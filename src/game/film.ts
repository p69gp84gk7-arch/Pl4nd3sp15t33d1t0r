/** Le film des dernières secondes de glisse, pour le bouton « Rembobiner ». */

/** Ce qu'on peut rembobiner au plus (s). */
export const FILM = 20;
/** Un simple appui fait déjà revenir d'environ deux secondes : le film défile au moins ce temps (s). */
export const TAP = 0.8;
/** Vitesse du retour en arrière : au début, puis après deux secondes d'appui (× le temps réel). */
const PACE = [1.8, 3.4];
/** Au relâché, le temps repart au ralenti pendant ce temps (s). */
const WAKE = 0.9;

export class Film<T> {
  private shots: { t: number; data: T }[] = [];
  private t = 0;
  /** Temps passé à rembobiner (s) ; −1 : on ne rembobine pas. */
  private run = -1;
  private from = 0;
  private wake = 0;

  clear(): void {
    this.shots = [];
    this.t = 0;
    this.run = -1;
    this.wake = 0;
  }

  /** Garde l'image de cet instant, `dt` secondes après la précédente. */
  record(dt: number, data: T): void {
    if (!(dt > 0) && this.shots.length) return;
    this.t += dt;
    this.shots.push({ t: this.t, data });
    // Le début du film s'efface, par paquets.
    if (this.shots.length > 60 && this.shots[30].t < this.t - FILM) this.shots.splice(0, 30);
  }

  /** Secondes disponibles en arrière. */
  get length(): number {
    return this.shots.length ? this.t - this.shots[0].t : 0;
  }

  get rewinding(): boolean {
    return this.run >= 0;
  }

  /** Secondes déjà remontées. */
  get gone(): number {
    return this.rewinding ? this.from - this.t : 0;
  }

  /**
   * Une image : le bouton est-il tenu ? Renvoie l'instant à montrer pendant le retour en arrière,
   * ou rien quand la glisse continue.
   */
  back(held: boolean, dt: number): T | undefined {
    if (!this.rewinding) {
      if (!held || this.length < 0.3) return undefined;
      this.run = 0;
      this.from = this.t;
    } else if (!held && this.run >= TAP) {
      this.run = -1;
      this.wake = WAKE;
      return undefined;
    }
    this.run += dt;
    this.t -= dt * (PACE[0] + (PACE[1] - PACE[0]) * Math.min(1, this.run / 2));
    while (this.shots.length > 1 && this.shots[this.shots.length - 1].t > this.t) this.shots.pop();
    const last = this.shots[this.shots.length - 1];
    // Au bout du film, on attend là que le bouton soit relâché.
    this.t = Math.max(this.t, last.t);
    return last.data;
  }

  /** Durée de l'image pour la glisse : au ralenti juste après un retour en arrière. */
  ease(dt: number): number {
    if (this.wake <= 0) return dt;
    const k = 1 - this.wake / WAKE;
    this.wake -= dt;
    return dt * (0.2 + 0.8 * k * k);
  }
}
