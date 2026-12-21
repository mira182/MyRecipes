import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import {
  bySection, recipeNutrition, sauceLinks, metricText, scaleAmount, scaleText, toShoppingItems, translateRecipe, type Nutrition, type Recipe,
} from '@myrecipes/shared'
import { api, notifyUndo, useAction, useRecipes, useShownRecipe, useUser } from '../api.ts'
import { notify } from '../notifications.tsx'
import { CookingMode } from '../CookingMode.tsx'
import { PlanDialog } from '../PlanDialog.tsx'
import { RecipeImage } from '../RecipeImage.tsx'
import { RateStars, Stars } from '../Stars.tsx'
import { ConfirmButton, ErrorText, Icon, ICON_PATHS, isYouTube, NumberInput, Pending, Scaled, useFormat } from '../ui.tsx'

export function RecipePage() {
  const { id } = useParams()
  const { t } = useTranslation()
  const recipes = useRecipes()
  const recipe = recipes.data?.find((r) => r.id === id)
  if (recipe) return <RecipeDetail key={recipe.id} recipe={recipe} />
  // A newly saved recipe may not be in the list until it finishes refreshing.
  if (!recipes.data || recipes.isFetching) return <Pending query={{ isPending: true, error: recipes.error }} />
  return <div className="stack"><p>{t('errors.notFound')}</p><Link to="/recipes">{t('recipe.back')}</Link></div>
}

