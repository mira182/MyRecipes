import type { FoodInput, Ingredient } from './types.ts'

export interface Nutrition {
  kcal: number
  /** Null when at least one counted food has no value, so a partial sum isn't shown as the total. */
  protein: number | null
  carbs: number | null
  fat: number | null
  /** Ingredients whose calories couldn't be worked out. */
  missing: string[]
}

type Measured = Pick<Ingredient, 'amount' | 'unit'>

/** The ingredient amount in the food's own basis (g or ml), or null if it can't be converted. */
export function amountInBasis({ amount, unit }: Measured, food: FoodInput): number | null {
  if (amount === null || unit === null) return null
  if (unit === food.basis) return amount
  let grams: number
  if (unit === 'pc') {
    if (!food.pieceGrams) return null
    grams = amount * food.pieceGrams
  } else if (!food.density) {
    return null
  } else {
    grams = unit === 'ml' ? amount * food.density : amount
  }
  if (food.basis === 'g') return grams
  return food.density ? grams / food.density : null
}

/** Nutrition for the whole recipe. Divide by its servings to get one portion. */
export function recipeNutrition(
  ingredients: (Measured & Pick<Ingredient, 'name' | 'food' | 'ignoreCalories'>)[],
): Nutrition {
  const total: Nutrition = { kcal: 0, protein: 0, carbs: 0, fat: 0, missing: [] }
  for (const ing of ingredients) {
    if (ing.ignoreCalories) continue
    const quantity = ing.food ? amountInBasis(ing, ing.food) : null
    if (!ing.food || quantity === null) {
      total.missing.push(ing.name)
      continue
    }
    const factor = quantity / 100
    total.kcal += ing.food.kcal * factor
    for (const key of ['protein', 'carbs', 'fat'] as const) {
      const value = ing.food[key]
      const sum = total[key]
      total[key] = value === null || sum === null ? null : sum + value * factor
    }
  }
  return total
}
