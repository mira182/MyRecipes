/** A cooking time mentioned in a step, such as "simmer for 10 minutes", which can be started as a timer. */
export interface StepTimer {
  /** The words as written, such as "10–12 minutes". */
  text: string
  /** The time to count down. For a range such as "25–30 min", the shorter one, so it can be checked in time. */
  seconds: number
}

const NUMBER = String.raw`\d+(?:[.,]\d+)?`
const UNITS: [RegExp, number][] = [
  [/^(?:hours?|hrs?|h|hodin[auy]?|hod)$/i, 3600],
  [/^(?:minutes?|mins?|minut[auy]?)$/i, 60],
  [/^(?:seconds?|secs?|sekund[auy]?|s)$/i, 1],
]
// A number, maybe a range ("5-10", "5 to 10", "5 až 10"), then a unit. Not part of a longer word or number.
const PATTERN = new RegExp(
  String.raw`(?<![\p{L}\d.,])(${NUMBER})(?:\s*(?:-|–|—|to|až|do)\s*(${NUMBER}))?\s*` +
  String.raw`(hours?|hrs?|hodin[auy]?|hod|h|minutes?|mins?|minut[auy]?|min|seconds?|secs?|sekund[auy]?|sec|s)\.?(?![\p{L}])`,
  'giu')
// "half an hour" and "půl hodiny" have no number.
const HALF_HOUR = /(?<![\p{L}])(half an hour|půl hodiny)(?![\p{L}])/giu

/** The cooking times a step mentions, in the order they're written. Up to a day each. */
export function stepTimers(text: string): StepTimer[] {
  const found: (StepTimer & { at: number })[] = []
  for (const m of text.matchAll(PATTERN)) {
    const factor = UNITS.find(([unit]) => unit.test(m[3]!))?.[1]
    if (!factor) continue
    const value = Number(m[1]!.replace(',', '.'))
    const seconds = Math.round(value * factor)
    if (seconds > 0 && seconds <= 24 * 3600) found.push({ text: m[0].trim().replace(/\.$/, ''), seconds, at: m.index })
  }
  for (const m of text.matchAll(HALF_HOUR)) found.push({ text: m[0], seconds: 1800, at: m.index })
  return found.sort((a, b) => a.at - b.at).map(({ text, seconds }) => ({ text, seconds }))
}
