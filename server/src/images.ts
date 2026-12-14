import type { FastifyInstance } from 'fastify'
import sharp from 'sharp'
import { z } from 'zod'
import { pool, transaction } from './db.ts'
import { HttpError, idFrom, mustAffect, parse } from './http.ts'
import { VISIBLE } from './recipes.ts'

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024

// Only allow ordinary photo formats. Others, such as SVG, can be used to attack the server.
sharp.block({ operation: ['VipsForeignLoad'] })
sharp.unblock({ operation: ['VipsForeignLoadJpeg', 'VipsForeignLoadPng', 'VipsForeignLoadWebp'] })
sharp.cache(false)

/**
 * Creates both sizes as WebP. Re-encoding also drops all hidden data, such as the
 * GPS location. autoOrient comes first, because it needs the hidden rotation value.
 */
async function process(upload: Buffer) {
  const resize = (width: number, height: number, fit: 'inside' | 'cover') =>
    sharp(upload, { limitInputPixels: 120_000_000 }).autoOrient()
      .resize({ width, height, fit, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer()
  try {
    // One at a time, to keep memory use low on small home servers.
    const full = await resize(1600, 1600, 'inside')
    return { full, thumbnail: await resize(640, 400, 'cover') }
  } catch {
    throw new HttpError(400, 'imageInvalid')
  }
}

/** Saves a photo as the image of a recipe the user owns, and returns the new image version. */
export async function storeImage(userId: string, recipeId: string, upload: Buffer): Promise<string> {
  const image = await process(upload)
  return transaction(async (db) => {
    mustAffect(await db.query('select 1 from recipes where owner_id = $1 and id = $2 and deleted_at is null for update', [userId, recipeId]))
    const { rows } = await db.query(
      `insert into recipe_images (recipe_id, full_size, thumbnail) values ($1, $2, $3)
       on conflict (recipe_id) do update set version = gen_random_uuid(),
         full_size = excluded.full_size, thumbnail = excluded.thumbnail
       returning version`, [recipeId, image.full, image.thumbnail])
    return rows[0].version as string
  })
}

export function imageRoutes(app: FastifyInstance) {
  app.addContentTypeParser(['image/jpeg', 'image/png', 'image/webp'], { parseAs: 'buffer' },
    (_req, body, done) => done(null, body))

  app.get('/api/recipes/:id/image', async (req, reply) => {
    const { size } = parse(z.object({ size: z.enum(['full', 'thumbnail']) }), { size: (req.query as { size?: unknown }).size })
    const column = size === 'full' ? 'full_size' : 'thumbnail'
    const result = await pool.query(
      `select m.${column} as data from recipe_images m join recipes r on r.id = m.recipe_id where ${VISIBLE} and r.id = $2`,
      [req.user.id, idFrom(req.params)])
    mustAffect(result)
    return reply.type('image/webp').send(result.rows[0].data)
  })

  const upload = { bodyLimit: MAX_IMAGE_BYTES, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }
  app.put('/api/recipes/:id/image', upload, async (req) => {
    const id = idFrom(req.params)
    // Check the owner before doing the expensive work, then again while saving.
    const owned = 'select 1 from recipes where owner_id = $1 and id = $2 and deleted_at is null'
    mustAffect(await pool.query(owned, [req.user.id, id]))
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'imageInvalid')
    return { image: await storeImage(req.user.id, id, req.body) }
  })

  app.delete('/api/recipes/:id/image', async (req) => {
    mustAffect(await pool.query(
      `delete from recipe_images m using recipes r
       where r.id = m.recipe_id and r.owner_id = $1 and r.id = $2 and r.deleted_at is null`, [req.user.id, idFrom(req.params)]))
    return { ok: true }
  })
}
