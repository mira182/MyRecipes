import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AUTO_TAGS, CATEGORIES, FOOD_CATEGORIES, FOOD_SOURCES, LANGUAGE_CODES, MEALS, RECIPE_SORTS, UNITS } from '@myrecipes/shared'
import cs from '../src/locales/cs.json'
import en from '../src/locales/en.json'

const root = join(import.meta.dirname, '../..')
const PLURAL = /_(one|few|many|other)$/

function flatten(value: object, prefix = ''): Record<string, string> {
  return Object.fromEntries(Object.entries(value).flatMap(([k, v]) =>
    typeof v === 'string' ? [[prefix + k, v]] : Object.entries(flatten(v, `${prefix}${k}.`))))
}
function source(dir: string): string {
  return readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f)).map((f) => readFileSync(join(root, dir, f), 'utf8')).join('\n')
}
const texts = { en: flatten(en), cs: flatten(cs) }
const base = (t: Record<string, string>) => [...new Set(Object.keys(t).map((k) => k.replace(PLURAL, '')))].sort()
const variables = (s: string) => [...new Set(s.match(/{{\w+}}/g))].sort()

describe('translations', () => {
  it('have the same texts and variables in both languages', () => {
    expect(base(texts.cs)).toEqual(base(texts.en))
    for (const [key, text] of Object.entries(texts.cs)) {
      expect(text.trim(), key).not.toBe('')
      expect(variables(text), key).toEqual(variables(texts.en[key] ?? texts.en[key.replace(PLURAL, '_other')]!))
    }
  })
  it('match the languages the server accepts', () => {
    const files = readdirSync(join(root, 'web/src/locales')).map((f) => f.replace('.json', ''))
    expect(files.sort()).toEqual([...LANGUAGE_CODES].sort())
  })
  it.each(['en', 'cs'] as const)('have every plural form (%s)', (language) => {
    const forms = new Intl.PluralRules(language).resolvedOptions().pluralCategories
    const plurals = Object.keys(texts[language]).filter((k) => PLURAL.test(k)).map((k) => k.replace(PLURAL, ''))
    for (const key of new Set(plurals)) {
      for (const form of forms) expect(texts[language]).toHaveProperty([`${key}_${form}`])
    }
  })
  it('cover every text used by the app and every server error', () => {
    const web = source('web/src')
    const keys = new Set(base(texts.en))
    // Every quoted key inside t(…), including both sides of a condition.
    const used = [...web.matchAll(/(?<![\w.])t\(([^()]*)/g)]
      .flatMap((m) => [...m[1]!.matchAll(/'(\w+\.[\w.]+)'/g)].map((k) => k[1]!))
    const errors = [...source('server/src').matchAll(/HttpError\(\d+, '(\w+)'/g), ...web.matchAll(/setError\('(\w+)'\)/g)]
      .map((m) => `errors.${m[1]}`)
    const lists = [
      ...CATEGORIES.map((c) => `categories.${c}`), ...MEALS.map((m) => `meals.${m}`),
      ...UNITS.map((u) => `units.${u}`), ...FOOD_SOURCES.map((s) => `food.sources.${s}`),
      ...FOOD_CATEGORIES.map((c) => `foodCategories.${c}`), ...Object.keys(AUTO_TAGS).map((tag) => `autoTags.${tag}`),
      ...RECIPE_SORTS.map((s) => `search.sorts.${s}`),
    ]
    expect(used.length).toBeGreaterThan(80)
    expect([...used, ...errors, ...lists].filter((k) => !keys.has(k))).toEqual([])
  })
})

describe('themes', () => {
  const dir = join(root, 'web/src')
  it('define the same colours in light and dark', () => {
    const [light, dark] = readFileSync(join(dir, 'theme.css'), 'utf8').split(":root[data-theme='dark']")
    const names = (css: string) => [...css.matchAll(/(--color-[\w-]+):/g)].map((m) => m[1]).sort()
    expect(names(light!).length).toBeGreaterThan(10)
    expect(names(dark!)).toEqual(names(light!))
  })
  it('keep all colours in theme.css', () => {
    expect(readFileSync(join(dir, 'styles.css'), 'utf8')).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i)
  })
})
