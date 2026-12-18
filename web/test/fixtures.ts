import type { Ingredient, Recipe } from '@myrecipes/shared'

/** A recipe with every field filled in, changed by `over`. Tests only spell out what they check. */
export function recipe(over: Partial<Recipe> = {}): Recipe {
  return {
    id: over.title ?? 'r1', title: 'Pancakes', category: 'dessert', meals: [], tags: [], servings: 2, minutes: null,
    sourceUrl: null, steps: [], language: 'en', translations: [], ownerId: 'me', ownerName: 'Me', shared: false,
    image: null, updatedAt: '2026-12-01T10:00:00Z', favourite: false, bookmarked: false, lastCooked: null,
    rating: null, ratingCount: 0, myRating: null, sauceLinks: [], ingredients: [],
    ...over,
  }
}

export function ingredient(over: Partial<Ingredient> = {}): Ingredient {
  return {
    name: 'flour', amount: null, unit: null, note: '', foodId: null, ignoreCalories: false, section: '', food: null,
    ...over,
  }
}
