// Saves a recipe from a JSON file into someone's account. The /youtube-recipe command uses it.
// Usage: node server/src/importRecipe.ts [--email someone@example.com] [--replace] [--dry-run] < recipe.json
//        node server/src/importRecipe.ts [--email someone@example.com] --account
//
// The JSON has the same fields as the recipe form, but ingredients are written as lines such as
// "1/4 tsp garlic powder" or "salt, to taste". They are converted the same way as text pasted into
// the form, and linked to saved foods with the same name. "image" may be a YouTube thumbnail link.
// --email can be left out when there is only one account. A recipe from the same link is only
// overwritten with --replace. --dry-run shows the result without saving anything. --account prints
// the account's email and the language chosen in its Settings (null if never chosen), as JSON.
import { normalize, parseIngredient, type RecipeInput } from '@myrecipes/shared'
import { z } from 'zod'
import { pool } from './db.ts'
import { MAX_IMAGE_BYTES, storeImage } from './images.ts'
import { recipeInput, saveRecipe } from './recipes.ts'

const file = z.object({
  title: z.string(), category: z.string(), meals: z.array(z.string()).default([]), tags: z.array(z.string()).default([]),
  servings: z.number(), minutes: z.number().int().nullable().default(null), sourceUrl: z.string().nullable().default(null),
  steps: z.array(z.string()), ingredients: z.array(z.string()).min(1), shared: z.boolean().default(false),
  image: z.string().nullable().default(null),
})
// Only YouTube's image server, so the file can't make the server fetch other addresses.
const IMAGE_HOST = 'i.ytimg.com'

function option(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i < 0 ? undefined : process.argv[i + 1]
}

async function owner(email: string | undefined): Promise<{ id: string, email: string, language: string | null }> {
  const { rows } = await pool.query('select id, email, language from users where $1::text is null or email = $1',
    [email?.trim().toLowerCase() ?? null])
  if (rows.length === 1) return rows[0]
  throw new Error(email ? 'No account uses that email address.' : 'There are several accounts, so add --email.')
}

async function download(link: string): Promise<Buffer> {
  const url = new URL(link)
  if (url.protocol !== 'https:' || url.hostname !== IMAGE_HOST) throw new Error(`Images can only come from ${IMAGE_HOST}.`)
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error(`The image could not be downloaded (${res.status}).`)
  const data = Buffer.from(await res.arrayBuffer())
  if (data.length > MAX_IMAGE_BYTES) throw new Error('The image is too large.')
  return data
}

async function main() {
  if (process.argv.includes('--account')) {
    const { email, language } = await owner(option('--email'))
    console.log(JSON.stringify({ email, language }))
    return
  }
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
  const draft = file.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  const user = await owner(option('--email'))
  const { rows: foods } = await pool.query('select id, name from foods where user_id = $1', [user.id])

  const parsed = draft.ingredients.filter((l) => !l.trim().endsWith(':')).flatMap((l) => parseIngredient(l) ?? [])
  const input: RecipeInput = recipeInput.parse({
    ...draft,
    ingredients: parsed.map(({ converted: _, ...p }) => ({
      ...p, foodId: foods.find((f) => normalize(f.name) === normalize(p.name))?.id ?? null,
    })),
  })

  console.log(`${input.title} — ${input.servings} portions, ${input.category}, for ${user.email} (language: ${user.language ?? 'not set'})`)
  for (const [n, p] of parsed.entries()) {
    const i = input.ingredients[n]!
    console.log(`  ${i.amount ?? ''} ${i.unit ?? ''} ${i.name}${i.note ? `, ${i.note}` : ''}`.replace(/ {2,}/g, ' ') +
      [p.converted && ' [converted]', i.foodId && ' [linked food]', i.ignoreCalories && ' [no calories]'].filter(Boolean).join(''))
  }
  if (process.argv.includes('--dry-run')) return

  const existing = input.sourceUrl ? (await pool.query(
    'select id from recipes where owner_id = $1 and source_url = $2 limit 1', [user.id, input.sourceUrl])).rows[0]?.id : undefined
  if (existing && !process.argv.includes('--replace')) {
    throw new Error(`A recipe from this link already exists: /recipes/${existing}\nRun again with --replace to overwrite it.`)
  }
  const recipe = await saveRecipe(user.id, input, existing ?? null)
  if (draft.image) {
    try {
      await storeImage(user.id, recipe.id, await download(draft.image))
    } catch (err) {
      console.warn(`Saved without an image: ${(err as Error).message}`)
    }
  }
  console.log(`${existing ? 'Updated' : 'Saved'}: /recipes/${recipe.id}`)
}

try {
  await main()
} catch (err) {
  console.error(err instanceof z.ZodError ? `The recipe is not valid:\n${z.prettifyError(err)}` : (err as Error).message)
  process.exitCode = 1
} finally {
  await pool.end()
}
