import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { normalize } from '@myrecipes/shared'
import { api, useAction } from './api.ts'
import { ErrorText } from './ui.tsx'

const TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_BYTES = 15 * 1024 * 1024 // Same limit as in server/src/images.ts

/**
 * Takes a photo of the fridge or pantry and adds what the server recognizes to "I have at home".
 * The names land in the same chips as typed ones, so the person can remove wrong ones or add missed ones.
 * On phones the file input opens the back camera; on computers it picks a photo.
 */
export function PantryScan({ pantry, onChange }: { pantry: string[]; onChange: (pantry: string[]) => void }) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const { run, busy, error, setError } = useAction()
  const [added, setAdded] = useState<number | null>(null)

  async function scan(file: File | undefined) {
    if (!file) return
    setAdded(null)
    if (!TYPES.includes(file.type)) return setError('imageInvalid')
    if (file.size > MAX_BYTES) return setError('imageTooLarge')
    const result = await run(() => api<{ ingredients: string[] }>('POST', '/pantry/scan', file))
    if (!result) return
    const fresh = result.ingredients.filter((name) => !pantry.some((p) => normalize(p) === normalize(name)))
    onChange([...pantry, ...fresh])
    setAdded(fresh.length)
  }

  return (
    <div className="stack-s">
      <input ref={input} type="file" accept={TYPES.join(',')} capture="environment" hidden
        onChange={(e) => { void scan(e.target.files?.[0]); e.target.value = '' }} />
      <div><button type="button" disabled={busy} onClick={() => input.current?.click()}>
        {t(busy ? 'search.scanning' : 'search.scan')}
      </button></div>
      {added !== null && (
        <p className="small muted" role="status">{t(added ? 'search.scanAdded' : 'search.scanNothing', { count: added })}</p>
      )}
      <ErrorText code={error} />
    </div>
  )
}
