import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { normalize } from '@myrecipes/shared'
import { api, errorCode } from './api.ts'
import { ErrorText } from './ui.tsx'

const TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_BYTES = 15 * 1024 * 1024 // Same limit as in server/src/images.ts
const ASK_EVERY_MS = 3000

type Phase = 'waiting' | 'reading' | 'writing'
type Result = { done: false; phase?: Phase } | { done: true; ingredients: string[] }
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Takes a photo of the fridge or pantry and adds what the server recognizes to "I have at home".
 * The names land in the same chips as typed ones, so the person can remove wrong ones or add missed ones.
 * On phones the file input opens the back camera; on computers it picks a photo. The model runs at
 * home and can take minutes, so the server answers with a scan id and this asks for the result.
 */
export function PantryScan({ pantry, onChange }: { pantry: string[]; onChange: (pantry: string[]) => void }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [phase, setPhase] = useState<Phase>('waiting')
  const [minutes, setMinutes] = useState(0)
  const [error, setError] = useState('')
  const [added, setAdded] = useState<number | null>(null)
  // The latest pantry, as the person may edit the chips while the scan runs.
  const latest = useRef(pantry)
  latest.current = pantry
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])

  async function scan(file: File | undefined) {
    if (!file) return
    setAdded(null)
    setError('')
    if (!TYPES.includes(file.type)) return setError('imageInvalid')
    if (file.size > MAX_BYTES) return setError('imageTooLarge')
    setBusy(true)
    setPhase('waiting')
    setMinutes(0)
    const started = Date.now()
    try {
      const { id } = await api<{ id: string }>('POST', '/pantry/scan', file)
      let result: Result = { done: false }
      while (!result.done && mounted.current) {
        await wait(ASK_EVERY_MS)
        result = await api<Result>('GET', `/pantry/scan/${id}`)
        if (!result.done && result.phase) setPhase(result.phase)
        setMinutes(Math.floor((Date.now() - started) / 60_000))
      }
      if (!result.done) return
      const fresh = result.ingredients.filter((name) => !latest.current.some((p) => normalize(p) === normalize(name)))
      onChange([...latest.current, ...fresh])
      setAdded(fresh.length)
    } catch (err) {
      if (mounted.current) setError(errorCode(err))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  return (
    <div className="stack-s">
      <input ref={input} type="file" accept={TYPES.join(',')} capture="environment" hidden
        onChange={(e) => { void scan(e.target.files?.[0]); e.target.value = '' }} />
      <div><button type="button" disabled={busy} onClick={() => input.current?.click()}>{t('search.scan')}</button></div>
      {busy && <p className="small muted" role="status">{t(`search.scanPhase.${phase}`)} {t('search.scanMinutes', { count: minutes })}</p>}
      {added !== null && (
        <p className="small muted" role="status">{t(added ? 'search.scanAdded' : 'search.scanNothing', { count: added })}</p>
      )}
      <ErrorText code={error} />
    </div>
  )
}
