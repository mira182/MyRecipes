import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { pantryFromScan } from '@myrecipes/shared'
import type { FastifyInstance } from 'fastify'
import sharp from 'sharp'
import { z } from 'zod'
import { pool } from './db.ts'
import { HttpError } from './http.ts'
import { MAX_IMAGE_BYTES } from './images.ts'
import { VISIBLE } from './recipes.ts'

/**
 * The camera "what I have at home" scan. The photo goes from the phone to this server and on to
 * Claude, so the API key never reaches the phone. Nothing is stored: the photo is dropped after the
 * answer. Set ANTHROPIC_API_KEY to turn it on; SCAN_MODEL picks another Claude model.
 */
const DEFAULT_MODEL = 'claude-opus-5-5'
// Claude sees at most about this many pixels on the long side, so a bigger photo only costs more.
const LONGEST_SIDE = 1568
// The user's own ingredient names, so the answer matches their recipes. Enough for a big collection.
const MOST_KNOWN = 800

const Answer = z.object({
  ingredients: z.array(z.string()).describe('Each food or ingredient seen, one short name each'),
})

let client: Anthropic | null = null
const claude = () => (client ??= new Anthropic({ timeout: 60_000, maxRetries: 1 }))

async function shrink(upload: Buffer): Promise<Buffer> {
  try {
    return await sharp(upload, { limitInputPixels: 120_000_000 }).autoOrient()
      .resize({ width: LONGEST_SIDE, height: LONGEST_SIDE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 80 }).toBuffer()
  } catch {
    throw new HttpError(400, 'imageInvalid')
  }
}

async function knownNames(userId: string): Promise<string[]> {
  const { rows } = await pool.query(
    `select i.name, count(*) as uses from recipe_ingredients i join recipes r on r.id = i.recipe_id
     where ${VISIBLE} group by i.name order by uses desc, i.name limit ${MOST_KNOWN}`, [userId])
  return rows.map((r) => r.name as string)
}

export function scanPrompt(known: string[], language: string): string {
  const languageName = language === 'en' ? 'English' : 'Czech'
  return [
    'This photo shows food at someone\'s home: a fridge, a pantry shelf or a kitchen counter.',
    'List the foods and cooking ingredients you can actually see, so recipes can be suggested from them.',
    '- One short ingredient name each, such as "eggs" or "cheddar", not brands or package sizes.',
    '- Skip containers whose contents you cannot tell, and things that are not food.',
    '- Do not guess what might be behind other things.',
    known.length
      ? `- When one of these names from the person's recipes fits, use it exactly as written; otherwise write the name in ${languageName}:\n${known.join('\n')}`
      : `- Write the names in ${languageName}.`,
  ].join('\n')
}

export function pantryScanRoutes(app: FastifyInstance) {
  const upload = { bodyLimit: MAX_IMAGE_BYTES, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }
  app.post('/api/pantry/scan', upload, async (req) => {
    if (!process.env.ANTHROPIC_API_KEY) throw new HttpError(503, 'scanKeyMissing')
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'imageInvalid')
    const [photo, known] = await Promise.all([shrink(req.body), knownNames(req.user.id)])
    let response
    try {
      response = await claude().beta.messages.parse({
        model: process.env.SCAN_MODEL || DEFAULT_MODEL,
        max_tokens: 4000,
        output_config: { effort: 'low', format: betaZodOutputFormat(Answer) },
        // If the model declines, the API retries on another model instead of failing the scan.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: photo.toString('base64') } },
            { type: 'text', text: scanPrompt(known, req.user.language ?? 'cs') },
          ],
        }],
      })
    } catch (err) {
      req.log.warn({ err }, 'pantry scan failed')
      if (err instanceof Anthropic.RateLimitError) throw new HttpError(429, 'scanBusy')
      throw new HttpError(502, 'scanFailed')
    }
    if (response.stop_reason === 'refusal' || !response.parsed_output) throw new HttpError(502, 'scanFailed')
    return { ingredients: pantryFromScan(response.parsed_output.ingredients, known) }
  })
}
