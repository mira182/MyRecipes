import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import pg from 'pg'
import sharp from 'sharp'
import { MIN_PASSWORD_LENGTH, translateRecipe, type FoodInput, type RecipeInput } from '@myrecipes/shared'
import { buildApp } from '../src/app.ts'
import { migrate, pool } from '../src/db.ts'
import { MAX_IMAGE_BYTES } from '../src/images.ts'
import { geminiRetry } from '../src/pantryScan.ts'
import { fromOpenFoodFacts, fromUsda } from '../src/foodSearch.ts'

let app: Awaited<ReturnType<typeof buildApp>>

beforeAll(async () => {
  if (process.env.PGDATABASE !== 'recipes_test') throw new Error('Refusing to wipe a database that is not recipes_test')
  const admin = new pg.Client({ database: 'postgres' })
  await admin.connect()
  const { rowCount } = await admin.query(`select 1 from pg_database where datname = 'recipes_test'`)
  if (!rowCount) await admin.query('create database recipes_test')
  await admin.end()
  await pool.query('drop schema public cascade; create schema public')
  await migrate()
  await migrate() // Running it again must be harmless.
  app = await buildApp()
})
afterAll(async () => {
  await app?.close()
  await pool.end()
})

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
function client(cookie = '') {
  const call = async (method: Method, url: string, body?: object, headers: Record<string, string> = {}) => {
    const res = await app.inject({ method, url, ...(body ? { payload: body } : {}), headers: { cookie, ...headers } })
    const set = res.cookies.find((c) => c.name === 'session')
    return { status: res.statusCode, body: res.json(), set, cookie: set ? `session=${set.value}` : '' }
  }
  const upload = async (url: string, payload: Buffer, type = 'image/jpeg', method: Method = 'PUT') => {
    const res = await app.inject({ method, url, payload, headers: { cookie, 'content-type': type } })
    return { status: res.statusCode, body: res.json() }
  }
  const download = (url: string) => app.inject({ method: 'GET', url, headers: { cookie } })
  return { call, upload, download }
}
async function register(name: string, inviteCode = '') {
  const res = await client().call('POST', '/api/auth/register',
    { name, email: `${name}@Example.com`, password: 'correct horse', inviteCode })
  return { ...client(res.cookie), status: res.status, id: res.body.id as string, body: res.body, set: res.set }
}
const food = (over: Partial<FoodInput> = {}): FoodInput => ({
  name: 'Rice', basis: 'g', kcal: 350, protein: 7, carbs: 78, fat: 1, density: null, pieceGrams: null,
  source: 'manual', sourceId: null, category: null, ...over,
})
const recipe = (over: Partial<RecipeInput> = {}): RecipeInput => ({
  title: 'Rýže', category: 'vegetarian', meals: ['lunch'], tags: ['Rychlé', 'rychle'], servings: 2, minutes: 20,
  sourceUrl: null, steps: ['Cook.'], shared: false,
  ingredients: [{ name: 'rice', amount: 200, unit: 'g', note: '', foodId: null, ignoreCalories: false, section: '' }], ...over,
})

