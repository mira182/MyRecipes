import { recipeNutrition, type Nutrition } from './nutrition.ts'
import { normalize } from './text.ts'
import type { Recipe } from './types.ts'

/** Most carbohydrates, in grams per portion, for a recipe to be tagged keto. */
export const KETO_MAX_CARBS = 6
/** Most minutes for a recipe to be tagged quick. */
export const QUICK_MAX_MINUTES = 30
/** Least share of the calories coming from protein for "high protein", as for the EU nutrition claim. */
export const HIGH_PROTEIN_SHARE = 0.2
/** Most calories per portion for "low calorie". */
export const LOW_CALORIE_MAX_KCAL = 400

type Tagged = Pick<Recipe, 'ingredients' | 'servings' | 'minutes'>
/** Per portion. Null unless every counted ingredient's calories are known and there are some. */
type Portion = Omit<Nutrition, 'missing'> | null

/**
 * Tags the app works out by itself, so nobody has to add them by hand. They aren't saved: they follow
 * the recipe as its ingredients and foods change. Each one needs an `autoTags.<id>` text in the locales.
 */
export const AUTO_TAGS = {
  keto: (_r: Tagged, n: Portion) => n !== null && n.carbs !== null && n.carbs <= KETO_MAX_CARBS,
  quick: (r: Tagged) => r.minutes !== null && r.minutes <= QUICK_MAX_MINUTES,
  // Protein has 4 kcal per gram.
  highProtein: (_r: Tagged, n: Portion) => n !== null && n.protein !== null && (n.protein * 4) / n.kcal >= HIGH_PROTEIN_SHARE,
  lowCalorie: (_r: Tagged, n: Portion) => n !== null && n.kcal <= LOW_CALORIE_MAX_KCAL,
} as const satisfies Record<string, (r: Tagged, n: Portion) => boolean>
export type AutoTag = keyof typeof AUTO_TAGS

function perPortion(recipe: Tagged): Portion {
  const n = recipeNutrition(recipe.ingredients)
  if (n.missing.length || n.kcal <= 0) return null
  const each = (value: number | null) => (value === null ? null : value / recipe.servings)
  return { kcal: n.kcal / recipe.servings, protein: each(n.protein), carbs: each(n.carbs), fat: each(n.fat) }
}

export function autoTags(recipe: Tagged): AutoTag[] {
  const n = perPortion(recipe)
  return (Object.keys(AUTO_TAGS) as AutoTag[]).filter((id) => AUTO_TAGS[id](recipe, n))
}

/** The recipe with its automatic tags, named by `label`, before its own. A tag it already has isn't repeated. */
export function withAutoTags<R extends Recipe>(recipe: R, label: (tag: AutoTag) => string = (tag) => tag): R {
  const own = new Set(recipe.tags.map(normalize))
  const added = autoTags(recipe).map(label).filter((tag) => !own.has(normalize(tag)))
  return added.length ? { ...recipe, tags: [...added, ...recipe.tags] } : recipe
}
