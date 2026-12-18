import type { FastifyInstance } from 'fastify'
import { CATEGORIES, FOOD_CATEGORIES, FOOD_SOURCES, MEALS, UNITS, normalize, recipeText, type Food, type Recipe, type RecipeInput } from '@myrecipes/shared'
import { z } from 'zod'
import { pool, transaction, type Db } from './db.ts'
import { searchFoods } from './foodSearch.ts'
import { householdId } from './households.ts'
import { HttpError, idFrom, mustAffect, parse } from './http.ts'
import { currentTranslations } from './translations.ts'

const text = (max: number) => z.string().trim().min(1).max(max)
const positive = (max: number) => z.number().positive().max(max)
const macro = z.number().min(0).max(100).nullable()

export const foodInput = z.object({
  name: text(200), basis: z.enum(['g', 'ml']), kcal: z.number().min(0).max(1000),
  protein: macro, carbs: macro, fat: macro,
  density: positive(25).nullable(), pieceGrams: positive(50000).nullable(),
  source: z.enum(FOOD_SOURCES), sourceId: z.string().max(100).nullable(),
  category: z.enum(FOOD_CATEGORIES).nullable().default(null),
})

const ingredientInput = z.object({
  name: text(200), amount: positive(1_000_000).nullable(), unit: z.enum(UNITS).nullable(),
  note: z.string().trim().max(500), foodId: z.uuid().nullable(), ignoreCalories: z.boolean(),
  section: z.string().trim().max(100).default(''),
}).refine((i) => (i.amount === null) === (i.unit === null))

export const recipeInput = z.object({
  title: text(200), category: z.enum(CATEGORIES),
  meals: z.array(z.enum(MEALS)).max(4).transform((m) => [...new Set(m)]),
  tags: z.array(text(40)).max(30).transform((tags) => [...new Map(tags.map((t) => [normalize(t), t])).values()]),
  servings: positive(1000), minutes: z.number().int().min(1).max(100_000).nullable(),
  // Only web links: a javascript: link would be a way to attack people it's shared with.
  sourceUrl: z.url({ protocol: /^https?$/ }).max(2000).nullable(),
  steps: z.array(text(5000)).max(100), shared: z.boolean(),
  ingredients: z.array(ingredientInput).min(1).max(200),
})

const FOOD = (f: string) => `'id', ${f}.id, 'name', ${f}.name, 'basis', ${f}.basis, 'kcal', ${f}.kcal,
  'protein', ${f}.protein, 'carbs', ${f}.carbs, 'fat', ${f}.fat, 'density', ${f}.density,
  'pieceGrams', ${f}.piece_grams, 'source', ${f}.source, 'sourceId', ${f}.source_id, 'category', ${f}.category`

/**
 * SQL for the recipes user $1 can see: their own, plus those shared with their current household.
 * Deleted recipes, kept for a day so the deletion can be undone, are left out.
 */
export const VISIBLE = `(r.deleted_at is null and (r.owner_id = $1 or r.household_id =
  (select household_id from household_members where user_id = $1)))`

/**
 * SQL for ratings (x) of recipe r that count: by people who can still see it, its owner and the members
 * of the household it's shared with. A rating by someone who left the household stops counting.
 */
const CAN_RATE = `(x.user_id = r.owner_id or x.user_id in
  (select m.user_id from household_members m where m.household_id = r.household_id))`
const ratingInput = z.object({
  rating: z.number().min(1).max(5).refine((n) => Number.isInteger(n * 2), 'Half points only').nullable(),
})
const sauceLinkInput = z.object({ section: text(100), sauceId: z.uuid().nullable() })

/** How long a deleted recipe can still be restored. */
const RESTORABLE = `interval '1 day'`
/** Removes deleted recipes for good once they can no longer be restored. */
const purgeDeleted = (db: Db) => db.query(`delete from recipes where deleted_at < now() - ${RESTORABLE}`)

