import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import {
  addDays, MEALS, recipeNutrition, toShoppingItems, type Meal, type PlanEntry, type Recipe,
} from '@myrecipes/shared'
import { api, notifyUndo, useAction, usePlan, useRecipes, useShownRecipe, useUser } from '../api.ts'
import { dismissAll, notify } from '../notifications.tsx'
import { PlanDialog, today } from '../PlanDialog.tsx'
import { ConfirmButton, ErrorText, Field, FitText, NumberInput, Pending, Toggles, useFormat } from '../ui.tsx'

function monday(date: string): string {
  return addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7))
}

export function PlanPage() {
  const { t } = useTranslation()
  const format = useFormat()
  const user = useUser()
  const action = useAction()
  const [from, setFrom] = useState(() => monday(today()))
  const [target, setTarget] = useState<number | null>(user.calorieGoal)
  const [meals, setMeals] = useState<Meal[]>([...MEALS])
  const [adding, setAdding] = useState<{ date: string; meal: Meal } | null>(null)
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i))
  const plan = usePlan(from, addDays(from, 6))
  const recipes = useRecipes()
  const shown = useShownRecipe()
  const byId = new Map((recipes.data ?? []).map((r) => [r.id, shown(r)]))
  const entries = (plan.data ?? []).flatMap((entry) => {
    const recipe = byId.get(entry.recipeId)
    return recipe ? [{ entry, recipe }] : []
  })

  const move = (date: string) => { setFrom(date); dismissAll(); action.setError('') }

  async function generate() {
    if (!target || target < 500 || target > 10000) return action.setError('goalRange')
    if (!meals.length) return action.setError('mealsRequired')
    const result = await action.run(() => api<{ emptyMeals: Meal[] }>('POST', '/plan/generate',
      { from, days: 7, target: Math.round(target), meals }), 'plan')
    if (result?.emptyMeals.length) {
      notify(t('plan.emptyMeals', { meals: result.emptyMeals.map((m) => t(`meals.${m}`)).join(', ') }), 'notice')
    }
  }
  async function shop() {
    const items = entries.flatMap(({ entry, recipe }) => toShoppingItems(recipe, entry.servings))
    for (let i = 0; i < items.length; i += 500) {
      if (!(await action.run(() => api('POST', '/shopping', { items: items.slice(i, i + 500) }), 'shopping'))) return
    }
    notify(t('plan.addedToShopping'))
  }

  return (
    <div className="stack">
      <h1>{t('plan.title')}</h1>
      <div className="row nowrap between">
        <button className="icon" aria-label={t('plan.previous')} onClick={() => move(addDays(from, -7))}>←</button>
        <FitText>{format.shortDay(from)} – {format.shortDay(addDays(from, 6))}</FitText>
        <button className="icon" aria-label={t('plan.next')} onClick={() => move(addDays(from, 7))}>→</button>
      </div>
      <section className="panel stack">
        <div className="fields">
          <Field label={t('plan.target')}><NumberInput value={target} onChange={setTarget} /></Field>
        </div>
        <Toggles label={t('plan.meals')} options={MEALS} values={meals} onChange={setMeals} text={(m) => t(`meals.${m}`)} />
        <p className="small muted">{t('plan.generateHint')}</p>
        <div className="row">
          <ConfirmButton className="primary" label={t('plan.generate')} question={t('plan.replaceQuestion')}
            skip={plan.data?.length === 0} disabled={action.busy || !plan.data} action={generate} />
          {entries.length > 0 && <button disabled={action.busy} onClick={shop}>{t('plan.toShopping')}</button>}
        </div>
        <ErrorText code={action.error} />
      </section>
      {!plan.data ? <Pending query={plan} /> : !recipes.data ? <Pending query={recipes} /> : days.map((date) => (
        <Day key={date} date={date} target={target || user.calorieGoal}
          entries={entries.filter((e) => e.entry.date === date)} onAdd={(meal) => setAdding({ date, meal })} />
      ))}
      {adding && <PlanDialog {...adding} onClose={() => setAdding(null)} />}
    </div>
  )
}

interface Planned { entry: PlanEntry; recipe: Recipe }

function Day({ date, target, entries, onAdd }: {
  date: string; target: number; entries: Planned[]; onAdd: (meal: Meal) => void
}) {
  const { t } = useTranslation()
  const format = useFormat()
  const counted = entries.map(({ entry, recipe }) => {
    const n = recipeNutrition(recipe.ingredients)
    return { kcal: (n.kcal / recipe.servings) * entry.servings, incomplete: n.missing.length > 0 }
  })
  const total = counted.reduce((sum, c) => sum + c.kcal, 0)
  const incomplete = counted.some((c) => c.incomplete)
  return (
    <section className="panel stack">
      <div className="stack-s">
        <div className="row between">
          <h2>{format.day(date)}{date === today() && ` · ${t('plan.today')}`}</h2>
          <span className="num">
            <span className="kcal">{incomplete && '≥ '}{format.number(total)}</span> / {format.kcal(target)}
          </span>
        </div>
        <div className="meter" aria-hidden="true">
          <div className={total > target * 1.1 ? 'over' : ''} style={{ width: `${Math.min(100, (total / target) * 100)}%` }} />
        </div>
        {incomplete && <p className="small muted">{t('plan.incomplete')}</p>}
      </div>
      {MEALS.map((meal) => (
        <div className="stack-s" key={meal}>
          <div className="row between">
            <h3 className="muted">{t(`meals.${meal}`)}</h3>
            <button className="quiet icon" aria-label={t('plan.addTo', { meal: t(`meals.${meal}`), day: format.day(date) })}
              onClick={() => onAdd(meal)}>+</button>
          </div>
          {entries.filter((e) => e.entry.meal === meal).map((e) => <Entry key={e.entry.id} {...e} />)}
        </div>
      ))}
    </section>
  )
}

function Entry({ entry, recipe }: Planned) {
  const { t } = useTranslation()
  const format = useFormat()
  const action = useAction()
  const [servings, setServings] = useState<number | null>(entry.servings)
  const n = recipeNutrition(recipe.ingredients)
  const changed = servings !== null && servings > 0 && servings !== entry.servings
  const save = () => action.run(() => api('PATCH', `/plan/${entry.id}`, { servings }), 'plan')
  async function remove() {
    if (!(await action.run(() => api('DELETE', `/plan/${entry.id}`), 'plan'))) return
    const { date, meal, recipeId, servings: saved } = entry
    notifyUndo(t('plan.removed', { name: recipe.title }), () => api('POST', '/plan', { date, meal, recipeId, servings: saved }), 'plan')
  }
  return (
    <div>
      <div className="row">
        <div className="grow stack-s">
          <Link to={`/recipes/${recipe.id}`}>{recipe.title}</Link>
          <span className="small kcal">{n.missing.length > 0 && '≥ '}{format.kcal((n.kcal / recipe.servings) * entry.servings)}</span>
        </div>
        <div className="portions">
          <NumberInput label={t('plan.myPortions')} value={servings} onChange={setServings} />
        </div>
        {changed && <button disabled={action.busy} onClick={save}>{t('common.save')}</button>}
        <button className="danger icon" aria-label={t('common.removeItem', { name: recipe.title })} disabled={action.busy}
          onClick={remove}>×</button>
      </div>
      <ErrorText code={action.error} />
    </div>
  )
}