describe('API', () => {
  let anna: Awaited<ReturnType<typeof register>>
  let ben: typeof anna
  let eve: typeof anna
  let foodId: string
  let recipeId: string

  it('registers the first user, then requires an invite', async () => {
    expect((await client().call('GET', '/api/auth/config')).body).toEqual({ inviteRequired: false })
    anna = await register('anna')
    expect(anna.status).toBe(200)
    expect(anna.set).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax' })
    expect(JSON.stringify(anna.body)).not.toContain('hash')
    expect((await register('ben')).body).toEqual({ error: 'inviteRequired' })
    expect((await register('ben', 'WRONG')).body).toEqual({ error: 'badInvite' })
    expect((await pool.query('select 1 from users')).rowCount).toBe(1)
  })

  it('lets someone in with a single-use invite', async () => {
    await anna.call('POST', '/api/shopping', { items: [{ name: 'Milk', amount: 500, unit: 'ml' }] })
    expect((await anna.call('POST', '/api/household', { name: 'Home' })).status).toBe(200)
    const { body: { code } } = await anna.call('POST', '/api/household/invites')
    ben = await register('ben', code)
    expect(ben.status).toBe(200)
    expect((await register('eve', code)).body).toEqual({ error: 'badInvite' })
    expect((await ben.call('POST', '/api/household/invites')).body).toEqual({ error: 'ownerOnly' })
    // Eve has her own account but isn't in the household.
    const invite = (await anna.call('POST', '/api/household/invites')).body.code
    eve = await register('eve', invite)
    expect((await anna.call('DELETE', `/api/household/members/${eve.id}`)).status).toBe(200)
  })

  it('checks passwords, sessions and request origin', async () => {
    const login = (password: string) => client().call('POST', '/api/auth/login', { email: 'ANNA@example.com', password })
    expect((await login('wrong')).body).toEqual({ error: 'badLogin' })
    expect((await client().call('POST', '/api/auth/login', { email: 'no@example.com', password: 'x' })).body)
      .toEqual({ error: 'badLogin' })
    const ok = await login('correct horse')
    const session = client(ok.cookie)
    expect((await session.call('GET', '/api/me')).status).toBe(200)
    expect((await session.call('PUT', '/api/me', { name: 'X', calorieGoal: 2000 }, { origin: 'https://evil.example' })).status).toBe(403)
    await session.call('POST', '/api/auth/logout')
    expect((await session.call('GET', '/api/me')).status).toBe(401)
    for (const url of ['/api/recipes', '/api/foods', '/api/shopping', '/api/household', '/api/plan?from=2026-12-01&to=2026-12-07']) {
      expect((await client().call('GET', url)).status).toBe(401)
    }
  })

  it('saves recipes with linked foods and cleans up tags', async () => {
    foodId = (await anna.call('POST', '/api/foods', food())).body.id
    const ingredients = [{ ...recipe().ingredients[0]!, foodId }]
    const saved = await anna.call('POST', '/api/recipes', recipe({ ingredients }))
    expect(saved.status).toBe(200)
    recipeId = saved.body.id
    expect(saved.body).toMatchObject({ shared: false, ownerName: 'anna', ingredients: [{ food: { kcal: 350 } }] })
    expect(saved.body.tags).toHaveLength(1)
    expect((await anna.call('DELETE', `/api/foods/${foodId}`)).body).toEqual({ error: 'foodInUse' })
  })

  it('imports a recipe file into the right account, once per link', async () => {
    const run = (args: string[], file: object) => spawnSync(process.execPath,
      [fileURLToPath(new URL('../src/importRecipe.ts', import.meta.url)), ...args],
      { input: JSON.stringify(file), encoding: 'utf8' })
    const file = {
      title: 'Imported rice', category: 'vegetarian', servings: 2, steps: ['Cook 200 g rice.'],
      sourceUrl: 'https://www.youtube.com/watch?v=abcdefghijk', ingredients: ['200 g rice', '1 tsp salt', '1/2 cup water'],
      image: 'https://example.com/photo.jpg',
    }
    // Several accounts exist, so the email is needed.
    expect(run([], file).stderr).toContain('--email')
    expect(run(['--email', 'nobody@example.com'], file).status).toBe(1)
    expect(run(['--email', 'anna@example.com', '--dry-run'], file).stdout).toContain('[food: Rice]')
    expect((await pool.query(`select 1 from recipes where title = 'Imported rice'`)).rowCount).toBe(0)

    const saved = run(['--email', 'ANNA@example.com'], file)
    expect(saved.stderr).toContain('Saved without an image: Images can only come from i.ytimg.com')
    const id = /\/recipes\/([\w-]+)/.exec(saved.stdout)![1]
    const imported = async () => (await anna.call('GET', '/api/recipes')).body.find((r: { id: string }) => r.id === id)
    const body = await imported()
    expect(body).toMatchObject({ ownerName: 'anna', image: null, ingredients: [
      { name: 'rice', amount: 200, unit: 'g', foodId, ignoreCalories: false },
      { name: 'salt', amount: 6, unit: 'g', ignoreCalories: true },
      { name: 'water', amount: 118, unit: 'ml', ignoreCalories: true },
    ] })
    expect(run(['--email', 'anna@example.com'], file).stderr).toContain('already exists')
    expect(run(['--email', 'anna@example.com', '--replace'], { ...file, title: 'Imported rice 2', image: null }).stdout)
      .toContain(`Updated: /recipes/${id}`)
    expect((await imported()).title).toBe('Imported rice 2')
    expect(run(['--email', 'anna@example.com'], { ...file, category: 'nonsense' }).stderr).toContain('not valid')

    // The language chosen in Settings, which /youtube-recipe writes recipes in.
    const account = () => JSON.parse(run(['--email', 'anna@example.com', '--account'], {}).stdout)
    expect(account()).toEqual({ email: 'anna@example.com', language: null })
    expect((await anna.call('PUT', '/api/me/language', { language: 'cs' })).body).toMatchObject({ name: 'anna', language: 'cs' })
    expect((await anna.call('PUT', '/api/me/language', { language: 'de' })).status).toBe(400)
    expect((await anna.call('GET', '/api/me')).body.language).toBe('cs')
    expect(account()).toEqual({ email: 'anna@example.com', language: 'cs' })
    await anna.call('DELETE', `/api/recipes/${id}`)
  })

  it('imports over HTTPS only with the account\'s current import key', async () => {
    const keyed = (key: string) => (method: Method, url: string, body?: object) =>
      client().call(method, url, body, { authorization: `Bearer ${key}` })
    const file = {
      title: 'Keyed rice', category: 'vegetarian', servings: 2, steps: ['Cook.'],
      sourceUrl: 'https://www.youtube.com/watch?v=keyedkeyed1', ingredients: ['200 g rice', '1/2 cup water'],
    }
    expect((await anna.call('GET', '/api/me/import-key')).body).toEqual({ exists: false })
    expect((await client().call('POST', '/api/import', { recipe: file })).body).toEqual({ error: 'badKey' })
    expect((await client().call('POST', '/api/me/import-key')).status).toBe(401)

    const first = (await anna.call('POST', '/api/me/import-key')).body.key as string
    expect(first).toMatch(/^mr_/)
    expect((await anna.call('GET', '/api/me/import-key')).body).toEqual({ exists: true })
    expect(JSON.stringify((await pool.query('select import_key_hash from users')).rows)).not.toContain(first)
    const key = (await anna.call('POST', '/api/me/import-key')).body.key as string
    expect((await keyed(first)('GET', '/api/import/account')).status).toBe(401) // Replaced.
    const call = keyed(key)
    expect((await call('GET', '/api/import/account')).body).toEqual({ email: 'anna@example.com', language: 'cs' })
    // The key only works for importing.
    expect((await call('GET', '/api/recipes')).status).toBe(401)

    const dry = await call('POST', '/api/import', { recipe: file, dryRun: true })
    expect(dry.body.saved).toBeUndefined()
    expect(dry.body.lines.join('\n')).toContain('200 g rice [food: Rice]')
    const saved = await call('POST', '/api/import', { recipe: file })
    expect(saved.body.saved).toMatchObject({ updated: false })
    const path = saved.body.saved.path as string
    expect((await anna.call('GET', '/api/recipes')).body.find((r: { id: string }) => path.endsWith(r.id)))
      .toMatchObject({ title: 'Keyed rice', ownerName: 'anna' })
    expect((await call('POST', '/api/import', { recipe: file })).body).toMatchObject({ error: 'exists', path })
    expect((await call('POST', '/api/import', { recipe: { ...file, title: 'Keyed rice 2' }, replace: true })).body.saved)
      .toEqual({ path, updated: true })
    // The dish's sauce, saved as a recipe of its own, can come from the same link, once.
    const sauce = { ...file, title: 'Rice sauce', category: 'sauce' }
    const sauceRun = await call('POST', '/api/import', { recipe: sauce })
    expect(sauceRun.body.saved).toMatchObject({ updated: false })
    expect(sauceRun.body.saved.path).not.toBe(path)
    expect((await call('POST', '/api/import', { recipe: sauce })).body).toMatchObject({ error: 'exists', path: sauceRun.body.saved.path })
    await anna.call('DELETE', `/api${sauceRun.body.saved.path}`)
    // A recipe moved into sauces keeps its title, so it's still the same recipe.
    expect((await call('POST', '/api/import', { recipe: { ...file, title: 'Keyed rice 2', category: 'sauce' }, replace: true })).body.saved)
      .toEqual({ path, updated: true })
    const invalid = await call('POST', '/api/import', { recipe: { ...file, category: 'nonsense' } })
    expect(invalid.status).toBe(400)
    expect(invalid.body.message).toContain('not valid')

    // Foods, so imported recipes count calories.
    expect((await call('GET', '/api/import/foods')).body.map((f: { name: string }) => f.name)).toContain('Rice')
    expect((await call('GET', '/api/import/food-search?source=usda&q=rice')).body).toEqual({ error: 'usdaKeyMissing' })
    expect((await call('GET', '/api/import/food-search?source=usda&q=x')).status).toBe(400)
    expect((await call('POST', '/api/import/foods', { ...food(), kcal: -1 })).status).toBe(400)
    const water = (await call('POST', '/api/import/foods',
      food({ name: 'Minerální voda', basis: 'ml', kcal: 0, source: 'usda', sourceId: '123' }))).body
    expect(water).toMatchObject({ name: 'Minerální voda', basis: 'ml', source: 'usda' })
    const linked = {
      ...file, sourceUrl: 'https://www.youtube.com/watch?v=keyedkeyed2',
      // A line ending in a colon titles the ingredients after it.
      ingredients: ['200 g rice', 'To drink:', { line: '1/2 cup mineral water', foodId: water.id }],
    }
    const linkedRun = await call('POST', '/api/import', { recipe: linked })
    expect(linkedRun.body.lines.join('\n')).toContain(' To drink:\n   118 ml mineral water [converted] [food: Minerální voda]')
    const stored = (await anna.call('GET', '/api/recipes')).body.find((r: { id: string }) => linkedRun.body.saved.path.endsWith(r.id))
    expect(stored.ingredients.map((i: { foodId: string, section: string }) => [i.foodId, i.section]))
      .toEqual([[foodId, ''], [water.id, 'To drink']])
    const bens = (await ben.call('POST', '/api/foods', food({ name: 'Ben rice' }))).body.id
    const foreign = await call('POST', '/api/import',
      { recipe: { ...linked, ingredients: [{ line: '200 g rice', foodId: bens }] }, dryRun: true })
    expect(foreign.status).toBe(400)
    expect(foreign.body.message).toContain('isn\'t one of this account\'s saved foods')
    await ben.call('DELETE', `/api/foods/${bens}`)
    expect((await call('GET', '/api/foods')).status).toBe(401) // The key can't use the app's own food routes.
    await anna.call('DELETE', `/api${linkedRun.body.saved.path}`)

    expect((await anna.call('DELETE', '/api/me/import-key')).status).toBe(200)
    expect((await call('POST', '/api/import', { recipe: file, dryRun: true })).status).toBe(401)
    await anna.call('DELETE', `/api${path}`)
  })

  it('keeps the user\'s own foods without calories, and leaves them out of existing recipes', async () => {
    const ingredients = [
      { name: 'cibulového prášku', amount: 5, unit: 'ml' as const, note: '', foodId: null, ignoreCalories: false, section: '' },
      { name: 'cibule', amount: 1, unit: 'pc' as const, note: '', foodId: null, ignoreCalories: false, section: '' },
    ]
    const { id } = (await anna.call('POST', '/api/recipes', recipe({ title: 'Onion test', ingredients }))).body
    const { id: bens } = (await ben.call('POST', '/api/recipes', recipe({ title: 'Ben onion', ingredients }))).body
    const saved = await anna.call('PUT', '/api/me/calorie-free', { foods: ['Cibulový prášek', 'cibulovy prasek', 'bujón'] })
    expect(saved.body.calorieFree).toEqual(['Cibulový prášek', 'bujón'])
    expect((await anna.call('GET', '/api/me')).body.calorieFree).toEqual(['Cibulový prášek', 'bujón'])
    const ignored = async (who: typeof anna, recipeId: string) => (await who.call('GET', '/api/recipes')).body
      .find((r: { id: string }) => r.id === recipeId).ingredients.map((i: { ignoreCalories: boolean }) => i.ignoreCalories)
    expect(await ignored(anna, id)).toEqual([true, false])
    expect(await ignored(ben, bens)).toEqual([false, false]) // Only the user's own recipes.
    expect((await anna.call('PUT', '/api/me/calorie-free', { foods: [''] })).status).toBe(400)
    await anna.call('DELETE', `/api/recipes/${id}`)
    await ben.call('DELETE', `/api/recipes/${bens}`)
  })

  it('stores food categories', async () => {
    const saved = await anna.call('POST', '/api/foods', food({ name: 'Eidam', category: 'dairy' }))
    expect(saved.body.category).toBe('dairy')
    expect((await anna.call('PUT', `/api/foods/${saved.body.id}`, food({ name: 'Eidam', category: 'meat' }))).body.category).toBe('meat')
    expect((await anna.call('POST', '/api/foods', food({ category: 'snacks' as never }))).status).toBe(400)
    // Older app versions don't send a category at all.
    const { category: _, ...withoutCategory } = food({ name: 'Old app food' })
    expect((await anna.call('POST', '/api/foods', withoutCategory)).body.category).toBeNull()
  })

  it('rejects invalid recipes, unsafe links and other people\'s foods', async () => {
    const bad = async (over: object) => (await ben.call('POST', '/api/recipes', { ...recipe(), ...over })).status
    expect(await bad({ servings: 0 })).toBe(400)
    expect(await bad({ ingredients: [] })).toBe(400)
    expect(await bad({ sourceUrl: 'javascript:alert(1)' })).toBe(400)
    expect(await bad({ ingredients: [{ ...recipe().ingredients[0], unit: 'oz' }] })).toBe(400)
    expect(await bad({ ingredients: [{ ...recipe().ingredients[0], foodId }] })).toBe(400)
    expect((await ben.call('GET', '/api/foods')).body).toEqual([])
    expect((await ben.call('PUT', `/api/foods/${foodId}`, food())).status).toBe(404)
  })

  it('keeps recipes private until they are shared, and only the owner can edit them', async () => {
    expect((await ben.call('GET', '/api/recipes')).body).toEqual([])
    const ingredients = [{ ...recipe().ingredients[0]!, foodId }]
    await anna.call('PUT', `/api/recipes/${recipeId}`, recipe({ ingredients, shared: true }))
    expect((await ben.call('GET', '/api/recipes')).body).toMatchObject([{ id: recipeId, ingredients: [{ food: { kcal: 350 } }] }])
    expect((await eve.call('GET', '/api/recipes')).body).toEqual([])
    expect((await ben.call('PUT', `/api/recipes/${recipeId}`, recipe())).status).toBe(404)
    expect((await ben.call('DELETE', `/api/recipes/${recipeId}`)).status).toBe(404)
    expect((await eve.call('POST', '/api/recipes', recipe({ shared: true }))).body).toEqual({ error: 'noHousehold' })
  })

  it('stores translations of the recipes a key can see, and drops them when the text changes', async () => {
    const keyed = async (who: typeof anna) => {
      const key = (await who.call('POST', '/api/me/import-key')).body.key as string
      return (method: Method, url: string, body?: object) => client().call(method, url, body, { authorization: `Bearer ${key}` })
    }
    const benKey = await keyed(ben)
    const eveKey = await keyed(eve)
    // Ben sees Anna's recipe through the household, so he can translate it. Eve can't.
    const listed = (await benKey('GET', '/api/import/translations')).body
    const entry = listed.find((r: { id: string }) => r.id === recipeId)
    expect(entry).toMatchObject({
      language: null, missing: ['en', 'cs'],
      text: { title: 'Rýže', ingredients: [{ name: 'rice', note: '', section: '' }], steps: ['Cook.'], tags: ['rychle'] },
    })
    expect((await eveKey('GET', '/api/import/translations')).body.some((r: { id: string }) => r.id === recipeId)).toBe(false)

    const english = { language: 'en', title: 'Rice', ingredients: [{ name: 'long-grain rice', note: 'rinsed', section: '' }], steps: ['Cook it.'], tags: ['Quick'] }
    const body = { hash: entry.hash, language: 'cs', translations: [english] }
    const url = `/api/import/translations/${recipeId}`
    expect((await eveKey('PUT', url, body)).status).toBe(404)
    expect((await benKey('PUT', url, { ...body, hash: 'old' })).body).toEqual({ error: 'changed' })
    expect((await benKey('PUT', url, { ...body, translations: [{ ...english, steps: [] }] })).status).toBe(400)
    expect((await benKey('PUT', url, { ...body, translations: [{ ...english, tags: [] }] })).status).toBe(400)
    expect((await benKey('PUT', url, { ...body, translations: [{ ...english, language: 'cs' }] })).status).toBe(400)
    expect((await benKey('PUT', url, body)).body).toEqual({ saved: ['en'] })
    expect((await benKey('GET', '/api/import/translations')).body.some((r: { id: string }) => r.id === recipeId)).toBe(false)

    // The recipe itself is unchanged: the translation only replaces texts, shown by the web app.
    const shown = async () => (await anna.call('GET', '/api/recipes')).body.find((r: { id: string }) => r.id === recipeId)
    const stored = await shown()
    expect(stored).toMatchObject({
      title: 'Rýže', language: 'cs', translations: [english],
      ingredients: [{ name: 'rice', amount: 200, unit: 'g', foodId, food: { kcal: 350 } }],
    })
    expect(translateRecipe(stored, 'en')).toMatchObject({
      title: 'Rice', steps: ['Cook it.'], tags: ['Quick'],
      ingredients: [{ name: 'long-grain rice', note: 'rinsed', amount: 200, unit: 'g', foodId, food: { kcal: 350 } }],
    })
    expect(translateRecipe(stored, 'cs')).toBe(stored)

    // Changing an amount keeps the translation. Changing a text makes it out of date until translated again.
    const ingredients = [{ ...recipe().ingredients[0]!, foodId }]
    await anna.call('PUT', `/api/recipes/${recipeId}`, recipe({ ingredients: [{ ...ingredients[0]!, amount: 300 }], shared: true }))
    expect((await shown()).translations).toEqual([english])
    await anna.call('PUT', `/api/recipes/${recipeId}`, recipe({ ingredients, shared: true, steps: ['Cook well.'] }))
    expect(await shown()).toMatchObject({ language: 'cs', translations: [] })
    expect((await benKey('GET', '/api/import/translations')).body.find((r: { id: string }) => r.id === recipeId))
      .toMatchObject({ language: 'cs', missing: ['en'] })
    await anna.call('PUT', `/api/recipes/${recipeId}`, recipe({ ingredients, shared: true, tags: ['rychle', 'rýže'] }))
    expect((await shown()).translations).toEqual([]) // So does a new tag.
    await anna.call('PUT', `/api/recipes/${recipeId}`, recipe({ ingredients, shared: true }))
    expect((await shown()).translations).toEqual([english]) // The same text again matches the translation.
  })

  it('stores images safely, and shows them only to people who can see the recipe', async () => {
    const url = `/api/recipes/${recipeId}/image`
    // A sideways phone photo with hidden data, including a GPS location.
    const photo = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#e58325' } })
      .withExif({ IFD0: { Copyright: 'private' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '50/1 5/1 0/1' } })
      .withMetadata({ orientation: 6 }).jpeg().toBuffer()
    expect((await sharp(photo).metadata()).exif).toBeDefined()

    const saved = await anna.upload(url, photo)
    expect(saved.status).toBe(200)
    expect((await ben.call('GET', '/api/recipes')).body[0].image).toBe(saved.body.image)

    const full = await ben.download(`${url}?size=full`)
    expect(full.headers).toMatchObject({ 'content-type': 'image/webp', 'cache-control': 'no-store' })
    const meta = await sharp(full.rawPayload).metadata()
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 800, 1600]) // Turned upright
    expect(meta.exif).toBeUndefined()
    expect(meta.orientation).toBeUndefined()
    const small = await sharp((await ben.download(`${url}?size=thumbnail`)).rawPayload).metadata()
    expect([small.width, small.height]).toEqual([640, 400])

    expect((await eve.download(`${url}?size=full`)).statusCode).toBe(404)
    expect((await client().download(`${url}?size=full`)).statusCode).toBe(401)
    expect((await anna.download(`${url}?size=huge`)).statusCode).toBe(400)
    expect((await ben.upload(url, photo)).status).toBe(404)
    expect((await ben.call('DELETE', url)).status).toBe(404)
  })

  it('rejects files that aren\'t photos, and keeps the current image', async () => {
    const url = `/api/recipes/${recipeId}/image`
    const before = (await anna.call('GET', '/api/recipes')).body[0].image
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="9" height="9"/></svg>')
    expect((await anna.upload(url, svg)).body).toEqual({ error: 'imageInvalid' }) // Wrong type on purpose
    expect((await anna.upload(url, svg, 'image/svg+xml')).body).toEqual({ error: 'imageInvalid' })
    expect((await anna.upload(url, Buffer.from('not a photo'))).body).toEqual({ error: 'imageInvalid' })
    expect((await anna.upload(url, Buffer.alloc(MAX_IMAGE_BYTES + 1))).body).toEqual({ error: 'imageTooLarge' })
    expect((await anna.call('GET', '/api/recipes')).body[0].image).toBe(before)

    // Editing the recipe keeps its image. A new photo changes the version, and deleting removes it.
    const ingredients = [{ ...recipe().ingredients[0]!, foodId }]
    expect((await anna.call('PUT', `/api/recipes/${recipeId}`, recipe({ ingredients, shared: true }))).body.image).toBe(before)
    const png = await sharp({ create: { width: 20, height: 20, channels: 4, background: '#007a99' } }).png().toBuffer()
    expect((await anna.upload(url, png, 'image/png')).body.image).not.toBe(before)
    expect((await anna.call('DELETE', url)).status).toBe(200)
    expect((await anna.call('GET', '/api/recipes')).body[0].image).toBeNull()
    expect((await anna.download(`${url}?size=full`)).statusCode).toBe(404)
  })

  it('shares one shopping list and combines matching items', async () => {
    await ben.call('POST', '/api/shopping', { items: [
      { name: 'milk', amount: 250, unit: 'ml' }, { name: 'Milk', amount: 1, unit: 'pc' }, { name: 'Salt', amount: null, unit: null },
    ] })
    const list = (await anna.call('GET', '/api/shopping')).body
    expect(list.map((i: any) => [i.name, i.amount, i.unit])).toEqual([['Milk', 750, 'ml'], ['Milk', 1, 'pc'], ['Salt', null, null]])
    expect((await eve.call('GET', '/api/shopping')).body).toEqual([])
    expect((await eve.call('PATCH', `/api/shopping/${list[0].id}`, { checked: true })).status).toBe(404)
    expect((await eve.call('DELETE', `/api/shopping/${list[0].id}`)).status).toBe(404)
    await ben.call('PATCH', `/api/shopping/${list[0].id}`, { checked: true })
    await anna.call('DELETE', '/api/shopping/checked')
    expect((await ben.call('GET', '/api/shopping')).body).toHaveLength(2)
  })

  it('fills in a recipe from a link only for signed-in people and public pages', async () => {
    expect((await client().call('POST', '/api/recipes/from-link', { url: 'https://example.com/' })).status).toBe(401)
    expect((await anna.call('POST', '/api/recipes/from-link', { url: 'http://127.0.0.1:3000/api/health' })).body).toEqual({ error: 'linkFailed' })
    expect((await anna.call('POST', '/api/recipes/from-link', { url: 'javascript:alert(1)' })).body).toEqual({ error: 'urlInvalid' })
    expect((await anna.call('POST', '/api/recipes/from-link', {})).status).toBe(400)
  })

  it('ticks and unticks the whole shared list in one request', async () => {
    await eve.call('POST', '/api/shopping', { items: [{ name: 'Bread', amount: null, unit: null }] })
    const checkedOf = async (user: typeof anna) => (await user.call('GET', '/api/shopping')).body.map((i: any) => i.checked)
    expect((await anna.call('PATCH', '/api/shopping', { checked: 'yes' })).status).toBe(400)
    expect((await anna.call('PATCH', '/api/shopping', { checked: true })).status).toBe(200)
    expect(await checkedOf(ben)).toEqual([true, true])
    expect(await checkedOf(eve)).toEqual([false])
    expect((await ben.call('PATCH', '/api/shopping', { checked: false })).status).toBe(200)
    expect(await checkedOf(anna)).toEqual([false, false])
    const [bread] = (await eve.call('GET', '/api/shopping')).body
    await eve.call('DELETE', `/api/shopping/${bread.id}`)
  })

  it('plans meals privately and never loses an existing plan when it can\'t make a new one', async () => {
    const week = '/api/plan?from=2026-12-07&to=2026-12-13'
    const entry = { date: '2026-12-07', meal: 'dinner', recipeId, servings: 1 }
    expect((await eve.call('POST', '/api/plan', entry)).status).toBe(404)
    expect((await ben.call('POST', '/api/plan', entry)).status).toBe(200)
    expect((await anna.call('GET', week)).body).toEqual([])
    const options = { from: '2026-12-07', days: 7, target: 2000 }
    expect((await ben.call('POST', '/api/plan/generate', { ...options, meals: ['snack'] })).body).toEqual({ error: 'nothingToPlan' })
    const [kept] = (await ben.call('GET', week)).body
    expect(kept).toMatchObject(entry)
    expect((await eve.call('PATCH', `/api/plan/${kept.id}`, { servings: 2 })).status).toBe(404)
    expect((await ben.call('POST', '/api/plan/generate', { ...options, meals: ['lunch', 'snack'] })).body)
      .toEqual({ emptyMeals: ['snack'] })
    const plan = (await ben.call('GET', week)).body
    expect(plan).toHaveLength(7)
    expect(plan.every((e: any) => e.meal === 'lunch')).toBe(true)
  })

  it('undoes deleting a recipe for a day, with its plan entries', async () => {
    const { id } = (await anna.call('POST', '/api/recipes', recipe({ title: 'Undo me', shared: true }))).body
    const entry = { date: '2026-11-02', meal: 'lunch', recipeId: id, servings: 1 }
    await anna.call('POST', '/api/plan', entry)
    const planned = async () => (await anna.call('GET', '/api/plan?from=2026-11-02&to=2026-11-02')).body
    const seen = async (who: typeof anna) => (await who.call('GET', '/api/recipes')).body.some((r: any) => r.id === id)
    expect((await ben.call('DELETE', `/api/recipes/${id}`)).status).toBe(404)
    expect((await anna.call('DELETE', `/api/recipes/${id}`)).status).toBe(200)
    expect([await seen(anna), await seen(ben)]).toEqual([false, false])
    expect(await planned()).toEqual([])
    expect((await anna.call('PUT', `/api/recipes/${id}`, recipe())).status).toBe(404)
    expect((await anna.call('DELETE', `/api/recipes/${id}`)).status).toBe(404)
    expect((await anna.call('POST', `/api/recipes/${id}/cooked`)).status).toBe(404)
    expect((await ben.call('POST', `/api/recipes/${id}/restore`)).status).toBe(404)
    expect((await anna.call('POST', `/api/recipes/${id}/restore`)).status).toBe(200)
    expect(await seen(ben)).toBe(true)
    expect(await planned()).toMatchObject([entry])

    // After a day it can't be restored, and the next deletion removes it for good.
    await anna.call('DELETE', `/api/recipes/${id}`)
    await pool.query(`update recipes set deleted_at = now() - interval '2 days' where id = $1`, [id])
    expect((await anna.call('POST', `/api/recipes/${id}/restore`)).status).toBe(404)
    const next = (await anna.call('POST', '/api/recipes', recipe({ title: 'Next' }))).body.id
    await anna.call('DELETE', `/api/recipes/${next}`)
    expect((await pool.query('select 1 from recipes where id = $1', [id])).rowCount).toBe(0)

    // A food used only by deleted recipes can be deleted. Those recipes then go for good.
    const spare = (await anna.call('POST', '/api/foods', food({ name: 'Spare' }))).body.id
    const ingredients = [{ ...recipe().ingredients[0]!, foodId: spare }]
    const usesIt = (await anna.call('POST', '/api/recipes', recipe({ title: 'Uses spare', ingredients }))).body.id
    await anna.call('DELETE', `/api/recipes/${usesIt}`)
    expect((await anna.call('DELETE', `/api/foods/${spare}`)).status).toBe(200)
    expect((await anna.call('POST', `/api/recipes/${usesIt}/restore`)).status).toBe(404)
  })

  it('keeps favourites and cooking history for each person', async () => {
    const mine = async (who: typeof anna) => (await who.call('GET', '/api/recipes')).body.find((r: any) => r.id === recipeId)
    expect(await mine(ben)).toMatchObject({ favourite: false, lastCooked: null })
    expect((await ben.call('PUT', `/api/recipes/${recipeId}/favourite`, { favourite: true })).status).toBe(200)
    expect((await ben.call('PUT', `/api/recipes/${recipeId}/favourite`, { favourite: true })).status).toBe(200)
    expect((await ben.call('PUT', `/api/recipes/${recipeId}/favourite`, { favourite: 'yes' })).status).toBe(400)
    expect((await eve.call('PUT', `/api/recipes/${recipeId}/favourite`, { favourite: true })).status).toBe(404)
    const cooked = (await ben.call('POST', `/api/recipes/${recipeId}/cooked`)).body
    expect((await eve.call('POST', `/api/recipes/${recipeId}/cooked`)).status).toBe(404)
    expect(await mine(ben)).toMatchObject({ favourite: true, lastCooked: expect.any(String) })
    expect(await mine(anna)).toMatchObject({ favourite: false, lastCooked: null })
    expect((await anna.call('DELETE', `/api/cooked/${cooked.id}`)).status).toBe(404)
    expect((await ben.call('DELETE', `/api/cooked/${cooked.id}`)).status).toBe(200)
    // Unmarking today's "cooked" leaves earlier days and other people alone.
    await ben.call('POST', `/api/recipes/${recipeId}/cooked`)
    await anna.call('POST', `/api/recipes/${recipeId}/cooked`)
    const since = (when: Date) => `/api/recipes/${recipeId}/cooked?since=${encodeURIComponent(when.toISOString())}`
    expect((await ben.call('DELETE', `/api/recipes/${recipeId}/cooked?since=yesterday`)).status).toBe(400)
    expect((await eve.call('DELETE', since(new Date(0)))).status).toBe(404)
    expect((await ben.call('DELETE', since(new Date(Date.now() + 60_000)))).status).toBe(200)
    expect(await mine(ben)).toMatchObject({ lastCooked: expect.any(String) })
    expect((await ben.call('DELETE', since(new Date(Date.now() - 60_000)))).status).toBe(200)
    expect(await mine(ben)).toMatchObject({ lastCooked: null })
    expect(await mine(anna)).toMatchObject({ lastCooked: expect.any(String) })
    await anna.call('DELETE', since(new Date(0)))
    await ben.call('PUT', `/api/recipes/${recipeId}/favourite`, { favourite: false })
    expect(await mine(ben)).toMatchObject({ favourite: false, lastCooked: null })
  })

  it('keeps bookmarks for each person, apart from favourites', async () => {
    const mine = async (who: typeof anna) => (await who.call('GET', '/api/recipes')).body.find((r: any) => r.id === recipeId)
    expect(await mine(ben)).toMatchObject({ bookmarked: false })
    expect((await ben.call('PUT', `/api/recipes/${recipeId}/bookmark`, { bookmarked: true })).status).toBe(200)
    expect((await ben.call('PUT', `/api/recipes/${recipeId}/bookmark`, { bookmarked: true })).status).toBe(200)
    expect((await ben.call('PUT', `/api/recipes/${recipeId}/bookmark`, { bookmarked: 'yes' })).status).toBe(400)
    expect((await eve.call('PUT', `/api/recipes/${recipeId}/bookmark`, { bookmarked: true })).status).toBe(404)
    expect(await mine(ben)).toMatchObject({ bookmarked: true, favourite: false })
    expect(await mine(anna)).toMatchObject({ bookmarked: false })
    expect((await ben.call('PUT', `/api/recipes/${recipeId}/bookmark`, { bookmarked: false })).status).toBe(200)
    expect(await mine(ben)).toMatchObject({ bookmarked: false })
  })

  it('averages the ratings of everyone who can see a recipe, in half points from 1 to 5', async () => {
    const mine = async (who: typeof anna) => (await who.call('GET', '/api/recipes')).body.find((r: any) => r.id === recipeId)
    const rate = (who: typeof anna, rating: unknown) => who.call('PUT', `/api/recipes/${recipeId}/rating`, { rating })
    expect(await mine(ben)).toMatchObject({ rating: null, ratingCount: 0, myRating: null })
    for (const bad of [0.5, 5.5, 3.3, '4', undefined]) expect((await rate(ben, bad)).status).toBe(400)
    expect((await rate(eve, 4)).status).toBe(404)
    expect((await rate(ben, 4)).status).toBe(200)
    expect((await rate(ben, 4.5)).status).toBe(200) // Changes Ben's rating rather than adding one.
    expect((await rate(anna, 3)).status).toBe(200)
    expect(await mine(ben)).toMatchObject({ rating: 3.75, ratingCount: 2, myRating: 4.5 })
    expect(await mine(anna)).toMatchObject({ rating: 3.75, ratingCount: 2, myRating: 3 })
    expect((await rate(anna, null)).status).toBe(200)
    expect(await mine(anna)).toMatchObject({ rating: 4.5, ratingCount: 1, myRating: null })
    await rate(anna, 3)
    // When Anna leaves the household below, Ben's rating stops counting for her recipe.
  })

  it('lets the owner link a part of the ingredients to a sauce by hand, or to none', async () => {
    const part = (section: string, ...names: string[]) =>
      names.map((name) => ({ name, amount: null, unit: null, note: '', foodId: null, ignoreCalories: false, section }))
    const dish = (await anna.call('POST', '/api/recipes', recipe({ title: 'Bowl', shared: true,
      ingredients: [...part('', 'rice'), ...part('Omáčka:', 'mayo', 'sriracha')] }))).body
    const sauce = (await anna.call('POST', '/api/recipes', recipe({ title: 'Spicy mayo', category: 'sauce' }))).body
    const hidden = (await eve.call('POST', '/api/recipes', recipe({ title: 'Eve sauce', category: 'sauce' }))).body
    expect(dish.sauceLinks).toEqual([])
    const link = (who: typeof anna, body: object) => who.call('PUT', `/api/recipes/${dish.id}/sauce-link`, body)
    expect((await link(anna, { section: 'Omáčka:', sauceId: sauce.id })).status).toBe(200)
    expect((await link(anna, { section: 'Omáčka:', sauceId: null })).status).toBe(200) // Replaces the link.
    expect((await link(anna, { section: 'Omáčka:', sauceId: sauce.id })).status).toBe(200)
    expect((await link(anna, { section: 'Dip:', sauceId: sauce.id })).status).toBe(404) // No such part.
    expect((await link(anna, { section: 'Omáčka:', sauceId: dish.id })).status).toBe(400)
    expect((await link(anna, { section: 'Omáčka:', sauceId: hidden.id })).status).toBe(404)
    expect((await link(anna, { section: 'Omáčka:', sauceId: 'x' })).status).toBe(400)
    expect((await link(ben, { section: 'Omáčka:', sauceId: null })).status).toBe(404) // Only the owner.
    const mine = async (who: typeof anna) => (await who.call('GET', '/api/recipes')).body.find((r: any) => r.id === dish.id)
    expect((await mine(ben)).sauceLinks).toEqual([{ section: 'Omáčka:', sauceId: sauce.id }])
    // Back to the automatic match.
    const url = `/api/recipes/${dish.id}/sauce-link?section=${encodeURIComponent('Omáčka:')}`
    expect((await ben.call('DELETE', url)).status).toBe(404)
    expect((await anna.call('DELETE', url)).status).toBe(200)
    expect((await mine(anna)).sauceLinks).toEqual([])
    // A link goes with its part's heading when the recipe is edited.
    await link(anna, { section: 'Omáčka:', sauceId: null })
    const edited = (await anna.call('PUT', `/api/recipes/${dish.id}`, recipe({ title: 'Bowl', shared: true,
      ingredients: [...part('', 'rice'), ...part('Sauce:', 'mayo', 'sriracha')] }))).body
    expect(edited.sauceLinks).toEqual([])
    for (const [who, id] of [[anna, dish.id], [anna, sauce.id], [eve, hidden.id]] as const) await who.call('DELETE', `/api/recipes/${id}`)
  })

  it('puts removed shopping items back as they were', async () => {
    await anna.call('POST', '/api/shopping', { items: [{ name: 'Undo eggs', amount: 6, unit: 'pc' }, { name: 'Undo tea', amount: null, unit: null }] })
    const before = (await ben.call('GET', '/api/shopping')).body
    const eggs = before.find((i: any) => i.name === 'Undo eggs')
    const tea = before.find((i: any) => i.name === 'Undo tea')
    await ben.call('PATCH', `/api/shopping/${eggs.id}`, { checked: true })
    const ticked = (await anna.call('DELETE', '/api/shopping/checked')).body.removed
    expect(ticked).toMatchObject([{ name: 'Undo eggs', amount: 6, unit: 'pc', checked: true }])
    expect((await eve.call('DELETE', `/api/shopping/${tea.id}`)).status).toBe(404)
    const one = (await anna.call('DELETE', `/api/shopping/${tea.id}`)).body.removed
    expect(one).toMatchObject([{ name: 'Undo tea', amount: null, unit: null, checked: false }])
    expect((await ben.call('POST', '/api/shopping/restore', { items: [...ticked, ...one] })).status).toBe(200)
    const after = (await anna.call('GET', '/api/shopping')).body
    expect(after).toHaveLength(before.length)
    expect(after.find((i: any) => i.name === 'Undo eggs')).toMatchObject({ amount: 6, unit: 'pc', checked: true })
    expect(after.find((i: any) => i.name === 'Undo tea')).toMatchObject({ checked: false })
    expect((await eve.call('GET', '/api/shopping')).body.some((i: any) => i.name.startsWith('Undo'))).toBe(false)
    const invalid = { items: [{ name: 'X', amount: 1, unit: null, checked: false, createdAt: 'now' }] }
    expect((await anna.call('POST', '/api/shopping/restore', invalid)).status).toBe(400)
    for (const i of after.filter((x: any) => x.name.startsWith('Undo'))) await anna.call('DELETE', `/api/shopping/${i.id}`)
  })

  it('stops sharing when the owner leaves, and passes on ownership', async () => {
    await anna.call('POST', '/api/household/leave')
    expect((await ben.call('GET', '/api/recipes')).body).toEqual([])
    expect((await ben.call('GET', '/api/plan?from=2026-12-07&to=2026-12-13')).body).toEqual([])
    expect((await anna.call('GET', '/api/recipes')).body).toMatchObject([{ shared: false, rating: 3, ratingCount: 1, myRating: 3 }])
    expect((await ben.call('GET', '/api/household')).body.household.members).toEqual([{ id: ben.id, name: 'ben', role: 'owner' }])
    expect((await anna.call('GET', '/api/shopping')).body).toEqual([])
    // The last person to leave keeps the list.
    await ben.call('POST', '/api/household/leave')
    expect((await ben.call('GET', '/api/shopping')).body).toHaveLength(2)
  })

  it('turns a photo into ingredient names, using the names from the person\'s recipes', async () => {
    const owner = anna
    const ingredients = ['Vejce', 'mouka'].map((name) =>
      ({ name, amount: 1, unit: 'pc' as const, note: '', foodId: null, ignoreCalories: false, section: '' }))
    expect((await owner.call('POST', '/api/recipes', recipe({ ingredients }))).status).toBe(200)
    const photo = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#c84' } }).jpeg().toBuffer()
    const scan = (payload: Buffer) => owner.upload('/api/pantry/scan', payload, 'image/jpeg', 'POST')
    const result = async () => {
      for (let i = 0; i < 50; i++) {
        const { body } = await owner.call('GET', '/api/pantry/scan')
        if (body.scan?.done) return body.scan
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      throw new Error('The scan never finished')
    }

    expect((await client().upload('/api/pantry/scan', photo, 'image/jpeg', 'POST')).status).toBe(401)
    expect((await scan(photo)).body).toEqual({ error: 'scanNotSetUp' })

    // A stand-in for Ollama, answering like it does: one JSON object per line, the answer split up.
    const sent: any[] = []
    let answer = 200
    // Holds the answer back until the test lets it go, so it can look at a scan that is still running.
    let release = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    const ollama = createServer((req, res) => {
      let body = ''
      req.on('data', (chunk) => { body += chunk })
      req.on('end', async () => {
        await held
        expect(req.url).toBe('/api/chat')
        sent.push(JSON.parse(body))
        const content = JSON.stringify({ ingredients: ['vejce', 'Mouky', 'mléko', 'mléko', ' '] })
        res.writeHead(answer, { 'content-type': 'application/x-ndjson' })
        for (const [i, part] of [content.slice(0, 10), content.slice(10), ''].entries()) {
          res.write(`${JSON.stringify({ message: { role: 'assistant', content: part }, done: i === 2 })}\n`)
        }
        res.end()
      })
    })
    await new Promise<void>((resolve) => ollama.listen(0, '127.0.0.1', resolve))
    vi.stubEnv('OLLAMA_URL', `http://127.0.0.1:${(ollama.address() as AddressInfo).port}/`)
    try {
      expect((await owner.call('GET', '/api/pantry/scan')).body).toEqual({ scan: null })
      const started = await scan(photo)
      expect(started).toMatchObject({ status: 200, body: { done: false, phase: 'waiting' } })
      // One scan at a time per person.
      expect((await scan(photo)).body).toEqual({ error: 'scanRunning' })
      release()
      expect(await result()).toMatchObject({ id: started.body.id, done: true, ingredients: ['Vejce', 'mouka', 'mléko'] })
      expect(sent[0]).toMatchObject({ model: 'qwen3-vl:2b-instruct', stream: true, format: { type: 'object' } })
      expect(sent[0].messages[0].images).toHaveLength(1)
      expect(sent[0].messages[0].content).toContain('Vejce')
      // Other people don't see it, and once seen it's gone.
      expect((await ben.call('GET', '/api/pantry/scan')).body).toEqual({ scan: null })
      expect((await ben.call('DELETE', `/api/pantry/scan/${started.body.id}`)).status).toBe(200)
      expect((await owner.call('GET', '/api/pantry/scan')).body.scan).not.toBeNull()
      expect((await owner.call('DELETE', `/api/pantry/scan/${started.body.id}`)).status).toBe(200)
      expect((await owner.call('GET', '/api/pantry/scan')).body).toEqual({ scan: null })

      answer = 404
      await scan(photo)
      expect(await result()).toMatchObject({ done: true, error: 'scanModelMissing' })
      expect((await scan(Buffer.from('not a photo'))).body).toEqual({ error: 'imageInvalid' })

      // With a Gemini key, Gemini is asked instead.
      await owner.call('DELETE', `/api/pantry/scan/${(await result()).id}`)
      vi.stubEnv('GEMINI_API_KEY', 'test-key')
      const asked: { url: string; headers: any; body: any }[] = []
      let geminiStatus = 200
      // Status by model; the main one can be overloaded while the fallback answers.
      let mainStatus: number | null = null
      geminiRetry.delaysMs = [1, 1]
      const realFetch = globalThis.fetch
      vi.stubGlobal('fetch', async (url: string | URL | Request, init?: RequestInit) => {
        if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) return realFetch(url, init)
        asked.push({ url: String(url), headers: init?.headers, body: JSON.parse(String(init?.body)) })
        const text = 'Here you go: {"ingredients": ["Vejce", "máslo"]}'
        const status = mainStatus !== null && String(url).includes('gemini-3.5-flash-lite') ? mainStatus : geminiStatus
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status })
      })
      await scan(photo)
      expect(await result()).toMatchObject({ done: true, ingredients: ['Vejce', 'máslo'] })
      expect(asked[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent')
      expect(asked[0]!.headers).toMatchObject({ 'x-goog-api-key': 'test-key' })
      expect(asked[0]!.body.contents[0].parts[0].inlineData).toMatchObject({ mimeType: 'image/jpeg' })
      await owner.call('DELETE', `/api/pantry/scan/${(await result()).id}`)
      // Overloaded: asked 3 times, then the fallback model answers.
      mainStatus = 503
      asked.length = 0
      await scan(photo)
      expect(await result()).toMatchObject({ done: true, ingredients: ['Vejce', 'máslo'] })
      expect(asked.map((a) => a.url.split('/models/')[1])).toEqual([
        ...Array(3).fill('gemini-3.5-flash-lite:generateContent'), 'gemini-3.1-flash-lite:generateContent'])
      await owner.call('DELETE', `/api/pantry/scan/${(await result()).id}`)
      geminiStatus = 503
      await scan(photo)
      expect(await result()).toMatchObject({ done: true, error: 'scanOverloaded' })
      await owner.call('DELETE', `/api/pantry/scan/${(await result()).id}`)
      mainStatus = null
      geminiStatus = 429
      await scan(photo)
      expect(await result()).toMatchObject({ done: true, error: 'scanLimit' })
      expect(sent).toHaveLength(2) // Ollama wasn't asked.
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
      ollama.close()
    }
  })

  it('accepts passwords from MIN_PASSWORD_LENGTH characters', async () => {
    const short = 'x'.repeat(MIN_PASSWORD_LENGTH - 1)
    const ok = 'y'.repeat(MIN_PASSWORD_LENGTH)
    const tooShort = await client().call('POST', '/api/auth/register', { name: 'S', email: 's@example.com', password: short })
    expect(tooShort).toMatchObject({ status: 400, body: { error: 'invalid' } })
    const user = await register('min', (await anna.call('POST', '/api/household', { name: 'Min' })).status === 200
      ? (await anna.call('POST', '/api/household/invites')).body.code : '')
    expect((await user.call('POST', '/api/me/password', { current: 'correct horse', next: short })).status).toBe(400)
    expect((await user.call('POST', '/api/me/password', { current: 'correct horse', next: ok })).status).toBe(200)
  })

  it('signs out other devices when the password changes', async () => {
    const other = client((await client().call('POST', '/api/auth/login',
      { email: 'anna@example.com', password: 'correct horse' })).cookie)
    expect((await anna.call('POST', '/api/me/password', { current: 'nope', next: 'new password!' })).body).toEqual({ error: 'badPassword' })
    const changed = await anna.call('POST', '/api/me/password', { current: 'correct horse', next: 'new password!' })
    expect((await other.call('GET', '/api/me')).status).toBe(401)
    expect((await client(changed.cookie).call('GET', '/api/me')).status).toBe(200)
  })

  it('explains when the USDA key is missing', async () => {
    expect((await ben.call('GET', '/api/food-search?source=usda&q=rice')).body).toEqual({ error: 'usdaKeyMissing' })
  })
})

describe('food database results', () => {
  it('reads USDA energy, falling back to the Atwater value', () => {
    const item = (id: number) => ({ fdcId: 1, description: 'Rice', foodNutrients: [{ nutrientId: id, value: 130.04 }] })
    expect(fromUsda(item(1008))).toMatchObject({ kcal: 130, protein: null, source: 'usda', sourceId: '1' })
    expect(fromUsda(item(2047))).toMatchObject({ kcal: 130 })
    expect(fromUsda(item(1003))).toBeNull()
  })
  it('reads Open Food Facts, converts kJ and skips items without energy', () => {
    const item = { code: '1', product_name: 'Tvaroh', brands: ['xx:Milko'] }
    expect(fromOpenFoodFacts({ ...item, nutriments: { 'energy-kcal_100g': 67 } }))
      .toMatchObject({ name: 'Tvaroh (Milko)', kcal: 67, basis: 'g' })
    expect(fromOpenFoodFacts({ ...item, product_quantity_unit: 'ml', nutriments: { energy_100g: 418.4 } }))
      .toMatchObject({ kcal: 100, basis: 'ml' })
    expect(fromOpenFoodFacts({ ...item, nutriments: {} })).toBeNull()
  })
})

