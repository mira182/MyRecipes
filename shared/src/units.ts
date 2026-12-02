import type { Unit } from './types.ts'
import { normalize } from './text.ts'

interface UnitDef { unit: Unit; factor: number; imperial: boolean }
const CUP = 236.588237

/** Words are accent-free and lower case. Volumes are US customary. */
const UNITS_BY_WORDS: [string, Unit, number, boolean][] = [
  ['fluid ounces|fluid ounce|fl oz|fl. oz', 'ml', 29.57353, true],
  ['tablespoons|tablespoon|tbsps|tbsp|tbs', 'ml', 15, true],
  ['teaspoons|teaspoon|tsps|tsp', 'ml', 5, true],
  ['cups|cup', 'ml', CUP, true],
  ['pints|pint|pt', 'ml', CUP * 2, true],
  ['quarts|quart|qt', 'ml', CUP * 4, true],
  ['gallons|gallon|gal', 'ml', CUP * 16, true],
  ['ounces|ounce|oz', 'g', 28.349523, true],
  ['pounds|pound|lbs|lb', 'g', 453.59237, true],
  ['sticks|stick', 'g', 113.4, true],
  ['kilograms|kilogram|kilo|kg', 'g', 1000, false],
  ['dkg|dag|deka', 'g', 10, false],
  ['grams|gram|gramu|gramy|g', 'g', 1, false],
  ['milliliters|millilitres|milliliter|millilitre|ml', 'ml', 1, false],
  ['cl', 'ml', 10, false],
  ['dl', 'ml', 100, false],
  ['liters|litres|liter|litre|litru|litry|litr|l', 'ml', 1000, false],
  ['polevkove lzice|polevkova lzice|lzice|lzic', 'ml', 15, false],
  ['cajove lzicky|cajova lzicka|lzicky|lzicka|lzicek', 'ml', 5, false],
  ['hrnky|hrnek|hrnku', 'ml', 250, false],
  ['pieces|piece|pcs|pc|kusy|kusu|kus|ks', 'pc', 1, false],
]
const UNIT_WORDS = UNITS_BY_WORDS
  .flatMap(([list, unit, factor, imperial]) => list.split('|').map((word) => ({ word, unit, factor, imperial })))
  .sort((a, b) => b.word.length - a.word.length)

/** Reads a unit at the start of `text` (in composed Unicode form) and returns what follows it. */
export function takeUnit(text: string): (UnitDef & { rest: string }) | null {
  // Recipe shorthand, where case matters: T = tablespoon, t = teaspoon.
  const short = /^([Tt])\.?\s+(?=\S)/.exec(text)
  if (short) {
    return { unit: 'ml', factor: short[1] === 'T' ? 15 : 5, imperial: true, rest: text.slice(short[0].length) }
  }
  for (const { word, ...unit } of UNIT_WORDS) {
    const after = text.slice(word.length)
    if (normalize(text.slice(0, word.length)) === word && !/^[\p{L}\p{N}]/u.test(after)) {
      return { ...unit, rest: after.replace(/^\.?\s*/, '') }
    }
  }
  return null
}

/** Rounds to a precision you can actually measure in a kitchen. */
export function roundAmount(amount: number, unit: Unit | null): number {
  if (unit === 'pc' || unit === null) return Math.round(amount * 100) / 100
  if (amount >= 10) return Math.round(amount)
  return amount >= 1 ? Math.round(amount * 10) / 10 : Math.round(amount * 100) / 100
}

export function scaleAmount(amount: number, fromServings: number, toServings: number): number {
  return (amount * toServings) / fromServings
}

export type DisplayUnit = Unit | 'kg' | 'l'

/** Splits an amount into a number and display unit, changing to kg or l from 1000. */
export function displayAmount(amount: number, unit: Unit | null): { value: number; unit: DisplayUnit | null } {
  const rounded = roundAmount(amount, unit)
  if (rounded >= 1000 && unit === 'g') return { value: Math.round(amount / 10) / 100, unit: 'kg' }
  if (rounded >= 1000 && unit === 'ml') return { value: Math.round(amount / 10) / 100, unit: 'l' }
  return { value: rounded, unit }
}
