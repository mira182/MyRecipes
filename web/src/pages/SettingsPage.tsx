import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { MIN_PASSWORD_LENGTH, normalize, type Household } from '@myrecipes/shared'
import { api, clearOfflineData, queryClient, saveCalorieFree, useAction, useHousehold, useUser } from '../api.ts'
import { getTheme, LANGUAGES, setLanguage, setTheme, THEMES, type Language, type Theme } from '../settings.ts'
import { ConfirmButton, ErrorText, Field, NumberInput, Pending } from '../ui.tsx'

export function LanguageSelect() {
  const { t, i18n } = useTranslation()
  return (
    <select aria-label={t('settings.language')} value={i18n.language} onChange={(e) => setLanguage(e.target.value as Language)}>
      {Object.entries(LANGUAGES).map(([code, l]) => <option key={code} value={code}>{l.name}</option>)}
    </select>
  )
}

export function SettingsPage() {
  const { t } = useTranslation()
  const household = useHousehold()
  const action = useAction()
  const [theme, chooseTheme] = useState<Theme>(getTheme)

  async function logout() {
    if (!(await action.run(() => api('POST', '/auth/logout')))) return
    await queryClient.cancelQueries()
    await clearOfflineData()
    location.assign('/') // A full reload also clears everything held in memory.
  }

  return (
    <div className="stack">
      <h1>{t('settings.title')}</h1>
      <section className="panel fields">
        <Field label={t('settings.language')}><LanguageSelect /></Field>
        <Field label={t('settings.theme')}>
          <select value={theme} onChange={(e) => { const next = e.target.value as Theme; chooseTheme(next); setTheme(next) }}>
            {THEMES.map((o) => <option key={o} value={o}>{t(`settings.themes.${o}`)}</option>)}
          </select>
        </Field>
      </section>
      <Profile />
      <section className="panel stack">
        <h2>{t('household.title')}</h2>
        {household.data === undefined ? <Pending query={household} />
          : household.data ? <HouseholdDetails household={household.data} /> : <NoHousehold />}
      </section>
      <CalorieFree />
      <Password />
      <ImportKey />
      <section className="panel stack-s small">
        <h2>{t('settings.sources')}</h2>
        <p>{t('settings.sourcesText')}</p>
        <div className="row">
          <a href="https://world.openfoodfacts.org" target="_blank" rel="noreferrer">Open Food Facts</a>
          <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">ODbL</a>
          <a href="https://fdc.nal.usda.gov" target="_blank" rel="noreferrer">USDA FoodData Central</a>
        </div>
      </section>
      <ErrorText code={action.error} />
      <div><button disabled={action.busy} onClick={logout}>{t('settings.logout')}</button></div>
    </div>
  )
}

function Profile() {
  const { t } = useTranslation()
  const user = useUser()
  const action = useAction()
  const [name, setName] = useState(user.name)
  const [goal, setGoal] = useState<number | null>(user.calorieGoal)
  const [saved, setSaved] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setSaved(false)
    if (!name.trim()) return action.setError('nameRequired')
    if (!goal || goal < 500 || goal > 10000) return action.setError('goalRange')
    const ok = await action.run(() => api('PUT', '/me', { name, calorieGoal: Math.round(goal) }), 'me', 'household', 'recipes')
    setSaved(Boolean(ok))
  }
  return (
    <form className="panel stack" onSubmit={submit} noValidate>
      <div><h2>{t('settings.profile')}</h2><p className="small muted">{user.email}</p></div>
      <div className="fields">
        <Field label={t('auth.name')}><input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={t('settings.goal')}><NumberInput value={goal} onChange={setGoal} /></Field>
      </div>
      <ErrorText code={action.error} />
      {saved && <p role="status">{t('common.saved')}</p>}
      <div><button className="primary" disabled={action.busy}>{t('common.save')}</button></div>
    </form>
  )
}

function Password() {
  const { t } = useTranslation()
  const action = useAction()
  const [form, setForm] = useState({ current: '', next: '' })
  const [saved, setSaved] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setSaved(false)
    if (form.next.length < MIN_PASSWORD_LENGTH) return action.setError('passwordShort')
    if (await action.run(() => api('POST', '/me/password', form))) {
      setForm({ current: '', next: '' })
      setSaved(true)
    }
  }
  return (
    <form className="panel stack" onSubmit={submit} noValidate>
      <h2>{t('settings.password')}</h2>
      <div className="fields">
        <Field label={t('settings.currentPassword')}>
          <input type="password" autoComplete="current-password" value={form.current} onChange={(e) => setForm({ ...form, current: e.target.value })} />
        </Field>
        <Field label={t('settings.newPassword')}>
          <input type="password" autoComplete="new-password" value={form.next} onChange={(e) => setForm({ ...form, next: e.target.value })} />
        </Field>
      </div>
      <p className="small muted">{t('auth.passwordHint', { count: MIN_PASSWORD_LENGTH })} {t('settings.passwordHint')}</p>
      <ErrorText code={action.error} />
      {saved && <p role="status">{t('common.saved')}</p>}
      <div><button disabled={action.busy || !form.current || !form.next}>{t('settings.password')}</button></div>
    </form>
  )
}

