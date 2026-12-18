import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { displayAmount, metricText, normalize, parseNumber, scaleText, type Unit } from '@myrecipes/shared'
import { errorCode } from './api.ts'
import { Combobox } from './Combobox.tsx'

/** Formats numbers, amounts and dates in the chosen language. */
export function useFormat() {
  const { t, i18n } = useTranslation()
  const locale = i18n.language === 'cs' ? 'cs-CZ' : 'en-GB'
  const number = (value: number, digits = 0) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)
  return {
    number,
    kcal: (value: number) => `${number(value)} kcal`,
    amount: (amount: number | null, unit: Unit | null) => {
      if (amount === null) return ''
      const d = displayAmount(amount, unit)
      return d.unit ? `${number(d.value, 2)} ${t(`units.${d.unit}`, { count: d.value })}` : number(d.value, 2)
    },
    day: (date: string) => new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'numeric', timeZone: 'UTC' })
      .format(new Date(`${date}T00:00:00Z`)),
    shortDay: (date: string) => new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'UTC' })
      .format(new Date(`${date}T00:00:00Z`)),
    /** How long ago a moment was, in calendar days on this device: "today", "yesterday", "3 days ago", "2 months ago". */
    ago: (moment: string) => {
      const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
      const days = Math.max(0, Math.round((midnight(new Date()) - midnight(new Date(moment))) / 86_400_000))
      const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
      if (days < 31) return relative.format(-days, 'day')
      if (days < 365) return relative.format(-Math.round(days / 30.4), 'month')
      return relative.format(-Math.round(days / 365), 'year')
    },
  }
}

/** Keeps text on one line, shrinking its font when it would not fit the space it is given. */
export function FitText({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => {
      el.style.fontSize = ''
      const ratio = el.clientWidth / el.scrollWidth
      if (ratio < 1) el.style.fontSize = `${parseFloat(getComputedStyle(el).fontSize) * ratio}px`
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(el)
    return () => observer.disconnect()
  })
  return <strong ref={ref} className={className ? `fit ${className}` : 'fit'}>{children}</strong>
}

export function ErrorText({ code }: { code: string }) {
  const { t } = useTranslation()
  return code ? <p className="error" role="alert">{t(`errors.${code}`, { defaultValue: t('errors.server') })}</p> : null
}

/** Shows a loading or error message until the data is ready. */
export function Pending({ query }: { query: { isPending: boolean; error: unknown } }) {
  const { t } = useTranslation()
  if (query.error) return <ErrorText code={errorCode(query.error)} />
  return query.isPending ? <p className="muted" role="status">{t('common.loading')}</p> : null
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field">{label}{children}</label>
}

/** A number box that accepts both 1.5 and 1,5, as well as fractions. Empty means null. */
export function NumberInput({ value, onChange, label, id, suggestions }: {
  value: number | null
  onChange: (value: number | null) => void
  label?: string
  id?: string
  /** Common values offered in a list. Any number can still be typed. */
  suggestions?: number[]
}) {
  const { i18n } = useTranslation()
  const show = (v: number | null) => {
    const s = v === null ? '' : String(Math.round(v * 1000) / 1000)
    return i18n.language === 'cs' ? s.replace('.', ',') : s
  }
  const [text, setText] = useState(() => show(value))
  useEffect(() => {
    // Follow changes made elsewhere, but leave what's being typed alone.
    setText((current) => (parseNumber(current) === value ? current : show(value)))
  }, [value])
  const type = (raw: string) => {
    const next = raw.replace(/[^\d.,/ ]/g, '')
    setText(next)
    onChange(parseNumber(next))
  }
  if (suggestions) {
    // Typing is still free: the list only offers common values, starting with what's typed.
    const typed = text.trim()
    const options = suggestions.map((n) => ({ key: String(n), label: show(n) }))
      .filter((o) => !typed || (o.label.startsWith(typed) && o.label !== typed))
    return (
      <Combobox label={label ?? ''} value={text} inputMode="decimal" options={options} onInput={type} arrow
        onPick={(o) => { setText(o.label); onChange(Number(o.key)) }} />
    )
  }
  return (
    <input id={id} type="text" inputMode="decimal" autoComplete="off" aria-label={label} value={text}
      onChange={(e) => type(e.target.value)} />
  )
}

/** Most suggestions listed under a ChipInput at once. */
const MOST_SUGGESTIONS = 8

/**
 * A list of short texts. Enter, a comma or leaving the box adds one. `suggestions` are offered in
 * the order given, such as the most recently used first, leaving out those already added.
 */
