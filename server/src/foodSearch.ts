import { categoryFromOpenFoodFacts, categoryFromUsda, densityFor, type FoodInput } from '@myrecipes/shared'
import { HttpError } from './http.ts'

/**
 * Food lookups. To add a source, such as MyFitnessPal if it ever grants access,
 * write a function like these two, add it to PROVIDERS, and extend FOOD_SOURCES
 * in shared/src/types.ts plus the source check in a new database migration.
 */
type Provider = (query: string) => Promise<FoodInput[]>

async function getJson(url: URL, headers: Record<string, string>): Promise<any> {
  let res: Response
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) })
  } catch {
    throw new HttpError(502, 'searchFailed')
  }
  if (res.status === 429) throw new HttpError(429, 'searchBusy')
  if (!res.ok) throw new HttpError(502, 'searchFailed')
  return res.json().catch(() => { throw new HttpError(502, 'searchFailed') })
}

const num = (v: unknown, max: number): number | null => {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n * 10) / 10 : null
}

export function fromUsda(item: any): FoodInput | null {
  const value = (id: number) => item.foodNutrients?.find((n: any) => n.nutrientId === id)?.value
  // 1008 is kcal. Some Foundation foods only have the Atwater values, 2048 and 2047.
  const kcal = num(value(1008) ?? value(2048) ?? value(2047), 1000)
  if (kcal === null || !item.description) return null
  return {
    name: String(item.description).slice(0, 200), basis: 'g', kcal,
    protein: num(value(1003), 100), carbs: num(value(1005), 100), fat: num(value(1004), 100),
    density: densityFor(String(item.description)), pieceGrams: null, source: 'usda', sourceId: String(item.fdcId),
    category: categoryFromUsda(item.foodCategory, String(item.description)),
  }
}

export function fromOpenFoodFacts(item: any): FoodInput | null {
  const n = item.nutriments ?? {}
  const kj = num(n['energy-kj_100g'] ?? n.energy_100g, 5000)
  const kcal = num(n['energy-kcal_100g'], 1000) ?? (kj === null ? null : num(kj / 4.184, 1000))
  const title = item.product_name_cs || item.product_name
  if (kcal === null || !title) return null
  const brand = String((Array.isArray(item.brands) ? item.brands[0] : item.brands?.split(',')[0]) ?? '')
    .replace(/^\w\w:/, '').trim()
  return {
    name: (brand ? `${title} (${brand})` : String(title)).slice(0, 200),
    basis: ['ml', 'cl', 'dl', 'l'].includes(String(item.product_quantity_unit).toLowerCase()) ? 'ml' : 'g',
    kcal, protein: num(n.proteins_100g, 100), carbs: num(n.carbohydrates_100g, 100), fat: num(n.fat_100g, 100),
    density: densityFor(String(title)), pieceGrams: null, source: 'off', sourceId: String(item.code),
    category: categoryFromOpenFoodFacts(item.categories_tags, String(title)),
  }
}

const usda: Provider = async (query) => {
  const key = process.env.USDA_API_KEY
  if (!key) throw new HttpError(503, 'usdaKeyMissing')
  const url = new URL('https://api.nal.usda.gov/fdc/v1/foods/search')
  url.search = new URLSearchParams({ query, dataType: 'Foundation,SR Legacy', pageSize: '20' }).toString()
  const data = await getJson(url, { 'X-Api-Key': key })
  return (data.foods ?? []).map(fromUsda).filter(Boolean)
}

// A conservative cap shared by all users, so this server never overloads a free service.
const recent: number[] = []
const openFoodFacts: Provider = async (query) => {
  const now = Date.now()
  while (recent.length && recent[0]! < now - 60_000) recent.shift()
  if (recent.length >= 10) throw new HttpError(429, 'searchBusy')
  recent.push(now)
  const headers = { 'User-Agent': 'MyRecipes/0.1 (self-hosted recipe app)' }
  const fields = 'code,product_name,product_name_cs,brands,nutriments,product_quantity_unit,categories_tags'
  if (/^\d{8,14}$/.test(query)) {
    const url = new URL(`https://world.openfoodfacts.org/api/v2/product/${query}`)
    url.search = new URLSearchParams({ fields }).toString()
    const res = await getJson(url, headers).catch((err) => {
      if (err instanceof HttpError && err.code === 'searchFailed') return {}
      throw err
    })
    return [fromOpenFoodFacts(res.product ?? {})].filter((f) => f !== null)
  }
  const url = new URL('https://search.openfoodfacts.org/search')
  // The search syntax has operators, so keep only letters, numbers and spaces.
  const q = query.replace(/[^\p{L}\p{N}\p{M}\s]/gu, ' ').trim()
  if (!q) return []
  url.search = new URLSearchParams({ q, langs: 'cs,en', page_size: '40', fields }).toString()
  const data = await getJson(url, headers)
  return (data.hits ?? []).map(fromOpenFoodFacts).filter(Boolean).slice(0, 20)
}

const PROVIDERS: Record<'usda' | 'off', Provider> = { usda, off: openFoodFacts }
const cache = new Map<string, { at: number; foods: FoodInput[] }>()

export async function searchFoods(source: 'usda' | 'off', query: string): Promise<FoodInput[]> {
  const key = `${source}:${query.toLowerCase()}`
  const hit = cache.get(key)
  if (hit && hit.at > Date.now() - 3_600_000) return hit.foods
  const foods = await PROVIDERS[source](query)
  cache.delete(key)
  cache.set(key, { at: Date.now(), foods })
  if (cache.size > 500) cache.delete(cache.keys().next().value!)
  return foods
}
