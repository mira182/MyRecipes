// Reads a recipe from a web page's structured data (schema.org Recipe, which most recipe sites include
// for search engines), for the recipe form to fill itself in. Nothing is saved: the person checks
// the form and saves it as usual.
import { lookup } from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import type { FastifyInstance } from 'fastify'
import type { WebRecipe } from '@myrecipes/shared'
import { z } from 'zod'
import { HttpError, parse } from './http.ts'
import { MAX_IMAGE_BYTES } from './images.ts'

const MAX_PAGE_BYTES = 5 * 1024 * 1024
const TIMEOUT = 15_000
const MAX_REDIRECTS = 5


// The server may run at home, beside other devices: pages are only fetched from public addresses,
// checked on every connection (including redirects), so a link can't reach the home network.
const blocked = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) {
  blocked.addSubnet(net, bits, 'ipv4')
}
for (const [net, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96], ['2002::', 16]] as const) {
  blocked.addSubnet(net, bits, 'ipv6')
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return !blocked.check(address, 'ipv4')
  if (family !== 6) return false
  // An IPv4 address written as IPv6, such as ::ffff:127.0.0.1.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)
  if (mapped) return isPublicAddress(mapped[1]!)
  return !blocked.check(address, 'ipv6')
}

const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { all: true }).then((found) => {
    const ok = found.filter((a) => isPublicAddress(a.address))
    if (!ok.length || ok.length !== found.length) return callback(new HttpError(422, 'linkFailed'), '', 0)
    if (options.all) return (callback as unknown as (e: null, a: typeof ok) => void)(null, ok)
    callback(null, ok[0]!.address, ok[0]!.family)
  }, (err: NodeJS.ErrnoException) => callback(err, '', 0))
}

/** Fetches a public http(s) page or image, following a few redirects. Throws linkFailed otherwise. */
export function fetchPublic(link: string, maxBytes: number, redirects = MAX_REDIRECTS): Promise<{ body: Buffer; type: string; url: string }> {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return Promise.reject(new HttpError(400, 'urlInvalid'))
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return Promise.reject(new HttpError(400, 'urlInvalid'))
  if (url.port && url.port !== '80' && url.port !== '443') return Promise.reject(new HttpError(422, 'linkFailed'))
  if (isIP(url.hostname.replace(/^\[|\]$/g, '')) && !isPublicAddress(url.hostname.replace(/^\[|\]$/g, ''))) {
    return Promise.reject(new HttpError(422, 'linkFailed'))
  }
  const get = url.protocol === 'https:' ? https.get : http.get
  return new Promise((resolve, reject) => {
    const req = get(url, {
      lookup: publicLookup, timeout: TIMEOUT,
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; MyRecipes)', accept: 'text/html,application/xhtml+xml,image/*;q=0.9,*/*;q=0.5' },
    }, (res) => {
      const status = res.statusCode ?? 0
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume()
        if (!redirects) return reject(new HttpError(422, 'linkFailed'))
        return resolve(fetchPublic(new URL(res.headers.location, url).href, maxBytes, redirects - 1))
      }
      if (status !== 200) {
        res.resume()
        return reject(new HttpError(422, 'linkFailed'))
      }
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > maxBytes) {
          req.destroy()
          return reject(new HttpError(422, 'linkFailed'))
        }
        chunks.push(chunk)
      })
      res.on('end', () => resolve({ body: Buffer.concat(chunks), type: String(res.headers['content-type'] ?? ''), url: url.href }))
      res.on('error', () => reject(new HttpError(422, 'linkFailed')))
    })
    req.on('timeout', () => req.destroy(new HttpError(422, 'linkFailed')))
    req.on('error', (err) => reject(err instanceof HttpError ? err : new HttpError(422, 'linkFailed')))
  })
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', frac12: '½', frac14: '¼', frac34: '¾', deg: '°' }
/** Plain text from a value that may hold HTML tags and entities. */
function text(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value
    .replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (whole, name: string) => {
      if (name[0] === '#') {
        const code = name[1]?.toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole
      }
      return ENTITIES[name.toLowerCase()] ?? whole
    })
    .replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').trim()
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : value == null ? [] : [value])
const isRecipe = (node: unknown): node is Record<string, unknown> =>
  !!node && typeof node === 'object' && list((node as Record<string, unknown>)['@type']).some((t) => t === 'Recipe' || t === 'schema:Recipe')

