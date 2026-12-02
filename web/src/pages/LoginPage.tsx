import { useState, type FormEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { MIN_PASSWORD_LENGTH, type User } from '@myrecipes/shared'
import { api, clearOfflineData, queryClient, useAction } from '../api.ts'
import { LanguageSelect } from './SettingsPage.tsx'
import { ErrorText, Field } from '../ui.tsx'

export function LoginPage() {
  const { t } = useTranslation()
  const [registering, setRegistering] = useState(false)
  const [form, setForm] = useState({ email: '', password: '', name: '', inviteCode: '' })
  const action = useAction()
  const config = useQuery({
    queryKey: ['auth-config'], queryFn: () => api<{ inviteRequired: boolean }>('GET', '/auth/config'),
  })
  const input = (key: keyof typeof form) => ({
    value: form[key], onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }),
  })

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) return action.setError('emailInvalid')
    if (registering && !form.name.trim()) return action.setError('nameRequired')
    if (registering && form.password.length < MIN_PASSWORD_LENGTH) return action.setError('passwordShort')
    const user = await action.run(async () => {
      await clearOfflineData()
      return registering
        ? api<User>('POST', '/auth/register', form)
        : api<User>('POST', '/auth/login', { email: form.email, password: form.password })
    })
    if (!user) return
    queryClient.setQueryData(['me'], user)
    // Request the account again so the service worker saves it. Otherwise the app won't open offline until after a reload.
    void queryClient.invalidateQueries({ queryKey: ['me'] })
  }

  return (
    <main className="narrow stack">
      <div className="row between"><h1>MyRecipes</h1><div><LanguageSelect /></div></div>
      <form className="panel stack" onSubmit={submit} noValidate>
        <h2>{t(registering ? 'auth.register' : 'auth.login')}</h2>
        {registering && <Field label={t('auth.name')}><input autoComplete="name" maxLength={80} {...input('name')} /></Field>}
        <Field label={t('auth.email')}><input type="email" autoComplete="email" {...input('email')} /></Field>
        <Field label={t('auth.password')}>
          <input type="password" autoComplete={registering ? 'new-password' : 'current-password'} {...input('password')} />
        </Field>
        {registering && <p className="small muted">{t('auth.passwordHint', { count: MIN_PASSWORD_LENGTH })}</p>}
        {registering && (
          <Field label={t(config.data?.inviteRequired ? 'auth.inviteRequired' : 'auth.inviteOptional')}>
            <input autoComplete="off" {...input('inviteCode')} />
          </Field>
        )}
        <ErrorText code={action.error} />
        <button className="primary" disabled={action.busy}>{t(registering ? 'auth.register' : 'auth.login')}</button>
        <button type="button" className="quiet" onClick={() => { setRegistering(!registering); action.setError('') }}>
          {t(registering ? 'auth.haveAccount' : 'auth.noAccount')}
        </button>
      </form>
    </main>
  )
}
