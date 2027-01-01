/**
 * La page d'accueil : un mot de bienvenue, puis une grande carte par partie de l'application,
 * avec ce qui s'y passe en ce moment (pistes ouvertes, dernière sortie…). On y revient par le
 * logo ou l'onglet « Accueil ».
 */
import { button, el } from './dom';
import { icon, type IconName } from './glyphs';
import { scenerySvg } from './scenery';

export interface HomeInfo {
  text: string;
  /** Part ouverte (0 à 100) : dessine une petite jauge. */
  percent?: number;
  /** À voir tout de suite (une sortie en cours d'enregistrement). */
  live?: boolean;
  /** Du nouveau à voir. */
  fresh?: boolean;
}

export interface HomeCard {
  id: string;
  icon: IconName;
  title: string;
  text: string;
  /** Bouton en plus de la carte (« Démarrer une sortie »…). */
  action?: { label: string; icon: IconName; run(): void };
  /** Où en est cette partie, relu à chaque affichage de l'accueil. */
  info?(): HomeInfo | undefined | Promise<HomeInfo | undefined>;
}

export interface HomeDeps {
  /** Prénom ou nom de la personne connectée. */
  name(): string;
  place: string;
  cards: HomeCard[];
  open(id: string): void;
}

const START_KEY = 'plan-des-pistes:ouverture';
/** À l'ouverture de l'application : l'accueil, ou directement le dernier onglet utilisé. */
export const startsAtHome = (): boolean => localStorage.getItem(START_KEY) !== 'dernier';

/** « Bonjour » jusqu'à 18 h, puis « Bonsoir » (jusqu'à 5 h du matin), avec le nom s'il est connu. */
export function greeting(name: string, now = new Date()): string {
  const h = now.getHours();
  const who = name.trim();
  return `${h >= 18 || h < 5 ? 'Bonsoir' : 'Bonjour'}${who ? ` ${who}` : ''}`;
}

/** « Ouvertes : 12 pistes sur 40 · 3 remontées sur 8 ». */
export function openingText(pistes: { open: number; all: number }, lifts: { open: number; all: number }): string {
  const part = (n: { open: number; all: number }, one: string) => (n.all ? [`${n.open} ${one}${n.open > 1 ? 's' : ''} sur ${n.all}`] : []);
  const list = [...part(pistes, 'piste'), ...part(lifts, 'remontée')];
  return list.length ? `Ouvertes : ${list.join(' · ')}` : '';
}

export class HomeView {
  private hello = el('h1');
  private date = el('p');
  private infos = new Map<string, HTMLElement>();
  private active = false;

  constructor(
    private root: HTMLElement,
    private deps: HomeDeps,
  ) {
    const scene = el('div', { class: 'home-scene' });
    scene.innerHTML = scenerySvg();
    const start = el('select', { 'aria-label': 'À l’ouverture de l’application' });
    start.append(el('option', { value: 'accueil' }, 'cette page d’accueil'), el('option', { value: 'dernier' }, 'le dernier onglet utilisé'));
    start.value = startsAtHome() ? 'accueil' : 'dernier';
    start.addEventListener('change', () => localStorage.setItem(START_KEY, start.value));
    root.append(
      el('div', { class: 'home-hero' }, scene, el('div', { class: 'home-hello' }, this.hello, this.date)),
      el('div', { class: 'home-cards' }, ...deps.cards.map((c) => this.card(c))),
      el('label', { class: 'home-start' }, 'À l’ouverture, afficher ', start),
    );
  }

  private card(c: HomeCard): HTMLElement {
    const info = el('p', { class: 'home-info' });
    info.hidden = true;
    this.infos.set(c.id, info);
    const open = el('button', { type: 'button', class: 'home-open' });
    open.append(el('span', { class: 'home-icon' }, icon(c.icon, 26)), el('span', { class: 'home-title' }, c.title), el('span', { class: 'home-go' }, icon('chevron-right', 20)));
    open.addEventListener('click', () => this.deps.open(c.id));
    const box = el('article', { class: `home-card home-${c.id}` }, open, el('p', { class: 'home-text' }, c.text), info);
    if (c.action) box.append(button(c.action.label, c.action.label, c.action.run, 'home-action', c.action.icon));
    return box;
  }

  setActive(on: boolean): void {
    this.active = on;
    this.root.hidden = !on;
    if (on) this.refresh();
  }

  /** Relit où en est chaque partie (à l'affichage, et quand les données changent). */
  refresh(): void {
    if (!this.active) return;
    this.hello.textContent = greeting(this.deps.name());
    const day = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    this.date.textContent = `${day[0].toUpperCase()}${day.slice(1)} · ${this.deps.place}`;
    for (const c of this.deps.cards) if (c.info) void this.fill(c);
  }

  private async fill(c: HomeCard): Promise<void> {
    const box = this.infos.get(c.id)!;
    const info = await c.info?.();
    box.hidden = !info?.text;
    if (!info) return;
    box.classList.toggle('live', !!info.live);
    box.classList.toggle('fresh', !!info.fresh);
    box.replaceChildren(info.text);
    if (info.percent !== undefined) {
      const bar = el('span', { class: 'home-bar' }, el('span'));
      (bar.firstChild as HTMLElement).style.width = `${info.percent}%`;
      box.append(bar);
    }
  }
}
