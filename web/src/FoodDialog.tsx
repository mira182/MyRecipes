import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  densityFor, FOOD_CATEGORIES, FOOD_CATEGORY_ICONS, guessFoodCategory, isValidBarcode, nameMatches, normalize,
  type Food, type FoodCategory, type FoodInput,
} from '@myrecipes/shared'
import { api, useAction, useFoods } from './api.ts'
import { BarcodeScanner, canScan } from './BarcodeScanner.tsx'
import { Dialog, ErrorText, Field, NumberInput, useFormat } from './ui.tsx'

export const blankFood = (name = ''): FoodInput => ({
  name, basis: 'g', kcal: 0, protein: null, carbs: null, fat: null,
  density: densityFor(name), pieceGrams: null, source: 'manual', sourceId: null, category: null,
})

/** The category a food is shown under: the one chosen, or a guess from its name. */
export const categoryOf = (food: Pick<FoodInput, 'name' | 'category'>): FoodCategory =>
  food.category ?? guessFoodCategory(food.name)

type Draft = Omit<FoodInput, 'kcal'> & { kcal: number | null }

/** Creates a food, or updates it when given an id. */
export function FoodForm({ food, id, onSaved }: { food: FoodInput; id?: string; onSaved: (food: Food) => void }) {
  const { t } = useTranslation()
  const action = useAction()
  // A new food entered by hand starts with empty calories, so they can't be left at 0 by accident.
  const [draft, setDraft] = useState<Draft>(
    id || food.source !== 'manual' ? food : { ...food, kcal: null })
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }))
  const number = (key: 'kcal' | 'protein' | 'carbs' | 'fat' | 'density' | 'pieceGrams') =>
    <NumberInput value={draft[key]} onChange={(value) => set({ [key]: value })} />

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!draft.name.trim()) return action.setError('nameRequired')
    if (draft.kcal === null || draft.kcal > 1000) return action.setError('kcalRequired')
    if ([draft.protein, draft.carbs, draft.fat].some((m) => m !== null && m > 100)) return action.setError('macroRange')
    // The server doesn't accept zero for density or piece weight. Zero means unknown.
    const body = { ...draft, density: draft.density || null, pieceGrams: draft.pieceGrams || null, category: categoryOf(draft) }
    const saved = await action.run(
      () => (id ? api<Food>('PUT', `/foods/${id}`, body) : api<Food>('POST', '/foods', body)), 'foods', 'recipes')
    if (saved) onSaved(saved)
  }

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <Field label={t('food.name')}>
        <input value={draft.name} maxLength={200} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      {/* Until one is chosen, this follows a guess from the name. */}
      <Field label={t('food.category')}>
        <select value={categoryOf(draft)} onChange={(e) => set({ category: e.target.value as FoodCategory })}>
          {FOOD_CATEGORIES.map((c) => <option key={c} value={c}>{FOOD_CATEGORY_ICONS[c]} {t(`foodCategories.${c}`)}</option>)}
        </select>
      </Field>
      <div className="fields">
        <Field label={t('food.basis')}>
          <select value={draft.basis} onChange={(e) => set({ basis: e.target.value as 'g' | 'ml' })}>
            <option value="g">100 {t('units.g')}</option>
            <option value="ml">100 {t('units.ml')}</option>
          </select>
        </Field>
        <Field label={t('food.kcal')}>{number('kcal')}</Field>
      </div>
      <p className="small muted">{t('food.kcalHint')}</p>
      <div className="fields">
        <Field label={`${t('nutrition.protein')} (g)`}>{number('protein')}</Field>
        <Field label={`${t('nutrition.carbs')} (g)`}>{number('carbs')}</Field>
        <Field label={`${t('nutrition.fat')} (g)`}>{number('fat')}</Field>
      </div>
      <div className="fields">
        <Field label={t('food.density')}>{number('density')}</Field>
        <Field label={t('food.pieceGrams')}>{number('pieceGrams')}</Field>
      </div>
      <p className="small muted">{t('food.conversionHint')}</p>
      <ErrorText code={action.error} />
      <button className="primary" disabled={action.busy}>{t('common.save')}</button>
    </form>
  )
}

export function FoodDialog({ food, onClose }: { food?: Food; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <Dialog title={t(food ? 'food.edit' : 'food.new')} onClose={onClose}>
      <FoodForm food={food ?? blankFood()} id={food?.id} onSaved={onClose} />
    </Dialog>
  )
}

/** The same product can be written with leading zeros or without (a UPC-A code inside an EAN-13 one). */
const sameBarcode = (a: string, b: string) => a.replace(/^0+/, '') === b.replace(/^0+/, '')

const TABS = ['saved', 'barcode', 'off', 'usda', 'new'] as const
type Tab = (typeof TABS)[number]

