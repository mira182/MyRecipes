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
 * The camera "what I have at home" scan. It sends the photo to one of two free vision models:
 * - Gemini, Google's cloud API, on its free tier (GEMINI_API_KEY). Fast, but Google may use the photos.
 * - A model at home in Ollama (OLLAMA_URL, the `scan` profile in compose.yml). Private, but needs a
 *   reasonably fast computer: on a NAS without AVX2 a photo takes over 30 minutes.
 * Gemini is used when both are set. The photo is not stored.
 *
 * A scan can take minutes at home, longer than proxies wait for an answer. So POST starts a scan,
 * the server keeps each person's latest one, and the web app asks GET for it. Scans run one at a time.
 */
const geminiKey = () => process.env.GEMINI_API_KEY ?? ''
// Flash-Lite has the most generous free daily limit, and reads photos well enough for this.
const geminiModel = () => process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
// Asked when the first model stays overloaded. Free too, with its own limits.
const geminiFallback = () => process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.1-flash-lite'
// Waits before asking again when Gemini is briefly overloaded (503) or fails (500).
export const geminiRetry = { delaysMs: [2000, 5000] }
const ollamaUrl = () => process.env.OLLAMA_URL?.replace(/\/+$/, '') ?? ''
// The default suits a DS920+ (8 GB, a Celeron without AVX): small enough to fit and finish in minutes.
const model = () => process.env.SCAN_MODEL || 'qwen3-vl:2b-instruct'
// Fewer pixels make a scan much faster on a CPU, and are still enough to tell foods apart.
const LONGEST_SIDE = 768
// Gemini handles bigger photos quickly, and more detail helps with small items.
const GEMINI_LONGEST_SIDE = 1280
// The person's most used ingredient names, so the answer matches their recipes. Kept short, as a
// long prompt slows a small model down.
const MOST_KNOWN = 150
const MOST_WAITING = 5
// The result waits this long for the person to come back to the app.
const KEEP_RESULT_MS = 24 * 60 * 60_000
const SCAN_TIMEOUT_MS = 30 * 60_000

type Phase = 'waiting' | 'reading' | 'writing'
interface Scan { id: string; startedAt: string; done: boolean; phase?: Phase; ingredients?: string[]; error?: string }
/**
 * Each person's latest scan, so the app can pick it up whenever they come back to it, even after
 * closing it. Kept in memory: a restart of the app forgets scans, which costs only a new photo.
 */
const scans = new Map<string, Scan>()
let queue: Promise<unknown> = Promise.resolve()
let waiting = 0

// Failures the person can do something about, by the error message the code above throws.
const ERRORS: Record<string, string> = { modelMissing: 'scanModelMissing', scanLimit: 'scanLimit', scanOverloaded: 'scanOverloaded' }

const Answer = z.object({ ingredients: z.array(z.string()) })
const ANSWER_SCHEMA = z.toJSONSchema(Answer)

async function shrink(upload: Buffer, longest: number): Promise<Buffer> {
  try {
    return await sharp(upload, { limitInputPixels: 120_000_000 }).autoOrient()
      .resize({ width: longest, height: longest, fit: 'inside', withoutEnlargement: true })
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

async function askGemini(model: string, photo: Buffer, prompt: string): Promise<Response> {
  return fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey() },
    signal: AbortSignal.timeout(120_000),
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data: photo.toString('base64') } }, { text: prompt }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json' },
    }),
  })
}

/**
 * Asks Gemini. Its answer comes in seconds, so a plain request is enough. The free tier is often
 * briefly overloaded, so it asks again a few times, then tries the fallback model.
 */
async function recognizeWithGemini(photo: Buffer, prompt: string, onWriting: () => void): Promise<string[]> {
  const models = [geminiModel(), geminiFallback()].filter((m, i, all) => all.indexOf(m) === i)
  let res: Response | undefined
  let overloaded = false
  outer: for (const model of models) {
    for (const delay of [0, ...geminiRetry.delaysMs]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
      res = await askGemini(model, photo, prompt)
      overloaded = res.status === 503 || res.status === 500
      if (!overloaded) break outer
      await res.body?.cancel()
    }
  }
  if (overloaded) throw new Error('scanOverloaded')
  if (res!.status === 429) throw new Error('scanLimit')
  if (!res!.ok) throw new Error(`Gemini answered ${res!.status}: ${(await res!.text()).slice(0, 300)}`)
  onWriting()
  const data = await res!.json() as { candidates?: { content?: { parts?: { text?: string }[] } }[] }
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
  // The JSON, even if it came with a sentence around it.
  return Answer.parse(JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))).ingredients
}

/** Downloads the model when the server starts, so the first scan doesn't have to. Several GB, once. */
export async function prepareScanModel(log: FastifyBaseLogger) {
  if (!ollamaUrl() || geminiKey()) return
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
    const gemini = Boolean(geminiKey())
    if (!gemini && !ollamaUrl()) throw new HttpError(503, 'scanNotSetUp')
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'imageInvalid')
    const userId = req.user.id
    if (scans.get(userId)?.done === false) throw new HttpError(409, 'scanRunning')
    if (waiting >= MOST_WAITING) throw new HttpError(429, 'scanBusy')
    const [photo, known] = await Promise.all([shrink(req.body, gemini ? GEMINI_LONGEST_SIDE : LONGEST_SIDE), knownNames(userId)])
    const scan: Scan = { id: randomUUID(), startedAt: new Date().toISOString(), done: false, phase: 'waiting' }
    scans.set(userId, scan)
    const prompt = scanPrompt(known, req.user.language ?? 'cs')
    // Changes the scan only while it is still the person's latest one.
    const update = (change: Partial<Scan>) => {
      if (scans.get(userId)?.id === scan.id) scans.set(userId, { ...scans.get(userId)!, ...change })
    }
    waiting++
    queue = queue.then(async () => {
      try {
        update({ phase: 'reading' })
        const found = await (gemini ? recognizeWithGemini : recognize)(photo, prompt, () => update({ phase: 'writing' }))
        update({ done: true, phase: undefined, ingredients: pantryFromScan(found, known) })
      } catch (err) {
        req.log.warn({ err }, 'pantry scan failed')
        update({ done: true, phase: undefined, error: ERRORS[(err as Error).message] ?? 'scanFailed' })
      } finally {
        waiting--
        setTimeout(() => { if (scans.get(userId)?.id === scan.id) scans.delete(userId) }, KEEP_RESULT_MS).unref()
      }
    })
    return scans.get(userId)
  })

  /** The person's latest scan: running, or finished and not yet seen. */
  app.get('/api/pantry/scan', async (req) => ({ scan: scans.get(req.user.id) ?? null }))

  /** Called once the app has shown the result, so it isn't shown again. */
  app.delete('/api/pantry/scan/:id', async (req) => {
    const id = idFrom(req.params)
    if (scans.get(req.user.id)?.id === id) scans.delete(req.user.id)
    return { ok: true }
  })
}