function CalorieFree() {
  const { t } = useTranslation()
  const user = useUser()
  const action = useAction()
  const [name, setName] = useState('')
  const save = (foods: string[]) => action.run(() => saveCalorieFree(foods), 'me', 'recipes')
  async function add(e: FormEvent) {
    e.preventDefault()
    const food = name.trim()
    if (!food) return
    if (user.calorieFree.some((f) => normalize(f) === normalize(food)) || await save([...user.calorieFree, food])) setName('')
  }
  return (
    <section className="panel stack">
      <h2>{t('calorieFree.title')}</h2>
      <p className="small">{t('calorieFree.text')}</p>
      {user.calorieFree.length > 0 && (
        <div className="row">
          {user.calorieFree.map((food) => (
            <span className="chip" key={food}>
              {food}
              <button type="button" aria-label={t('common.removeItem', { name: food })} disabled={action.busy}
                onClick={() => void save(user.calorieFree.filter((f) => f !== food))}>×</button>
            </span>
          ))}
        </div>
      )}
      <form className="row" onSubmit={add}>
        <input className="grow" aria-label={t('calorieFree.name')} placeholder={t('calorieFree.placeholder')} maxLength={80}
          value={name} onChange={(e) => setName(e.target.value)} />
        <button disabled={action.busy || !name.trim()}>{t('calorieFree.add')}</button>
      </form>
      <ErrorText code={action.error} />
    </section>
  )
}

function ImportKey() {
  const { t } = useTranslation()
  const action = useAction()
  const status = useQuery({ queryKey: ['importKey'], queryFn: () => api<{ exists: boolean }>('GET', '/me/import-key') })
  const [key, setKey] = useState('')
  async function create() {
    const result = await action.run(() => api<{ key: string }>('POST', '/me/import-key'))
    if (result) setKey(result.key)
    await status.refetch()
  }
  async function remove() {
    if (await action.run(() => api('DELETE', '/me/import-key'))) setKey('')
    await status.refetch()
  }
  return (
    <section className="panel stack">
      <h2>{t('importKey.title')}</h2>
      <p className="small">{t('importKey.text')}</p>
      {status.data === undefined ? <Pending query={status} /> : status.data.exists && !key && <p className="small muted">{t('importKey.exists')}</p>}
      {key && (
        <div className="notice stack-s" role="status">
          <code>{key}</code><span className="small">{t('importKey.shown')}</span>
        </div>
      )}
      <ErrorText code={action.error} />
      {status.data && (
        <div className="row">
          <button disabled={action.busy} onClick={create}>{t(status.data.exists ? 'importKey.replace' : 'importKey.create')}</button>
          {status.data.exists && (
            <ConfirmButton label={t('importKey.delete')} question={t('importKey.deleteQuestion')} disabled={action.busy} action={() => void remove()} />
          )}
        </div>
      )}
    </section>
  )
}

function NoHousehold() {
  const { t } = useTranslation()
  const action = useAction()
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const submit = (path: string, body: object) => (e: FormEvent) => {
    e.preventDefault()
    void action.run(() => api('POST', path, body), 'household', 'recipes', 'shopping', 'plan')
  }
  return (
    <>
      <p>{t('household.intro')}</p>
      <form className="row" onSubmit={submit('/household', { name })}>
        <input className="grow" aria-label={t('household.name')} placeholder={t('household.name')} maxLength={80}
          value={name} onChange={(e) => setName(e.target.value)} />
        <button className="primary" disabled={action.busy || !name.trim()}>{t('household.create')}</button>
      </form>
      <form className="row" onSubmit={submit('/household/join', { code })}>
        <input className="grow" aria-label={t('household.code')} placeholder={t('household.code')} autoComplete="off" maxLength={50}
          value={code} onChange={(e) => setCode(e.target.value)} />
        <button disabled={action.busy || !code.trim()}>{t('household.join')}</button>
      </form>
      <ErrorText code={action.error} />
    </>
  )
}

function HouseholdDetails({ household }: { household: Household }) {
  const { t } = useTranslation()
  const user = useUser()
  const action = useAction()
  const [code, setCode] = useState('')
  const isOwner = household.members.find((m) => m.id === user.id)?.role === 'owner'
  const change = (method: string, path: string) =>
    void action.run(() => api(method, path), 'household', 'recipes', 'shopping', 'plan')
  async function invite() {
    const result = await action.run(() => api<{ code: string }>('POST', '/household/invites'))
    if (result) setCode(result.code)
  }
  return (
    <>
      <h3>{household.name}</h3>
      <ul className="lines">
        {household.members.map((m) => (
          <li className="row between" key={m.id}>
            <span>{m.name} <span className="muted small">{t(`household.roles.${m.role}`)}</span></span>
            {isOwner && m.id !== user.id && (
              <ConfirmButton label={t('household.remove')} question={t('household.removeQuestion', { name: m.name })}
                disabled={action.busy} action={() => change('DELETE', `/household/members/${m.id}`)} />
            )}
          </li>
        ))}
      </ul>
      {code && (
        <div className="notice stack-s" role="status">
          <strong className="num">{code}</strong><span className="small">{t('household.codeHint')}</span>
        </div>
      )}
      <ErrorText code={action.error} />
      <div className="row">
        {isOwner && <button className="primary" disabled={action.busy} onClick={invite}>{t('household.invite')}</button>}
        <ConfirmButton label={t('household.leave')} question={t('household.leaveQuestion')} disabled={action.busy}
          action={() => change('POST', '/household/leave')} />
      </div>
    </>
  )
}
