import type { FoodCategory } from './foodCategories.ts'

export const UNITS = ['g', 'ml', 'pc'] as const
/** Only metric base units (and pieces) are ever stored. kg and l are display formats. */
export type Unit = (typeof UNITS)[number]

export const CATEGORIES = [
  'chicken', 'beef', 'pork', 'fish', 'otherMeat', 'vegetarian', 'vegan', 'soup',
  'salad', 'pasta', 'sideDish', 'sauce', 'baking', 'dessert', 'drink', 'other',
] as const
export type Category = (typeof CATEGORIES)[number]

export const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'] as const
export type Meal = (typeof MEALS)[number]

export const FOOD_SOURCES = ['manual', 'usda', 'off'] as const
export type FoodSource = (typeof FOOD_SOURCES)[number]

export interface FoodInput {
  name: string
  /** Whether the nutrition values are per 100 g or per 100 ml. */
  basis: 'g' | 'ml'
  kcal: number
  protein: number | null
  carbs: number | null
  fat: number | null
  /** Grams per millilitre. Needed to convert between volume and weight. */
  density: number | null
  /** Weight of one piece in grams. Needed for ingredients counted in pieces. */
  pieceGrams: number | null
  source: FoodSource
  sourceId: string | null
  /** Null until chosen. The app then uses guessFoodCategory(name). */
  category: FoodCategory | null
}
export interface Food extends FoodInput { id: string }

export interface IngredientInput {
  name: string
  amount: number | null
  unit: Unit | null
  note: string
  foodId: string | null
  /** Water, salt, spices: deliberately left out of the calorie count. */
  ignoreCalories: boolean
  /** The part of the recipe it belongs to, such as "Sauce". Empty when the recipe has no parts. */
  section: string
}
export interface Ingredient extends IngredientInput { food: Food | null }

export interface RecipeBase {
  title: string
  category: Category
  meals: Meal[]
  tags: string[]
  servings: number
  minutes: number | null
  sourceUrl: string | null
  steps: string[]
}
export interface RecipeInput extends RecipeBase {
  shared: boolean
  ingredients: IngredientInput[]
}
/** The texts of a recipe that are translated. Ingredients are in the recipe's order, one for each. */
export interface RecipeText {
  title: string
  ingredients: { name: string; note: string; section: string }[]
  steps: string[]
  /** One for each of the recipe's tags, in the same order. */
  tags: string[]
}
export interface RecipeTranslation extends RecipeText { language: LanguageCode }

export interface Recipe extends RecipeBase {
  id: string
  /** The language the recipe is written in. Null until it's first translated. */
  language: LanguageCode | null
  /** Translations into other languages, made with /translate-recipes. Only those still matching the recipe's text. */
  translations: RecipeTranslation[]
  ownerId: string
  ownerName: string
  shared: boolean
  /** The current image version, or null if there's no image. */
  image: string | null
  updatedAt: string
  /** Whether the signed-in person marked it as a favourite. Each person has their own. */
  favourite: boolean
  /** Whether the signed-in person bookmarked it to try later. Each person has their own. */
  bookmarked: boolean
  /** When the signed-in person last marked it as cooked, or null if never. */
  lastCooked: string | null
  /** The average of the ratings by people who can see it, 1 to 5, or null if nobody rated it. */
  rating: number | null
  ratingCount: number
  /** The signed-in person's own rating, 1 to 5 in half points, or null. */
  myRating: number | null
  /** Sauce links set by hand for parts of the ingredients, by the part's heading. A null sauce means none. */
  sauceLinks: SauceLink[]
  ingredients: Ingredient[]
}
export interface SauceLink { section: string; sauceId: string | null }

export interface PlanEntry {
  id: string
  date: string
  meal: Meal
  recipeId: string
  servings: number
}

export interface ShoppingInput { name: string; amount: number | null; unit: Unit | null }
/** A recipe read from a website's link, for the recipe form. Ingredients are lines, converted like pasted text. */
export interface WebRecipe {
  title: string
  servings: number | null
  minutes: number | null
  sourceUrl: string
  ingredients: string[]
  steps: string[]
  /** The photo, base64-encoded, or null if the page had none that could be downloaded. */
  image: { type: string; data: string } | null
}

export interface ShoppingItem extends ShoppingInput { id: string; checked: boolean }

/** Languages the app is translated into. The web app also needs a locale file for each. */
export const LANGUAGE_CODES = ['en', 'cs'] as const
export type LanguageCode = (typeof LANGUAGE_CODES)[number]

export interface User {
  id: string; email: string; name: string; calorieGoal: number
  /** The language last chosen in Settings, so tools such as /youtube-recipe can use it. Null until then. */
  language: LanguageCode | null
  /** Foods the user added in Settings, whose calories are never counted, such as "cibulový prášek". */
  calorieFree: string[]
}
export interface Household {
  id: string
  name: string
  members: { id: string; name: string; role: 'owner' | 'member' }[]
}
/** Shortest password the server accepts. The forms and their hints use the same value. */
export const MIN_PASSWORD_LENGTH = 5

export type RegistrationMode = 'open' | 'invite'
