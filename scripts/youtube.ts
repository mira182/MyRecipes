// Usage: node scripts/youtube.ts <YouTube link>
// Prints the video's title, description and which captions exist, as JSON, for the /youtube-recipe command.
// YouTube doesn't let scripts download captions, so the command reads them in the browser pane
// from the video's "Show transcript" panel when the description has no recipe.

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

async function main() {
  const link = process.argv[2] ?? ''
  const id = videoId(link)
  if (!id) throw new Error('That is not a YouTube video link.')
  const p = await player(id)
  const details = p.videoDetails
  if (!details) throw new Error(p.playabilityStatus?.reason ?? 'The video is not available.')
  const tracks = p.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []
  console.log(JSON.stringify({
    url: `https://www.youtube.com/watch?v=${id}`,
    title: details.title,
    channel: details.author,
    minutes: Math.round(Number(details.lengthSeconds) / 60),
    image: await thumbnail(id),
    description: details.shortDescription,
    captions: tracks.map((t) => `${t.languageCode}${t.kind === 'asr' ? ' (automatic)' : ''}`),
  }, null, 2))
}

if (import.meta.main) {
  main().catch((err: Error) => {
    console.error(err.message)
    process.exitCode = 1
  })
}
