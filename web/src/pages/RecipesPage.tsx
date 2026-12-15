import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import {
  CATEGORIES, EMPTY_FILTER, filterRecipes, MEALS, normalize, rankByPantry, RECIPE_SORTS, recipeNutrition, sortRecipes,
  tagsByLastUse, type Recipe, type RecipeFilter, type RecipeSort,
} from '@myrecipes/shared'
import { useHousehold, useRecipes, useShownRecipe, useUser } from '../api.ts'
import { PantryScan } from '../PantryScan.tsx'
import { setPantry, usePantry } from '../scanStore.ts'
import { RecipeImage } from '../RecipeImage.tsx'
import { Stars } from '../Stars.tsx'
import { getRecentTags, getRecipeView, rememberTags, setRecipeView, type RecipeView } from '../settings.ts'
import { ChipInput, Field, isYouTube, NumberInput, Pending, useFormat } from '../ui.tsx'

/** Most tags shown as quick buttons under the search. The rest can be chosen under Filters. */
const QUICK_TAGS = 12

// Kept while the app is open, so the search is still there after viewing a recipe.
// "I have at home" is kept in scanStore.ts, as a camera scan can add to it from anywhere.
const remembered: { filter: RecipeFilter; open: boolean; sort: RecipeSort } =
  { filter: EMPTY_FILTER, open: false, sort: 'name' }

