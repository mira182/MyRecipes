import type { Recipe, RecipeText } from './types.ts'

/** The texts of a recipe that a translation replaces. */
export function recipeText(recipe: Pick<Recipe, 'title' | 'steps'> & { ingredients: RecipeText['ingredients'] }): RecipeText {
  return {
    title: recipe.title,
    ingredients: recipe.ingredients.map(({ name, note, section }) => ({ name, note, section })),
    steps: recipe.steps,
  }
}

/**
 * The recipe as shown in `language`: its translation's title, ingredient names, notes and parts,
 * and steps. Amounts, units, foods and everything else stay the recipe's own. Without a
 * translation into `language`, the recipe is returned as it is.
 */
export function translateRecipe(recipe: Recipe, language: string): Recipe {
  const t = recipe.translations.find((x) => x.language === language)
  if (!t || t.ingredients.length !== recipe.ingredients.length) return recipe
  return {
    ...recipe,
    title: t.title,
    steps: t.steps,
    ingredients: recipe.ingredients.map((i, n) => ({ ...i, ...t.ingredients[n]! })),
  }
}
