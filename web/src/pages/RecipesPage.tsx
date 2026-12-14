import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import {
  CATEGORIES, EMPTY_FILTER, filterRecipes, MEALS, normalize, rankByPantry, RECIPE_SORTS, recipeNutrition, sortRecipes,
  tagsByLastUse, type Recipe, type RecipeFilter, type RecipeSort,
} from '@myrecipes/shared'
import { useHousehold, useRecipes, useShownRecipe, useUser } from '../api.ts'
import { RecipeImage } from '../RecipeImage.tsx'
import { getRecentTags, rememberTags } from '../settings.ts'
import { ChipInput, Field, isYouTube, NumberInput, Pending, useFormat } from '../ui.tsx'

/** Most tags shown as quick buttons under the search. The rest can be chosen under Filters. */
const QUICK_TAGS = 12

// Kept while the app is open, so the search is still there after viewing a recipe.
const remembered: { filter: RecipeFilter; pantry: string[]; open: boolean; sort: RecipeSort } =
  { filter: EMPTY_FILTER, pantry: [], open: false, sort: 'name' }

export function RecipesPage() {
  const { t, i18n } = useTranslation()
  const user = useUser()
  const recipes = useRecipes()
  const shown = useShownRecipe()
  const household = useHousehold()
  const [filter, setFilter] = useState(remembered.filter)
  const [pantry, setPantry] = useState(remembered.pantry)
  const [open, setOpen] = useState(remembered.open)
  const [sort, setSort] = useState(remembered.sort)
  Object.assign(remembered, { filter, pantry, open, sort })
  const set = (change: Partial<RecipeFilter>) => setFilter((f) => ({ ...f, ...change }))

  const originals = recipes.data ?? []
  const all = originals.map(shown)
  // Translated recipes can still be found by their original words.
  const original = new Map(originals.map((r) => [r.id, r]))
  // Tags last searched by come first, then those of the recipes changed most recently.
  const tags = tagsByLastUse(all, getRecentTags())
  // The quick tag buttons keep their order while the page is open, so they don't move when tapped.
  const quickTags = useMemo(() => tags.slice(0, QUICK_TAGS), [recipes.data, i18n.language])
  const chosen = new Set(filter.tags.map(normalize))
  const tagButtons = [...quickTags, ...filter.tags.filter((tag) => !quickTags.some((q) => normalize(q) === normalize(tag)))]
  // The Favourites button shows once there's a favourite, or while it's on.
  const hasFavourites = filter.favourites || all.some((r) => r.favourite)
  const toggleTag = (tag: string) => {
    if (chosen.has(normalize(tag))) return set({ tags: filter.tags.filter((x) => normalize(x) !== normalize(tag)) })
    rememberTags([tag])
    set({ tags: [...filter.tags, tag] })
  }
  const found = sortRecipes(filterRecipes(all, filter, user.id, (r) => {
    const o = original.get(r.id)!
    const words = o === r ? [] : [o.title, ...o.tags, ...o.steps, ...o.ingredients.map((i) => `${i.name} ${i.note}`)]
    return [t(`categories.${r.category}`), ...r.meals.map((m) => t(`meals.${m}`)), ...words].join(' ')
  }), sort)
  const results = pantry.length ? rankByPantry(found, pantry) : found.map((recipe) => ({ recipe, have: 0, needed: 0 }))

  // Shows a dot on the Filters button. Text, meals, tags, favourites and the sauces button aren't included, as they're always visible.
  const sauces = filter.category === 'sauce'
  const { text: _, meals: _meals, tags: _tags, favourites: _favourites, ...details } = { ...filter, category: sauces ? '' : filter.category }
  const { text: __, meals: __meals, tags: __tags, favourites: __favourites, ...emptyDetails } = EMPTY_FILTER
  const detailed = pantry.length > 0 || JSON.stringify(details) !== JSON.stringify(emptyDetails)

  return (
    <div className="stack">
      <div className="row between">
        <h1>{t('recipes.title')}</h1>
        <Link className="button primary large" to="/recipes/new">{t('recipes.add')}</Link>
      </div>
      <div className="row">
        <input className="grow" type="search" aria-label={t('search.text')} placeholder={t('search.text')}
          value={filter.text} onChange={(e) => set({ text: e.target.value })} />
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          {t('search.filters')}{detailed && ' •'}
        </button>
      </div>
      <div className="filter-group" role="group" aria-labelledby="suitable-for">
        <strong id="suitable-for">{t('search.suitableFor')}</strong>
        <div className="row pills">
        <button aria-pressed={filter.meals.length === 0 && !sauces}
          onClick={() => set({ meals: [], ...(sauces ? { category: '' as const } : {}) })}>{t('search.any')}</button>
        {MEALS.map((m) => {
          const on = filter.meals.includes(m)
          return (
            <button key={m} aria-pressed={on}
              onClick={() => set({ meals: on ? filter.meals.filter((x) => x !== m) : [...filter.meals, m] })}>
              {t(`meals.${m}`)}
            </button>
          )
        })}
        {/* A shortcut for the sauces category, the same as choosing it under Filters. */}
        <button aria-pressed={sauces} onClick={() => set({ category: sauces ? '' : 'sauce' })}>{t('categories.sauce')}</button>
        </div>
      </div>
      {(tagButtons.length > 0 || hasFavourites) && (
        // The same tags as under Filters: a recipe has to have all the chosen ones.
        <div className="filter-group" role="group" aria-labelledby="quick-tags">
          <strong id="quick-tags">{t('search.quickTags')}</strong>
          <div className="row pills">
          {hasFavourites && (
            <button aria-pressed={filter.favourites} onClick={() => set({ favourites: !filter.favourites })}>{t('search.favourites')}</button>
          )}
          {tagButtons.map((tag) => (
            <button key={tag} aria-pressed={chosen.has(normalize(tag))} onClick={() => toggleTag(tag)}>{tag}</button>
          ))}
          </div>
        </div>
      )}
      {open && (
        <div className="panel stack">
          <div className="fields">
            <Field label={t('recipe.category')}>
              <select value={filter.category} onChange={(e) => set({ category: e.target.value as RecipeFilter['category'] })}>
                <option value="">{t('search.any')}</option>
                {CATEGORIES.map((c) => <option key={c} value={c}>{t(`categories.${c}`)}</option>)}
              </select>
            </Field>
            <Field label={t('search.maxKcal')}>
              <NumberInput value={filter.maxKcal} onChange={(maxKcal) => set({ maxKcal })} />
            </Field>
            <Field label={t('search.maxMinutes')}>
              <NumberInput value={filter.maxMinutes} onChange={(maxMinutes) => set({ maxMinutes })} />
            </Field>
            {household.data && (
              <Field label={t('search.owner')}>
                <select value={filter.owner} onChange={(e) => set({ owner: e.target.value as RecipeFilter['owner'] })}>
                  {(['all', 'mine', 'household'] as const).map((o) => <option key={o} value={o}>{t(`search.owners.${o}`)}</option>)}
                </select>
              </Field>
            )}
          </div>
          <ChipInput label={t('search.tags')} values={filter.tags} suggestions={tags}
            onChange={(v) => { rememberTags(v.filter((tag) => !filter.tags.includes(tag))); set({ tags: v }) }} />
          <ChipInput label={t('search.include')} values={filter.include} onChange={(include) => set({ include })} />
          <ChipInput label={t('search.exclude')} values={filter.exclude} onChange={(exclude) => set({ exclude })} />
          {filter.exclude.length > 0 && <p className="small muted">{t('search.excludeHint')}</p>}
          <ChipInput label={t('search.pantry')} values={pantry} onChange={setPantry} />
          <p className="small muted">{t('search.pantryHint')}</p>
          <div><button onClick={() => { setFilter(EMPTY_FILTER); setPantry([]) }}>{t('search.clear')}</button></div>
        </div>
      )}
      {!recipes.data ? <Pending query={recipes} /> : all.length === 0 ? (
        <div className="panel stack"><h2>{t('recipes.emptyTitle')}</h2><p>{t('recipes.emptyText')}</p></div>
      ) : (
        <>
          <div className="row nowrap between">
            <p className="muted small" role="status">{t('recipes.count', { count: results.length })}</p>
            <label className="small sort">
              {t('search.sort')}
              <select value={sort} onChange={(e) => setSort(e.target.value as RecipeSort)}>
                {RECIPE_SORTS.map((s) => <option key={s} value={s}>{t(`search.sorts.${s}`)}</option>)}
              </select>
            </label>
          </div>
          {/* The search and filters are kept while the app is open, so say when they hide recipes. */}
          {results.length < all.length && (
            <div className="notice row between">
              <span>{t('recipes.hidden', { count: all.length - results.length })}</span>
              <button onClick={() => { setFilter(EMPTY_FILTER); setPantry([]) }}>{t('search.clear')}</button>
            </div>
          )}
          <ul className="cards">
            {results.map(({ recipe, have, needed }) => (
              <li key={recipe.id}>
                <RecipeCard recipe={recipe} mine={recipe.ownerId === user.id}
                  match={needed ? t('search.match', { have, needed }) : ''} />
                {/* Beside the card's link, not inside it: a link can't hold another link. */}
                {recipe.sourceUrl && isYouTube(recipe.sourceUrl) && (
                  <a className="card-video small" href={recipe.sourceUrl} target="_blank" rel="noreferrer">
                    ▶ {t('recipe.openVideo')}
                  </a>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

function RecipeCard({ recipe, mine, match }: { recipe: Recipe; mine: boolean; match: string }) {
  const { t } = useTranslation()
  const format = useFormat()
  const n = recipeNutrition(recipe.ingredients)
  return (
    <Link className="panel card" to={`/recipes/${recipe.id}`}>
      <RecipeImage recipe={recipe} size="thumbnail" />
      <span className="small muted">
        {t(`categories.${recipe.category}`)}
        {recipe.minutes !== null && ` · ${t('recipe.minutesValue', { value: format.number(recipe.minutes) })}`}
        {!mine && ` · ${recipe.ownerName}`}
      </span>
      <h2>{recipe.favourite && <span className="favourite" title={t('recipe.favourite')}>★ </span>}{recipe.title}</h2>
      {recipe.meals.length > 0 && (
        <span className="small muted">{t('search.suitableFor')}: {recipe.meals.map((m) => t(`meals.${m}`)).join(', ')}</span>
      )}
      {recipe.lastCooked && <span className="small muted">{t('recipe.lastCooked', { when: format.ago(recipe.lastCooked) })}</span>}
      {match && <strong className="small">{match}</strong>}
      {recipe.tags.length > 0 && (
        <span className="row">{recipe.tags.slice(0, 4).map((tag) => <span className="chip" key={tag}>{tag}</span>)}</span>
      )}
      <span className="foot small">
        {n.missing.length
          ? <span className="muted">{t('nutrition.incompleteShort')}</span>
          : <><span className="kcal">{format.kcal(n.kcal / recipe.servings)}</span> {t('nutrition.perPortion')}</>}
      </span>
    </Link>
  )
}
