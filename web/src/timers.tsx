import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'

/**
 * Cooking timers. They live outside any page, so they keep running and ringing after cooking mode
 * is closed, for example to look at another recipe, and they're kept in the browser so a reload of a
 * kitchen display doesn't lose them. A timer that has ended rings until it's stopped.
 */
export interface Timer {
  id: number
  /** The time as the step says it, such as "10 minutes". */
  text: string
  recipeId: string
  recipeTitle: string
  /** The step it was started from, counted from 0, and how many steps the recipe has. */
  step: number
  steps: number
  /** When it ends, in milliseconds since 1970. */
  ends: number
}

const STORAGE_KEY = 'myrecipes.timers'
const TICK_MS = 250
/** How often an ended timer rings again, and when it gives up if nobody comes. */
const RING_EVERY_MS = 2500
const RING_FOR_MS = 10 * 60_000

function load(): Timer[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(saved) ? saved.filter((t): t is Timer => typeof t?.id === 'number' && typeof t?.ends === 'number') : []
  } catch {
    return []
  }
}

let timers: Timer[] = typeof localStorage === 'undefined' ? [] : load()
let now = Date.now()
let tick: ReturnType<typeof setInterval> | undefined
let lastRing = 0
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function changed() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(timers)) } catch { /* Private mode: timers still run. */ }
  run()
  listeners.forEach((l) => l())
}

/** Ticks while there are timers, and rings while one has ended and hasn't been stopped. */
function run() {
  if (!timers.length) {
    clearInterval(tick)
    tick = undefined
    return
  }
  tick ??= setInterval(() => {
    now = Date.now()
    const ringing = timers.some((t) => t.ends <= now && now - t.ends < RING_FOR_MS)
    if (!ringing) lastRing = 0
    else if (now - lastRing >= RING_EVERY_MS) {
      lastRing = now
      ring()
    }
    listeners.forEach((l) => l())
  }, TICK_MS)
}
run()

let audio: AudioContext | null = null
/** Sound may only start after a tap, so starting a timer gets the speaker ready for when it ends. */
function wakeSound() {
  try {
    audio ??= new AudioContext()
    if (audio.state === 'suspended') void audio.resume()
  } catch { /* No sound here: the vibration and the message on screen still work. */ }
}

/** Loud alternating beeps and a buzz, to be heard over a cooker hood. */
function ring() {
  navigator.vibrate?.([400, 150, 400, 150, 400])
  try {
    audio ??= new AudioContext()
    if (audio.state === 'suspended') void audio.resume()
    for (let i = 0; i < 4; i++) {
      const tone = audio.createOscillator()
      const volume = audio.createGain()
      tone.type = 'square'
      tone.frequency.value = i % 2 ? 1320 : 880
      volume.gain.value = 0.5
      tone.connect(volume).connect(audio.destination)
      const at = audio.currentTime + i * 0.3
      tone.start(at)
      tone.stop(at + 0.22)
    }
  } catch { /* As in wakeSound. */ }
}

let nextId = Math.max(0, ...timers.map((t) => t.id)) + 1

export function startTimer(timer: Omit<Timer, 'id' | 'ends'>, seconds: number) {
  wakeSound()
  now = Date.now()
  timers = [...timers, { ...timer, id: nextId++, ends: now + seconds * 1000 }]
  changed()
}

export function stopTimer(id: number) {
  timers = timers.filter((t) => t.id !== id)
  changed()
}

export const useTimers = () => useSyncExternalStore(subscribe, () => timers)
const useNow = () => useSyncExternalStore(subscribe, () => now)

/** Minutes and seconds, or hours too: "4:05", "1:02:00". */
export const clock = (seconds: number) => {
  const s = Math.max(0, Math.ceil(seconds))
  const two = (n: number) => String(n).padStart(2, '0')
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`
}

/** Keeps the screen on while `on`, where the browser allows it. Returns whether it does. */
export function useScreenAwake(on = true): boolean {
  const [awake, setAwake] = useState(false)
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let ended = false
    const request = async () => {
      try {
        lock = await navigator.wakeLock.request('screen')
        if (ended) return void lock.release()
        setAwake(true)
        lock.addEventListener('release', () => setAwake(false))
      } catch {
        setAwake(false) // For example on low battery. Everything still works.
      }
    }
    // The browser lets go of the lock when the app is hidden, so it's asked for again on return.
    const onVisible = () => { if (document.visibilityState === 'visible') void request() }
    void request()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      ended = true
      setAwake(false)
      document.removeEventListener('visibilitychange', onVisible)
      void lock?.release()
    }
  }, [on])
  return awake
}

/**
 * The running timers. In cooking mode (`recipeId` given) this recipe's timers say their step and
 * other recipes' say their title; elsewhere each title links to its recipe.
 */
export function TimerList({ recipeId }: { recipeId?: string }) {
  const { t } = useTranslation()
  const list = useTimers()
  const time = useNow()
  if (!list.length) return null
  return (
    <ul className="timers" aria-label={t('cook.timers')}>
      {list.map((timer) => {
        const left = (timer.ends - time) / 1000
        const done = left <= 0
        const where = timer.recipeId === recipeId
          ? t('cook.step', { n: timer.step + 1, count: timer.steps })
          : recipeId ? timer.recipeTitle : <Link to={`/recipes/${timer.recipeId}`}>{timer.recipeTitle}</Link>
        return (
          <li key={timer.id} className={`panel row nowrap${done ? ' timer-done' : ''}`} role={done ? 'alert' : undefined}>
            <span className="grow">
              {done ? t('cook.timerDone', { time: timer.text }) : timer.text}
              <span className="muted small"> · {where}</span>
            </span>
            {done
              ? <button type="button" className="primary timer-stop" onClick={() => stopTimer(timer.id)}
                  aria-label={t('cook.stopTimer', { time: timer.text })}>{t('cook.silence')}</button>
              : <>
                  <strong className="num timer-clock">{clock(left)}</strong>
                  <button type="button" className="quiet icon timer-stop" aria-label={t('cook.stopTimer', { time: timer.text })}
                    onClick={() => stopTimer(timer.id)}>×</button>
                </>}
          </li>
        )
      })}
    </ul>
  )
}

/** Timers shown on every page outside cooking mode, keeping the screen on while they run. */
export function TimerBar() {
  const running = useTimers().length > 0
  useScreenAwake(running)
  if (!running) return null
  return <div className="timer-bar"><TimerList /></div>
}