export async function visibleRecipes(db: Db, userId: string, id?: string): Promise<Recipe[]> {
  const { rows } = await db.query(
    `select r.id, r.owner_id as "ownerId", u.name as "ownerName", r.household_id is not null as shared,
       r.title, r.category, r.meals, r.tags, r.servings, r.minutes, r.source_url as "sourceUrl", r.steps,
       r.updated_at as "updatedAt", r.language,
       (select version from recipe_images m where m.recipe_id = r.id) as image,
       exists (select 1 from recipe_favourites v where v.user_id = $1 and v.recipe_id = r.id) as favourite,
       exists (select 1 from recipe_bookmarks b where b.user_id = $1 and b.recipe_id = r.id) as bookmarked,
       (select max(c.cooked_at) from recipe_cooked c where c.user_id = $1 and c.recipe_id = r.id) as "lastCooked",
       (select avg(x.half_points)::float8 / 2 from recipe_ratings x where x.recipe_id = r.id and ${CAN_RATE}) as rating,
       (select count(*)::int from recipe_ratings x where x.recipe_id = r.id and ${CAN_RATE}) as "ratingCount",
       (select x.half_points::float8 / 2 from recipe_ratings x where x.recipe_id = r.id and x.user_id = $1) as "myRating",
       coalesce((
         select json_agg(json_build_object('section', l.section, 'sauceId', l.sauce_id) order by l.section)
         from recipe_sauce_links l where l.recipe_id = r.id
       ), '[]') as "sauceLinks",
       coalesce((
         select json_agg(json_build_object(
           'name', i.name, 'amount', i.amount, 'unit', i.unit, 'note', i.note, 'foodId', i.food_id,
           'ignoreCalories', i.ignore_calories, 'section', i.section,
           'food', case when f.id is null then null else json_build_object(${FOOD('f')}) end) order by i.position)
         from recipe_ingredients i left join foods f on f.id = i.food_id where i.recipe_id = r.id
       ), '[]') as ingredients,
       coalesce((
         select json_agg(json_build_object('language', t.language, 'title', t.title, 'ingredients', t.ingredients,
           'steps', t.steps, 'tags', t.tags, 'hash', t.text_hash) order by t.language)
         from recipe_translations t where t.recipe_id = r.id
       ), '[]') as translations
     from recipes r join users u on u.id = r.owner_id
     where ${VISIBLE} and ($2::uuid is null or r.id = $2)
     order by lower(r.title), r.id`, [userId, id ?? null])
  return rows.map((r) => ({ ...r, translations: currentTranslations(recipeText(r), r.language, r.translations) }))
}

export async function assertVisible(db: Db, userId: string, recipeId: string) {
  mustAffect(await db.query(`select 1 from recipes r where ${VISIBLE} and r.id = $2`, [userId, recipeId]))
}

