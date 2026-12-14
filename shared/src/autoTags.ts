import { recipeNutrition } from './nutrition.ts'
import { normalize } from './text.ts'
import type { Recipe } from './types.ts'

/** Most carbohydrates, in grams per portion, for a recipe to be tagged keto. */
export const KETO_MAX_CARBS = 6

/**
 * Tags the app works out by itself, so nobody has to add them by hand. They aren't saved: they follow
 * the recipe as its ingredients and foods change. Each one needs an `autoTags.<id>` text in the locales.
 */
export const AUTO_TAGS = {
  /** Carbs are known for every counted ingredient and come to at most KETO_MAX_CARBS per portion. */
  keto: (r: Pick<Recipe, 'ingredients' | 'servings'>) => {
    const n = recipeNutrition(r.ingredients)
    return !n.missing.length && n.carbs !== null && n.carbs / r.servings <= KETO_MAX_CARBS
  },
} as const
export type AutoTag = keyof typeof AUTO_TAGS

export function autoTags(recipe: Pick<Recipe, 'ingredients' | 'servings'>): AutoTag[] {
  return (Object.keys(AUTO_TAGS) as AutoTag[]).filter((id) => AUTO_TAGS[id](recipe))
}

/** The recipe with its automatic tags, named by `label`, before its own. A tag it already has isn't repeated. */
export function withAutoTags<R extends Recipe>(recipe: R, label: (tag: AutoTag) => string = (tag) => tag): R {
  const own = new Set(recipe.tags.map(normalize))
  const added = autoTags(recipe).map(label).filter((tag) => !own.has(normalize(tag)))
  return added.length ? { ...recipe, tags: [...added, ...recipe.tags] } : recipe
}