export function RecipesPage() {
  const { t, i18n } = useTranslation()
  const user = useUser()
  const recipes = useRecipes()
  const shown = useShownRecipe()
  const household = useHousehold()
  const [filter, setFilter] = useState(remembered.filter)
  const pantry = usePantry()
  const [open, setOpen] = useState(remembered.open)
  const [sort, setSort] = useState(remembered.sort)
  const [view, setView] = useState<RecipeView>(getRecipeView)
  const toggleView = () => {
    const next = view === 'list' ? 'cards' : 'list'
    setRecipeView(next)
    setView(next)
  }
  Object.assign(remembered, { filter, open, sort })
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
  const hasBookmarks = filter.bookmarks || all.some((r) => r.bookmarked)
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

  // Turns the Filters icon orange. Text, meals, tags, favourites, bookmarks and the sauces button aren't included, as they're always visible.
  const sauces = filter.category === 'sauce'
  const { text: _, meals: _meals, tags: _tags, favourites: _favourites, bookmarks: _bookmarks, ...details } = { ...filter, category: sauces ? '' : filter.category }
  const { text: __, meals: __meals, tags: __tags, favourites: __favourites, bookmarks: __bookmarks, ...emptyDetails } = EMPTY_FILTER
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
        {/* Orange, like the sort icon, while a filter hidden under it is in use. */}
        <button className={`icon${detailed ? ' on' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}
          aria-label={`${t('search.filters')}${detailed ? ' •' : ''}`} title={t('search.filters')}>
          <Icon path="M22 3H2l8 9.46V19l4 2v-8.54L22 3z" />
        </button>
        <SortMenu value={sort} onChange={setSort} />
        {/* Shows what tapping it switches to: rows for the list, squares for the cards. */}
        <button className="icon" aria-pressed={view === 'list'} onClick={toggleView}
          aria-label={t('recipes.compact')} title={t('recipes.compact')}>
          <Icon path={view === 'list' ? CARDS_ICON : LIST_ICON} />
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
      {(tagButtons.length > 0 || hasFavourites || hasBookmarks) && (
        // The same tags as under Filters: a recipe has to have all the chosen ones.
        <div className="filter-group" role="group" aria-labelledby="quick-tags">
          <strong id="quick-tags">{t('search.quickTags')}</strong>
          <div className="row pills">
          {hasFavourites && (
            <button aria-pressed={filter.favourites} onClick={() => set({ favourites: !filter.favourites })}>{t('search.favourites')}</button>
          )}
          {hasBookmarks && (
            <button aria-pressed={filter.bookmarks} onClick={() => set({ bookmarks: !filter.bookmarks })}>{t('search.bookmarks')}</button>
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
          <PantryScan />
          <p className="small muted">{t('search.pantryHint')}</p>
          <div><button onClick={() => { setFilter(EMPTY_FILTER); setPantry([]) }}>{t('search.clear')}</button></div>
        </div>
      )}
      {!recipes.data ? <Pending query={recipes} /> : all.length === 0 ? (
        <div className="panel stack"><h2>{t('recipes.emptyTitle')}</h2><p>{t('recipes.emptyText')}</p></div>
      ) : (
        <>
          <p className="muted small" role="status">{t('recipes.count', { count: results.length })}</p>
          {/* The search and filters are kept while the app is open, so say when they hide recipes. */}
          {results.length < all.length && (
            <div className="notice row between">
              <span>{t('recipes.hidden', { count: all.length - results.length })}</span>
              <button onClick={() => { setFilter(EMPTY_FILTER); setPantry([]) }}>{t('search.clear')}</button>
            </div>
          )}
          <ul className={`cards${view === 'list' ? ' compact' : ''}`}>
            {results.map(({ recipe, have, needed }) => (
              <li key={recipe.id}>
                <RecipeCard recipe={recipe} mine={recipe.ownerId === user.id} compact={view === 'list'}
                  match={needed ? t('search.match', { have, needed }) : ''} />
                {/* Beside the card's link, not inside it: a link can't hold another link. The list leaves it to the recipe page. */}
                {view === 'cards' && recipe.sourceUrl && isYouTube(recipe.sourceUrl) && (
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

/** In the list, each recipe is one short row: a small photo, its title, time and calories. */
function RecipeCard({ recipe, mine, match, compact }: { recipe: Recipe; mine: boolean; match: string; compact: boolean }) {
  const { t } = useTranslation()
  const format = useFormat()
  const n = recipeNutrition(recipe.ingredients)
  return (
    <Link className={`panel card${compact ? ' compact' : ''}`} to={`/recipes/${recipe.id}`}>
      <RecipeImage recipe={recipe} size="thumbnail" />
      <span className="small muted">
        {t(`categories.${recipe.category}`)}
        {recipe.minutes !== null && ` · ${t('recipe.minutesValue', { value: format.number(recipe.minutes) })}`}
        {!mine && ` · ${recipe.ownerName}`}
      </span>
      <h2>{recipe.favourite && <span className="favourite" title={t('recipe.favourite')}>★ </span>}
        {recipe.bookmarked && <span className="favourite" title={t('recipe.bookmark')}><Icon size={16} path={BOOKMARK} /> </span>}{recipe.title}</h2>
      {recipe.rating != null && (
        <span className="rating-line small">
          <Stars value={recipe.rating} size={15} />
          <span className="num">{format.number(recipe.rating, 1)}</span>
          <span className="muted">({recipe.ratingCount})</span>
        </span>
      )}
      {!compact && recipe.meals.length > 0 && (
        <span className="small muted">{t('search.suitableFor')}: {recipe.meals.map((m) => t(`meals.${m}`)).join(', ')}</span>
      )}
      {!compact && recipe.lastCooked && <span className="small muted">{t('recipe.lastCooked', { when: format.ago(recipe.lastCooked) })}</span>}
      {match && <strong className="small">{match}</strong>}
      {!compact && recipe.tags.length > 0 && (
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

/** An icon for each way of sorting, drawn in the sort menu. */
const SORT_ICONS: Record<RecipeSort, string> = {
  name: 'M3 16l4 4 4-4M7 20V4M15 4h5l-5 6h5M15 20v-3.5a2.5 2.5 0 0 1 5 0V20M20 18h-5',
  bestRated: 'M12 2.5l2.9 5.9 6.6 1-4.75 4.6 1.1 6.5L12 17.4l-5.85 3.1 1.1-6.5L2.5 9.4l6.6-1z',
  notCookedLately: 'M5 22h14M5 2h14M17 22v-4.2a2 2 0 0 0-.6-1.4L12 12l-4.4 4.4a2 2 0 0 0-.6 1.4V22M7 2v4.2a2 2 0 0 0 .6 1.4L12 12l4.4-4.4a2 2 0 0 0 .6-1.4V2',
  recentlyCooked: 'M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.4-.5-2-1-3-1.1-2.1-.2-4 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.2.4-2.3 1-3a2.5 2.5 0 0 0 2.5 2.5z',
  newest: 'M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z',
}

const BOOKMARK = 'M6 2.5h12v19l-6-4.5-6 4.5z'
const LIST_ICON = 'M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01'
const CARDS_ICON = 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z'

function Icon({ path, size = 22 }: { path: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>
  )
}

/** The sort icon beside Filters. It opens a small menu; the icon turns orange when recipes aren't sorted by name. */
function SortMenu({ value, onChange }: { value: RecipeSort; onChange: (sort: RecipeSort) => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    root.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  function close() {
    setOpen(false)
    button.current?.focus()
  }
  function keys(e: KeyboardEvent) {
    const items = [...root.current!.querySelectorAll<HTMLElement>('[role="menuitemradio"]')]
    const at = items.indexOf(document.activeElement as HTMLElement)
    const move = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (e.key === 'Escape') close()
    else if (e.key === 'Tab') setOpen(false)
    else if (move) items[(at + move + items.length) % items.length]?.focus()
    else if (e.key === 'Home') items[0]?.focus()
    else if (e.key === 'End') items[items.length - 1]?.focus()
    else return
    if (e.key !== 'Tab') e.preventDefault()
  }

  return (
    <div className="sort" ref={root} onKeyDown={open ? keys : undefined}>
      <button ref={button} className={`icon${value === 'name' ? '' : ' on'}`}
        aria-label={`${t('search.sort')}: ${t(`search.sorts.${value}`)}`} title={`${t('search.sort')}: ${t(`search.sorts.${value}`)}`}
        aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon path="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4" />
      </button>
      {open && (
        <div className="sort-menu" role="menu" aria-label={t('search.sort')}>
          <p className="sort-menu-title" aria-hidden="true">{t('search.sort')}</p>
          {RECIPE_SORTS.map((s) => (
            <button key={s} role="menuitemradio" aria-checked={s === value} tabIndex={-1}
              onClick={() => { onChange(s); close() }}>
              <Icon path={SORT_ICONS[s]} size={20} />
              <span className="grow">{t(`search.sorts.${s}`)}</span>
              {s === value && <Icon path="M20 6 9 17l-5-5" size={18} />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
