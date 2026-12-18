// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Household, Recipe } from '@myrecipes/shared'
import { ingredient, recipe } from './fixtures.ts'

const data: { recipes: Recipe[]; household: Household | null } = { recipes: [], household: null }

// The page reads its data through these hooks. Everything else in api.ts stays as it is.
vi.mock('../src/api.ts', async (original) => ({
  ...await original<typeof import('../src/api.ts')>(),
  useUser: () => ({ id: 'me', email: 'me@example.com', name: 'Me', calorieGoal: 2000, language: 'en', calorieFree: [] }),
  useRecipes: () => ({ data: data.recipes, isPending: false, error: null }),
  useHousehold: () => ({ data: data.household, isPending: false, error: null }),
  useShownRecipe: () => (r: Recipe) => r,
}))

const RECIPES = [
  recipe({ title: 'Pancakes', category: 'dessert', meals: ['breakfast'], tags: ['sweet', 'quick'], minutes: 20,
    rating: 4.5, ratingCount: 2, favourite: true, ingredients: [ingredient({ name: 'flour' })] }),
  recipe({ title: 'Chicken curry', category: 'chicken', meals: ['lunch', 'dinner'], tags: ['spicy'], minutes: 45,
    rating: 3, ratingCount: 5, ownerId: 'anna', ownerName: 'Anna', shared: true, ingredients: [ingredient({ name: 'chicken' })] }),
  recipe({ title: 'Garlic dip', category: 'sauce', tags: ['quick'], minutes: 5, bookmarked: true,
    ingredients: [ingredient({ name: 'garlic' })] }),
  recipe({ title: 'Tomato soup', category: 'soup', meals: ['lunch'], minutes: 30, ingredients: [ingredient({ name: 'tomatoes' })] }),
]

/**
 * The page keeps its search while the app is open, in a variable of its module. A fresh copy of the
 * module for each test starts with no search.
 */
async function show(recipes = RECIPES) {
  data.recipes = recipes
  const { RecipesPage } = await import('../src/pages/RecipesPage.tsx')
  return render(<MemoryRouter><RecipesPage /></MemoryRouter>)
}
/** The titles of the recipes shown, in order. */
const titles = () => [...document.querySelectorAll('.card h2')].map((h) => h.textContent!.replace('★', '').trim())
const pill = (name: string) => screen.getByRole('button', { name })
const pressed = (name: string) => pill(name).getAttribute('aria-pressed')

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  data.household = null
})
afterEach(cleanup)

describe('recipes page', () => {
  it('lists every recipe by name, with how many there are', async () => {
    await show()
    expect(titles()).toEqual(['Chicken curry', 'Garlic dip', 'Pancakes', 'Tomato soup'])
    expect(screen.getByRole('status').textContent).toBe('4 recipes')
  })

  it('shows the average rating on the card', async () => {
    await show()
    const card = screen.getByRole('link', { name: /Pancakes/ })
    expect(within(card).getByRole('img', { name: '4.5 out of 5' })).toBeTruthy()
    expect(within(card).getByText('(2)')).toBeTruthy()
    expect(within(screen.getByRole('link', { name: /Tomato soup/ })).queryByRole('img', { name: /out of 5/ })).toBeNull()
  })

  it('shows an empty page before the first recipe', async () => {
    await show([])
    expect(screen.getByRole('heading', { name: 'No recipes yet' })).toBeTruthy()
  })
})

