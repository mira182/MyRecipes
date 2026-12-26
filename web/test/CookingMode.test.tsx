// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../src/settings.ts' // Sets up the English texts.
import { MemoryRouter } from 'react-router'
import { CookingMode } from '../src/CookingMode.tsx'
import { TimerBar } from '../src/timers.tsx'
import { ingredient, recipe } from './fixtures.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const soup = recipe({
  title: 'Tomato soup', servings: 2,
  ingredients: [
    ingredient({ name: 'onion', amount: 1, unit: 'pc' }),
    ingredient({ name: 'tomatoes', amount: 400, unit: 'g' }),
    ingredient({ name: 'cream', amount: 100, unit: 'ml', note: 'or 30 g butter' }),
  ],
  steps: ['Fry the onion.', 'Add the tomatoes and simmer for 10 minutes.', 'Stir in the cream.'],
})

function open(over: Partial<Parameters<typeof CookingMode>[0]> = {}) {
  const props = { recipe: soup, servings: 2, onClose: vi.fn(), onCooked: vi.fn(), ...over }
  render(<CookingMode {...props} />)
  return props
}
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const step = () => screen.getByText(/^Step \d of \d$/).textContent

describe('cooking mode', () => {
  it('opens as a dialog on the first step', () => {
    open()
    expect(screen.getByRole('dialog', { name: 'Tomato soup' })).toBeTruthy()
    expect(step()).toBe('Step 1 of 3')
    expect(screen.getByText('Fry the onion.')).toBeTruthy()
    expect((button(/Previous/) as HTMLButtonElement).disabled).toBe(true)
  })

  it('moves between the steps with the buttons and the arrow keys', async () => {
    open()
    await userEvent.click(button(/Next/))
    expect(step()).toBe('Step 2 of 3')
    await userEvent.click(button(/Previous/))
    expect(step()).toBe('Step 1 of 3')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' })
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' })
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' }) // Stays on the last step.
    expect(step()).toBe('Step 3 of 3')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowLeft' })
    expect(step()).toBe('Step 2 of 3')
  })

  it('ends with a button that marks the recipe as cooked', async () => {
    const props = open()
    await userEvent.click(button(/Next/))
    await userEvent.click(button(/Next/))
    expect(screen.queryByRole('button', { name: /Next/ })).toBeNull()
    await userEvent.click(button('Done, I cooked it'))
    expect(props.onCooked).toHaveBeenCalledOnce()
  })

  it('closes with the × button and with Escape', async () => {
    const props = open()
    await userEvent.click(button('Close'))
    expect(props.onClose).toHaveBeenCalledTimes(1)
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
    expect(props.onClose).toHaveBeenCalledTimes(2)
  })

  it('lists the ingredients each step mentions, for the chosen portions', async () => {
    open({ servings: 4 })
    const listed = () => within(screen.getByRole('heading', { name: 'In this step' }).closest('section')!).getAllByRole('listitem')
      .map((li) => li.textContent)
    expect(listed()).toEqual(['2 pcsonion'])
    await userEvent.click(button(/Next/))
    expect(listed()).toEqual(['800 gtomatoes'])
    await userEvent.click(button(/Next/))
    // Metric amounts in the note are scaled too, and shown in bold.
    expect(listed()).toEqual(['200 mlcream (or 60 g butter)'])
    expect(screen.getByText('60 g').tagName).toBe('STRONG')
  })

  it('puts the ingredients under the heading of their part', () => {
    open({ recipe: recipe({
      servings: 2, steps: ['Add the cocoa.'],
      ingredients: [
        ingredient({ name: 'cocoa', amount: 20, unit: 'g', section: 'Dough' }),
        ingredient({ name: 'cocoa', amount: 5, unit: 'g', section: 'Glaze' }),
      ],
    }) })
    const under = (part: string) => screen.getByRole('heading', { name: part }).parentElement!.textContent
    expect(under('Dough')).toBe('Dough20 gcocoa')
    expect(under('Glaze')).toBe('Glaze5 gcocoa')
  })

  it('runs a timer mentioned in a step, also while on other steps, and says when it ends', async () => {
    vi.useFakeTimers()
    open()
    fireEvent.click(button(/Next/))
    expect(screen.queryByRole('list', { name: 'Timers' })).toBeNull()
    fireEvent.click(button('⏱ Timer: 10 minutes'))
    const timers = () => screen.getByRole('list', { name: 'Timers' })
    expect(within(timers()).getByText('10:00')).toBeTruthy()

    fireEvent.click(button(/Next/))
    await act(() => vi.advanceTimersByTimeAsync(4 * 60_000))
    expect(within(timers()).getByText('6:00')).toBeTruthy()
    expect(within(timers()).getByText('· Step 2 of 3')).toBeTruthy()

    await act(() => vi.advanceTimersByTimeAsync(6 * 60_000))
    expect(within(timers()).getByRole('alert').textContent).toContain("Time's up: 10 minutes")

    fireEvent.click(button('Stop the timer: 10 minutes'))
    expect(screen.queryByRole('list', { name: 'Timers' })).toBeNull()
  })

  it('keeps ringing an ended timer until it is turned off', async () => {
    vi.useFakeTimers()
    const vibrate = vi.fn()
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { vibrate }))
    open()
    fireEvent.click(button(/Next/))
    fireEvent.click(button('⏱ Timer: 10 minutes'))
    await act(() => vi.advanceTimersByTimeAsync(10 * 60_000 + 500))
    expect(vibrate).toHaveBeenCalledTimes(1)
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(vibrate).toHaveBeenCalledTimes(5)

    fireEvent.click(button('Stop the timer: 10 minutes'))
    expect(screen.queryByRole('list', { name: 'Timers' })).toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(vibrate).toHaveBeenCalledTimes(5)
  })

  it('keeps timers running after cooking mode is closed, shown on every page', async () => {
    vi.useFakeTimers()
    const page = render(<MemoryRouter><TimerBar /></MemoryRouter>)
    expect(page.container.textContent).toBe('')
    open()
    fireEvent.click(button(/Next/))
    fireEvent.click(button('⏱ Timer: 10 minutes'))
    // While cooking, the strip behind the dialog and the dialog both list it.
    cleanup()
    render(<MemoryRouter><TimerBar /></MemoryRouter>)
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    const timers = screen.getByRole('list', { name: 'Timers' })
    expect(within(timers).getByText('9:00')).toBeTruthy()
    expect(within(timers).getByRole('link', { name: 'Tomato soup' }).getAttribute('href')).toBe(`/recipes/${soup.id}`)
    expect(JSON.parse(localStorage.getItem('myrecipes.timers')!)).toHaveLength(1)

    fireEvent.click(button('Stop the timer: 10 minutes'))
    expect(screen.queryByRole('list', { name: 'Timers' })).toBeNull()
    expect(localStorage.getItem('myrecipes.timers')).toBe('[]')
  })

  it('says the screen stays on when the browser keeps it awake', async () => {
    const release = vi.fn(async () => {})
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {
      wakeLock: { request: vi.fn(async () => ({ release, addEventListener: () => {} })) },
    }))
    open()
    expect(await screen.findByText('The screen stays on while you cook.')).toBeTruthy()
    cleanup()
    expect(release).toHaveBeenCalled()
  })

  it('works without the screen lock', () => {
    open()
    expect(screen.queryByText('The screen stays on while you cook.')).toBeNull()
  })
})
