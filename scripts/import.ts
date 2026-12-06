// Saves a recipe file into your account in the app over HTTPS, for the /youtube-recipe command.
// Usage: node --env-file-if-exists=.env scripts/import.ts [--dry-run] [--replace] < recipe.json
//        node --env-file-if-exists=.env scripts/import.ts --account
//        node --env-file-if-exists=.env scripts/import.ts --foods
//        node --env-file-if-exists=.env scripts/import.ts --search usda|off "<food name>"
//        node --env-file-if-exists=.env scripts/import.ts --save-food < food.json
//        node --env-file-if-exists=.env scripts/import.ts --save-food-from usda|off "<food name>" <n> --name "<name>" [--pc <g>] [--density <g/ml>]
//        node --env-file-if-exists=.env scripts/import.ts --untranslated
//        node --env-file-if-exists=.env scripts/import.ts --save-translation < translation.json
//
// Needs IMPORT_URL (the app's address, such as https://recipes.example.com) and IMPORT_KEY (made in
// the app's Settings, under Import key), in .env or as environment variables. The file's format is described in
// server/src/recipeImport.ts. --dry-run shows each ingredient as it will be stored, without saving.
// A recipe from the same link is only overwritten with --replace. --account prints the key's account
// and the language chosen in its Settings (null if never chosen), as JSON.
//
// Foods give ingredients calories. --foods prints the account's saved foods. --search looks a food up
// in USDA FoodData Central (basic foods, in English) or Open Food Facts (packaged products), the same
// as the Foods page, and prints one numbered line per result: name, kcal per 100 g or ml, density and
// piece weight. --save-food saves one food, such as a search result, and prints it with its id.
// --save-food-from runs the same search and saves result <n> under a new name in one step, with the
// piece weight (--pc) and the density (--density, kept if the result has one) when given.
//
// For /translate-recipes: --untranslated prints, as JSON, the recipes the account can see (its
// household's included) that need a translation, and --save-translation saves one. Its format is in
// server/src/translations.ts: { "id", "hash", "language", "translations": [...] }.

const base = process.env.IMPORT_URL?.replace(/\/+$/, '')
const key = process.env.IMPORT_KEY?.trim()

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}/api${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(60_000),
  }).catch(() => {
    throw new Error(`Couldn't reach ${base}. Check IMPORT_URL, and in a cloud session that its network access allows this address.`)
  })
  const data = await res.json().catch(() => null)
  if (res.ok) return data
  if (data?.error === 'badKey') throw new Error('The app refused IMPORT_KEY. Create a new key in the app\'s Settings, under Import key.')
  if (data?.error === 'usdaKeyMissing') throw new Error('The app has no USDA key, so only --search off works.')
  if (data?.error === 'searchBusy' || data?.error === 'searchFailed') throw new Error('The food search is unavailable or busy. Try again in a minute.')
  if (data?.error === 'changed') throw new Error('The recipe was edited since --untranslated read it. Run --untranslated again and translate its new text.')
  if (data?.error === 'exists') throw new Error(`${data.message}\nRun again with --replace to overwrite it.`)
  throw new Error(data?.message ?? `The app answered ${res.status}${data?.error ? ` (${data.error})` : ''}.`)
}

interface Found { name: string, basis: string, kcal: number, density: number | null, pieceGrams: number | null }

async function searchFoods(source: string | undefined, query: string | undefined): Promise<Found[]> {
  if (!['usda', 'off'].includes(source ?? '') || !query) throw new Error('Search with usda "<food>" or off "<food>".')
  return call('GET', `/import/food-search?${new URLSearchParams({ source: source!, q: query })}`)
}

/** The value after a flag such as --name, if given. */
function option(flag: string): string | undefined {
  const i = process.argv.indexOf(flag)
  return i >= 0 ? process.argv[i + 1] : undefined
}

async function stdin(): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function main() {
  if (!base || !key) {
    throw new Error('Set IMPORT_URL and IMPORT_KEY, in .env or as environment variables. Create the key in the app\'s Settings, under Import key.')
  }
  if (process.argv.includes('--account')) {
    console.log(JSON.stringify(await call('GET', '/import/account')))
    return
  }
  if (process.argv.includes('--foods')) {
    const foods = await call('GET', '/import/foods')
    console.log(JSON.stringify(foods.map(({ id, name, basis, kcal, density, pieceGrams }: Record<string, unknown>) =>
      ({ id, name, basis, kcal, density, pieceGrams }))))
    return
  }
  if (process.argv.includes('--untranslated')) {
    console.log(JSON.stringify(await call('GET', '/import/translations'), null, 1))
    return
  }
  const search = process.argv.indexOf('--search')
  if (search >= 0) {
    const [source, query] = process.argv.slice(search + 1)
    const results = await searchFoods(source, query)
    if (!results.length) console.log('No results.')
    results.forEach((r, i) => console.log(`${i}  ${r.name}  ${r.kcal} kcal/100 ${r.basis}` +
      `${r.density != null ? `  density ${r.density}` : ''}${r.pieceGrams != null ? `  piece ${r.pieceGrams} g` : ''}`))
    return
  }
  const from = process.argv.indexOf('--save-food-from')
  if (from >= 0) {
    const [source, query, n] = process.argv.slice(from + 1)
    const name = option('--name')
    if (!name || !n || !/^\d+$/.test(n)) {
      throw new Error('Use --save-food-from usda|off "<food>" <n> --name "<name>" [--pc <g>] [--density <g/ml>].')
    }
    const result = (await searchFoods(source, query))[Number(n)]
    if (!result) throw new Error(`The search has no result ${n}.`)
    const pc = option('--pc'), density = option('--density')
    const food = await call('POST', '/import/foods', {
      ...result, name,
      ...(pc ? { pieceGrams: Number(pc) } : {}),
      ...(density && result.density == null ? { density: Number(density) } : {}),
    })
    console.log(`${food.id}  ${food.name}  (from: ${result.name}, ${food.kcal} kcal/100 ${food.basis}` +
      `${food.density != null ? `, density ${food.density}` : ''}${food.pieceGrams != null ? `, piece ${food.pieceGrams} g` : ''})`)
    return
  }
  const input = await stdin()
  if (process.argv.includes('--save-translation')) {
    const { id, ...body } = input as { id?: string }
    if (typeof id !== 'string') throw new Error('The translation file needs the recipe\'s "id".')
    const result = await call('PUT', `/import/translations/${encodeURIComponent(id)}`, body)
    console.log(`Saved ${result.saved.join(', ') || 'the language only'}: ${base}/recipes/${id}`)
    return
  }
  if (process.argv.includes('--save-food')) {
    const food = await call('POST', '/import/foods', input).catch((err: Error) => {
      throw new Error(err.message.includes('(invalid)') ? 'The food is not valid. It needs the fields of a --search result.' : err.message)
    })
    console.log(JSON.stringify(food))
    return
  }
  const result = await call('POST', '/import', {
    recipe: input,
    dryRun: process.argv.includes('--dry-run'),
    replace: process.argv.includes('--replace'),
  })
  console.log(result.lines.join('\n'))
  if (result.warning) console.warn(result.warning)
  if (result.saved) console.log(`${result.saved.updated ? 'Updated' : 'Saved'}: ${base}${result.saved.path}`)
}

try {
  await main()
} catch (err) {
  console.error((err as Error).message)
  process.exitCode = 1
}