describe('recipe search and filters', () => {
  it('searches the text, says how many recipes it hides, and clears', async () => {
    await show()
    await userEvent.type(screen.getByRole('searchbox'), 'curry')
    expect(titles()).toEqual(['Chicken curry'])
    expect(screen.getByText('3 recipes are hidden by your search or filters.')).toBeTruthy()
    await userEvent.click(pill('Clear filters'))
    expect(titles()).toHaveLength(4)
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('')
  })

  it('finds recipes by the name of their category', async () => {
    await show()
    await userEvent.type(screen.getByRole('searchbox'), 'dips')
    expect(titles()).toEqual(['Garlic dip'])
  })

  it('filters by meal, and Any shows all again', async () => {
    await show()
    expect(pressed('Any')).toBe('true')
    await userEvent.click(pill('Lunch'))
    expect(titles()).toEqual(['Chicken curry', 'Tomato soup'])
    expect(pressed('Lunch')).toBe('true')
    expect(pressed('Any')).toBe('false')
    // More meals show recipes suitable for any of them.
    await userEvent.click(pill('Breakfast'))
    expect(titles()).toEqual(['Chicken curry', 'Pancakes', 'Tomato soup'])
    await userEvent.click(pill('Any'))
    expect(titles()).toHaveLength(4)
  })

  it('has a sauces button for the sauces category', async () => {
    await show()
    await userEvent.click(pill('Sauces and dips'))
    expect(titles()).toEqual(['Garlic dip'])
    expect(pressed('Any')).toBe('false')
    await userEvent.click(pill('Any'))
    expect(pressed('Sauces and dips')).toBe('false')
    expect(titles()).toHaveLength(4)
  })

  it('shows recipes with all the chosen tags', async () => {
    await show()
    const tags = within(screen.getByRole('group', { name: 'Tags' }))
    await userEvent.click(tags.getByRole('button', { name: 'quick' }))
    expect(titles()).toEqual(['Garlic dip', 'Pancakes'])
    await userEvent.click(tags.getByRole('button', { name: 'sweet' }))
    expect(titles()).toEqual(['Pancakes'])
    await userEvent.click(tags.getByRole('button', { name: 'quick' }))
    expect(tags.getByRole('button', { name: 'quick' }).getAttribute('aria-pressed')).toBe('false')
    expect(titles()).toEqual(['Pancakes'])
  })

  it('shows favourites and recipes to try', async () => {
    await show()
    await userEvent.click(pill('★ Favourites'))
    expect(titles()).toEqual(['Pancakes'])
    await userEvent.click(pill('★ Favourites'))
    await userEvent.click(pill('🔖 To try'))
    expect(titles()).toEqual(['Garlic dip'])
  })

  it('hides the favourites and to-try buttons when there are none', async () => {
    await show(RECIPES.map((r) => ({ ...r, favourite: false, bookmarked: false })))
    expect(screen.queryByRole('button', { name: '★ Favourites' })).toBeNull()
    expect(screen.queryByRole('button', { name: '🔖 To try' })).toBeNull()
  })

  it('filters by time and category under Filters, and marks the Filters button while they are used', async () => {
    await show()
    expect(screen.queryByLabelText('Max. minutes')).toBeNull()
    await userEvent.click(pill('Filters'))
    await userEvent.type(screen.getByLabelText('Max. minutes'), '25')
    expect(titles()).toEqual(['Garlic dip', 'Pancakes'])
    expect(pill('Filters •').getAttribute('aria-expanded')).toBe('true')
    await userEvent.clear(screen.getByLabelText('Max. minutes'))
    await userEvent.selectOptions(screen.getByLabelText('Category'), 'chicken')
    expect(titles()).toEqual(['Chicken curry'])
    await userEvent.click(within(screen.getByLabelText('Category').closest('.panel')!).getByRole('button', { name: 'Clear filters' }))
    expect(titles()).toHaveLength(4)
    expect(pill('Filters')).toBeTruthy()
  })

  it('offers whose recipes only in a household', async () => {
    await show()
    await userEvent.click(pill('Filters'))
    expect(screen.queryByLabelText('Whose recipes')).toBeNull()
    cleanup()
    data.household = { id: 'h', name: 'Home', members: [] } as unknown as Household
    await show()
    // The Filters panel stays open, as the page remembers it.
    await userEvent.selectOptions(screen.getByLabelText('Whose recipes'), 'mine')
    expect(titles()).toEqual(['Garlic dip', 'Pancakes', 'Tomato soup'])
    await userEvent.selectOptions(screen.getByLabelText('Whose recipes'), 'household')
    expect(titles()).toEqual(['Chicken curry'])
  })

  it('sorts by rating from the sort menu', async () => {
    await show()
    await userEvent.click(pill('Sort by: Name'))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Best rated' }))
    // Rated recipes first, then the rest by name.
    expect(titles()).toEqual(['Pancakes', 'Chicken curry', 'Garlic dip', 'Tomato soup'])
    expect(screen.queryByRole('menu')).toBeNull()
    expect(pill('Sort by: Best rated')).toBeTruthy()
  })

  it('keeps the search after leaving the page and coming back', async () => {
    const page = await show()
    await userEvent.click(pill('Lunch'))
    page.unmount()
    await show()
    expect(pressed('Lunch')).toBe('true')
    expect(titles()).toEqual(['Chicken curry', 'Tomato soup'])
  })
})
