import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

/** `done` confirms something worked and closes by itself. `notice` needs reading, so it stays until closed. */
export type NotificationKind = 'done' | 'notice'
interface Shown { id: number; text: string; kind: NotificationKind }

/** How long a `done` notification stays, in milliseconds: at least 4 s, longer for long texts so they can be read. */
const shownFor = (text: string) => Math.max(4000, text.length * 60)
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
 * Works from anywhere, and stays on screen when the page changes. The same text isn't shown twice at once.
 */
export function notify(text: string, kind: NotificationKind = 'done') {
  const id = nextId++
  changed([...list.filter((n) => n.text !== text), { id, text, kind }].slice(-MOST))
  if (kind === 'done') setTimeout(() => dismiss(id), shownFor(text))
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
          <button type="button" className="quiet icon" aria-label={t('common.close')} onClick={() => dismiss(n.id)}>×</button>
        </div>
      ))}
    </div>
  )
}
