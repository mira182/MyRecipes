import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useParams } from 'react-router'
import { bySection, recipeNutrition, scaleAmount, scaleText, toShoppingItems, translateRecipe, type Nutrition, type Recipe } from '@myrecipes/shared'
import { api, notifyUndo, useAction, useRecipes, useShownRecipe, useUser } from '../api.ts'
import { notify } from '../notifications.tsx'
import { CookingMode } from '../CookingMode.tsx'
import { PlanDialog } from '../PlanDialog.tsx'
import { RecipeImage } from '../RecipeImage.tsx'
import { ConfirmButton, ErrorText, isYouTube, NumberInput, Pending, Scaled, useFormat } from '../ui.tsx'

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

  const servings = input && input > 0 && input <= 1000 ? input : recipe.servings
  const factor = servings / recipe.servings
  // Only explain the bold amounts when there are some.
  const adjustedText = factor !== 1 &&
    [...recipe.steps, ...recipe.ingredients.map((i) => i.note)].some((text) => scaleText(text, factor).some((p) => p.scaled))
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
  const toggleFavourite = () =>
    action.run(() => api('PUT', `/recipes/${recipe.id}/favourite`, { favourite: !recipe.favourite }), 'recipes')
  async function markCooked() {
    const cooked = await action.run(() => api<{ id: string }>('POST', `/recipes/${recipe.id}/cooked`), 'recipes')
    if (cooked) notifyUndo(t('recipe.cookedNow'), () => api('DELETE', `/cooked/${cooked.id}`), 'recipes')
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
      <Link to="/recipes">← {t('recipe.back')}</Link>
      <RecipeImage recipe={recipe} size="full" />
      <div className="stack-s">
        <div className="title-row">
          <h1>{recipe.title}</h1>
          {/* A star, filled when it's a favourite, like on the recipe cards. */}
          <button className="star" aria-pressed={recipe.favourite} aria-label={t('recipe.favourite')} disabled={action.busy}
            onClick={toggleFavourite}>{recipe.favourite ? '★' : '☆'}</button>
          <button className="star" aria-pressed={cookedToday} aria-label={t('recipe.markCooked')} disabled={action.busy}
            title={recipe.lastCooked ? t('recipe.lastCooked', { when: format.ago(recipe.lastCooked) }) : t('recipe.markCooked')}
            onClick={() => void toggleCooked()}>
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 3.5v3M12 2.5v4M15 3.5v3M3 10h18M1.5 13H4M20 13h2.5" />
              <path d="M4 10v8a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-8" fill={cookedToday ? 'currentColor' : 'none'} />
            </svg>
          </button>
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

      <div className="row">
        <button className="primary" disabled={action.busy} onClick={addToShopping}>{t('recipe.toShopping')}</button>
        <button onClick={() => setPlanning(true)}>{t('recipe.toPlan')}</button>
        {recipe.ownerId === user.id && (
          <>
            <Link className="button" to={`/recipes/${recipe.id}/edit`}>{t('common.edit')}</Link>
            <ConfirmButton label={t('common.delete')} question={t('recipe.deleteQuestion')} action={remove} disabled={action.busy} />
          </>
        )}
      </div>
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
              {group.section && <h3 className="section-title">{group.section}</h3>}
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
          <div className="row between">
            <h2>{t('recipe.steps')}</h2>
            {recipe.steps.length > 0 && <button className="primary" onClick={() => setCooking(true)}>{t('recipe.cook')}</button>}
          </div>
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
