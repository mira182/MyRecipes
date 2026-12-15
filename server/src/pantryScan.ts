import { randomUUID } from 'node:crypto'
import { request, type IncomingMessage } from 'node:http'
import { pantryFromScan } from '@myrecipes/shared'
import type { FastifyBaseLogger, FastifyInstance } from 'fastify'
import sharp from 'sharp'
import { z } from 'zod'
import { pool } from './db.ts'
import { HttpError, idFrom } from './http.ts'
import { MAX_IMAGE_BYTES } from './images.ts'
import { VISIBLE } from './recipes.ts'

/**
 * The camera "what I have at home" scan, with a free vision model that runs at home in Ollama
 * (the `scan` profile in compose.yml). Nothing leaves the home network and the photo is not stored.
 *
 * On a NAS without a graphics card a scan can take a few minutes, longer than proxies wait for an
 * answer. So POST starts a scan and returns its id, and the web app asks GET for the result.
 * Scans run one at a time, to keep memory use low.
 */
const ollamaUrl = () => process.env.OLLAMA_URL?.replace(/\/+$/, '') ?? ''
// The default suits a DS920+ (8 GB, a Celeron without AVX): small enough to fit and finish in minutes.
const model = () => process.env.SCAN_MODEL || 'qwen3-vl:2b-instruct'
// Fewer pixels make a scan much faster on a CPU, and are still enough to tell foods apart.
const LONGEST_SIDE = 768
// The person's most used ingredient names, so the answer matches their recipes. Kept short, as a
// long prompt slows a small model down.
const MOST_KNOWN = 150
const MOST_WAITING = 5
const KEEP_RESULT_MS = 30 * 60_000
const SCAN_TIMEOUT_MS = 30 * 60_000

type Scan = { userId: string; done: false; phase: 'waiting' | 'reading' | 'writing' } | { userId: string; done: true; ingredients?: string[]; error?: string }
const scans = new Map<string, Scan>()
let queue: Promise<unknown> = Promise.resolve()
let waiting = 0

const Answer = z.object({ ingredients: z.array(z.string()) })
const ANSWER_SCHEMA = z.toJSONSchema(Answer)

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
    'List the foods and cooking ingredients you can actually see.',
    'Give one short ingredient name each, such as "eggs" or "cheese", without brands or amounts.',
    'Leave out containers whose contents you cannot tell, and things that are not food.',
    known.length
      ? `When one of these names fits, use it exactly as written. Otherwise write the name in ${languageName}.\n${known.join(', ')}`
      : `Write the names in ${languageName}.`,
    'Answer with JSON: {"ingredients": ["..."]}',
  ].join('\n')
}

/**
 * Posts to Ollama with node:http rather than fetch: fetch gives up when the answer takes over 5
 * minutes to start, and a NAS without a graphics card can spend longer than that on one photo.
 */
function post(path: string, body: object, timeoutMs: number): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = request(`${ollamaUrl()}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(timeoutMs),
    }, resolve)
    req.on('error', reject)
    req.end(JSON.stringify(body))
  })
}

/** Reads Ollama's streamed answer, one JSON object per line. */
async function eachLine(res: IncomingMessage, use: (line: any) => void) {
  const decoder = new TextDecoder()
  let rest = ''
  for await (const chunk of res) {
    const lines = (rest + decoder.decode(chunk as Buffer, { stream: true })).split('\n')
    rest = lines.pop()!
    for (const line of lines) if (line.trim()) use(JSON.parse(line))
  }
  if (rest.trim()) use(JSON.parse(rest))
}

async function recognize(photo: Buffer, prompt: string, onWriting: () => void): Promise<string[]> {
  const res = await post('/api/chat', {
    model: model(), stream: true, format: ANSWER_SCHEMA, options: { temperature: 0 },
    messages: [{ role: 'user', content: prompt, images: [photo.toString('base64')] }],
  }, SCAN_TIMEOUT_MS)
  if (res.statusCode !== 200) res.resume()
  if (res.statusCode === 404) throw new Error('modelMissing')
  if (res.statusCode !== 200) throw new Error(`Ollama answered ${res.statusCode}`)
  let content = ''
  await eachLine(res, (line) => {
    if (line.error) throw new Error(`Ollama: ${line.error}`)
    // The first words mean the model has finished looking at the photo, the slow part.
    if (!content && line.message?.content) onWriting()
    content += line.message?.content ?? ''
  })
  return Answer.parse(JSON.parse(content)).ingredients
}

/** Downloads the model when the server starts, so the first scan doesn't have to. Several GB, once. */
export async function prepareScanModel(log: FastifyBaseLogger) {
  if (!ollamaUrl()) return
  try {
    const res = await post('/api/pull', { model: model(), stream: true }, 6 * 60 * 60_000)
    if (res.statusCode !== 200) {
      res.resume()
      throw new Error(`Ollama answered ${res.statusCode}`)
    }
    log.info(`Downloading the scan model ${model()} if needed`)
    await eachLine(res, (line) => { if (line.error) throw new Error(`Ollama: ${line.error}`) })
    log.info(`Scan model ${model()} is ready`)
  } catch (err) {
    log.warn({ err }, `Couldn't download the scan model ${model()}`)
  }
}

export function pantryScanRoutes(app: FastifyInstance) {
  const upload = { bodyLimit: MAX_IMAGE_BYTES, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }
  app.post('/api/pantry/scan', upload, async (req) => {
    if (!ollamaUrl()) throw new HttpError(503, 'scanNotSetUp')
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'imageInvalid')
    if (waiting >= MOST_WAITING) throw new HttpError(429, 'scanBusy')
    const [photo, known] = await Promise.all([shrink(req.body), knownNames(req.user.id)])
    const id = randomUUID()
    const userId = req.user.id
    const prompt = scanPrompt(known, req.user.language ?? 'cs')
    scans.set(id, { userId, done: false, phase: 'waiting' })
    waiting++
    const finish = (result: Omit<Extract<Scan, { done: true }>, 'userId' | 'done'>) => {
      scans.set(id, { userId, done: true, ...result })
      setTimeout(() => scans.delete(id), KEEP_RESULT_MS).unref()
    }
    queue = queue.then(async () => {
      try {
        const phase = (to: 'reading' | 'writing') => { if (!scans.get(id)?.done) scans.set(id, { userId, done: false, phase: to }) }
        phase('reading')
        finish({ ingredients: pantryFromScan(await recognize(photo, prompt, () => phase('writing')), known) })
      } catch (err) {
        req.log.warn({ err }, 'pantry scan failed')
        finish({ error: (err as Error).message === 'modelMissing' ? 'scanModelMissing' : 'scanFailed' })
      } finally {
        waiting--
      }
    })
    return { id }
  })

  app.get('/api/pantry/scan/:id', async (req) => {
    const scan = scans.get(idFrom(req.params))
    if (!scan || scan.userId !== req.user.id) throw new HttpError(404, 'notFound')
    if (!scan.done) return { done: false, phase: scan.phase }
    if (scan.error) throw new HttpError(502, scan.error)
    return { done: true, ingredients: scan.ingredients }
  })
}
