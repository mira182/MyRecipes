import { bySection, nameMatches } from './text.ts'
import type { Recipe, SauceLink } from './types.ts'

type Dish = Pick<Recipe, 'id' | 'sourceUrl'> & { ingredients: { name: string; section: string }[]; sauceLinks?: SauceLink[] }
type Sauce = Pick<Recipe, 'id' | 'category' | 'sourceUrl'> & { ingredients: { name: string }[] }

/** Least share of ingredients that must match for a section to be that sauce. */
const SAME_LINK = 0.5
const ANY_LINK = 0.75

const same = (a: string, b: string) => nameMatches(a, b) || nameMatches(b, a)
/** The share of `these` names that occur among `those`. */
const covered = (these: string[], those: string[]) =>
  these.length ? these.filter((a) => those.some((b) => same(a, b))).length / these.length : 0

/**
 * For each of the dish's ingredient groups, in bySection's order, the sauce recipe it was made into,
 * or null. A sauce saved from the same link as the dish (as /youtube-recipe does) needs half of its
 * ingredients in the group. Any other sauce must match closely both ways, so an unrelated sauce
 * with a few common ingredients isn't linked. Each sauce goes to the group it matches best, and
 * groups without a heading are never linked: they're the dish itself. A link set by hand for a group's
 * heading wins over all of this, and a sauce linked by hand isn't also matched to another group.
 */
export function sauceLinks(dish: Dish, recipes: Sauce[]): (string | null)[] {
  const groups = bySection(dish.ingredients).map((g) => ({ section: g.section, names: g.items.map((i) => i.name) }))
  const links: (string | null)[] = groups.map(() => null)
  const best: number[] = groups.map(() => 0)
  const manual = new Map((dish.sauceLinks ?? []).map((l) => [l.section, l.sauceId]))
  const pinned = new Set(manual.values())
  for (const sauce of recipes) {
    if (pinned.has(sauce.id)) continue
    if (sauce.id === dish.id || sauce.category !== 'sauce' || !sauce.ingredients.length) continue
    const sameLink = !!dish.sourceUrl && sauce.sourceUrl === dish.sourceUrl
    const names = sauce.ingredients.map((i) => i.name)
    let pick = -1
    let pickScore = 0
    groups.forEach((g, n) => {
      if (!g.section || manual.has(g.section)) return
      const score = covered(names, g.names)
      const enough = sameLink ? score >= SAME_LINK : score >= ANY_LINK && covered(g.names, names) >= ANY_LINK
      // A sauce from the same link wins over one that only shares ingredients.
      const ranked = score + (sameLink ? 1 : 0)
      if (enough && ranked > pickScore) { pick = n; pickScore = ranked }
    })
    if (pick >= 0 && pickScore > best[pick]!) { links[pick] = sauce.id; best[pick] = pickScore }
  }
  return groups.map((g, n) => (g.section && manual.has(g.section) ? manual.get(g.section)! : links[n]!))
}
