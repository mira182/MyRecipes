import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { FOOD_CATEGORY_ICONS, groupShopping, guessFoodCategory, normalize, parseIngredient, type ShoppingItem } from '@myrecipes/shared'
import { api, notifyUndo, useAction, useFoods, useHousehold, useShopping } from '../api.ts'
import { categoryOf } from '../FoodDialog.tsx'
import { ErrorText, Icon, ICON_PATHS, Pending, useFormat } from '../ui.tsx'

/** A removed item as the server returns it, so it can be put back. */
type Removed = Pick<ShoppingItem, 'name' | 'amount' | 'unit' | 'checked'> & { createdAt: string }

export function ShoppingPage() {
  const { t } = useTranslation()
  const format = useFormat()
  const action = useAction()
  const list = useShopping()
  const household = useHousehold()
  const foods = useFoods()
  const [text, setText] = useState('')

  async function add(e: FormEvent) {
    e.preventDefault()
    const item = parseIngredient(text)
    if (!item) return
    const { name, amount, unit } = item
    const items = [{ name: name.slice(0, 200), amount: amount || null, unit: amount ? unit : null }]
    if (await action.run(() => api('POST', '/shopping', { items }), 'shopping')) setText('')
  }
  const toggle = (item: ShoppingItem) =>
    action.run(() => api('PATCH', `/shopping/${item.id}`, { checked: !item.checked }), 'shopping')
  // Removing asks no question: the notification has an Undo, which puts the items back as they were.
  async function remove(path: string, text: (count: number) => string) {
    const result = await action.run(() => api<{ removed: Removed[] }>('DELETE', path), 'shopping')
    if (!result?.removed.length) return
    const items = result.removed
    notifyUndo(text(items.length), () => api('POST', '/shopping/restore', { items }), 'shopping')
  }
  // Grouped by the saved food's category where there is one with the same name, otherwise a guess from the name.
  const savedCategory = new Map((foods.data ?? []).map((f) => [normalize(f.name), categoryOf(f)]))
  const groups = groupShopping(list.data ?? [], (name) => savedCategory.get(normalize(name)) ?? guessFoodCategory(name))
  const allChecked = !!list.data?.length && list.data.every((i) => i.checked)
  const someChecked = !!list.data?.some((i) => i.checked)

  return (
    <div className="stack">
      <div className="stack-s">
        <h1>{t('shopping.title')}</h1>
        {household.data && <p className="muted">{t('shopping.sharedWith', { name: household.data.name })}</p>}
      </div>
      <form className="row" onSubmit={add}>
        <input className="grow" aria-label={t('shopping.add')} placeholder={t('shopping.placeholder')} enterKeyHint="done"
          value={text} maxLength={200} onChange={(e) => setText(e.target.value)} />
        <button className="primary" disabled={action.busy || !text.trim()}>{t('common.add')}</button>
      </form>
      <ErrorText code={action.error} />
      {!list.data ? <Pending query={list} /> : list.data.length === 0 ? <p className="panel">{t('shopping.empty')}</p> : (
        <ul className="panel lines">
          <li className="row">
            <label className="check grow">
              <input type="checkbox" checked={allChecked} disabled={action.busy}
                ref={(el) => { if (el) el.indeterminate = someChecked && !allChecked }}
                onChange={() => action.run(() => api('PATCH', '/shopping', { checked: !allChecked }), 'shopping')} />
              <span className="muted">{t('shopping.all')}</span>
            </label>
            {/* At the top, next to "tick all", so a long list doesn't have to be scrolled to the end. */}
            {someChecked && (
              <button className="danger icon" aria-label={t('shopping.clear')} title={t('shopping.clear')} disabled={action.busy}
                onClick={() => remove('/shopping/checked', (count) => t('shopping.removedChecked', { count }))}>
                {/* A bin, like Delete on a recipe. Removing can be undone from the notification. */}
                <Icon paths={[ICON_PATHS.delete]} />
              </button>
            )}
          </li>
          {groups.flatMap(({ category, items }) => [
            // Headings only help once there's more than one group.
            ...(groups.length > 1 ? [
              <li className="shopping-group" key={category}>
                <h2 className="small muted">{FOOD_CATEGORY_ICONS[category]} {t(`foodCategories.${category}`)}</h2>
              </li>,
            ] : []),
            ...items.map((item) => (
            <li className="row" key={item.id}>
              <label className="check grow">
                <input type="checkbox" checked={item.checked} disabled={action.busy} onChange={() => toggle(item)} />
                <span className={item.checked ? 'ticked' : ''}>
                  {item.name} <strong className="num">{format.amount(item.amount, item.unit)}</strong>
                </span>
              </label>
              <button className="danger icon" aria-label={t('common.removeItem', { name: item.name })} disabled={action.busy}
                onClick={() => remove(`/shopping/${item.id}`, () => t('shopping.removed', { name: item.name }))}>×</button>
            </li>
            )),
          ])}
        </ul>
      )}
    </div>
  )
}