/** Finds the first Recipe in some JSON-LD, which may be a list or a @graph, or nested in mainEntity. */
function findRecipe(node: unknown, depth = 0): Record<string, unknown> | null {
  if (depth > 6 || !node || typeof node !== 'object') return null
  if (isRecipe(node)) return node
  const children = Array.isArray(node) ? node : [(node as Record<string, unknown>)['@graph'], (node as Record<string, unknown>).mainEntity]
  for (const child of children) {
    const found = findRecipe(child, depth + 1)
    if (found) return found
  }
  return null
}

/** Minutes from an ISO 8601 duration such as PT1H30M. */
export function durationMinutes(value: unknown): number | null {
  const m = typeof value === 'string' ? /^P(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(value.trim()) : null
  if (!m) return null
  const minutes = Number(m[1] ?? 0) * 1440 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) + Number(m[4] ?? 0) / 60
  return minutes > 0 ? Math.round(minutes) : null
}

/** The steps, from text, a list of texts, HowToStep or HowToSection (whose name becomes a step of its own). */
function steps(value: unknown, depth = 0): string[] {
  if (depth > 4) return []
  if (typeof value === 'string') return text(value).split(/\n+/).map((s) => s.trim()).filter(Boolean)
  return list(value).flatMap((item): string[] => {
    if (typeof item === 'string') return steps(item, depth + 1)
    if (!item || typeof item !== 'object') return []
    const node = item as Record<string, unknown>
    if (node.itemListElement) {
      const name = text(node.name)
      return [...(name ? [`${name}:`] : []), ...steps(node.itemListElement, depth + 1)]
    }
    return steps(node.text ?? node.name, depth + 1)
  })
}

function imageUrl(value: unknown, base: string): string | null {
  for (const item of list(value)) {
    const link = typeof item === 'string' ? item : item && typeof item === 'object' ? (item as Record<string, unknown>).url : null
    if (typeof link !== 'string') continue
    try {
      return new URL(link, base).href
    } catch { /* Try the next one. */ }
  }
  return null
}

/** The recipe in a page's JSON-LD, or null when the page has none. `url` is the page's address. */
export function recipeFromHtml(html: string, url: string): (Omit<WebRecipe, 'image'> & { imageUrl: string | null }) | null {
  const scripts = html.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)
  for (const [, json] of scripts) {
    let data: unknown
    try {
      data = JSON.parse(json!.trim())
    } catch {
      continue
    }
    const recipe = findRecipe(data)
    if (!recipe) continue
    const servings = list(recipe.recipeYield).map((y) => (typeof y === 'number' ? y : Number(/\d+/.exec(String(y))?.[0])))
      .find((n) => Number.isFinite(n) && n > 0 && n <= 100)
    const minutes = durationMinutes(recipe.totalTime)
      ?? (((durationMinutes(recipe.prepTime) ?? 0) + (durationMinutes(recipe.cookTime) ?? 0)) || null)
    return {
      title: text(recipe.name).slice(0, 200),
      servings: servings ?? null,
      minutes,
      sourceUrl: url,
      ingredients: list(recipe.recipeIngredient ?? recipe.ingredients).map(text).filter(Boolean).slice(0, 200),
      steps: steps(recipe.recipeInstructions).slice(0, 200),
      imageUrl: imageUrl(recipe.image, url),
    }
  }
  return null
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

export function webImportRoutes(app: FastifyInstance) {
  app.post('/api/recipes/from-link', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req): Promise<WebRecipe> => {
    const { url } = parse(z.object({ url: z.string().trim().max(2000) }), req.body)
    const page = await fetchPublic(url, MAX_PAGE_BYTES)
    const found = recipeFromHtml(page.body.toString('utf8'), page.url)
    if (!found || !found.title || !found.ingredients.length) throw new HttpError(422, 'noRecipeFound')
    const { imageUrl: link, ...recipe } = found
    let image: WebRecipe['image'] = null
    if (link) {
      try {
        const file = await fetchPublic(link, MAX_IMAGE_BYTES)
        const type = file.type.split(';')[0]!.trim().toLowerCase()
        if (IMAGE_TYPES.includes(type)) image = { type, data: file.body.toString('base64') }
      } catch { /* The recipe is still useful without its photo. */ }
    }
    return { ...recipe, image }
  })
}
