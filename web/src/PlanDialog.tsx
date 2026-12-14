import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { addDays, MEALS, type Meal } from '@myrecipes/shared'
import { api, useAction, useRecipes, useShownRecipe } from './api.ts'
import { notify } from './notifications.tsx'
import { Dialog, ErrorText, Field, NumberInput, useFormat } from './ui.tsx'

/** Today's date on this device, as YYYY-MM-DD. */
export function today(): string {
  const d = new Date()
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}

/** Adds a recipe to the plan. Opens from a recipe (choose the day) or from the plan (choose the recipe). */
export function PlanDialog(props: { recipeId?: string; date?: string; meal?: Meal; onClose: () => void }) {
  const { t } = useTranslation()
  const format = useFormat()
  const action = useAction()
  const shown = useShownRecipe()
  const recipes = (useRecipes().data ?? []).map(shown)
  const preset = recipes.find((r) => r.id === props.recipeId)
  const [recipeId, setRecipeId] = useState(props.recipeId ?? '')
  const [date, setDate] = useState(props.date ?? today())
  const [meal, setMeal] = useState<Meal>(props.meal ?? preset?.meals[0] ?? 'dinner')
  const [servings, setServings] = useState<number | null>(1)
  const days = props.date ? [props.date] : Array.from({ length: 14 }, (_, i) => addDays(today(), i))
  // Recipes meant for this meal come first.
  const sorted = [...recipes].sort((a, b) => Number(b.meals.includes(meal)) - Number(a.meals.includes(meal)))

  async function save() {
    if (!recipeId) return action.setError('recipeRequired')
    if (!servings) return action.setError('servingsRequired')
    if (!(await action.run(() => api('POST', '/plan', { date, meal, recipeId, servings }), 'plan'))) return
    // From a recipe the plan isn't on screen, so say it worked.
    if (props.recipeId) notify(t('recipe.addedToPlan'))
    props.onClose()
  }

  return (
    <Dialog title={t('plan.addTitle')} onClose={props.onClose}>
      <Field label={t('plan.recipe')}>
        <select value={recipeId} onChange={(e) => setRecipeId(e.target.value)}>
          <option value="">{t('plan.choose')}</option>
          {sorted.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
        </select>
      </Field>
      <div className="fields">
        <Field label={t('plan.day')}>
          <select value={date} onChange={(e) => setDate(e.target.value)}>
            {days.map((d) => <option key={d} value={d}>{format.day(d)}</option>)}
          </select>
        </Field>
        <Field label={t('plan.meal')}>
          <select value={meal} onChange={(e) => setMeal(e.target.value as Meal)}>
            {MEALS.map((m) => <option key={m} value={m}>{t(`meals.${m}`)}</option>)}
          </select>
        </Field>
        <Field label={t('plan.myPortions')}><NumberInput value={servings} onChange={setServings} /></Field>
      </div>
      <ErrorText code={action.error} />
      <button className="primary" disabled={action.busy} onClick={save}>{t('common.add')}</button>
    </Dialog>
  )
}
