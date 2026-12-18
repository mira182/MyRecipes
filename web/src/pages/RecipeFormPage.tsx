import { useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import {
  amountInBasis, CATEGORIES, convertText, metricText, isCalorieFree, MEALS, nameMatches, normalize, parseIngredient, recipeNutrition, tagsByLastUse,
  type Category, type Food, type Ingredient, type Recipe, type RecipeInput, type Unit, type WebRecipe,
} from '@myrecipes/shared'
import { api, queryClient, recipeImageUrl, saveCalorieFree, useAction, useFoods, useHousehold, useRecipes, useUser } from '../api.ts'
import { Combobox, type ComboOption } from '../Combobox.tsx'
import { FoodDialog, FoodPicker } from '../FoodDialog.tsx'
import { ImagePicker, type ImageChange } from '../RecipeImage.tsx'
import { ChipInput, ErrorText, Field, NumberInput, Pending, Toggles, useFormat } from '../ui.tsx'
import { NutritionSummary } from './RecipePage.tsx'

/**
 * Units offered in the form. Recipes store only g, ml and pieces, so kg and l are
 * converted when the form loads and saves. Everything else keeps using g and ml.
 */
const ENTRY_UNITS = ['g', 'kg', 'ml', 'l', 'pc'] as const
type EntryUnit = (typeof ENTRY_UNITS)[number]
type Row = Omit<Ingredient, 'food' | 'unit' | 'section'> & { key: number; unit: EntryUnit | null }
/** The title of a part of the recipe, such as "Sauce". The ingredients after it belong to that part. */
type Heading = { key: number; heading: string }
type Item = Row | Heading
const isHeading = (item: Item): item is Heading => 'heading' in item

/** The form's list: each ingredient, with a heading wherever its section changes. */
function toItems(ingredients: Ingredient[]): Item[] {
  let section = ''
  return ingredients.flatMap(({ food: _, section: next, ...i }): Item[] => {
    const row: Row = { ...i, ...toEntry(i.amount, i.unit), key: nextKey++ }
    if (next === section) return [row]
    section = next
    return [{ key: nextKey++, heading: next }, row]
  })
}

function toStored(row: Pick<Row, 'amount' | 'unit'>): { amount: number | null; unit: Unit | null } {
  const large = row.unit === 'kg' || row.unit === 'l'
  return {
    amount: row.amount === null ? null : large ? Math.round(row.amount * 1_000_000) / 1000 : row.amount,
    unit: row.unit === 'kg' ? 'g' : row.unit === 'l' ? 'ml' : row.unit,
  }
}
/** Shows 1000 g or more as kg, and 1000 ml or more as l. */
function toEntry(amount: number | null, unit: Unit | null): { amount: number | null; unit: EntryUnit | null } {
  if (amount === null || amount < 1000 || (unit !== 'g' && unit !== 'ml')) return { amount, unit }
  return { amount: amount / 1000, unit: unit === 'g' ? 'kg' : 'l' }
}

/** Common amounts offered for each unit. Any amount can still be typed. */
const AMOUNTS: Record<EntryUnit, number[]> = {
  g: [10, 25, 50, 100, 150, 200, 250, 300, 400, 500, 750],
  kg: [0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3],
  ml: [5, 10, 15, 30, 50, 100, 150, 200, 250, 500, 750],
  l: [0.25, 0.33, 0.5, 0.75, 1, 1.5, 2],
  pc: [0.5, 1, 2, 3, 4, 5, 6, 8, 10, 12],
}

/** A saved food (which links its calories) or a name used in another recipe. */
type Suggestion = { food: Food } | { name: string }
let nextKey = 1
const blankRow = (): Row => ({ key: nextKey++, name: '', amount: null, unit: 'g', note: '', foodId: null, ignoreCalories: false })

export function RecipeFormPage() {
  const { id } = useParams()
  const { t } = useTranslation()
  const user = useUser()
  const recipes = useRecipes()
  const foods = useFoods()
  const household = useHousehold()
  // Wait for everything. Otherwise the form could save without links or sharing that just hadn't loaded.
  if (!recipes.data) return <Pending query={recipes} />
  if (!foods.data) return <Pending query={foods} />
  if (household.data === undefined) return <Pending query={household} />
  const recipe = recipes.data.find((r) => r.id === id && r.ownerId === user.id)
  if (id && !recipe) return <div className="stack"><p>{t('errors.notFound')}</p><Link to="/recipes">{t('recipe.back')}</Link></div>
  return <RecipeForm recipe={recipe} foods={foods.data} canShare={household.data !== null} allRecipes={recipes.data} />
}

function RecipeForm({ recipe, foods, canShare, allRecipes }: {
  recipe?: Recipe; foods: Food[]; canShare: boolean; allRecipes: Recipe[]
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const action = useAction()
  const { calorieFree } = useUser()
  const [form, setForm] = useState({
    title: recipe?.title ?? '', category: recipe?.category ?? ('chicken' as Category),
    meals: recipe?.meals ?? ['lunch' as const, 'dinner' as const], tags: recipe?.tags ?? [],
    servings: (recipe?.servings ?? 4) as number | null, minutes: recipe?.minutes ?? null,
    sourceUrl: recipe?.sourceUrl ?? '', shared: recipe?.shared ?? false,
  })
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }))
  const [steps, setSteps] = useState(recipe?.steps.join('\n') ?? '')
  const [items, setItems] = useState<Item[]>(() => recipe ? toItems(recipe.ingredients) : [blankRow()])
  const [photo, setPhoto] = useState<ImageChange>(undefined)
  // Set after the first save. If the photo upload then fails, trying again won't create a second recipe.
  const [savedId, setSavedId] = useState(recipe?.id)
  const [photoFailed, setPhotoFailed] = useState(false)
  const [pasted, setPasted] = useState('')
  const [converted, setConverted] = useState(0)
  const [picking, setPicking] = useState<Row | null>(null)
  const [editing, setEditing] = useState<Food | null>(null)

  const foodById = useMemo(() => new Map(foods.map((f) => [f.id, f])), [foods])
  // Saved foods come first. Names from other recipes are added once, and only if they aren't saved foods.
  const suggestions = useMemo((): Suggestion[] => {
    const seen = new Set(foods.map((f) => normalize(f.name)))
    const names = allRecipes.flatMap((r) => r.ingredients.map((i) => i.name)).filter((name) => {
      const key = normalize(name)
      return !seen.has(key) && seen.add(key)
    })
    return [...foods.map((food) => ({ food })), ...names.sort((a, b) => a.localeCompare(b)).map((name) => ({ name }))]
  }, [foods, allRecipes])
  // Tags of the recipes changed most recently come first.
  const tags = useMemo(() => tagsByLastUse(allRecipes), [allRecipes])
  const filled = items.filter((i): i is Row => !isHeading(i) && Boolean(i.name.trim()))
  // Empty ingredient rows are left out, but headings stay.
  const kept = items.filter((i) => isHeading(i) || i.name.trim())
  const nutrition = recipeNutrition(filled.map((r) => ({ ...r, ...toStored(r), food: foodById.get(r.foodId ?? '') ?? null })))
  const update = (key: number, change: Partial<Row> | Partial<Heading>) =>
    setItems((current) => current.map((i) => (i.key === key ? { ...i, ...change } as Item : i)))

  /** Ingredient lines as form rows, and how many had their units converted. */
  function fromLines(lines: string[]): { added: Item[]; count: number } {
    // Lines ending in a colon are headings, such as "For the sauce:".
    let count = 0
    const added = lines.flatMap((line): Item[] => {
      if (line.trim().endsWith(':')) return [{ key: nextKey++, heading: line.trim().slice(0, -1).trim() }]
      const p = parseIngredient(line, calorieFree)
      if (!p) return []
      const { converted, ...rest } = p
      if (converted) count++
      return [{
        ...rest, ...toEntry(p.amount, p.unit), key: nextKey++,
        foodId: foods.find((f) => normalize(f.name) === normalize(p.name))?.id ?? null,
      }]
    })
    return { added, count }
  }
  function addPasted() {
    const { added, count } = fromLines(pasted.split('\n'))
    setItems([...kept, ...added])
    setConverted(count)
    setPasted('')
  }

  // A new recipe can be filled in from a recipe website's link. It's only saved once checked and saved as usual.
  const importing = useAction()
  const [link, setLink] = useState('')
  async function importLink(e: FormEvent) {
    e.preventDefault()
    const found = await importing.run(() => api<WebRecipe>('POST', '/recipes/from-link', { url: link.trim() }))
    if (!found) return
    set({ title: found.title, servings: found.servings ?? form.servings, minutes: found.minutes, sourceUrl: found.sourceUrl })
    setSteps(found.steps.map(metricText).join('\n'))
    const { added, count } = fromLines(found.ingredients)
    setItems(added.length ? added : [blankRow()])
    setConverted(count)
    if (found.image) {
      const bytes = Uint8Array.from(atob(found.image.data), (c) => c.charCodeAt(0))
      setPhoto(new File([bytes], `photo.${found.image.type.split('/')[1]}`, { type: found.image.type }))
    }
    setLink('')
    setImported(true)
  }
  const [imported, setImported] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setPhotoFailed(false)
    const url = form.sourceUrl.trim()
    if (!form.title.trim()) return action.setError('titleRequired')
    if (!form.servings) return action.setError('servingsRequired')
    if (!filled.length) return action.setError('ingredientsRequired')
    if (url && !/^https?:\/\/\S+$/i.test(url)) return action.setError('urlInvalid')
    const body: RecipeInput = {
      ...form, servings: form.servings, sourceUrl: url || null, shared: form.shared && canShare,
      minutes: form.minutes ? Math.max(1, Math.round(form.minutes)) : null,
      // Removes numbering such as "1. ", but keeps amounts such as "1.5 l".
      steps: steps.split('\n').map((s) => s.replace(/^\s*(?:\d+[.)]\s+|[-*•]\s+)/, '').trim()).filter(Boolean),
      ingredients: (() => {
        let section = ''
        return kept.flatMap((item) => {
          if (isHeading(item)) {
            section = item.heading.trim()
            return []
          }
          const { key: _, ...r } = item
          const stored = toStored(r)
          const measured = Boolean(stored.amount && stored.unit)
          return [{ ...r, amount: measured ? stored.amount : null, unit: measured ? stored.unit : null, section }]
        })
      })(),
    }
    const saved = await action.run(() =>
      (savedId ? api<Recipe>('PUT', `/recipes/${savedId}`, body) : api<Recipe>('POST', '/recipes', body)))
    if (!saved) return
    setSavedId(saved.id)
    const show = (next: Recipe) => queryClient.setQueryData<Recipe[]>(['recipes'], (old) =>
      [...(old ?? []).filter((r) => r.id !== next.id), next])
    show(saved)
    const path = `/recipes/${saved.id}/image`
    if (photo instanceof File) {
      const result = await action.run(() => api<{ image: string }>('PUT', path, photo))
      if (!result) return setPhotoFailed(true)
      show({ ...saved, image: result.image })
    } else if (photo === null && saved.image) {
      if (!(await action.run(() => api('DELETE', path)))) return setPhotoFailed(true)
      show({ ...saved, image: null })
    }
    void queryClient.invalidateQueries({ queryKey: ['recipes'] })
    navigate(`/recipes/${saved.id}`, { replace: true })
  }

  return (
    <>
      <form className="stack" onSubmit={submit} noValidate>
        <h1>{t(recipe ? 'form.editTitle' : 'form.newTitle')}</h1>
        {!recipe && (
          // Its own form inside the page's: Enter here imports rather than saving the recipe.
          <section className="panel stack-s">
            <div className="stack-s">
              <strong id="import-link-label">{t('form.importLink')}</strong>
              <span className="row nowrap">
                <input className="grow" type="url" inputMode="url" placeholder="https://" value={link} form="import-link"
                  aria-labelledby="import-link-label" aria-describedby="import-link-hint"
                  onChange={(e) => setLink(e.target.value)} />
                <button className="primary" form="import-link" disabled={importing.busy || !link.trim()}>
                  {importing.busy ? t('form.importing') : t('form.import')}
                </button>
              </span>
            </div>
            <span className="small muted" id="import-link-hint">{t('form.importHint')}</span>
            <ErrorText code={importing.error} />
            {imported && <p className="notice small" role="status">{t('form.imported')}</p>}
          </section>
        )}
        {recipe?.translations.length ? <p className="notice small">{t('form.editingOriginal')}</p> : null}
        <section className="panel stack">
          <Field label={t('form.title')}>
            <input value={form.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} />
          </Field>
          <ImagePicker current={recipe ? recipeImageUrl(recipe, 'full') : null} change={photo}
            onChange={setPhoto} onError={action.setError} />
          <div className="fields">
            <Field label={t('recipe.category')}>
              <select value={form.category} onChange={(e) => set({ category: e.target.value as Category })}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{t(`categories.${c}`)}</option>)}
              </select>
            </Field>
            <Field label={t('recipe.servings')}><NumberInput value={form.servings} onChange={(servings) => set({ servings })} /></Field>
            <Field label={t('form.minutes')}><NumberInput value={form.minutes} onChange={(minutes) => set({ minutes })} /></Field>
          </div>
          <Toggles label={t('form.meals')} options={MEALS} values={form.meals}
            onChange={(meals) => set({ meals })} text={(m) => t(`meals.${m}`)} />
          <ChipInput label={t('form.tags')} values={form.tags} suggestions={tags} onChange={(v) => set({ tags: v })} />
          <Field label={t('form.source')}>
            <input type="url" inputMode="url" placeholder="https://" value={form.sourceUrl} onChange={(e) => set({ sourceUrl: e.target.value })} />
          </Field>
          {canShare && (
            <label className="check">
              <input type="checkbox" checked={form.shared} onChange={(e) => set({ shared: e.target.checked })} />
              {t('form.share')}
            </label>
          )}
        </section>

        <section className="panel stack">
          <h2>{t('recipe.ingredients')}</h2>
          <Field label={t('form.paste')}>
            <textarea value={pasted} placeholder={t('form.pastePlaceholder')} onChange={(e) => setPasted(e.target.value)} />
          </Field>
          <div><button type="button" disabled={!pasted.trim()} onClick={addPasted}>{t('form.convert')}</button></div>
          {converted > 0 && <p className="notice small" role="status">{t('form.converted', { count: converted })} {t('form.convertedHint')}</p>}
          {nutrition.missing.length > 0 && (
            <p className="notice small" role="status">{t('form.missingCalories', { count: nutrition.missing.length })}</p>
          )}
          <ul className="ingredients">
            {items.map((item) => isHeading(item) ? (
              <li className="row heading" key={item.key}>
                <input className="grow section-input" aria-label={t('form.section')} placeholder={t('form.sectionPlaceholder')}
                  maxLength={100} value={item.heading} onChange={(e) => update(item.key, { heading: e.target.value })} />
                <button type="button" className="danger icon" aria-label={t('common.removeItem', { name: item.heading || t('form.section') })}
                  onClick={() => setItems(items.filter((i) => i.key !== item.key))}>×</button>
              </li>
            ) : (
              <IngredientRow key={item.key} row={item} food={foodById.get(item.foodId ?? '') ?? null}
                onChange={(change) => update(item.key, change)}
                onRemove={() => setItems(items.filter((i) => i.key !== item.key))}
                onPick={() => setPicking(item)} onEditFood={setEditing} suggestions={suggestions} />
            ))}
          </ul>
          <p className="small muted">{t('form.sectionHint')}</p>
          <div className="row">
            <button type="button" onClick={() => setItems([...items, blankRow()])}>{t('form.addIngredient')}</button>
            <button type="button" onClick={() => setItems([...items, { key: nextKey++, heading: '' }, blankRow()])}>{t('form.addSection')}</button>
          </div>
        </section>

        <section className="panel stack">
          <Field label={t('form.steps')}>
            <textarea rows={8} value={steps} placeholder={t('form.stepsPlaceholder')} onChange={(e) => setSteps(e.target.value)} />
          </Field>
          <div>
            <button type="button" disabled={!steps.trim()} onClick={() => setSteps(convertText(steps))}>{t('form.convertSteps')}</button>
          </div>
        </section>

        <section className="panel stack-s">
          <NutritionSummary nutrition={nutrition} servings={form.servings || 1} shown={form.servings || 1} />
        </section>
        <div className="panel savebar stack-s">
          {photoFailed && <p className="notice small">{t('form.photoFailed')}</p>}
          <ErrorText code={action.error} />
          <div className="row">
            <button className="primary grow" disabled={action.busy}>{t('common.save')}</button>
            <Link className="button" to={savedId ? `/recipes/${savedId}` : '/recipes'}>{t('common.cancel')}</Link>
          </div>
        </div>
      </form>
      <form id="import-link" hidden onSubmit={importLink} />
      {picking && (
        <FoodPicker name={picking.name} onClose={() => setPicking(null)}
          onPick={(food) => {
            update(picking.key, { foodId: food.id, ignoreCalories: false, ...(picking.name.trim() ? {} : { name: food.name }) })
            setPicking(null)
          }} />
      )}
      {editing && <FoodDialog food={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function IngredientRow({ row, food, onChange, onRemove, onPick, onEditFood, suggestions }: {
  row: Row
  suggestions: Suggestion[]
  food: Food | null
  onChange: (change: Partial<Row>) => void
  onRemove: () => void
  onPick: () => void
  onEditFood: (food: Food) => void
}) {
  const { t } = useTranslation()
  const format = useFormat()
  const { calorieFree } = useUser()
  const remember = useAction()
  const quantity = food ? amountInBasis(toStored(row), food) : null
  // Why the ingredient's calories aren't counted, if they should be. A row with no name isn't saved, so it's no problem.
  const problem = row.ignoreCalories || !row.name.trim() || quantity !== null ? ''
    : !food ? 'needsFood'
    : !row.amount || !row.unit ? 'needsAmount' : row.unit === 'pc' && !food.pieceGrams ? 'needsPiece' : 'needsDensity'

  const key = (s: Suggestion) => ('food' in s ? `food:${s.food.id}` : `name:${s.name}`)
  const typed = row.name.trim()
  const nameOptions: ComboOption[] = !typed ? [] : suggestions
    .filter((s) => {
      const name = 'food' in s ? s.food.name : s.name
      // Hide the suggestion that's already chosen.
      if ('food' in s ? s.food.id === row.foodId && name === row.name : name === row.name) return false
      return normalize(name).includes(normalize(typed)) || nameMatches(name, typed)
    })
    .slice(0, 8)
    .map((s) => ({
      key: key(s),
      label: 'food' in s ? s.food.name : s.name,
      hint: 'food' in s
        ? <span className="kcal">{format.kcal(s.food.kcal)} / 100 {t(`units.${s.food.basis}`)}</span>
        : undefined,
    }))
  return (
    <li className={problem ? 'stack-s problem' : 'stack-s'}>
      <div className="edit-row">
        <div className="wide name">
          <Combobox label={t('form.ingredientName')} placeholder={t('form.ingredientName')} maxLength={200}
            value={row.name} onInput={(name) => onChange({ name })} options={nameOptions}
            onPick={(o) => {
              const picked = suggestions.find((s) => key(s) === o.key)
              if (picked && 'food' in picked) onChange({ name: picked.food.name, foodId: picked.food.id, ignoreCalories: false })
              else if (picked) onChange({ name: picked.name, ...(isCalorieFree(picked.name, row.unit, false, calorieFree) ? { ignoreCalories: true } : {}) })
            }}
            // Spices, salt and water are left out of the calories, unless a food is linked. It can be unticked.
            onLeave={() => {
              if (!row.foodId && !row.ignoreCalories && isCalorieFree(row.name, row.unit, false, calorieFree)) onChange({ ignoreCalories: true })
            }} />
        </div>
        <NumberInput label={t('form.amount')} value={row.amount} onChange={(amount) => onChange({ amount })}
          suggestions={row.unit ? AMOUNTS[row.unit] : undefined} />
        <select aria-label={t('form.unit')} value={row.unit ?? ''}
          onChange={(e) => onChange({ unit: (e.target.value || null) as EntryUnit | null })}>
          {ENTRY_UNITS.map((u) => <option key={u} value={u}>{t(`units.${u}`)}</option>)}
          <option value="">{t('units.none')}</option>
        </select>
        <div className="note">
          <input aria-label={t('form.note')} placeholder={t('form.note')} maxLength={500}
            value={row.note} onChange={(e) => onChange({ note: e.target.value })} />
        </div>
        <button type="button" className="danger icon remove" aria-label={t('common.removeItem', { name: row.name })}
          onClick={onRemove}>×</button>
      </div>
      <div className="row small">
        <div className="row grow">
          {!row.ignoreCalories && (
            <button type="button" onClick={onPick}>{food ? t('form.changeFood') : t('form.linkFood')}</button>
          )}
          {!row.ignoreCalories && food && (
            <span>{food.name}{quantity !== null && <> · <span className="kcal">{format.kcal((quantity * food.kcal) / 100)}</span></>}</span>
          )}
          <label className="check">
            <input type="checkbox" checked={row.ignoreCalories} onChange={(e) => onChange({ ignoreCalories: e.target.checked })} />
            {t('form.ignore')}
          </label>
          {/* Adds the food to the list in Settings, so it's never counted in any recipe. */}
          {row.ignoreCalories && !row.foodId && typed && !isCalorieFree(row.name, row.unit, false, calorieFree) && (
            <button type="button" disabled={remember.busy}
              onClick={() => void remember.run(() => saveCalorieFree([...calorieFree, typed]), 'me', 'recipes')}>{t('form.ignoreAlways')}</button>
          )}
        </div>
      </div>
      {problem && (
        <div className="notice small row between">
          {t(`form.${problem}`)}
          {food && problem !== 'needsAmount' && <button type="button" onClick={() => onEditFood(food)}>{t('food.edit')}</button>}
        </div>
      )}
    </li>
  )
}
