// Saves a recipe file into your account in the app over HTTPS, for the /youtube-recipe command.
// Usage: node --env-file-if-exists=.env scripts/import.ts [--dry-run] [--replace] < recipe.json
//        node --env-file-if-exists=.env scripts/import.ts --account
//        node --env-file-if-exists=.env scripts/import.ts --foods
//        node --env-file-if-exists=.env scripts/import.ts --search usda|off "<food name>"
//        node --env-file-if-exists=.env scripts/import.ts --save-food < food.json
//
// Needs IMPORT_URL (the app's address, such as https://recipes.example.com) and IMPORT_KEY (made in
// the app's Settings, under Import key), in .env or as environment variables. The file's format is described in
// server/src/recipeImport.ts. --dry-run shows each ingredient as it will be stored, without saving.
// A recipe from the same link is only overwritten with --replace. --account prints the key's account
// and the language chosen in its Settings (null if never chosen), as JSON.
//
// Foods give ingredients calories. --foods prints the account's saved foods. --search looks a food up
// in USDA FoodData Central (basic foods, in English) or Open Food Facts (packaged products), the same
// as the Foods page. --save-food saves one food, such as a search result, and prints it with its id.
// All three print JSON.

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
  if (data?.error === 'exists') throw new Error(`${data.message}\nRun again with --replace to overwrite it.`)
  throw new Error(data?.message ?? `The app answered ${res.status}${data?.error ? ` (${data.error})` : ''}.`)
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
  const search = process.argv.indexOf('--search')
  if (search >= 0) {
    const [source, query] = process.argv.slice(search + 1)
    if (!['usda', 'off'].includes(source ?? '') || !query) throw new Error('Use --search usda "<food>" or --search off "<food>".')
    const params = new URLSearchParams({ source: source!, q: query })
    console.log(JSON.stringify(await call('GET', `/import/food-search?${params}`), null, 1))
    return
  }
  const input = await stdin()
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
