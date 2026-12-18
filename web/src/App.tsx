import { useEffect, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router'
import { useRegisterSW } from 'virtual:pwa-register/react'
import type { LanguageCode, User } from '@myrecipes/shared'
import { api, queryClient, useMe } from './api.ts'
import { Notifications } from './notifications.tsx'
import { checkScan, onShowRecipes } from './scanStore.ts'
import { TimerBar } from './timers.tsx'
import { FoodsPage } from './pages/FoodsPage.tsx'
import { LoginPage } from './pages/LoginPage.tsx'
import { PlanPage } from './pages/PlanPage.tsx'
import { RecipeFormPage } from './pages/RecipeFormPage.tsx'
import { RecipePage } from './pages/RecipePage.tsx'
import { RecipesPage } from './pages/RecipesPage.tsx'
import { SettingsPage } from './pages/SettingsPage.tsx'
import { ShoppingPage } from './pages/ShoppingPage.tsx'
import { Pending } from './ui.tsx'

const NAV = [
  ['/recipes', 'recipes', 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM9 8h6M9 12h6'],
  ['/plan', 'plan', 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4'],
  ['/shopping', 'shopping', 'M4 7l2 2 3-4M4 16l2 2 3-4M13 7h7M13 16h7'],
  ['/foods', 'foods', 'M12 8c-5-4-9 0-8 5s5 9 8 7c3 2 7-2 8-7s-3-9-8-5zM12 8c0-3 1-4 3-5'],
  ['/settings', 'settings', 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4'],
] as const

function useOnline() {
  return useSyncExternalStore((notify) => {
    addEventListener('online', notify)
    addEventListener('offline', notify)
    return () => {
      removeEventListener('online', notify)
      removeEventListener('offline', notify)
    }
  }, () => navigator.onLine)
}

export function App() {
  const { t, i18n } = useTranslation()
  const me = useMe()
  // Keeps the account's language in step with Settings, for tools such as /youtube-recipe.
  // If it fails, for example offline, it's tried again the next time the app opens.
  const language = i18n.language as LanguageCode
  useEffect(() => {
    if (me.data && me.data.language !== language) {
      api<User>('PUT', '/me/language', { language }).then((user) => queryClient.setQueryData(['me'], user), () => {})
    }
  }, [me.data, language])
  const online = useOnline()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  onShowRecipes(() => navigate('/recipes'))
  // A camera scan can finish while the app is closed or in the background: show it on return.
  const signedIn = Boolean(me.data)
  useEffect(() => {
    if (!signedIn) return
    void checkScan()
    const onShow = () => { if (!document.hidden) void checkScan() }
    document.addEventListener('visibilitychange', onShow)
    return () => document.removeEventListener('visibilitychange', onShow)
  }, [signedIn])
  const { needRefresh: [updateReady], updateServiceWorker } = useRegisterSW()
  // The braces matter: some browsers return a Promise, which React would mistake for a cleanup function.
  useEffect(() => { scrollTo(0, 0) }, [pathname])

  return (
    <>
      {!online && <div className="notice banner" role="status">{t('common.offlineBanner')}</div>}
      {updateReady && (
        <div className="notice banner" role="status">
          {t('common.updateReady')}
          <button className="primary" onClick={() => void updateServiceWorker(true)}>{t('common.update')}</button>
        </div>
      )}
      {me.data === undefined ? <main><Pending query={me} /></main> : me.data === null ? <LoginPage /> : (
        <>
          <header className="topbar">
            <Link className="brand" to="/recipes" aria-label="MyRecipes">
              <svg width="40" height="40" viewBox="110 90 292 310" aria-hidden="true">
                <path d="M128 244h256v54a92 92 0 0 1-92 92h-72a92 92 0 0 1-92-92zM256 190c-8-46 18-76 66-80 4 48-20 78-66 80z" fill="currentColor" />
                <path d="M120 220h272" stroke="currentColor" strokeWidth="26" strokeLinecap="round" />
              </svg>
              <span>MyRecipes</span>
            </Link>
            <nav className="nav" aria-label={t('nav.label')}>
              {NAV.map(([to, key, path]) => (
                <NavLink key={to} to={to}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
                    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>
                  {t(`nav.${key}`)}
                </NavLink>
              ))}
            </nav>
          </header>
          <TimerBar />
          <main>
            <Routes>
              <Route path="/recipes" element={<RecipesPage />} />
              <Route path="/recipes/new" element={<RecipeFormPage key="new" />} />
              <Route path="/recipes/:id" element={<RecipePage />} />
              <Route path="/recipes/:id/edit" element={<RecipeFormPage key="edit" />} />
              <Route path="/plan" element={<PlanPage />} />
              <Route path="/shopping" element={<ShoppingPage />} />
              <Route path="/foods" element={<FoodsPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/recipes" replace />} />
            </Routes>
          </main>
        </>
      )}
      <Notifications />
    </>
  )
}
