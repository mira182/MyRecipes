import type { Category, Meal, Recipe } from './types.ts'
import { recipeNutrition } from './nutrition.ts'
import { nameMatches, normalize, words } from './text.ts'

export interface RecipeFilter {
  text: string
  category: Category | ''
  /** Suitable for at least one of these meals. Empty means any. */
  meals: Meal[]
  tags: string[]
  include: string[]
  exclude: string[]
  maxKcal: number | null
  maxMinutes: number | null
  owner: 'all' | 'mine' | 'household'
  /** Only the signed-in person's favourites. */
  favourites: boolean
  /** Only the signed-in person's bookmarks. */
  bookmarks: boolean
}
export const EMPTY_FILTER: RecipeFilter = {
  text: '', category: '', meals: [], tags: [], include: [], exclude: [],
  maxKcal: null, maxMinutes: null, owner: 'all', favourites: false, bookmarks: false,
}

export const RECIPE_SORTS = ['name', 'bestRated', 'notCookedLately', 'recentlyCooked', 'newest'] as const
export type RecipeSort = (typeof RECIPE_SORTS)[number]

/**
 * `bestRated` goes by the average rating, the most ratings first among equals, then recipes nobody rated.
 * `notCookedLately` starts with recipes never cooked, then those cooked longest ago, so it suggests
 * what to make next. `recentlyCooked` lists cooked recipes newest first, then the rest. `newest`
 * means the most recently changed. Ties, and `name`, go by title.
 */
export function sortRecipes<R extends Pick<Recipe, 'title' | 'lastCooked' | 'updatedAt' | 'rating' | 'ratingCount'>>(
  recipes: R[], sort: RecipeSort,
): R[] {
  const time = (value: string | null) => (value == null ? null : Date.parse(value) || 0)
  const byTitle = (a: R, b: R) => a.title.localeCompare(b.title)
  const compare: Record<RecipeSort, (a: R, b: R) => number> = {
    name: () => 0,
    bestRated: (a, b) => (b.rating ?? 0) - (a.rating ?? 0) || (b.ratingCount ?? 0) - (a.ratingCount ?? 0),
    notCookedLately: (a, b) => (time(a.lastCooked) ?? -Infinity) - (time(b.lastCooked) ?? -Infinity) || 0,
    recentlyCooked: (a, b) => (time(b.lastCooked) ?? -Infinity) - (time(a.lastCooked) ?? -Infinity) || 0,
    newest: (a, b) => (time(b.updatedAt) ?? 0) - (time(a.updatedAt) ?? 0),
  }
  return [...recipes].sort((a, b) => compare[sort](a, b) || byTitle(a, b))
}

/** `labels` adds translated words, such as the category name, to the text search. */
export function filterRecipes(
  recipes: Recipe[], f: RecipeFilter, userId: string, labels: (r: Recipe) => string = () => '',
): Recipe[] {
  const textWords = words(f.text)
  return recipes.filter((r) => {
    if (f.category && r.category !== f.category) return false
    if (f.meals.length && !f.meals.some((m) => r.meals.includes(m))) return false
    if (f.owner === 'mine' && r.ownerId !== userId) return false
    if (f.owner === 'household' && !r.shared) return false
    if (f.favourites && !r.favourite) return false
    if (f.bookmarks && !r.bookmarked) return false
    const tags = r.tags.map(normalize)
    if (!f.tags.every((t) => tags.includes(normalize(t)))) return false
    const has = (query: string) => r.ingredients.some((i) => nameMatches(i.name, query))
    if (!f.include.every(has) || f.exclude.some(has)) return false
    if (f.maxMinutes !== null && (r.minutes === null || r.minutes > f.maxMinutes)) return false
    if (f.maxKcal !== null) {
      const n = recipeNutrition(r.ingredients)
      if (n.missing.length || n.kcal / r.servings > f.maxKcal) return false
    }
    if (textWords.length) {
      const haystack = normalize(
        [r.title, labels(r), ...r.tags, ...r.steps, ...r.ingredients.map((i) => `${i.name} ${i.note}`)].join(' '))
      if (!textWords.every((w) => haystack.includes(w) || nameMatches(haystack, w))) return false
    }
    return true
  })
}

export interface PantryMatch { recipe: Recipe; have: number; needed: number }

/**
 * Ranks recipes by how many of their ingredients are already at home. The input
 * is a plain list of names, so a camera scan can use this later without changes.
 * Anything not counted for calories (water, salt, spices) is assumed to be there.
 */
export function rankByPantry(recipes: Recipe[], pantry: string[]): PantryMatch[] {
  return recipes
    .map((recipe) => {
      const needed = recipe.ingredients.filter((i) => !i.ignoreCalories)
      const have = needed.filter((i) => pantry.some((p) => nameMatches(i.name, p))).length
      return { recipe, have, needed: needed.length }
    })
    .filter((m) => m.have > 0)
    .sort((a, b) => b.have / b.needed - a.have / a.needed || b.have - a.have)
}

/**
 * Cleans up the names a camera scan found, before they go to `rankByPantry`: drops empty and repeated
 * names, and uses the user's own ingredient name when one matches, so the chips read like their recipes.
 */
export function pantryFromScan(found: string[], known: string[], most = 40): string[] {
  const result: string[] = []
  for (const raw of found) {
    const name = raw.replace(/\s+/g, ' ').trim().slice(0, 60)
    if (!name) continue
    const own = known.find((k) => normalize(k) === normalize(name))
      ?? known.find((k) => nameMatches(k, name) && nameMatches(name, k))
    const chosen = own ?? name
    if (!result.some((r) => normalize(r) === normalize(chosen))) result.push(chosen)
    if (result.length >= most) break
  }
  return result
}

/**
 * Every tag of the recipes, once, for suggestions: those in `recent` first, in its order, then by the
 * latest change to a recipe with the tag, newest first. Tags no recipe has any more are left out.
 */
export function tagsByLastUse(recipes: Pick<Recipe, 'tags' | 'updatedAt'>[], recent: string[] = []): string[] {
  const latest = new Map<string, { tag: string; at: number }>()
  for (const r of recipes) {
    const at = Date.parse(r.updatedAt) || 0
    for (const tag of r.tags) {
      const key = normalize(tag)
      const seen = latest.get(key)
      if (!seen || at > seen.at) latest.set(key, { tag, at })
    }
  }
  const rank = new Map(recent.map((tag, i) => [normalize(tag), i]))
  const order = (key: string) => rank.get(key) ?? Infinity
  return [...latest].sort(([ka, a], [kb, b]) =>
    order(ka) - order(kb) || b.at - a.at || a.tag.localeCompare(b.tag)).map(([, v]) => v.tag)
}
