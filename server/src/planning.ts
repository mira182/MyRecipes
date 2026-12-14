import type { FastifyInstance } from 'fastify'
import { addDays, generatePlan, MEALS, normalize, roundAmount, UNITS, type ShoppingItem } from '@myrecipes/shared'
import { z } from 'zod'
import { pool, transaction, type Db } from './db.ts'
import { householdId } from './households.ts'
import { HttpError, idFrom, mustAffect, parse } from './http.ts'
import { assertVisible, VISIBLE, visibleRecipes } from './recipes.ts'

const servings = z.number().positive().max(100)
const date = z.iso.date()
const entryInput = z.object({ date, meal: z.enum(MEALS), recipeId: z.uuid(), servings })
const generateInput = z.object({
  from: date, days: z.number().int().min(1).max(14), target: z.number().int().min(500).max(10000),
  meals: z.array(z.enum(MEALS)).min(1),
})
const amount = z.number().positive().max(1_000_000).nullable()
const shoppingInput = z.object({
  items: z.array(z.object({ name: z.string().trim().min(1).max(200), amount, unit: z.enum(UNITS).nullable() })
    .refine((i) => (i.amount === null) === (i.unit === null))).min(1).max(500),
})
/** The columns of a removed shopping item that restoring it needs. */
const REMOVED = 'name, amount, unit, checked, created_at as "createdAt"'
const restoreInput = z.object({
  items: z.array(z.object({
    name: z.string().trim().min(1).max(200), amount, unit: z.enum(UNITS).nullable(), checked: z.boolean(),
    createdAt: z.iso.datetime({ offset: true }),
  }).refine((i) => (i.amount === null) === (i.unit === null))).min(1).max(2000),
})

const addEntry = (db: Db, userId: string, e: z.infer<typeof entryInput>) => db.query(
  'insert into plan_entries (user_id, date, meal, recipe_id, servings) values ($1, $2, $3, $4, $5)',
  [userId, e.date, e.meal, e.recipeId, e.servings])

/** The list a person uses: their household's if they're in one, otherwise their own. */
async function listOwner(db: Db, userId: string): Promise<{ where: string; column: string; id: string }> {
  const household = await householdId(db, userId)
  const column = household ? 'household_id' : 'user_id'
  return { column, where: `${column} = $1`, id: household ?? userId }
}

