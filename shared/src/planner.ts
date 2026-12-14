import { MEALS, type Meal, type PlanEntry, type Recipe } from './types.ts'
import { recipeNutrition } from './nutrition.ts'

const SHARE: Record<Meal, number> = { breakfast: 0.25, lunch: 0.35, dinner: 0.3, snack: 0.1 }
const PORTIONS = [0.5, 1, 1.5, 2, 2.5, 3]
const ATTEMPTS = 300
/**
 * Added to the score of each pick that isn't a favourite, so favourites are chosen more often while
 * the calories still matter most: about the same as missing the day's target by 3 %.
 */
const NOT_FAVOURITE = 0.03

/** Dates are handled as UTC calendar days, so daylight saving can't shift them. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export interface PlanOptions {
  from: string
  days: number
  target: number
  meals: Meal[]
  random?: () => number
}
type Pick = Omit<PlanEntry, 'id' | 'date'>

/**
 * Builds each day by trying many random combinations and keeping the best one:
 * close to the daily target, sensibly split across meals, not repetitive, and favourites preferred.
 * Recipes with incomplete calories are never used.
 */
export function generatePlan(recipes: Recipe[], options: PlanOptions): Omit<PlanEntry, 'id'>[] {
  const random = options.random ?? Math.random
  const candidates = recipes
    .map((recipe) => ({ recipe, n: recipeNutrition(recipe.ingredients) }))
    .filter(({ n }) => n.missing.length === 0 && n.kcal > 0)
    .map(({ recipe, n }) => ({ recipe, kcal: n.kcal / recipe.servings }))

  const slots = MEALS.filter((m) => options.meals.includes(m))
    .map((meal) => ({ meal, choices: candidates.filter((c) => c.recipe.meals.includes(meal)) }))
    .filter((s) => s.choices.length > 0)
  if (!slots.length) return []
  const shareTotal = slots.reduce((sum, s) => sum + SHARE[s.meal], 0)

  const used = new Map<string, number>()
  const plan: Omit<PlanEntry, 'id'>[] = []
  for (let day = 0; day < options.days; day++) {
    let bestScore = Infinity
    let best: Pick[] = []
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      let total = 0
      let penalty = 0
      const today = new Set<string>()
      const picks = slots.map((slot): Pick => {
        const choice = slot.choices[Math.floor(random() * slot.choices.length)]!
        const id = choice.recipe.id
        const goal = (options.target * SHARE[slot.meal]) / shareTotal
        const ideal = PORTIONS.reduce((a, b) =>
          Math.abs(b * choice.kcal - goal) < Math.abs(a * choice.kcal - goal) ? b : a)
        // Sometimes move half a portion off the ideal so the day's total can balance out.
        const nudged = ideal + (Math.floor(random() * 3) - 1) * 0.5
        const servings = PORTIONS.includes(nudged) ? nudged : ideal
        const kcal = servings * choice.kcal
        total += kcal
        penalty += (Math.abs(kcal - goal) / options.target) * 0.25
        penalty += (used.get(id) ?? 0) * 0.01 + (today.has(id) ? 0.1 : 0)
        if (!choice.recipe.favourite) penalty += NOT_FAVOURITE
        today.add(id)
        return { meal: slot.meal, recipeId: id, servings }
      })
      const score = Math.abs(total - options.target) / options.target + penalty
      if (score < bestScore) {
        bestScore = score
        best = picks
      }
    }
    for (const pick of best) {
      plan.push({ date: addDays(options.from, day), ...pick })
      used.set(pick.recipeId, (used.get(pick.recipeId) ?? 0) + 1)
    }
  }
  return plan
}
