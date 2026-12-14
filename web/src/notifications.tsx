import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

/** `done` confirms something worked and closes by itself. `notice` needs reading, so it stays until closed. */
export type NotificationKind = 'done' | 'notice'
/** A button in the notification, such as Undo. Pressing it also closes the notification. */
export interface NotificationAction { label: string; run: () => void }
interface Shown { id: number; text: string; kind: NotificationKind; action?: NotificationAction }

/**
 * How long a `done` notification stays, in milliseconds: at least 4 s, longer for long texts so they
 * can be read, and at least 8 s with a button, so there's time to press it.
 */
const shownFor = (text: string, action?: NotificationAction) => Math.max(action ? 8000 : 4000, text.length * 60)
/** Older notifications are dropped beyond this, so a burst doesn't cover the screen. */
const MOST = 3

let list: Shown[] = []
let nextId = 1
const listeners = new Set<() => void>()
const changed = (next: Shown[]) => { list = next; listeners.forEach((l) => l()) }

export function dismiss(id: number) {
  changed(list.filter((n) => n.id !== id))
}

/**
 * Shows a message in the app's one place for notifications, such as "Added to the shopping list".
 * Works from anywhere, and stays on screen when the page changes. The same text isn't shown twice at
 * once, unless it has a button: each Undo belongs to its own change.
 */
export function notify(text: string, kind: NotificationKind = 'done', action?: NotificationAction) {
  const id = nextId++
  const others = action ? list : list.filter((n) => n.action || n.text !== text)
  changed([...others, { id, text, kind, action }].slice(-MOST))
  if (kind === 'done') setTimeout(() => dismiss(id), shownFor(text, action))
}

/** Clears notifications, for example when they no longer apply after moving to another week. */
export function dismissAll() {
  if (list.length) changed([])
}

/** Rendered once, by App. */
export function Notifications() {
  const { t } = useTranslation()
  const shown = useSyncExternalStore((listener) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }, () => list)
  // Always rendered, so screen readers announce notifications as they're added.
  return (
    <div className="notifications" role="status" aria-live="polite">
      {shown.map((n) => (
        <div key={n.id} className={`notification ${n.kind}`}>
          <span className="grow">{n.text}</span>
          {n.action && (
            <button type="button" className="quiet undo" onClick={() => { dismiss(n.id); n.action!.run() }}>{n.action.label}</button>
          )}
          <button type="button" className="quiet icon" aria-label={t('common.close')} onClick={() => dismiss(n.id)}>×</button>
        </div>
      ))}
    </div>
  )
}
