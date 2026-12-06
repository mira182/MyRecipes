// The import key and the import API that /youtube-recipe uses through scripts/import.ts.
// A key can only add, check and replace recipes in its own account, read the account's language,
// list, look up and add foods, so recipes count calories, and translate the recipes it can see.
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { pool } from './db.ts'
import { HttpError, idFrom, parse } from './http.ts'
import { searchFoods } from './foodSearch.ts'
import { AlreadyImported, importRecipe, invalidMessage, UnknownFood, type ImportUser } from './recipeImport.ts'
import { createFood, foodSearchLimit, listFoods, searchQuery } from './recipes.ts'
import { hashToken, newToken } from './security.ts'
import { saveTranslations, translationsInput, untranslated } from './translations.ts'

// Keys are 256 bits and can't be guessed, so the limit only stops runaway scripts. Importing one
// recipe can take a dozen calls: checking it, saving it and adding its foods.
const limited = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }

const options = z.object({ recipe: z.unknown(), dryRun: z.boolean().default(false), replace: z.boolean().default(false) })

/** For signed-in users: whether a key exists, and creating or deleting it. The key is shown only once. */
export function importKeyRoutes(app: FastifyInstance) {
  app.get('/api/me/import-key', async (req) => {
    const { rows } = await pool.query('select import_key_hash is not null as exists from users where id = $1', [req.user.id])
    return { exists: rows[0].exists as boolean }
  })

  // A new key replaces the old one, which stops working.
  app.post('/api/me/import-key', async (req) => {
    const key = `mr_${newToken()}`
    await pool.query('update users set import_key_hash = $2 where id = $1', [req.user.id, hashToken(key)])
    return { key }
  })

  app.delete('/api/me/import-key', async (req) => {
    await pool.query('update users set import_key_hash = null where id = $1', [req.user.id])
    return { ok: true }
  })
}

async function userForKey(req: FastifyRequest): Promise<ImportUser> {
  const key = /^Bearer (mr_[\w-]+)$/.exec(req.headers.authorization ?? '')?.[1]
  const { rows } = key
    ? await pool.query('select id, email, language, calorie_free as "calorieFree" from users where import_key_hash = $1', [hashToken(key)])
    : { rows: [] }
  if (!rows[0]) throw new HttpError(401, 'badKey')
  return rows[0]
}

/** Signed in with `Authorization: Bearer <import key>` instead of a cookie. */
export function importRoutes(app: FastifyInstance) {
  app.get('/api/import/account', limited, async (req) => {
    const { email, language } = await userForKey(req)
    return { email, language }
  })

  app.post('/api/import', limited, async (req, reply) => {
    const user = await userForKey(req)
    const body = options.safeParse(req.body)
    if (!body.success) throw new HttpError(400, 'invalid')
    try {
      return await importRecipe(user, body.data.recipe, body.data)
    } catch (err) {
      if (err instanceof z.ZodError) return reply.code(400).send({ error: 'invalid', message: invalidMessage(err) })
      if (err instanceof UnknownFood) return reply.code(400).send({ error: 'invalid', message: err.message })
      if (err instanceof AlreadyImported) return reply.code(409).send({ error: 'exists', message: err.message, path: err.path })
      throw err
    }
  })

  app.get('/api/import/foods', limited, async (req) => listFoods((await userForKey(req)).id))
  app.get('/api/import/food-search', foodSearchLimit, async (req) => {
    await userForKey(req)
    return searchFoods(...searchQuery(req.query))
  })
  app.post('/api/import/foods', limited, async (req) => createFood((await userForKey(req)).id, req.body))

  // The recipes the account can see, its household's included, that need a translation, and saving one.
  app.get('/api/import/translations', limited, async (req) => untranslated((await userForKey(req)).id))
  app.put('/api/import/translations/:id', limited, async (req) => {
    const user = await userForKey(req)
    return saveTranslations(user.id, idFrom(req.params), parse(translationsInput, req.body))
  })
}
