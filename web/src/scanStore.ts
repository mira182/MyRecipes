import { useSyncExternalStore } from 'react'
import i18n from 'i18next'
import { normalize } from '@myrecipes/shared'
import { api, errorCode } from './api.ts'
import { notify } from './notifications.tsx'

/**
 * The "I have at home" list and the camera scan that fills it. Both live outside any page: a scan
 * takes minutes on a NAS, so the person can leave the page or close the app meanwhile. The server
 * keeps their latest scan, and the app picks it up when it opens or comes back to the screen.
 */
export type ScanPhase = 'waiting' | 'reading' | 'writing'
export interface Scan { id: string; startedAt: string; done: boolean; phase?: ScanPhase; ingredients?: string[]; error?: string }

const ASK_EVERY_MS = 4000
let pantry: string[] = []
let scan: Scan | null = null
let polling = false
let showRecipes = () => {}
const listeners = new Set<() => void>()
const changed = () => listeners.forEach((l) => l())
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function setPantry(next: string[]) {
  pantry = next
  changed()
}
export const usePantry = () => useSyncExternalStore(subscribe, () => pantry)
export const useScan = () => useSyncExternalStore(subscribe, () => scan)

/** App passes its navigation here, for the notification's Show recipes button. */
export function onShowRecipes(go: () => void) {
  showRecipes = go
}

function finish(done: Scan) {
  scan = null
  changed()
  void api('DELETE', `/pantry/scan/${done.id}`).catch(() => {})
  if (done.error) return notify(i18n.t(`errors.${done.error}`, { defaultValue: i18n.t('errors.server') }), 'notice')
  const fresh = (done.ingredients ?? []).filter((name) => !pantry.some((p) => normalize(p) === normalize(name)))
  setPantry([...pantry, ...fresh])
  notify(i18n.t(fresh.length ? 'search.scanAdded' : 'search.scanNothing', { count: fresh.length }), 'notice',
    fresh.length ? { label: i18n.t('search.showRecipes'), run: () => showRecipes() } : undefined)
}

function show(latest: Scan | null) {
  if (latest?.done) return finish(latest)
  scan = latest
  changed()
  if (latest) void poll()
}

async function poll() {
  if (polling) return
  polling = true
  try {
    while (scan && !scan.done) {
      await new Promise((resolve) => setTimeout(resolve, ASK_EVERY_MS))
      // Phones pause hidden pages; checkScan runs again when the app is back on screen.
      if (document.hidden) return
      show((await api<{ scan: Scan | null }>('GET', '/pantry/scan')).scan)
    }
  } catch {
    // Offline or signed out: checkScan tries again later.
  } finally {
    polling = false
  }
}

/** Picks up a scan started earlier. App calls it when it opens and whenever it comes back on screen. */
export async function checkScan() {
  try {
    show((await api<{ scan: Scan | null }>('GET', '/pantry/scan')).scan)
  } catch {
    // Tried again the next time.
  }
}

/** Sends the photo. Returns an error code for the locale files, or '' once the scan has started. */
export async function startScan(file: File): Promise<string> {
  try {
    show(await api<Scan>('POST', '/pantry/scan', file))
    return ''
  } catch (err) {
    return errorCode(err)
  }
}
