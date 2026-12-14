import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { parseIngredient, type ShoppingItem } from '@myrecipes/shared'
import { api, useAction, useHousehold, useShopping } from '../api.ts'
import { ConfirmButton, ErrorText, Pending, useFormat } from '../ui.tsx'

export function ShoppingPage() {
  const { t } = useTranslation()
  const format = useFormat()
  const action = useAction()
  const list = useShopping()
  const household = useHousehold()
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
              <ConfirmButton label={t('shopping.clear')} question={t('shopping.clearQuestion')} disabled={action.busy}
                action={() => void action.run(() => api('DELETE', '/shopping/checked'), 'shopping')} />
            )}
          </li>
          {list.data.map((item) => (
            <li className="row" key={item.id}>
              <label className="check grow">
                <input type="checkbox" checked={item.checked} disabled={action.busy} onChange={() => toggle(item)} />
                <span className={item.checked ? 'done' : ''}>
                  {item.name} <strong className="num">{format.amount(item.amount, item.unit)}</strong>
                </span>
              </label>
              <button className="danger icon" aria-label={t('common.removeItem', { name: item.name })} disabled={action.busy}
                onClick={() => action.run(() => api('DELETE', `/shopping/${item.id}`), 'shopping')}>×</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
