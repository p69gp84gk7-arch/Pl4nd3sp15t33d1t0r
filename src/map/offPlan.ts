/**
 * Objets retirés du plan (« Afficher sur le plan » décoché dans leur fiche) :
 * ils restent dans le projet et la liste d'ouverture, mais ne sont pas dessinés.
 */
import type { PlanCollection, PlanLayerId } from '../osm/convert';

/** Calque fictif des objets retirés du plan (aucun calque du plan ne les dessine). */
export const GHOST = 'offPlan';

/** Les objets retirés du plan passent dans le calque « fantôme » (dessiné seulement dans l'éditeur). */
export function withGhosts(data: PlanCollection): PlanCollection {
  if (!data.features.some((f) => f.properties.offPlan)) return data;
  return {
    ...data,
    features: data.features.map((f) => (f.properties.offPlan ? { ...f, properties: { ...f.properties, layer: GHOST as PlanLayerId } } : f)),
  };
}

/** Les objets réellement dessinés sur le plan (sans ceux retirés du plan). */
export const onPlan = (data: PlanCollection): PlanCollection =>
  data.features.some((f) => f.properties.offPlan) ? { ...data, features: data.features.filter((f) => !f.properties.offPlan) } : data;
