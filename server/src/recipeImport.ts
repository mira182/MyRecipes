// Turns a recipe file, as written by the /youtube-recipe command, into a saved recipe.
// Used by the import API (with an import key) and by importRecipe.ts (on the server itself).
// An ingredient can be a line, or { "line": …, "foodId": … } to link one of the account's saved foods.
//
// The file has the same fields as the recipe form, but ingredients are written as lines such as
// "1/4 tsp garlic powder" or "salt, to taste". They are converted the same way as text pasted into
// the form, and linked to saved foods with the same name. A line ending in a colon, such as "Sauce:",
// titles the part of the recipe that the ingredients after it belong to. "image" may be a YouTube
// thumbnail link.
import { normalize, parseIngredient, type RecipeInput } from '@myrecipes/shared'
import { z } from 'zod'
import { pool } from './db.ts'
import { MAX_IMAGE_BYTES, storeImage } from './images.ts'
import { recipeInput, saveRecipe } from './recipes.ts'

export const recipeFile = z.object({
  title: z.string(), category: z.string(), meals: z.array(z.string()).default([]), tags: z.array(z.string()).default([]),
  servings: z.number(), minutes: z.number().int().nullable().default(null), sourceUrl: z.string().nullable().default(null),
  steps: z.array(z.string()),
  // A line, or a line with one of the account's saved foods, which gives it calories.
  ingredients: z.array(z.union([z.string(), z.object({ line: z.string(), foodId: z.uuid() })])).min(1),
  shared: z.boolean().default(false),
  image: z.string().nullable().default(null),
})
// Only YouTube's image server, so the file can't make the server fetch other addresses.
const IMAGE_HOST = 'i.ytimg.com'

export interface ImportUser { id: string, email: string, language: string | null, calorieFree: string[] }
export interface ImportResult {
  /** A heading line, then one line per ingredient as it will be stored. */
  lines: string[]
  /** Set unless it was a dry run. */
  saved?: { path: string, updated: boolean }
  warning?: string
}

/** A recipe from the same link exists, and `replace` wasn't asked for. */
export class AlreadyImported extends Error {
  path: string
  constructor(path: string) {
    super(`A recipe from this link already exists: ${path}`)
    this.path = path
  }
}

/** An ingredient's foodId isn't one of the account's saved foods. */
export class UnknownFood extends Error {
  constructor(ingredient: string) {
    super(`The food linked to "${ingredient}" isn't one of this account's saved foods.`)
  }
}

/** Explains a ZodError from `importRecipe` in a few readable lines. */
export const invalidMessage = (err: z.ZodError) => `The recipe is not valid:\n${z.prettifyError(err)}`

async function download(link: string): Promise<Buffer> {
  const url = new URL(link)
  if (url.protocol !== 'https:' || url.hostname !== IMAGE_HOST) throw new Error(`Images can only come from ${IMAGE_HOST}.`)
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error(`The image could not be downloaded (${res.status}).`)
  const data = Buffer.from(await res.arrayBuffer())
  if (data.length > MAX_IMAGE_BYTES) throw new Error('The image is too large.')
  return data
}

/** Throws a ZodError if the file isn't valid, and AlreadyImported for a repeated link without `replace`. */
export async function importRecipe(user: ImportUser, value: unknown, options: { dryRun?: boolean, replace?: boolean } = {}): Promise<ImportResult> {
  const draft = recipeFile.parse(value)
  const { rows: foods } = await pool.query('select id, name from foods where user_id = $1', [user.id])

  // A line ending in a colon, such as "Sauce:", titles the ingredients after it.
  let section = ''
  const parsed = draft.ingredients
    .map((entry) => typeof entry === 'string' ? { line: entry, foodId: null } : entry)
    .flatMap(({ line, foodId }) => {
      if (line.trim().endsWith(':')) {
        section = line.trim().slice(0, -1).trim()
        return []
      }
      const p = parseIngredient(line, user.calorieFree)
      return p ? [{ ...p, foodId, section }] : []
    })
  for (const p of parsed) {
    if (p.foodId && !foods.some((f) => f.id === p.foodId)) throw new UnknownFood(p.name)
  }
  const input: RecipeInput = recipeInput.parse({
    ...draft,
    ingredients: parsed.map(({ converted: _, ...p }) => ({
      ...p, foodId: p.foodId ?? foods.find((f) => normalize(f.name) === normalize(p.name))?.id ?? null,
    })),
  })

  const lines = [`${input.title} — ${input.servings} portions, ${input.category}, for ${user.email} (language: ${user.language ?? 'not set'})`]
  for (const [n, p] of parsed.entries()) {
    const i = input.ingredients[n]!
    if (i.section && i.section !== input.ingredients[n - 1]?.section) lines.push(` ${i.section}:`)
    const food = foods.find((f) => f.id === i.foodId)
    const indent = i.section ? '   ' : ' '
    lines.push(indent + `${i.amount ?? ''} ${i.unit ?? ''} ${i.name}${i.note ? `, ${i.note}` : ''}`.trim().replace(/ {2,}/g, ' ') +
      [p.converted && ' [converted]', food && ` [food: ${food.name}]`, i.ignoreCalories && ' [no calories]'].filter(Boolean).join(''))
  }
  if (options.dryRun) return { lines }

  // A dish's sauce is also saved as a recipe of its own, from the same link, so a link can have one
  // sauce and one other recipe. The same title is the same recipe, even if it moved to or from sauces.
  const existing: string | undefined = input.sourceUrl ? (await pool.query(
    `select id from recipes where owner_id = $1 and deleted_at is null and source_url = $2
       and ((category = 'sauce') = $3 or title = $4)
     order by (title = $4) desc limit 1`,
    [user.id, input.sourceUrl, input.category === 'sauce', input.title])).rows[0]?.id : undefined
  if (existing && !options.replace) throw new AlreadyImported(`/recipes/${existing}`)
  const recipe = await saveRecipe(user.id, input, existing ?? null)
  const result: ImportResult = { lines, saved: { path: `/recipes/${recipe.id}`, updated: Boolean(existing) } }
  if (draft.image) {
    try {
      await storeImage(user.id, recipe.id, await download(draft.image))
    } catch (err) {
      result.warning = `Saved without an image: ${(err as Error).message}`
    }
  }
  return result
}
