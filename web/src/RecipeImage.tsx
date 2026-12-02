import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Recipe } from '@myrecipes/shared'
import { recipeImageUrl } from './api.ts'

/** A recipe's photo. Cards without one show an icon, so they all line up. */
export function RecipeImage({ recipe, size }: { recipe: Pick<Recipe, 'id' | 'image'>; size: 'full' | 'thumbnail' }) {
  const url = recipeImageUrl(recipe, size)
  const [failed, setFailed] = useState('')
  if (url && failed !== url) {
    // The recipe name is always next to the photo, so screen readers don't need to hear it twice.
    return <img className={`photo ${size}`} src={url} alt="" decoding="async"
      loading={size === 'thumbnail' ? 'lazy' : 'eager'} onError={() => setFailed(url)} />
  }
  if (size === 'full') return null
  return (
    <span className="photo thumbnail placeholder" aria-hidden="true">
      <svg width="72" height="72" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
        strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 11h16v2a7 7 0 0 1-7 7h-2a7 7 0 0 1-7-7zM2 11h20M9 8c-1-2 1-2 0-4M14 8c-1-2 1-2 0-4" />
      </svg>
    </span>
  )
}

/** undefined = keep the current photo, null = remove it, File = replace it. */
export type ImageChange = File | null | undefined
const TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_BYTES = 15 * 1024 * 1024 // Same limit as in server/src/images.ts

export function ImagePicker({ current, change, onChange, onError }: {
  current: string | null
  change: ImageChange
  onChange: (change: ImageChange) => void
  onError: (code: string) => void
}) {
  const { t } = useTranslation()
  const input = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<string | null>(null)
  useEffect(() => {
    if (!(change instanceof File)) return setPreview(null)
    const url = URL.createObjectURL(change)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [change])
  const shown = change === undefined ? current : preview

  function choose(file: File | undefined) {
    if (!file) return
    if (!TYPES.includes(file.type)) return onError('imageInvalid')
    if (file.size > MAX_BYTES) return onError('imageTooLarge')
    onError('')
    onChange(file)
  }

  return (
    <div className="stack-s">
      <strong className="small">{t('form.photo')}</strong>
      {shown && <img className="photo full" src={shown} alt={t('form.photoPreview')} />}
      {/* The browser's own file button can't be translated, so it's hidden behind ours. */}
      <input ref={input} type="file" accept={TYPES.join(',')} hidden
        onChange={(e) => { choose(e.target.files?.[0]); e.target.value = '' }} />
      <div className="row">
        <button type="button" onClick={() => input.current?.click()}>{t(shown ? 'form.changePhoto' : 'form.addPhoto')}</button>
        {shown && (
          <button type="button" className="danger" onClick={() => onChange(current ? null : undefined)}>{t('form.removePhoto')}</button>
        )}
      </div>
      <p className="small muted">{t('form.photoHint')}</p>
    </div>
  )
}