export function planningRoutes(app: FastifyInstance) {
  app.get('/api/plan', async (req) => {
    const q = parse(z.object({ from: date, to: date }), req.query)
    // Entries for recipes that are no longer shared with this person are left out.
    const { rows } = await pool.query(
      `select p.id, p.date::text, p.meal, p.recipe_id as "recipeId", p.servings
       from plan_entries p join recipes r on r.id = p.recipe_id
       where p.user_id = $1 and ${VISIBLE} and p.date between $2 and $3 order by p.date, p.created_at, p.id`,
      [req.user.id, q.from, q.to])
    return rows
  })

  app.post('/api/plan', async (req) => {
    const entry = parse(entryInput, req.body)
    await assertVisible(pool, req.user.id, entry.recipeId)
    await addEntry(pool, req.user.id, entry)
    return { ok: true }
  })

  app.patch('/api/plan/:id', async (req) => {
    const input = parse(z.object({ servings }), req.body)
    mustAffect(await pool.query('update plan_entries set servings = $3 where user_id = $1 and id = $2',
      [req.user.id, idFrom(req.params), input.servings]))
    return { ok: true }
  })

  app.delete('/api/plan/:id', async (req) => {
    mustAffect(await pool.query('delete from plan_entries where user_id = $1 and id = $2', [req.user.id, idFrom(req.params)]))
    return { ok: true }
  })

  /** Replaces the plan for the given days, but only if a new one can be created. */
  app.post('/api/plan/generate', async (req) => {
    const input = parse(generateInput, req.body)
    const plan = generatePlan(await visibleRecipes(pool, req.user.id), input)
    if (!plan.length) throw new HttpError(422, 'nothingToPlan')
    await transaction(async (db) => {
      await db.query('delete from plan_entries where user_id = $1 and date between $2 and $3',
        [req.user.id, input.from, addDays(input.from, input.days - 1)])
      for (const entry of plan) await addEntry(db, req.user.id, entry)
    })
    const planned = new Set(plan.map((e) => e.meal))
    return { emptyMeals: input.meals.filter((m) => !planned.has(m)) }
  })

  app.get('/api/shopping', async (req) => {
    const owner = await listOwner(pool, req.user.id)
    const { rows } = await pool.query(
      `select id, name, amount, unit, checked from shopping_items where ${owner.where} order by checked, created_at, id`,
      [owner.id])
    return rows
  })

  /** Adds items, combining them with unticked ones that have the same name and unit. */
  app.post('/api/shopping', async (req) => {
    const { items } = parse(shoppingInput, req.body)
    await transaction(async (db) => {
      const owner = await listOwner(db, req.user.id)
      // Stops two people adding at once from creating duplicates.
      await db.query('select pg_advisory_xact_lock(hashtext($1))', [owner.id])
      const { rows } = await db.query(
        `select id, name, amount, unit, checked from shopping_items where ${owner.where} and not checked`, [owner.id])
      const keyOf = (i: Pick<ShoppingItem, 'name' | 'unit'>) => `${normalize(i.name)}|${i.unit ?? ''}`
      const open = new Map((rows as ShoppingItem[]).map((i) => [keyOf(i), i]))
      for (const item of items) {
        const existing = open.get(keyOf(item))
        if (!existing) {
          const { rows: [added] } = await db.query(
            `insert into shopping_items (${owner.column}, name, amount, unit, created_at)
             values ($1, $2, $3, $4, clock_timestamp()) returning id, name, amount, unit, checked`,
            [owner.id, item.name, item.amount, item.unit])
          open.set(keyOf(item), added)
        } else if (item.amount !== null) {
          existing.amount = roundAmount((existing.amount ?? 0) + item.amount, item.unit)
          await db.query('update shopping_items set amount = $2 where id = $1', [existing.id, existing.amount])
        }
      }
    })
    return { ok: true }
  })

  /** Ticks or unticks every item in the list at once. */
  app.patch('/api/shopping', async (req) => {
    const { checked } = parse(z.object({ checked: z.boolean() }), req.body)
    const owner = await listOwner(pool, req.user.id)
    await pool.query(`update shopping_items set checked = $2 where ${owner.where} and checked <> $2`, [owner.id, checked])
    return { ok: true }
  })

  app.patch('/api/shopping/:id', async (req) => {
    const { checked } = parse(z.object({ checked: z.boolean() }), req.body)
    const owner = await listOwner(pool, req.user.id)
    mustAffect(await pool.query(`update shopping_items set checked = $3 where ${owner.where} and id = $2`,
      [owner.id, idFrom(req.params), checked]))
    return { ok: true }
  })

  // Both return the removed items, which /shopping/restore can put back to undo it.
  app.delete('/api/shopping/checked', async (req) => {
    const owner = await listOwner(pool, req.user.id)
    const { rows } = await pool.query(`delete from shopping_items where ${owner.where} and checked returning ${REMOVED}`, [owner.id])
    return { ok: true, removed: rows }
  })

  app.delete('/api/shopping/:id', async (req) => {
    const owner = await listOwner(pool, req.user.id)
    const result = await pool.query(`delete from shopping_items where ${owner.where} and id = $2 returning ${REMOVED}`,
      [owner.id, idFrom(req.params)])
    mustAffect(result)
    return { ok: true, removed: result.rows }
  })

  /** Puts removed items back as they were, ticked or not and in their old place, without combining them. */
  app.post('/api/shopping/restore', async (req) => {
    const { items } = parse(restoreInput, req.body)
    const owner = await listOwner(pool, req.user.id)
    await transaction(async (db) => {
      for (const i of items) {
        await db.query(
          `insert into shopping_items (${owner.column}, name, amount, unit, checked, created_at) values ($1, $2, $3, $4, $5, $6)`,
          [owner.id, i.name, i.amount, i.unit, i.checked, i.createdAt])
      }
    })
    return { ok: true }
  })
}
