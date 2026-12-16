import type { Unit } from './types.ts'
import { densityFor, isCalorieFree, isLiquid } from './density.ts'
import { roundAmount, takeUnit } from './units.ts'

const FRACTIONS: Record<string, string> = {
  '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8',
}
const NUM = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?)`

function plainFractions(text: string): string {
  return text
    .normalize('NFC')
    .replace(/(\d)\s*(?=[½⅓⅔¼¾⅛⅜⅝⅞])/g, '$1 ')
    .replace(/[½⅓⅔¼¾⅛⅜⅝⅞]/g, (f) => FRACTIONS[f]!)
    .replace(/⁄/g, '/')
    // "1-1/2 cups" means one and a half, but "1/2-3/4" is a range.
    .replace(/(?<![\d/])(\d+)-(\d\/\d)/g, '$1 $2')
}

/** Accepts "1.5", "1,5", "1/2" and "1 1/2". Returns null for anything else. */
export function parseNumber(text: string): number | null {
  const s = plainFractions(text.trim())
  const mixed = /^(?:(\d+)\s+)?(\d+)\/(\d+)$/.exec(s)
  if (mixed) {
    const denominator = Number(mixed[3])
    return denominator ? Number(mixed[1] ?? 0) + Number(mixed[2]) / denominator : null
  }
  return /^\d+(?:[.,]\d+)?$/.test(s) ? Number(s.replace(',', '.')) : null
}

export interface ParsedIngredient {
  name: string
  amount: number | null
  unit: Unit | null
  note: string
  ignoreCalories: boolean
  /** True when a US unit was converted, so the user can be asked to check it. */
  converted: boolean
}

/**
 * Turns a line such as "1 1/2 cups flour, sifted" into a metric ingredient.
 * `calorieFree` is the user's own list of foods without calories, from Settings.
 */
export function parseIngredient(line: string, calorieFree: readonly string[] = []): ParsedIngredient | null {
  let text = plainFractions(line).replace(/^\s*[-*•▢]\s*/, '').replace(/\s+/g, ' ').trim()
  if (!text) return null
  const notes: string[] = []
  let amount: number | null = null
  let unit: Unit | null = null
  let converted = false
  /** Measured with a spoon or cup. */
  let measure = false
  /** For a range such as "1-2", how many times larger the top value is. */
  let rangeRatio: number | null = null

  const lead = new RegExp(`^(${NUM})(?:\\s*(?:-|–|—|to(?=\\s)|až(?=\\s))\\s*(${NUM}))?\\s*`, 'i').exec(text)
  if (lead) {
    // "1,000 g" uses a thousands separator, whereas "1,5 l" and "0,125 l" are decimals.
    const first = lead[1]!
    amount = parseNumber(/^[1-9]\d{0,2},\d{3}$/.test(first) ? first.replace(',', '') : first)
    const upper = lead[2] ? parseNumber(lead[2]) : null
    if (upper !== null && amount) rangeRatio = upper / amount
    text = text.slice(lead[0].length)

    // "1 (14.5 oz) can tomatoes": the size in brackets is the real amount.
    const pack = new RegExp(`^\\((${NUM})[\\s-]*([^)\\d]+)\\)\\s*`).exec(text)
    const packUnit = pack ? takeUnit(pack[2]!) : null
    const found = takeUnit(text)
    if (amount !== null && pack && packUnit && packUnit.unit !== 'pc') {
      const size = (parseNumber(pack[1]!) ?? 0) * packUnit.factor
      unit = packUnit.unit
      notes.push(`${roundAmount(amount, 'pc')} × ${roundAmount(size, unit)} ${unit}`)
      amount *= size
      converted = packUnit.imperial
      text = text.slice(pack[0].length)
        .replace(/^(cans?|packages?|packets?|jars?|bottles?|boxes|box|bags?|containers?)\s+(?:of\s+)?/i, '')
    } else if (amount !== null && found) {
      amount *= found.factor
      unit = found.unit
      converted = found.imperial
      measure = found.measure ?? false
      text = found.rest
    } else {
      unit = 'pc'
    }
  }

  text = text.replace(/^of\s+/i, '')
  const toTaste = /\b(to taste|dle chuti|podle chuti)\b/i
  let ignoreCalories = toTaste.test(text)
  text = text.replace(/\(([^)]*)\)/g, (_, inside: string) => {
    if (inside.trim()) notes.push(convertText(inside.trim()))
    return ' '
  })
  const [head = '', ...tail] = text.split(/,\s+/)
  if (tail.length) notes.push(convertText(tail.join(', ').trim()))
  let name = head
  const taste = toTaste.exec(name)
  if (taste) {
    notes.push(taste[0])
    name = name.replace(toTaste, '')
  }
  name = name.replace(/\s+/g, ' ').trim() || line.trim()

  // Spoons and cups of a dry food are more useful as a weight, but only when its
  // weight per ml is known. Liquids stay in ml, as in metric recipes.
  const density = densityFor(name)
  if (measure && unit === 'ml' && amount !== null && density && !isLiquid(name)) {
    amount *= density
    unit = 'g'
    converted = true
  }
  if (rangeRatio !== null && amount !== null) {
    const suffix = unit && unit !== 'pc' ? ` ${unit}` : ''
    notes.unshift(`${roundAmount(amount, unit)}–${roundAmount(amount * rangeRatio, unit)}${suffix}`)
  }
  ignoreCalories ||= isCalorieFree(name, amount === null ? null : unit, measure && !isLiquid(name), calorieFree)
  return {
    name,
    amount: amount === null ? null : roundAmount(amount, unit),
    unit: amount === null ? null : unit,
    note: notes.join('; '),
    ignoreCalories,
    converted,
  }
}

const celsius = (f: string) => Math.round(((Number(f) - 32) * 5) / 9 / 5) * 5
const cm = (text: string) => {
  const value = (parseNumber(text) ?? 0) * 2.54
  return value < 10 ? Math.round(value * 2) / 2 : Math.round(value)
}

const F = String.raw`(?:[°º]\s*F|degrees?\s+F(?:ahrenheit)?|F)\b`
const C = String.raw`(?:[°º]|degrees?)?\s*C\b`
const INCH = String.raw`(?:[\s-]*inch(?:es)?\b|\s*["″])`
const US_UNIT = String.raw`(fl\.? oz|fluid ounces?|tablespoons?|tbsps?|teaspoons?|tsps?|cups?|pints?|quarts?|gallons?|ounces?|oz|pounds?|lbs?)\b`

/**
 * Text as it's shown: US units converted to metric, but otherwise exactly as written, so text
 * without US units keeps its own fractions such as "½".
 */
export function metricText(input: string): string {
  const converted = convertText(input)
  return converted === plainFractions(input) ? input : converted
}

/** The weight per ml of a dry food named in the words after an amount, such as " of the flour and …". */
function dryDensity(after: string): number | null {
  const words = /^\s+(?:of\s+)?(?:the\s+)?([\p{L}-]+(?:\s+[\p{L}-]+){0,2})/iu.exec(after)?.[1]?.split(/\s+/) ?? []
  for (let n = words.length; n > 0; n--) {
    const name = words.slice(0, n).join(' ')
    const density = densityFor(name)
    if (density && !isLiquid(name)) return density
  }
  return null
}

/** Converts US temperatures, sizes, weights and volumes inside running text. */
export function convertText(input: string): string {
  return plainFractions(input)
    // When the text already gives Celsius, keep the author's value.
    .replace(new RegExp(`\\b\\d{2,3}\\s*${F}\\s*[(/]\\s*(\\d{2,3})\\s*${C}\\)?`, 'gi'), '$1 °C')
    .replace(new RegExp(`\\b(\\d{2,3})\\s*${C}\\s*[(/]\\s*\\d{2,3}\\s*${F}\\)?`, 'gi'), '$1 °C')
    .replace(new RegExp(`\\b(\\d{2,3})\\s*(?:-|–|to)\\s*(\\d{2,3})\\s*${F}`, 'gi'),
      (_, a: string, b: string) => `${celsius(a)}–${celsius(b)} °C`)
    .replace(new RegExp(`\\b(\\d{2,3})\\s*${F}`, 'gi'), (_, f: string) => `${celsius(f)} °C`)
    .replace(new RegExp(`(${NUM})${INCH}?\\s*(?:x|×|by)\\s*(${NUM})${INCH}`, 'gi'),
      (_, a: string, b: string) => `${cm(a)} × ${cm(b)} cm`)
    .replace(new RegExp(`(${NUM})${INCH}`, 'gi'), (_, a: string) => `${cm(a)} cm`)
    .replace(new RegExp(`(?:(${NUM})\\s*(?:-|–|to)\\s*)?(?<![\\d/.,])(${NUM})[\\s-]*${US_UNIT}`, 'gi'),
      (whole: string, low: string | undefined, high: string, word: string, at: number, text: string) => {
        const u = takeUnit(word)
        const top = parseNumber(high)
        const bottom = low ? parseNumber(low) : null
        if (!u || top === null) return whole
        // Spoons and cups of a dry food, such as "1 tbsp of the flour", become grams, as in the ingredients.
        const density = u.measure && u.unit === 'ml' ? dryDensity(text.slice(at + whole.length)) : null
        const unit = density ? 'g' : u.unit
        const factor = u.factor * (density ?? 1)
        const start = bottom === null ? '' : `${roundAmount(bottom * factor, unit)}–`
        return `${start}${roundAmount(top * factor, unit)} ${unit}`
      })
}