export function ChipInput({ label, values, onChange, suggestions }: {
  label: string
  values: string[]
  onChange: (values: string[]) => void
  suggestions?: string[]
}) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const add = (raw: string) => {
    const next = [...values]
    for (const part of raw.split(',').map((p) => p.trim().slice(0, 40)).filter(Boolean)) {
      if (!next.some((v) => normalize(v) === normalize(part))) next.push(part)
    }
    setText('')
    if (next.length !== values.length) onChange(next)
  }
  const type = (value: string) => (value.includes(',') ? add(value) : setText(value))
  const typed = normalize(text.trim())
  const added = new Set(values.map(normalize))
  const options = (suggestions ?? [])
    .filter((s) => !added.has(normalize(s)) && normalize(s).includes(typed))
    .slice(0, MOST_SUGGESTIONS)
    .map((s) => ({ key: s, label: s }))
  return (
    <div className="stack-s">
      <Field label={label}>
        {suggestions ? (
          <Combobox label={label} value={text} placeholder={t('common.chipHint')} options={options} onInput={type}
            onPick={(o) => add(o.label)} onEnter={() => add(text)} onLeave={() => add(text)} />
        ) : (
          <input value={text} enterKeyHint="done" autoComplete="off" placeholder={t('common.chipHint')}
            onChange={(e) => type(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && text.trim()) { e.preventDefault(); add(text) }
            }}
            onBlur={() => add(text)} />
        )}
      </Field>
      {values.length > 0 && (
        <div className="row">
          {values.map((v) => (
            <span className="chip" key={v}>{v}
              <button type="button" aria-label={t('common.removeItem', { name: v })}
                onClick={() => onChange(values.filter((x) => x !== v))}>×</button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

export function Toggles<T extends string>({ label, options, values, onChange, text }: {
  label: string
  options: readonly T[]
  values: T[]
  onChange: (values: T[]) => void
  text: (option: T) => string
}) {
  return (
    <fieldset className="stack-s">
      <legend className="small"><strong>{label}</strong></legend>
      <div className="row">
        {options.map((o) => (
          <label className="check" key={o}>
            <input type="checkbox" checked={values.includes(o)}
              onChange={(e) => onChange(e.target.checked ? [...values, o] : values.filter((v) => v !== o))} />
            {text(o)}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => dialog?.close()
  }, [])
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose() }}>
      <div className="stack">
        <div className="row between">
          <h2 id={id} className="grow">{title}</h2>
          <button type="button" className="quiet icon" aria-label={t('common.close')} onClick={onClose}>×</button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

/** A button that asks for confirmation in the app's own language. */
export function ConfirmButton({ label, question, action, className = 'danger', disabled, skip, icon, iconLabel = label }: {
  label: string
  question: string
  /** Shown on the button instead of the label, which still names it and titles the question. */
  icon?: ReactNode
  /** Names an icon button when the label alone isn't enough, such as "Delete Milk" in a list. */
  iconLabel?: string
  action: () => void
  className?: string
  disabled?: boolean
  /** Set when there's nothing to lose, so no question is needed. */
  skip?: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className={icon ? `${className} icon` : className} disabled={disabled}
        aria-label={icon ? iconLabel : undefined} title={icon ? iconLabel : undefined}
        onClick={() => (skip ? action() : setOpen(true))}>{icon ?? label}</button>
      {open && (
        <Dialog title={label} onClose={() => setOpen(false)}>
          <p>{question}</p>
          <div className="row">
            <button type="button" className="primary" onClick={() => { setOpen(false); action() }}>{label}</button>
            <button type="button" onClick={() => setOpen(false)}>{t('common.cancel')}</button>
          </div>
        </Dialog>
      )}
    </>
  )
}

/** Whether a recipe's link is a YouTube video. */
export function isYouTube(url: string): boolean {
  try {
    return /(^|\.)(youtube\.com|youtu\.be)$/.test(new URL(url).hostname)
  } catch {
    return false
  }
}

/** Text with its metric amounts adjusted for the chosen portions. Changed amounts are bold. */
/** Steps and notes are shown in metric units, like the ingredients, even if they were written in US units. */
export function Scaled({ text, factor }: { text: string; factor: number }) {
  return <>{scaleText(metricText(text), factor).map((p, i) => (p.scaled ? <strong key={i}>{p.text}</strong> : p.text))}</>
}

/** Drawings for icon buttons used on several pages, in a 24×24 box. */
export const ICON_PATHS = {
  edit: 'M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z',
  delete: 'M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6',
}

/** A line icon for an icon button. `filled` fills the last path, to show something is on. */
export function Icon({ paths, size = 24, filled = false }: { paths: string[]; size?: number; filled?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths.map((d, i) => <path key={d} d={d} fill={filled && i === paths.length - 1 ? 'currentColor' : 'none'} />)}
    </svg>
  )
}
