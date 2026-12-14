/** Lower-cases and strips accents, so "kure" finds "Kuře". */
export function normalize(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

export function words(text: string): string[] {
  return normalize(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
}

/**
 * Tolerates plurals and Czech case endings (mouka/mouky) without matching
 * unrelated words that merely start the same (egg/eggplant, pea/pear).
 */
export function sameWord(a: string, b: string): boolean {
  if (a === b) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (long === short + 's' || long === short + 'es') return true
  if (short.length < 4) return false
  let prefix = 0
  while (prefix < short.length && short[prefix] === long[prefix]) prefix++
  return prefix >= 4 && short.length - prefix <= 1 && long.length - prefix <= 2
}

/** True when every word in `query` occurs in `name`. */
export function nameMatches(name: string, query: string): boolean {
  const have = words(name)
  const wanted = words(query)
  return wanted.length > 0 && wanted.every((w) => have.some((h) => sameWord(h, w)))
}

/**
 * The ingredients a recipe step mentions, for cooking mode. Steps usually shorten names ("add the
 * chicken" for "chicken breasts"), so one word of the name is enough. Short and joining words, such
 * as "of" or "and", are ignored.
 */
export function stepIngredients<T extends { name: string }>(step: string, ingredients: T[]): T[] {
  const said = words(step)
  const telling = (w: string) => w.length >= 3 && !JOINING_WORDS.has(w)
  return ingredients.filter((i) => words(i.name).some((w) => telling(w) && said.some((s) => sameWord(s, w))))
}
/** Already without accents, as words() returns them. */
const JOINING_WORDS = new Set(['and', 'the', 'for', 'with', 'nebo', 'pro', 'bez', 'jako', 'dle', 'podle'])

/** Groups consecutive items of the same section, such as a sauce's ingredients, keeping their order. */
export function bySection<T extends { section: string }>(items: T[]): { section: string; items: T[] }[] {
  const groups: { section: string; items: T[] }[] = []
  for (const item of items) {
    const last = groups.at(-1)
    if (last && last.section === item.section) last.items.push(item)
    else groups.push({ section: item.section, items: [item] })
  }
  return groups
}
