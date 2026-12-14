import { useState } from 'react'
import { QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'
import i18n from 'i18next'
import { useTranslation } from 'react-i18next'
import { translateRecipe, withAutoTags, type Food, type Household, type PlanEntry, type Recipe, type ShoppingItem, type User } from '@myrecipes/shared'
import { notify } from './notifications.tsx'

/** `code` matches a text in the errors section of the locale files. */
export class ApiError extends Error {
  code: string
  constructor(code: string) {
    super(code)
    this.code = code
  }
}
export const errorCode = (err: unknown) => (err instanceof ApiError ? err.code : 'server')

export const queryClient = new QueryClient({
  defaultOptions: {
    // 'always' lets requests reach the service worker, which answers from its cache when offline.
    queries: { networkMode: 'always', retry: false, staleTime: 5_000 },
  },
})

/** Removes the offline copy of the user's data, so the next person on this device can't see it. */
export async function clearOfflineData() {
  if (!('caches' in window)) return
  await Promise.all(['user-data', 'user-images'].map((name) => caches.delete(name).catch(() => false)))
}

export async function api<T = { ok: true }>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method,
      ...(body === undefined ? {} : body instanceof File ? { body, headers: { 'Content-Type': body.type } } : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
    })
  } catch {
    throw new ApiError('offline')
  }
  const data = await res.json().catch(() => null)
  if (res.ok && data !== null) return data as T
  const code = typeof data?.error === 'string' ? data.error : 'server'
  if (code === 'signedOut') {
    await clearOfflineData()
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
    queryClient.setQueryData(['me'], null)
  }
  throw new ApiError(code)
}

/** The address changes with each new photo, so saved copies never go out of date. */
export function recipeImageUrl(recipe: Pick<Recipe, 'id' | 'image'>, size: 'full' | 'thumbnail'): string | null {
  return recipe.image && `/api/recipes/${recipe.id}/image?size=${size}&v=${recipe.image}`
}

export const useMe = () => useQuery({
  queryKey: ['me'],
  queryFn: () => api<User>('GET', '/me').catch((err) => {
    if (errorCode(err) === 'signedOut') return null
    throw err
  }),
})
/** The signed-in user. Use only on pages shown after sign-in. */
export const useUser = () => useMe().data as User

/** Saves the user's own list of foods without calories, which also updates their recipes. */
export const saveCalorieFree = (foods: string[]) => api<User>('PUT', '/me/calorie-free', { foods })

/** Recipes as saved, in the language they were written in. Use `useShownRecipe` to show them. */
export const useRecipes = () => useQuery({ queryKey: ['recipes'], queryFn: () => api<Recipe[]>('GET', '/recipes') })
/**
 * Shows a recipe in the app's language, if it has a translation into it, with its automatic tags such as
 * "keto". Not for editing, which changes the original.
 */
export function useShownRecipe() {
  const { t, i18n } = useTranslation()
  return (recipe: Recipe) => withAutoTags(translateRecipe(recipe, i18n.language), (tag) => t(`autoTags.${tag}`))
}
export const useFoods = () => useQuery({ queryKey: ['foods'], queryFn: () => api<Food[]>('GET', '/foods') })
export const useHousehold = () => useQuery({
  queryKey: ['household'],
  queryFn: () => api<{ household: Household | null }>('GET', '/household').then((r) => r.household),
})
export const usePlan = (from: string, to: string) => useQuery({
  queryKey: ['plan', from, to], queryFn: () => api<PlanEntry[]>('GET', `/plan?from=${from}&to=${to}`),
})
export const useShopping = () => useQuery({
  queryKey: ['shopping'],
  queryFn: () => api<ShoppingItem[]>('GET', '/shopping'),
  refetchInterval: 15_000, // Picks up changes made by the rest of the household.
})

type Key = 'me' | 'recipes' | 'foods' | 'household' | 'plan' | 'shopping'

/** Runs a change, then refreshes the given data. Returns undefined, and sets `error`, if it fails. */
export function useAction() {
  const client = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function run<T>(work: () => Promise<T>, ...refresh: Key[]): Promise<T | undefined> {
    setBusy(true)
    setError('')
    try {
      const result = await work()
      await Promise.all(refresh.map((key) => client.invalidateQueries({ queryKey: [key] })))
      return result
    } catch (err) {
      setError(errorCode(err))
      return undefined
    } finally {
      setBusy(false)
    }
  }
  return { run, busy, error, setError }
}

/**
 * Shows `text` with an Undo button that runs `undo`, then refreshes the given data. It runs outside any
 * page, as the page may be gone by then, and says so in a notification if it fails.
 */
export function notifyUndo(text: string, undo: () => Promise<unknown>, ...refresh: Key[]) {
  notify(text, 'done', {
    label: i18n.t('common.undo'),
    run: () => void undo()
      .then(() => Promise.all(refresh.map((key) => queryClient.invalidateQueries({ queryKey: [key] }))))
      .catch((err: unknown) => notify(i18n.t(`errors.${errorCode(err)}`), 'notice')),
  })
}