function RecipeDetail({ recipe: original }: { recipe: Recipe }) {
  const { t, i18n } = useTranslation()
  const shown = useShownRecipe()
  const [showOriginal, setShowOriginal] = useState(false)
  // Without its translations, the recipe is shown as written, still with its automatic tags.
  const recipe = shown(showOriginal ? { ...original, translations: [] } : original)
  const translated = translateRecipe(original, i18n.language) !== original
  const format = useFormat()
  const user = useUser()
  const navigate = useNavigate()
  const action = useAction()
  const [input, setInput] = useState<number | null>(recipe.servings)
  const [planning, setPlanning] = useState(false)
  const [cooking, setCooking] = useState(false)
  // Sauces saved as recipes of their own, linked from their part of the ingredients. Matched on the
  // original texts; a translation keeps the same parts, so the groups line up.
  const all = useRecipes().data ?? []
  const sauces = sauceLinks(original, all)
  const sauceOf = (n: number) => { const id = sauces[n]; return id ? all.find((r) => r.id === id) : undefined }
  // The owner can correct a wrong link, or add a missing one, for each part with a heading.
  const [linking, setLinking] = useState<number | null>(null)
  const automatic = sauceLinks({ ...original, sauceLinks: [] }, all)
  const sections = bySection(original.ingredients).map((g) => g.section)
  async function setSauce(n: number, choice: string) {
    const section = sections[n]!
    const url = `/recipes/${original.id}/sauce-link`
    const ok = await action.run(() => choice === AUTO
      ? api('DELETE', `${url}?${new URLSearchParams({ section })}`)
      : api('PUT', url, { section, sauceId: choice === NONE ? null : choice }), 'recipes')
    if (ok) setLinking(null)
  }

  const servings = input && input > 0 && input <= 1000 ? input : recipe.servings
  const factor = servings / recipe.servings
  // Only explain the bold amounts when there are some.
  const adjustedText = factor !== 1 &&
    [...recipe.steps, ...recipe.ingredients.map((i) => i.note)].some((text) => scaleText(metricText(text), factor).some((p) => p.scaled))
  const step = (by: number) => setInput(Math.min(1000, Math.max(1, servings + by)))

  async function addToShopping() {
    const items = toShoppingItems(recipe, servings)
    const ok = !items.length || (await action.run(() => api('POST', '/shopping', { items }), 'shopping'))
    if (ok) notify(t('recipe.addedToShopping'))
  }
  async function remove() {
    const { id } = recipe
    if (!(await action.run(() => api('DELETE', `/recipes/${id}`), 'recipes', 'plan'))) return
    navigate('/recipes')
    notifyUndo(t('recipe.deleted'), () => api('POST', `/recipes/${id}/restore`), 'recipes', 'plan')
  }
  const rate = (rating: number | null) => action.run(() => api('PUT', `/recipes/${recipe.id}/rating`, { rating }), 'recipes')
  const toggleFavourite = () =>
    action.run(() => api('PUT', `/recipes/${recipe.id}/favourite`, { favourite: !recipe.favourite }), 'recipes')
  const toggleBookmark = () =>
    action.run(() => api('PUT', `/recipes/${recipe.id}/bookmark`, { bookmarked: !recipe.bookmarked }), 'recipes')
  async function markCooked() {
    // A bookmarked recipe has now been tried, so it leaves the "to try" list. Undo puts both back.
    const { id, bookmarked } = recipe
    const cooked = await action.run(async () => {
      const result = await api<{ id: string }>('POST', `/recipes/${id}/cooked`)
      if (bookmarked) await api('PUT', `/recipes/${id}/bookmark`, { bookmarked: false })
      return result
    }, 'recipes')
    if (!cooked) return
    notifyUndo(t(bookmarked ? 'recipe.cookedTried' : 'recipe.cookedNow'), async () => {
      await api('DELETE', `/cooked/${cooked.id}`)
      if (bookmarked) await api('PUT', `/recipes/${id}/bookmark`, { bookmarked: true })
    }, 'recipes')
  }
  // The pot beside the title is filled when the recipe was cooked today, on this device's calendar.
  // Pressing it again unmarks today, in case it was pressed by mistake.
  const today = new Date(new Date().setHours(0, 0, 0, 0))
  const cookedToday = !!recipe.lastCooked && new Date(recipe.lastCooked) >= today
  const toggleCooked = () => cookedToday
    ? action.run(() => api('DELETE', `/recipes/${recipe.id}/cooked?since=${encodeURIComponent(today.toISOString())}`), 'recipes')
    : markCooked()

  return (
    <article className="stack">
      {/* Start cooking is up here, beside the way back, so it's there without scrolling past the photo. */}
      <div className="row between">
        <Link to="/recipes">← {t('recipe.back')}</Link>
        {recipe.steps.length > 0 && <button className="primary" onClick={() => setCooking(true)}>{t('recipe.cook')}</button>}
      </div>
      <RecipeImage recipe={recipe} size="full" />
      <div className="stack-s">
        {/* On phones the icons get their own line under the title; on larger screens they sit beside it. */}
        <div className="title-row">
          <h1>{recipe.title}</h1>
          <div className="title-actions">
          {/* A star, filled when it's a favourite, like on the recipe cards. */}
          <button className="star" aria-pressed={recipe.favourite} aria-label={t('recipe.favourite')} disabled={action.busy}
            onClick={toggleFavourite}>
            <Icon size={26} paths={[ICONS.star]} filled={recipe.favourite} />
          </button>
          {/* A bookmark, filled when it's on the "to try" list. */}
          <button className="star" aria-pressed={recipe.bookmarked} aria-label={t('recipe.bookmark')} title={t('recipe.bookmark')}
            disabled={action.busy} onClick={toggleBookmark}>
            <Icon size={26} paths={[ICONS.bookmark]} filled={recipe.bookmarked} />
          </button>
          <button className="star" aria-pressed={cookedToday} aria-label={t('recipe.markCooked')} disabled={action.busy}
            title={recipe.lastCooked ? t('recipe.lastCooked', { when: format.ago(recipe.lastCooked) }) : t('recipe.markCooked')}
            onClick={() => void toggleCooked()}>
            <Icon size={26} paths={[ICONS.steam, ICONS.pot]} filled={cookedToday} />
          </button>
          {/* Adds the ingredients for the portions chosen below; a notification confirms it. */}
          <button className="star" aria-label={t('recipe.toShopping')} title={t('recipe.toShopping')} disabled={action.busy}
            onClick={() => void addToShopping()}>
            <Icon size={26} paths={[ICONS.cart]} />
          </button>
          <button className="star" aria-label={t('recipe.toPlan')} title={t('recipe.toPlan')} onClick={() => setPlanning(true)}>
            <Icon size={26} paths={[ICONS.plan]} />
          </button>
          {recipe.ownerId === user.id && (
            // Set a little apart from the others, so Delete isn't pressed by mistake. It still asks first.
            <span className="title-actions-own">
              <Link className="button star" to={`/recipes/${recipe.id}/edit`} aria-label={t('common.edit')} title={t('common.edit')}>
                <Icon size={26} paths={[ICONS.edit]} />
              </Link>
              <ConfirmButton className="star danger" label={t('common.delete')} question={t('recipe.deleteQuestion')} action={remove}
                disabled={action.busy} icon={<Icon size={26} paths={[ICONS.delete]} />} />
            </span>
          )}
          </div>
        </div>
        <p className="muted">
          {[
            t(`categories.${recipe.category}`),
            ...(recipe.meals.length ? [`${t('search.suitableFor')}: ${recipe.meals.map((m) => t(`meals.${m}`)).join(', ')}`] : []),
            ...(recipe.minutes === null ? [] : [t('recipe.minutesValue', { value: format.number(recipe.minutes) })]),
            ...(recipe.ownerId === user.id ? [] : [recipe.ownerName]),
            ...(recipe.shared ? [t('recipe.sharedLabel')] : []),
            ...(recipe.lastCooked ? [t('recipe.lastCooked', { when: format.ago(recipe.lastCooked) })] : []),
          ].join(' · ')}
        </p>
        <div className="row">
          {recipe.rating == null
            ? <span className="muted small">{t('rating.none')}</span>
            : (
              <span className="rating-line">
                <Stars value={recipe.rating} />
                <strong className="num">{format.number(recipe.rating, 1)}</strong>
                <span className="muted small">({t('rating.count', { count: recipe.ratingCount })})</span>
              </span>
            )}
          <span className="rating-line">
            <span className="small">{t('rating.yours')}</span>
            <RateStars value={recipe.myRating ?? null} disabled={action.busy} onRate={rate} />
          </span>
        </div>
        {translated && original.language && (
          <p className="small muted row">
            {t(showOriginal ? 'recipe.original' : 'recipe.translatedFrom', { language: t(`recipe.languages.${original.language}`) })}
            <button className="quiet" onClick={() => setShowOriginal(!showOriginal)}>
              {t(showOriginal ? 'recipe.showTranslation' : 'recipe.showOriginal')}
            </button>
          </p>
        )}
        {recipe.tags.length > 0 && <div className="row">{recipe.tags.map((tag) => <span className="chip" key={tag}>{tag}</span>)}</div>}
        {recipe.sourceUrl && (
          <a href={recipe.sourceUrl} target="_blank" rel="noreferrer">
            {isYouTube(recipe.sourceUrl) ? `▶ ${t('recipe.openVideo')}` : t('recipe.openSource')}
          </a>
        )}
      </div>

      <section className="panel">
        <NutritionSummary nutrition={recipeNutrition(recipe.ingredients)} servings={recipe.servings} shown={servings} />
      </section>

      <ErrorText code={action.error} />
      <div className="columns">
        <section className="panel stack-s">
          <div className="row between">
            <h2>{t('recipe.ingredients')}</h2>
            {/* Changing the portions recalculates the amounts below, so it sits with them. */}
            <div className="row" role="group" aria-labelledby="portions">
              <span id="portions" className="small"><strong>{t('recipe.servings')}</strong></span>
              <button className="icon" aria-label={t('recipe.fewer')} disabled={servings <= 1} onClick={() => step(-1)}>−</button>
              <div className="portions"><NumberInput label={t('recipe.servings')} value={input} onChange={setInput} /></div>
              <button className="icon" aria-label={t('recipe.more')} onClick={() => step(1)}>+</button>
            </div>
          </div>
          {bySection(recipe.ingredients).map((group, n) => (
            <div className="stack-s" key={n}>
              {group.section && (
                <h3 className="section-title">
                  {group.section}<SauceLink sauce={sauceOf(n)} />
                  {original.ownerId === user.id && (
                    <> <button className="quiet sauce-edit" aria-expanded={linking === n}
                      onClick={() => setLinking(linking === n ? null : n)}>{t('recipe.sauceEdit')}</button></>
                  )}
                </h3>
              )}
              {linking === n && (
                <SaucePicker recipe={original} all={all} section={sections[n]!} automatic={automatic[n] ?? null}
                  disabled={action.busy} onPick={(choice) => setSauce(n, choice)} />
              )}
              <ul className="lines">
                {group.items.map((i, index) => (
                  <li className="ingredient" key={index}>
                    <span className="num">
                      {format.amount(i.amount === null ? null : scaleAmount(i.amount, recipe.servings, servings), i.unit)}
                    </span>
                    <span>{i.name}{i.note && <span className="muted small"> (<Scaled text={i.note} factor={factor} />)</span>}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
        <section className="panel stack-s">
          <h2>{t('recipe.steps')}</h2>
          {recipe.steps.length
            ? <ol className="steps">{recipe.steps.map((s, i) => <li key={i}><Scaled text={s} factor={factor} /></li>)}</ol>
            : <p className="muted">{t('recipe.noSteps')}</p>}
        </section>
      </div>
      {adjustedText && <p className="small muted">{t('recipe.scaledHint')}</p>}
      {planning && <PlanDialog recipeId={recipe.id} onClose={() => setPlanning(false)} />}
      {cooking && (
        <CookingMode recipe={recipe} servings={servings} onClose={() => setCooking(false)}
          onCooked={() => { setCooking(false); void markCooked() }} />
      )}
    </article>
  )
}

/** `servings` is how many portions the recipe makes, and `shown` is how many to total up. */
export function NutritionSummary({ nutrition: n, servings, shown }: { nutrition: Nutrition; servings: number; shown: number }) {
  const { t } = useTranslation()
  const format = useFormat()
  const macro = (value: number | null) => (value === null ? '–' : `${format.number(value / servings, 1)} g`)
  return (
    <div className="stack-s" aria-live="polite">
      <div>
        <span className="kcal big">{n.missing.length > 0 && '≥ '}{format.kcal(n.kcal / servings)}</span> {t('nutrition.perPortion')}
      </div>
      <div className="num">{t('nutrition.total', { value: format.kcal((n.kcal / servings) * shown), count: shown, portions: format.number(shown, 2) })}</div>
      {n.missing.length === 0 ? (
        <div className="small muted num">
          {t('nutrition.protein')} {macro(n.protein)} · {t('nutrition.carbs')} {macro(n.carbs)} · {t('nutrition.fat')} {macro(n.fat)}
        </div>
      ) : (
        <div className="notice small">{t('nutrition.incomplete', { names: n.missing.join(', ') })}</div>
      )}
    </div>
  )
}

/** The icons beside a recipe's title. Each is drawn to fill about the same part of the 24×24 box. */
const ICONS = {
  star: 'M12 2.5l2.9 5.9 6.6 1-4.75 4.6 1.1 6.5L12 17.4l-5.85 3.1 1.1-6.5L2.5 9.4l6.6-1z',
  bookmark: 'M6 2.5h12v19l-6-4.5-6 4.5z',
  steam: 'M9 2.5v3M12 2v3.5M15 2.5v3',
  pot: 'M3 9.5h18M1.5 12.5H4M20 12.5h2.5M4 9.5v8a3.5 3.5 0 0 0 3.5 3.5h9a3.5 3.5 0 0 0 3.5-3.5v-8',
  cart: 'M2 2.5h2l2.7 12.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L22 7.5H5.2M8 21a1 1 0 1 0 0-.01M19 21a1 1 0 1 0 0-.01',
  plan: 'M8 2v4M16 2v4M21 13V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8M3 10h18M16 19h6M19 16v6',
  ...ICON_PATHS,
}

/** After a part of the ingredients, such as "Omáčka:", a link to the sauce saved as a recipe of its own. */
function SauceLink({ sauce }: { sauce: Recipe | undefined }) {
  const { t } = useTranslation()
  const shown = useShownRecipe()
  if (!sauce) return null
  const title = shown(sauce).title
  return (
    <> <Link className="sauce-link" to={`/recipes/${sauce.id}`} title={title} aria-label={t('recipe.sauceLink', { title })}>
      {t('recipe.sauceRecipe')} →
    </Link></>
  )
}

const AUTO = 'auto'
const NONE = 'none'

/** Picks the recipe a part of the ingredients links to: the automatic match, none, or any other recipe. */
function SaucePicker({ recipe, all, section, automatic, disabled, onPick }: {
  recipe: Recipe; all: Recipe[]; section: string; automatic: string | null; disabled: boolean; onPick: (choice: string) => void
}) {
  const { t } = useTranslation()
  const shown = useShownRecipe()
  const manual = recipe.sauceLinks.find((l) => l.section === section)
  const value = !manual ? AUTO : manual.sauceId ?? NONE
  const others = all.filter((r) => r.id !== recipe.id)
  const title = (id: string | null) => { const r = id && all.find((x) => x.id === id); return r ? shown(r).title : '' }
  const option = (r: Recipe) => <option key={r.id} value={r.id}>{shown(r).title}</option>
  return (
    <label className="stack-s small">
      <span>{t('recipe.sauceChoose')}</span>
      <select value={value} disabled={disabled} onChange={(e) => onPick(e.target.value)}>
        <option value={AUTO}>{automatic ? t('recipe.sauceAutomaticIs', { title: title(automatic) }) : t('recipe.sauceAutomaticNone')}</option>
        <option value={NONE}>{t('recipe.sauceNone')}</option>
        <optgroup label={t('categories.sauce')}>{others.filter((r) => r.category === 'sauce').map(option)}</optgroup>
        <optgroup label={t('recipe.sauceOther')}>{others.filter((r) => r.category !== 'sauce').map(option)}</optgroup>
      </select>
    </label>
  )
}
