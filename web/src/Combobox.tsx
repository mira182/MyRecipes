import { useId, useState, type ReactNode } from 'react'

export interface ComboOption {
  key: string
  label: string
  /** Extra detail shown on the right, such as calories. */
  hint?: ReactNode
}

/**
 * A text box with a list of suggestions, which can be used with a keyboard, mouse
 * or touch. Typing is never limited to the suggestions.
 */
export function Combobox({ value, onInput, options, onPick, label, placeholder, inputMode, maxLength, arrow, onLeave, onEnter }: {
  value: string
  onInput: (text: string) => void
  /** Already filtered for what's typed. */
  options: ComboOption[]
  onPick: (option: ComboOption) => void
  label: string
  placeholder?: string
  inputMode?: 'text' | 'decimal'
  maxLength?: number
  /** Shows a ▾ like a dropdown, so it's clear there's a list. */
  arrow?: boolean
  /** Called when the focus leaves the box. */
  onLeave?: () => void
  /** Called on Enter when something is typed and no suggestion is highlighted, such as to add what was typed. */
  onEnter?: () => void
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const shown = open && options.length > 0

  function pick(option: ComboOption) {
    onPick(option)
    setOpen(false)
    setActive(-1)
  }

  return (
    <div className={arrow ? 'combobox has-arrow' : 'combobox'}>
      {/* Clicks pass through the arrow to the box, which opens the list. */}
      {arrow && (
        <svg className="combobox-arrow" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
      <input
        role="combobox" aria-label={label} aria-autocomplete="list" aria-expanded={shown} aria-controls={id}
        aria-activedescendant={shown && active >= 0 ? `${id}-${active}` : undefined}
        value={value} placeholder={placeholder} inputMode={inputMode} maxLength={maxLength} autoComplete="off"
        onChange={(e) => { onInput(e.target.value); setOpen(true); setActive(-1) }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => { setOpen(false); setActive(-1); onLeave?.() }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (!open) return setOpen(true)
            const step = e.key === 'ArrowDown' ? 1 : -1
            setActive((i) => (options.length ? (i + step + options.length) % options.length : -1))
          } else if (e.key === 'Enter' && shown && active >= 0) {
            // Picks the highlighted suggestion instead of saving the form.
            e.preventDefault()
            pick(options[active]!)
          } else if (e.key === 'Enter' && onEnter && value.trim()) {
            e.preventDefault()
            setOpen(false)
            onEnter()
          } else if (e.key === 'Escape' && shown) {
            e.preventDefault()
            e.stopPropagation()
            setOpen(false)
          }
        }}
      />
      {shown && (
        <ul id={id} role="listbox" aria-label={label} className="combobox-list">
          {options.map((option, i) => (
            <li key={option.key} id={`${id}-${i}`} role="option" aria-selected={i === active}
              // Keeps the focus in the box, so picking doesn't close the list first.
              onPointerDown={(e) => e.preventDefault()}
              onPointerEnter={() => setActive(i)}
              onClick={() => pick(option)}>
              <span>{option.label}</span>
              {option.hint && <span className="combobox-hint">{option.hint}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