export async function saveRecipe(userId: string, input: RecipeInput, id: string | null): Promise<Recipe> {
  return transaction(async (db) => {
    const household = input.shared ? await householdId(db, userId) : null
    if (input.shared && !household) throw new HttpError(400, 'noHousehold')
    // Only your own foods can be linked. Otherwise, guessing an id would reveal someone else's.
    const foodIds = [...new Set(input.ingredients.flatMap((i) => i.foodId ?? []))]
    const own = await db.query('select id from foods where user_id = $1 and id = any($2) for share', [userId, foodIds])
    if (own.rowCount !== foodIds.length) throw new HttpError(400, 'invalid')

    const values = [userId, household, input.title, input.category, input.meals, input.tags, input.servings,
      input.minutes, input.sourceUrl, input.steps]
    const saved = id
      ? await db.query(
        `update recipes set household_id = $2, title = $3, category = $4, meals = $5, tags = $6, servings = $7,
           minutes = $8, source_url = $9, steps = $10, updated_at = now()
         where owner_id = $1 and id = $11 and deleted_at is null returning id`, [...values, id])
      : await db.query(
        `insert into recipes (owner_id, household_id, title, category, meals, tags, servings, minutes, source_url, steps)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`, values)
    mustAffect(saved)
    const recipeId: string = saved.rows[0].id
    await db.query('delete from recipe_ingredients where recipe_id = $1', [recipeId])
    for (const [position, i] of input.ingredients.entries()) {
      await db.query(
        `insert into recipe_ingredients (recipe_id, position, name, amount, unit, note, food_id, ignore_calories, section)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [recipeId, position, i.name, i.amount, i.unit, i.note, i.foodId, i.ignoreCalories, i.section])
    }
    // A sauce link set by hand belongs to a part's heading, so it goes when the heading does.
    await db.query(
      `delete from recipe_sauce_links l where l.recipe_id = $1
       and not exists (select 1 from recipe_ingredients i where i.recipe_id = $1 and i.section = l.section)`, [recipeId])
    return (await visibleRecipes(db, userId, recipeId))[0]!
  })
}

const FOOD_COLUMNS = ['name', 'basis', 'kcal', 'protein', 'carbs', 'fat', 'density', 'piece_grams', 'source', 'source_id', 'category']
const foodValues = (body: unknown) => {
  const f = parse(foodInput, body)
  return [f.name, f.basis, f.kcal, f.protein, f.carbs, f.fat, f.density, f.pieceGrams, f.source, f.sourceId, f.category]
}

export const foodSearchLimit = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }
/** Throws HttpError 400 unless the query has a valid source and at least 2 characters. */
export function searchQuery(query: unknown): ['usda' | 'off', string] {
  const q = parse(z.object({ source: z.enum(['usda', 'off']), q: text(100).pipe(z.string().min(2)) }), query)
  return [q.source, q.q]
}

export async function listFoods(userId: string): Promise<Food[]> {
  const { rows } = await pool.query(
    `select json_build_object(${FOOD('f')}) as food from foods f where user_id = $1 order by lower(name), id`, [userId])
  return rows.map((r) => r.food)
}

/** Throws HttpError 400 if the food isn't valid. */
export async function createFood(userId: string, body: unknown): Promise<Food> {
  const { rows } = await pool.query(
    `insert into foods as f (user_id, ${FOOD_COLUMNS.join(', ')}) values ($1, ${FOOD_COLUMNS.map((_, i) => `$${i + 2}`).join(', ')})
     returning json_build_object(${FOOD('f')}) as food`, [userId, ...foodValues(body)])
  return rows[0].food
}

export function recipeRoutes(app: FastifyInstance) {
  app.get('/api/recipes', (req) => visibleRecipes(pool, req.user.id))
  app.post('/api/recipes', (req) => saveRecipe(req.user.id, parse(recipeInput, req.body), null))
  app.put('/api/recipes/:id', (req) => saveRecipe(req.user.id, parse(recipeInput, req.body), idFrom(req.params)))
  // Hides the recipe for a day, so the deletion can be undone, then removes it for good.
  app.delete('/api/recipes/:id', async (req) => {
    mustAffect(await pool.query('update recipes set deleted_at = now() where owner_id = $1 and id = $2 and deleted_at is null',
      [req.user.id, idFrom(req.params)]))
    await purgeDeleted(pool)
    return { ok: true }
  })
  app.post('/api/recipes/:id/restore', async (req) => {
    mustAffect(await pool.query(
      `update recipes set deleted_at = null where owner_id = $1 and id = $2 and deleted_at >= now() - ${RESTORABLE}`,
      [req.user.id, idFrom(req.params)]))
    return { ok: true }
  })

  /** Sets the person's own rating, 1 to 5 in half points, or removes it with null. */
  app.put('/api/recipes/:id/rating', async (req) => {
    const id = idFrom(req.params)
    const { rating } = parse(ratingInput, req.body)
    await assertVisible(pool, req.user.id, id)
    await pool.query(rating === null
      ? 'delete from recipe_ratings where user_id = $1 and recipe_id = $2'
      : `insert into recipe_ratings (user_id, recipe_id, half_points) values ($1, $2, $3)
         on conflict (user_id, recipe_id) do update set half_points = $3, rated_at = now()`,
    rating === null ? [req.user.id, id] : [req.user.id, id, rating * 2])
    return { ok: true }
  })

  /**
   * Links a part of the recipe's ingredients, by its heading, to a recipe the owner can see, or to none
   * with null, in place of the automatic match. Only the recipe's owner can, as with editing it.
   */
  app.put('/api/recipes/:id/sauce-link', async (req) => {
    const id = idFrom(req.params)
    const { section, sauceId } = parse(sauceLinkInput, req.body)
    await transaction(async (db) => {
      mustAffect(await db.query(
        `select 1 from recipes r join recipe_ingredients i on i.recipe_id = r.id
         where r.owner_id = $1 and r.id = $2 and r.deleted_at is null and i.section = $3 limit 1`, [req.user.id, id, section]))
      if (sauceId !== null) {
        if (sauceId === id) throw new HttpError(400, 'invalid')
        await assertVisible(db, req.user.id, sauceId)
      }
      await db.query(
        `insert into recipe_sauce_links (recipe_id, section, sauce_id) values ($1, $2, $3)
         on conflict (recipe_id, section) do update set sauce_id = excluded.sauce_id`, [id, section, sauceId])
    })
    return { ok: true }
  })
  /** Puts a part of the ingredients back to the automatic sauce match. */
  app.delete('/api/recipes/:id/sauce-link', async (req) => {
    const id = idFrom(req.params)
    const { section } = parse(z.object({ section: text(100) }), req.query)
    mustAffect(await pool.query('select 1 from recipes where owner_id = $1 and id = $2 and deleted_at is null', [req.user.id, id]))
    await pool.query('delete from recipe_sauce_links where recipe_id = $1 and section = $2', [id, section])
    return { ok: true }
  })

  // Favourites, bookmarks and cooking history are each person's own, for any recipe they can see.
  app.put('/api/recipes/:id/favourite', async (req) => {
    const id = idFrom(req.params)
    const { favourite } = parse(z.object({ favourite: z.boolean() }), req.body)
    await assertVisible(pool, req.user.id, id)
    await pool.query(favourite
      ? 'insert into recipe_favourites (user_id, recipe_id) values ($1, $2) on conflict do nothing'
      : 'delete from recipe_favourites where user_id = $1 and recipe_id = $2', [req.user.id, id])
    return { ok: true }
  })
  app.put('/api/recipes/:id/bookmark', async (req) => {
    const id = idFrom(req.params)
    const { bookmarked } = parse(z.object({ bookmarked: z.boolean() }), req.body)
    await assertVisible(pool, req.user.id, id)
    await pool.query(bookmarked
      ? 'insert into recipe_bookmarks (user_id, recipe_id) values ($1, $2) on conflict do nothing'
      : 'delete from recipe_bookmarks where user_id = $1 and recipe_id = $2', [req.user.id, id])
    return { ok: true }
  })
  app.post('/api/recipes/:id/cooked', async (req) => {
    const id = idFrom(req.params)
    await assertVisible(pool, req.user.id, id)
    const { rows } = await pool.query('insert into recipe_cooked (user_id, recipe_id) values ($1, $2) returning id', [req.user.id, id])
    return { id: rows[0].id as string }
  })
  /**
   * Unmarks a recipe as cooked since a moment, such as the start of today on the person's device,
   * which the app sends because only it knows when their day began.
   */
  app.delete('/api/recipes/:id/cooked', async (req) => {
    const id = idFrom(req.params)
    const { since } = parse(z.object({ since: z.iso.datetime({ offset: true }) }), req.query)
    await assertVisible(pool, req.user.id, id)
    await pool.query('delete from recipe_cooked where user_id = $1 and recipe_id = $2 and cooked_at >= $3', [req.user.id, id, since])
    return { ok: true }
  })
  /** Undoes one "cooked", by the id that marking it returned. */
  app.delete('/api/cooked/:id', async (req) => {
    mustAffect(await pool.query('delete from recipe_cooked where user_id = $1 and id = $2', [req.user.id, idFrom(req.params)]))
    return { ok: true }
  })

  app.get('/api/foods', (req) => listFoods(req.user.id))
  app.post('/api/foods', (req) => createFood(req.user.id, req.body))
  app.put('/api/foods/:id', async (req) => {
    const result = await pool.query(
      `update foods f set ${FOOD_COLUMNS.map((c, i) => `${c} = $${i + 3}`).join(', ')} where user_id = $1 and id = $2
       returning json_build_object(${FOOD('f')}) as food`, [req.user.id, idFrom(req.params), ...foodValues(req.body)])
    mustAffect(result)
    return result.rows[0].food
  })
  app.delete('/api/foods/:id', async (req) => {
    const id = idFrom(req.params)
    try {
      await transaction(async (db) => {
        // Deleted recipes waiting to be removed for good don't keep the food: they go now instead.
        await db.query(
          `delete from recipes r where r.owner_id = $1 and r.deleted_at is not null
           and exists (select 1 from recipe_ingredients i where i.recipe_id = r.id and i.food_id = $2)`, [req.user.id, id])
        mustAffect(await db.query('delete from foods where user_id = $1 and id = $2', [req.user.id, id]))
      })
    } catch (err) {
      // A recipe still uses it (foreign key or restrict violation).
      if (['23503', '23001'].includes((err as { code?: string }).code ?? '')) throw new HttpError(409, 'foodInUse')
      throw err
    }
    return { ok: true }
  })

  app.get('/api/food-search', foodSearchLimit, (req) => searchFoods(...searchQuery(req.query)))
}
