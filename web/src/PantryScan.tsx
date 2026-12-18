import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { startScan, useScan } from './scanStore.ts'
import { ErrorText } from './ui.tsx'

const TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_BYTES = 15 * 1024 * 1024 // Same limit as in server/src/images.ts

/**
 * The button that takes a photo of the fridge or pantry. On phones the file input opens the back
 * camera; on computers it picks a photo. The scan itself runs on the server and is followed in
 * scanStore.ts, so the person can leave meanwhile: the result arrives as a notification.
 */
export function PantryScan() {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const scan = useScan()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!scan) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [scan])

  async function choose(file: File | undefined) {
    if (!file) return
    setError('')
    if (!TYPES.includes(file.type)) return setError('imageInvalid')
    if (file.size > MAX_BYTES) return setError('imageTooLarge')
    setSending(true)
    setError(await startScan(file))
    setSending(false)
  }

  const minutes = scan ? Math.max(0, Math.floor((now - Date.parse(scan.startedAt)) / 60_000)) : 0
  return (
    <div className="stack-s">
      <input ref={input} type="file" accept={TYPES.join(',')} capture="environment" hidden
        onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = '' }} />
      <div><button type="button" disabled={sending || Boolean(scan)} onClick={() => input.current?.click()}>{t('search.scan')}</button></div>
      {(sending || scan) && (
        <p className="small muted scan-status" role="status">
          <span className="spinner" aria-hidden="true" />
          <span>{t(`search.scanPhase.${scan?.phase ?? 'waiting'}`)} {minutes > 0 && t('search.scanMinutes', { count: minutes })}</span>
        </p>
      )}
      <ErrorText code={error} />
    </div>
  )
}
