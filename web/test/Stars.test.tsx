// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '../src/settings.ts' // Sets up the English texts.
import { RateStars, Stars, toHalf } from '../src/Stars.tsx'

afterEach(cleanup)

/** How much of each of the five stars is filled, from 0 to 1. */
const fills = (root: HTMLElement) => [...root.querySelectorAll('.rating-star')].map((star) => {
  const fill = star.querySelector<HTMLElement>('.rating-fill')
  return fill ? parseFloat(fill.style.width) / 100 : 0
})

describe('toHalf', () => {
  it('rounds to the nearest half point', () => {
    expect([4.2, 4.25, 4.74, 4.75, 1, 0].map(toHalf)).toEqual([4, 4.5, 4.5, 5, 1, 0])
  })
})

describe('Stars', () => {
  it('reads the rating to the nearest half point', () => {
    render(<Stars value={4.3} />)
    expect(screen.getByRole('img', { name: '4.5 out of 5' })).toBeTruthy()
  })
  it('fills whole stars, then half of the next one', () => {
    render(<Stars value={3.5} />)
    expect(fills(screen.getByRole('img'))).toEqual([1, 1, 1, 0.5, 0])
  })
  it('shows a whole number without a decimal point', () => {
    render(<Stars value={4} />)
    expect(screen.getByRole('img', { name: '4 out of 5' })).toBeTruthy()
  })
})

describe('RateStars', () => {
  const group = () => screen.getByRole('group', { name: 'Your rating' })

  it('offers a half and a whole point for each star', () => {
    render(<RateStars value={null} onRate={() => {}} />)
    const labels = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))
    expect(labels).toEqual([0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5].map((n) => `Rate ${n} out of 5`))
  })
  it('rates by tapping a half star', async () => {
    const onRate = vi.fn()
    render(<RateStars value={null} onRate={onRate} />)
    await userEvent.click(screen.getByRole('button', { name: 'Rate 3.5 out of 5' }))
    expect(onRate).toHaveBeenCalledWith(3.5)
  })
  it('marks the current rating as pressed and fills up to it', () => {
    render(<RateStars value={2.5} onRate={() => {}} />)
    const pressed = screen.getAllByRole('button', { pressed: true })
    expect(pressed.map((b) => b.getAttribute('aria-label'))).toEqual(['Rate 2.5 out of 5'])
    expect(fills(group())).toEqual([1, 1, 0.5, 0, 0])
  })
  it('previews a rating while pointing at it, and goes back when the pointer leaves', () => {
    render(<RateStars value={1} onRate={() => {}} />)
    fireEvent.pointerEnter(screen.getByRole('button', { name: 'Rate 4 out of 5' }))
    expect(fills(group())).toEqual([1, 1, 1, 1, 0])
    fireEvent.pointerLeave(group())
    expect(fills(group())).toEqual([1, 0, 0, 0, 0])
  })
  it('removes the rating only when there is one', async () => {
    const onRate = vi.fn()
    const { rerender } = render(<RateStars value={null} onRate={onRate} />)
    expect(screen.queryByRole('button', { name: 'Remove your rating' })).toBeNull()
    rerender(<RateStars value={4} onRate={onRate} />)
    await userEvent.click(screen.getByRole('button', { name: 'Remove your rating' }))
    expect(onRate).toHaveBeenCalledWith(null)
  })
  it('does nothing while disabled', async () => {
    const onRate = vi.fn()
    render(<RateStars value={3} onRate={onRate} disabled />)
    for (const button of screen.getAllByRole('button')) expect((button as HTMLButtonElement).disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Rate 5 out of 5' }))
    expect(onRate).not.toHaveBeenCalled()
  })
})
