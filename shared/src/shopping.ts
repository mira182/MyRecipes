import type { Recipe, ShoppingInput } from './types.ts'
import { isWater } from './density.ts'
import { scaleAmount } from './units.ts'

/** What to buy to cook this many portions. Tap water is left out. */
export function toShoppingItems(recipe: Recipe, servings: number): ShoppingInput[] {
  return recipe.ingredients.filter((i) => !isWater(i.name)).map(({ name, amount, unit }) => ({
    name, unit, amount: amount === null ? null : scaleAmount(amount, recipe.servings, servings),
  }))
}
