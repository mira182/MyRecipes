import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useFormat } from './ui.tsx'

/** The same star as the favourite icon beside a recipe's title. */
const STAR = 'M12 2.5l2.9 5.9 6.6 1-4.75 4.6 1.1 6.5L12 17.4l-5.85 3.1 1.1-6.5L2.5 9.4l6.6-1z'
const SLOTS = [1, 2, 3, 4, 5]

/** Rounds to the nearest half point, as the stars are drawn. */
export const toHalf = (value: number) => Math.round(value * 2) / 2

/** One star, filled for `fill` of its width (0, 0.5 or 1): an outline with the filled part laid over it. */
function Star({ fill, size }: { fill: number; size: number }) {
  const svg = (filled: boolean) => (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d={STAR} fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  )
  return (
    <span className="rating-star">
      {svg(false)}
      {fill > 0 && <span className="rating-fill" style={{ width: `${fill * 100}%` }}>{svg(true)}</span>}
    </span>
  )
}

/** A rating shown as five stars, to the nearest half. Screen readers hear "4.5 out of 5". */
export function Stars({ value, size = 18 }: { value: number; size?: number }) {
  const { t } = useTranslation()
  const format = useFormat()
  const shown = toHalf(value)
  return (
    <span className="rating" role="img" aria-label={t('rating.outOf5', { value: format.number(shown, 1) })}>
      {SLOTS.map((n) => <Star key={n} size={size} fill={Math.min(1, Math.max(0, shown - (n - 1)))} />)}
    </span>
  )
}

/**
 * The signed-in person's own rating, set by tapping a star: its left half gives a half point, its right
 * half a whole one. Pointing at the stars previews the rating first.
 */
export function RateStars({ value, onRate, disabled, size = 30 }: {
  value: number | null
  onRate: (rating: number | null) => void
  disabled?: boolean
  size?: number
}) {
  const { t } = useTranslation()
  const format = useFormat()
  const [preview, setPreview] = useState<number | null>(null)
  const shown = preview ?? value ?? 0
  return (
    <span className="rate" role="group" aria-label={t('rating.yours')} onPointerLeave={() => setPreview(null)}>
      {SLOTS.map((n) => (
        <span className="rate-slot" key={n}>
          <Star size={size} fill={Math.min(1, Math.max(0, shown - (n - 1)))} />
          {[n - 0.5, n].map((rating, half) => (
            <button key={rating} type="button" className={half ? 'rate-right' : 'rate-left'} disabled={disabled}
              aria-label={t('rating.rate', { value: format.number(rating, 1) })} aria-pressed={value === rating}
              onPointerEnter={() => setPreview(rating)} onFocus={() => setPreview(rating)} onBlur={() => setPreview(null)}
              onClick={() => onRate(rating)} />
          ))}
        </span>
      ))}
      {value !== null && (
        <button type="button" className="quiet icon" aria-label={t('rating.remove')} title={t('rating.remove')} disabled={disabled}
          onClick={() => onRate(null)}>×</button>
      )}
    </span>
  )
}
