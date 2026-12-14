import type { Recipe, ShoppingInput } from './types.ts'
import { FOOD_CATEGORIES, type FoodCategory } from './foodCategories.ts'
import { isWater } from './density.ts'
import { scaleAmount } from './units.ts'

/** What to buy to cook this many portions. Tap water is left out. */
export function toShoppingItems(recipe: Recipe, servings: number): ShoppingInput[] {
  return recipe.ingredients.filter((i) => !isWater(i.name)).map(({ name, amount, unit }) => ({
    name, unit, amount: amount === null ? null : scaleAmount(amount, recipe.servings, servings),
  }))
}

/**
 * The list split by food category, in the Foods page's order, so a shop can be walked through once.
 * Categories with nothing to buy are left out; items keep their order within each one.
 */
export function groupShopping<T extends { name: string }>(items: T[], categoryOf: (name: string) => FoodCategory): { category: FoodCategory, items: T[] }[] {
  const groups = new Map<FoodCategory, T[]>()
  for (const item of items) {
    const category = categoryOf(item.name)
    groups.set(category, [...(groups.get(category) ?? []), item])
  }
  return FOOD_CATEGORIES.filter((c) => groups.has(c)).map((category) => ({ category, items: groups.get(category)! }))
}
