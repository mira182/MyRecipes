import { normalize } from './text.ts'

/**
 * Approximate grams per millilitre, spooned rather than packed unless noted.
 * Names must match exactly once descriptive words are removed. A partial match
 * would be dangerous: "butter beans" isn't butter.
 */
const DENSITIES: [number, string[]][] = [
  [1, ['water', 'voda', 'vody']],
  [1.03, ['milk', 'whole milk', 'skim milk', 'buttermilk', 'mleko', 'mleka', 'podmasli']],
  [1.0, ['cream', 'heavy cream', 'whipping cream', 'heavy whipping cream', 'smetana', 'smetana ke slehani']],
  [1.03, ['yogurt', 'greek yogurt', 'sour cream', 'jogurt', 'recky jogurt', 'zakysana smetana']],
  [0.92, ['oil', 'olive oil', 'extra virgin olive oil', 'vegetable oil', 'canola oil', 'sunflower oil', 'coconut oil',
    'olej', 'oleje', 'olivovy olej', 'olivoveho oleje', 'slunecnicovy olej', 'repkovy olej']],
  [0.96, ['butter', 'maslo', 'masla']],
  [0.53, ['flour', 'all-purpose flour', 'all purpose flour', 'plain flour', 'bread flour', 'cake flour', 'mouka',
    'mouky', 'hladka mouka', 'hladke mouky', 'polohruba mouka', 'polohrube mouky']],
  [0.51, ['whole wheat flour', 'celozrnna mouka']],
  [0.85, ['sugar', 'white sugar', 'granulated sugar', 'caster sugar', 'cukr', 'cukru', 'krupicovy cukr', 'krystalovy cukr']],
  [0.9, ['brown sugar', 'light brown sugar', 'dark brown sugar', 'hnedy cukr', 'trtinovy cukr']],
  [0.5, ['powdered sugar', 'confectioners sugar', "confectioners' sugar", 'icing sugar', 'mouckovy cukr']],
  [1.42, ['honey', 'med', 'medu']],
  [1.32, ['maple syrup', 'javorovy sirup']],
  [0.42, ['cocoa', 'cocoa powder', 'kakao']],
  [0.54, ['cornstarch', 'corn starch', 'kukuricny skrob']],
  [0.38, ['oats', 'rolled oats', 'old-fashioned oats', 'ovesne vlocky', 'ovesnych vlocek']],
  [0.83, ['rice', 'white rice', 'long-grain rice', 'ryze']],
  [1.2, ['salt', 'table salt', 'fine salt', 'sul', 'soli']],
  [0.9, ['baking powder', 'prasek do peciva']],
  [1.08, ['peanut butter', 'arasidove maslo']],
  [1.16, ['soy sauce', 'sojova omacka']],
  [1.01, ['vinegar', 'ocet']],
]
const BY_NAME = new Map(DENSITIES.flatMap(([d, names]) => names.map((n) => [n, d] as const)))

const DESCRIPTORS =
  /\b(melted|softened|unsalted|salted|cold|warm|hot|boiling|cool|lukewarm|fresh|sifted|packed|firmly|lightly|cooled|chilled|room temperature|unsweetened|uncooked|organic|of)\b/g

function coreName(name: string): string {
  return normalize(name.replace(/\(.*?\)/g, ' ').split(',')[0] ?? '')
    .replace(DESCRIPTORS, ' ').replace(/\s+/g, ' ').trim()
}

export function densityFor(name: string): number | null {
  return BY_NAME.get(coreName(name)) ?? null
}

const NO_CALORIES = new Set(['water', 'ice', 'salt', 'sea salt', 'kosher salt', 'table salt', 'salt and pepper',
  'voda', 'vody', 'led', 'sul', 'soli', 'sul a pepr'])
export function isCalorieFree(name: string): boolean {
  return NO_CALORIES.has(coreName(name))
}
export function isWater(name: string): boolean {
  return ['water', 'ice', 'voda', 'vody', 'led'].includes(coreName(name))
}
