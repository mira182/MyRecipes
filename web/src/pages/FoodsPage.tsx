import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FOOD_CATEGORIES, FOOD_CATEGORY_ICONS, nameMatches, normalize, type Food, type FoodCategory } from '@myrecipes/shared'
import { api, useAction, useFoods } from '../api.ts'
import { categoryOf, FoodDialog, FoodPicker } from '../FoodDialog.tsx'
import { ConfirmButton, ErrorText, Icon, ICON_PATHS, Pending, useFormat } from '../ui.tsx'

export function FoodsPage() {
  const { t } = useTranslation()
  const format = useFormat()
  const foods = useFoods()
  const action = useAction()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<FoodCategory | 'all'>('all')
  const [editing, setEditing] = useState<Food | null>(null)
  const [adding, setAdding] = useState(false)

  const all = foods.data ?? []
  const count = (c: FoodCategory) => all.filter((f) => categoryOf(f) === c).length
  const shown = all
    .filter((f) => category === 'all' || categoryOf(f) === category)
    .filter((f) => !query.trim() || normalize(f.name).includes(normalize(query)) || nameMatches(f.name, query))
  const tile = (key: FoodCategory | 'all', icon: string, label: string, n: number) => (
    <li key={key}>
      <button className={n ? 'tile' : 'tile empty'} aria-pressed={category === key} onClick={() => setCategory(key)}>
        <span className="tile-icon" aria-hidden="true">{icon}</span>
        <span className="tile-label">{label}</span>
        <span className="tile-count">{t('foods.count', { count: n })}</span>
      </button>
    </li>
  )

  return (
    <div className="stack">
      <div className="row between">
        <h1>{t('foods.title')}</h1>
        <button className="primary" onClick={() => setAdding(true)}>{t('foods.add')}</button>
      </div>
      <p className="muted">{t('foods.intro')}</p>
      <nav aria-label={t('foods.categories')}>
        <ul className="tiles">
          {tile('all', '🍽️', t('foods.all'), all.length)}
          {FOOD_CATEGORIES.map((c) => tile(c, FOOD_CATEGORY_ICONS[c], t(`foodCategories.${c}`), count(c)))}
        </ul>
      </nav>
      <div className="row between">
        <h2>{category === 'all' ? t('foods.all') : `${FOOD_CATEGORY_ICONS[category]} ${t(`foodCategories.${category}`)}`}</h2>
      </div>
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
                  <span className="muted">
                    {category === 'all' && ` · ${FOOD_CATEGORY_ICONS[categoryOf(food)]} ${t(`foodCategories.${categoryOf(food)}`)}`}
                    {` · ${t(`food.sources.${food.source}`)}`}
                  </span>
                </span>
              </div>
              <div className="row nowrap food-actions">
                <button className="star" aria-label={`${t('common.edit')}: ${food.name}`} title={t('common.edit')} onClick={() => setEditing(food)}>
                  <Icon paths={[ICON_PATHS.edit]} />
                </button>
                <ConfirmButton className="star danger" label={t('common.delete')} iconLabel={`${t('common.delete')}: ${food.name}`}
                  icon={<Icon paths={[ICON_PATHS.delete]} />} question={t('foods.deleteQuestion', { name: food.name })}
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