/** Finds a food in the user's list or an online database, or adds one by hand. */
export function FoodPicker({ name, onPick, onClose }: { name: string; onPick: (food: Food) => void; onClose: () => void }) {
  const { t } = useTranslation()
  const format = useFormat()
  const saved = useFoods().data ?? []
  const action = useAction()
  const [query, setQuery] = useState(name)
  const [tab, setTab] = useState<Tab>(() => (saved.some((f) => nameMatches(f.name, name)) ? 'saved' : 'off'))
  const [results, setResults] = useState<FoodInput[] | null>(null)
  const [chosen, setChosen] = useState<FoodInput | null>(null)
  /** Picks the saved copy of a food found online instead of saving it a second time. */
  function choose(food: FoodInput) {
    const existing = saved.find((f) => f.source === food.source && f.sourceId === food.sourceId)
    if (existing) onPick(existing)
    else setChosen(food)
  }

  async function search(e: FormEvent) {
    e.preventDefault()
    if (query.trim().length < 2) return action.setError('searchShort')
    setResults(null)
    const source = tab
    const found = await action.run(() =>
      api<FoodInput[]>('GET', `/food-search?${new URLSearchParams({ source, q: query.trim() })}`))
    if (found) setResults(found)
  }
  const value = (f: FoodInput) => <span className="kcal">{format.kcal(f.kcal)} / 100 {t(`units.${f.basis}`)}</span>

  const [barcode, setBarcode] = useState('')
  const [scanning, setScanning] = useState(false)
  /** The barcode that wasn't found, so its values can be entered by hand. */
  const [missing, setMissing] = useState('')
  async function lookUp(code: string) {
    setMissing('')
    action.setError('')
    if (!isValidBarcode(code)) return action.setError('barcodeInvalid')
    // A product already saved, from Open Food Facts or typed in from its packaging, is used as it is.
    const existing = saved.find((f) => f.source !== 'usda' && f.sourceId !== null && sameBarcode(f.sourceId, code))
    if (existing) return onPick(existing)
    // Barcode lookups use the Open Food Facts product database.
    const found = await action.run(() =>
      api<FoodInput[]>('GET', `/food-search?${new URLSearchParams({ source: 'off', q: code })}`))
    if (found?.[0]) choose(found[0])
    else if (found) setMissing(code)
  }

  if (chosen) {
    return (
      <Dialog title={t('food.check')} onClose={onClose}>
        <p className="small muted">{t('food.checkHint')}</p>
        <FoodForm food={chosen} onSaved={onPick} />
        <button type="button" className="quiet" onClick={() => setChosen(null)}>{t('common.back')}</button>
      </Dialog>
    )
  }
  const matches = saved.filter((f) => !query.trim() || normalize(f.name).includes(normalize(query)) || nameMatches(f.name, query))
  return (
    <Dialog title={t('food.pickTitle', { name: name || t('food.ingredient') })} onClose={onClose}>
      <div className="row">
        {TABS.map((key) => (
          <button type="button" key={key} aria-pressed={tab === key} disabled={action.busy}
            onClick={() => { setTab(key); setResults(null); setScanning(false); setMissing(''); action.setError('') }}>
            {t(`food.tabs.${key}`)}
          </button>
        ))}
      </div>
      {tab === 'barcode' && (
        <>
          <p className="small muted">{t('food.hints.barcode')}</p>
          <form className="row" onSubmit={(e) => { e.preventDefault(); void lookUp(barcode) }}>
            <input className="grow" aria-label={t('food.barcode')} placeholder={t('food.barcode')} inputMode="numeric"
              autoComplete="off" maxLength={14} value={barcode} onChange={(e) => setBarcode(e.target.value.replace(/\D/g, ''))} />
            <button className="primary" disabled={action.busy || !barcode}>{t('food.lookUp')}</button>
          </form>
          {canScan() ? (
            <div>
              <button type="button" disabled={action.busy} onClick={() => { action.setError(''); setMissing(''); setScanning(!scanning) }}>
                {t(scanning ? 'food.stopScan' : 'food.scan')}
              </button>
            </div>
          ) : <p className="small muted">{t('food.scanNeedsHttps')}</p>}
          {scanning && (
            <>
              <BarcodeScanner label={t('food.scan')}
                onCode={(code) => { setScanning(false); setBarcode(code); void lookUp(code) }}
                onError={(code) => { setScanning(false); action.setError(code) }} />
              <p className="small muted" role="status">{t('food.scanHint')}</p>
            </>
          )}
          {action.busy && <p role="status">{t('common.loading')}</p>}
          <ErrorText code={action.error} />
          {missing && (
            <div className="notice stack-s" role="status">
              <span>{t('food.barcodeNotFound', { code: missing })}</span>
              <div>
                {/* Entered by hand, so the calories start empty, but it keeps the barcode. */}
                <button type="button" onClick={() => setChosen({ ...blankFood(name), sourceId: missing })}>
                  {t('food.enterFromPackaging')}
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {tab === 'new' && <FoodForm food={blankFood(name)} onSaved={onPick} />}
      {tab === 'saved' && (
        <>
          <input aria-label={t('food.search')} placeholder={t('food.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
          {matches.length === 0 && <p className="muted">{t('food.noneSaved')}</p>}
          {matches.slice(0, 30).map((f) => (
            <button type="button" className="result" key={f.id} onClick={() => onPick(f)}><span>{f.name}</span>{value(f)}</button>
          ))}
        </>
      )}
      {(tab === 'usda' || tab === 'off') && (
        <>
          <p className="small muted">{t(`food.hints.${tab}`)}</p>
          <form className="row" onSubmit={search}>
            <input className="grow" aria-label={t('food.search')} value={query} maxLength={100} onChange={(e) => setQuery(e.target.value)} />
            <button className="primary" disabled={action.busy}>{t('food.searchButton')}</button>
          </form>
          {action.busy && <p role="status">{t('common.loading')}</p>}
          <ErrorText code={action.error} />
          {results?.length === 0 && <p>{t('food.noResults')}</p>}
          {results?.map((f) => (
            <button type="button" className="result" key={f.sourceId} onClick={() => choose(f)}><span>{f.name}</span>{value(f)}</button>
          ))}
        </>
      )}
    </Dialog>
  )
}
