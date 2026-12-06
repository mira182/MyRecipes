// Usage: node scripts/youtube.ts <YouTube link> [folder]
// Prints the video's title, description and which captions exist, as JSON, for the /youtube-recipe command.
// With a folder, it also saves the thumbnail and three frames from the video there, so the command can
// look at them and pick one that shows the food.
// YouTube doesn't let scripts download captions, so the command reads them in the browser pane
// from the video's "Show transcript" panel when the description has no recipe.

import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'
interface Track { languageCode: string, kind?: string }
interface Player {
  playabilityStatus?: { status?: string, reason?: string }
  videoDetails?: { videoId: string, title: string, shortDescription: string, author: string, lengthSeconds: string }
  captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: Track[] } }
}

export function videoId(link: string): string | null {
  const m = /(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/.exec(link) ?? /^([\w-]{11})$/.exec(link.trim())
  return m?.[1] ?? null
}

async function player(id: string): Promise<Player> {
  const page = await fetch(`https://www.youtube.com/watch?v=${id}&hl=en`, { headers: { 'user-agent': AGENT, 'accept-language': 'en' } })
  const html = await page.text()
  const start = html.indexOf('ytInitialPlayerResponse = ')
  if (start < 0) throw new Error('YouTube did not return the video page.')
  // Finds where the JSON object ends by counting braces outside strings.
  const from = start + 'ytInitialPlayerResponse = '.length
  let depth = 0
  let inString = false
  for (let i = from; i < html.length; i++) {
    const c = html[i]
    if (inString) {
      if (c === '\\') i++
      else if (c === '"') inString = false
    } else if (c === '"') inString = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return JSON.parse(html.slice(from, i + 1)) as Player
  }
  throw new Error('Could not read the video page.')
}

/** The widescreen thumbnail when there is one. The smaller one has black bars above and below. */
async function thumbnail(id: string): Promise<string> {
  const large = `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`
  const res = await fetch(large, { method: 'HEAD' }).catch(() => null)
  return res?.ok ? large : `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
}

/**
 * The thumbnail, and the frames YouTube takes from about a quarter, half and three quarters of
 * the video, which often show the finished dish when the thumbnail shows the cook. Saved in `folder`.
 */
async function pictures(id: string, image: string, folder: string): Promise<{ url: string, file: string }[]> {
  const large = image.endsWith('/maxresdefault.jpg')
  const urls = [image, ...[1, 2, 3].map((n) => `https://i.ytimg.com/vi/${id}/${large ? 'maxres' : 'hq'}${n}.jpg`)]
  const saved = await Promise.all(urls.map(async (url) => {
    const res = await fetch(url).catch(() => null)
    if (!res?.ok) return null
    const file = join(folder, `${id}-${url.split('/').pop()}`)
    await writeFile(file, Buffer.from(await res.arrayBuffer()))
    return { url, file }
  }))
  return saved.filter((p) => p !== null)
}

async function main() {
  const link = process.argv[2] ?? ''
  const folder = process.argv[3]
  const id = videoId(link)
  if (!id) throw new Error('That is not a YouTube video link.')
  const p = await player(id)
  const details = p.videoDetails
  if (!details) throw new Error(p.playabilityStatus?.reason ?? 'The video is not available.')
  const tracks = p.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []
  const image = await thumbnail(id)
  console.log(JSON.stringify({
    url: `https://www.youtube.com/watch?v=${id}`,
    title: details.title,
    channel: details.author,
    minutes: Math.round(Number(details.lengthSeconds) / 60),
    image,
    description: details.shortDescription,
    captions: tracks.map((t) => `${t.languageCode}${t.kind === 'asr' ? ' (automatic)' : ''}`),
    ...(folder ? { pictures: await pictures(id, image, folder) } : {}),
  }, null, 2))
}

if (import.meta.main) {
  main().catch((err: Error) => {
    console.error(err.message)
    process.exitCode = 1
  })
}
