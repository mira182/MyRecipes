import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { normalize, type Food } from '@myrecipes/shared'
import { api, useAction, useFoods } from '../api.ts'
import { FoodDialog, FoodPicker } from '../FoodDialog.tsx'
import { ConfirmButton, ErrorText, Pending, useFormat } from '../ui.tsx'

export function FoodsPage() {
  const { t } = useTranslation()
  const format = useFormat()
  const foods = useFoods()
  const action = useAction()
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Food | null>(null)
  const [adding, setAdding] = useState(false)
  const shown = (foods.data ?? []).filter((f) => normalize(f.name).includes(normalize(query)))
  return (
    <div className="stack">
      <div className="row between">
        <h1>{t('foods.title')}</h1>
        <button className="primary" onClick={() => setAdding(true)}>{t('foods.add')}</button>
      </div>
      <p className="muted">{t('foods.intro')}</p>
      <input type="search" aria-label={t('food.search')} placeholder={t('food.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
      <ErrorText code={action.error} />
      {!foods.data ? <Pending query={foods} /> : shown.length === 0 ? <p className="panel">{t('food.noneSaved')}</p> : (
        <ul className="panel lines">
          {shown.map((food) => (
            <li className="row between" key={food.id}>
              <div className="grow">
                <div>{food.name}</div>
                <span className="small">
                  <span className="kcal">{format.kcal(food.kcal)}</span> / 100 {t(`units.${food.basis}`)}
                  <span className="muted"> · {t(`food.sources.${food.source}`)}</span>
                </span>
              </div>
              <div className="row">
                <button onClick={() => setEditing(food)}>{t('common.edit')}</button>
                <ConfirmButton label={t('common.delete')} question={t('foods.deleteQuestion', { name: food.name })}
                  disabled={action.busy} action={() => void action.run(() => api('DELETE', `/foods/${food.id}`), 'foods')} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && <FoodDialog food={editing} onClose={() => setEditing(null)} />}
      {adding && <FoodPicker name="" onPick={() => setAdding(false)} onClose={() => setAdding(false)} />}
    </div>
  )
}
