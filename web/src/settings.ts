import { normalize, type LanguageCode } from '@myrecipes/shared'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import cs from './locales/cs.json'
import en from './locales/en.json'

/** To add a language, add its locale file here. The tests check that no texts are missing. */
export const LANGUAGES = { en: { name: 'English', texts: en }, cs: { name: 'Čeština', texts: cs } } satisfies Record<LanguageCode, { name: string, texts: object }>
export type Language = keyof typeof LANGUAGES
export const THEMES = ['system', 'light', 'dark'] as const
export type Theme = (typeof THEMES)[number]

// Storage can be unavailable, for example in some private windows.
function load(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return null }
}
function store(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* The setting still applies until the app closes. */ }
}

const savedLanguage = load('language')
const language: Language = savedLanguage && savedLanguage in LANGUAGES ? (savedLanguage as Language) : 'en'
void i18n.use(initReactI18next).init({
  lng: language,
  fallbackLng: 'en',
  resources: Object.fromEntries(Object.entries(LANGUAGES).map(([code, l]) => [code, { translation: l.texts }])),
  interpolation: { escapeValue: false }, // React already escapes text.
})
document.documentElement.lang = language

export function setLanguage(next: Language) {
  store('language', next)
  document.documentElement.lang = next
  void i18n.changeLanguage(next)
}

const prefersDark = matchMedia('(prefers-color-scheme: dark)')
const savedTheme = load('theme') as Theme | null
let theme: Theme = savedTheme && THEMES.includes(savedTheme) ? savedTheme : 'system'

export function applyTheme() {
  const dark = theme === 'dark' || (theme === 'system' && prefersDark.matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  const color = getComputedStyle(document.documentElement).getPropertyValue('--color-bar').trim()
  if (color) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color)
}
prefersDark.addEventListener('change', applyTheme)

export const getTheme = () => theme
export function setTheme(next: Theme) {
  theme = next
  store('theme', next)
  applyTheme()
}

/** Most tags remembered as recently searched by. */
const MOST_RECENT_TAGS = 30
let recentTags: string[] = (() => {
  try {
    const saved: unknown = JSON.parse(load('recentTags') ?? '[]')
    return Array.isArray(saved) ? saved.filter((t): t is string => typeof t === 'string') : []
  } catch { return [] }
})()

/** Tags last searched by on this device, the latest first. */
export const getRecentTags = () => recentTags

/** The recipe list as large cards with photos, or as a compact list that fits more on a phone. */
export type RecipeView = 'cards' | 'list'
export const getRecipeView = (): RecipeView => load('recipeView') === 'list' ? 'list' : 'cards'
export const setRecipeView = (view: RecipeView) => store('recipeView', view)
/** Remembers tags just searched by, so they're suggested first next time. */
export function rememberTags(tags: string[]) {
  if (!tags.length) return
  const used = new Set(tags.map(normalize))
  recentTags = [...tags, ...recentTags.filter((t) => !used.has(normalize(t)))].slice(0, MOST_RECENT_TAGS)
  store('recentTags', JSON.stringify(recentTags))
}
