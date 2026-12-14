import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { scaleAmount, stepIngredients, stepTimers, type Recipe } from '@myrecipes/shared'
import { Scaled, useFormat } from './ui.tsx'

/** Keeps the screen on while mounted, where the browser allows it. Returns whether it does. */
function useScreenAwake(): boolean {
  const [awake, setAwake] = useState(false)
  useEffect(() => {
    if (!('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let ended = false
    const request = async () => {
      try {
        lock = await navigator.wakeLock.request('screen')
        if (ended) return void lock.release()
        setAwake(true)
        lock.addEventListener('release', () => setAwake(false))
      } catch {
        setAwake(false) // For example on low battery. Cooking mode still works.
      }
    }
    // The browser lets go of the lock when the app is hidden, so it's asked for again on return.
    const onVisible = () => { if (document.visibilityState === 'visible') void request() }
    void request()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      ended = true
      document.removeEventListener('visibilitychange', onVisible)
      void lock?.release()
    }
  }, [])
  return awake
}

/** A running timer: what it's for, and when it ends. */
interface Timer { id: number; text: string; step: number; ends: number }
let nextTimer = 1

/** Minutes and seconds, or hours too: "4:05", "1:02:00". */
const clock = (seconds: number) => {
  const s = Math.max(0, Math.ceil(seconds))
  const two = (n: number) => String(n).padStart(2, '0')
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`
}

/** A few short beeps and a buzz, for when a timer ends. Quietly does nothing where sound isn't allowed. */
function ring() {
  navigator.vibrate?.([300, 150, 300, 150, 300])
  try {
    const audio = new AudioContext()
    for (let i = 0; i < 3; i++) {
      const tone = audio.createOscillator()
      const volume = audio.createGain()
      tone.frequency.value = 880
      volume.gain.value = 0.3
      tone.connect(volume).connect(audio.destination)
      tone.start(audio.currentTime + i * 0.4)
      tone.stop(audio.currentTime + i * 0.4 + 0.25)
    }
    setTimeout(() => void audio.close(), 2000)
  } catch { /* The vibration and the message on screen are enough. */ }
}

/** Timers started from the steps. They keep running when moving between steps, and ring when they end. */
function useTimers() {
  const [timers, setTimers] = useState<Timer[]>([])
  const [now, setNow] = useState(Date.now())
  const rung = useRef(new Set<number>())
  useEffect(() => {
    if (!timers.length) return
    const tick = setInterval(() => {
      const time = Date.now()
      setNow(time)
      for (const timer of timers) {
        if (timer.ends <= time && !rung.current.has(timer.id)) {
          rung.current.add(timer.id)
          ring()
        }
      }
    }, 250)
    return () => clearInterval(tick)
  }, [timers])
  return {
    timers, now,
    start: (text: string, seconds: number, step: number) =>
      setTimers((list) => [...list, { id: nextTimer++, text, step, ends: Date.now() + seconds * 1000 }]),
    stop: (id: number) => setTimers((list) => list.filter((timer) => timer.id !== id)),
  }
}

/**
 * The recipe's steps one at a time, in large text, with the ingredients each step mentions, for
 * following on a phone while cooking. `servings` is the number of portions chosen on the recipe page.
 */
export function CookingMode({ recipe, servings, onClose, onCooked }: {
  recipe: Recipe
  servings: number
  onClose: () => void
  /** The last step's button: the recipe is done. */
  onCooked: () => void
}) {
  const { t } = useTranslation()
  const format = useFormat()
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [step, setStep] = useState(0)
  const awake = useScreenAwake()
  const { timers, now, start, stop } = useTimers()
  const count = recipe.steps.length
  const last = step === count - 1
  const factor = servings / recipe.servings
  const go = (by: number) => setStep((s) => Math.min(count - 1, Math.max(0, s + by)))

  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => dialog?.close()
  }, [])

  const text = recipe.steps[step] ?? ''
  const used = stepIngredients(text, recipe.ingredients)
  const times = stepTimers(text)
  return (
    <dialog ref={ref} className="cooking" aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose() }}
      onKeyDown={(e) => {
        // Arrow keys move between steps, unless a button with its own use of them has the focus.
        if (e.key === 'ArrowRight') go(1)
        else if (e.key === 'ArrowLeft') go(-1)
      }}>
      <div className="cooking-body">
        <div className="cooking-head">
          <div className="stack-s">
            <h2 id={id}>{recipe.title}</h2>
            <span className="muted">{t('cook.step', { n: step + 1, count })}</span>
          </div>
          <button type="button" className="quiet icon" aria-label={t('common.close')} onClick={onClose}>×</button>
        </div>
        <div className="meter" aria-hidden="true"><div style={{ width: `${((step + 1) / count) * 100}%` }} /></div>
        <p className="cooking-step" aria-live="polite"><Scaled text={text} factor={factor} /></p>
        {times.length > 0 && (
          <div className="row">
            {times.map((time, n) => (
              <button type="button" key={n} onClick={() => start(time.text, time.seconds, step)}>
                ⏱ {t('cook.startTimer', { time: time.text })}
              </button>
            ))}
          </div>
        )}
        {timers.length > 0 && (
          <ul className="timers" aria-label={t('cook.timers')}>
            {timers.map((timer) => {
              const left = (timer.ends - now) / 1000
              const done = left <= 0
              return (
                <li key={timer.id} className={`panel row nowrap${done ? ' timer-done' : ''}`} role={done ? 'alert' : undefined}>
                  <span className="grow">
                    {done ? t('cook.timerDone', { time: timer.text }) : timer.text}
                    <span className="muted small"> · {t('cook.step', { n: timer.step + 1, count })}</span>
                  </span>
                  {!done && <strong className="num timer-clock">{clock(left)}</strong>}
                  <button type="button" className="quiet icon" aria-label={t('cook.stopTimer', { time: timer.text })}
                    onClick={() => stop(timer.id)}>×</button>
                </li>
              )
            })}
          </ul>
        )}
        {used.length > 0 && (
          <section className="panel stack-s">
            <h3 className="muted">{t('cook.forStep')}</h3>
            <ul className="lines">
              {used.map((i, n) => (
                <li className="ingredient" key={n}>
                  <span className="num">{format.amount(i.amount === null ? null : scaleAmount(i.amount, recipe.servings, servings), i.unit)}</span>
                  <span>{i.name}{i.note && <span className="muted small"> (<Scaled text={i.note} factor={factor} />)</span>}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {awake && <p className="small muted">{t('cook.awake')}</p>}
      </div>
      <div className="row nowrap cooking-nav">
        <button type="button" className="large fit" disabled={step === 0} onClick={() => go(-1)}>← {t('cook.previous')}</button>
        {last
          ? <button type="button" className="primary large fit" onClick={onCooked}>{t('cook.done')}</button>
          : <button type="button" className="primary large fit" onClick={() => go(1)}>{t('cook.next')} →</button>}
      </div>
    </dialog>
  )
}
