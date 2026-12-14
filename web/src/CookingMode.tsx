import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { scaleAmount, stepIngredients, type Recipe } from '@myrecipes/shared'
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
