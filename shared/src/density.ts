import { normalize, words } from './text.ts'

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
  [0.92, ['lard', 'shortening', 'sadlo', 'sadla', 'vepove sadlo', 'vepoveho sadla', 'husi sadlo']],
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
  [1.2, ['salt', 'table salt', 'sea salt', 'sul', 'soli', 'morska sul', 'morske soli']],
  [0.6, ['kosher salt']],
  [0.9, ['baking powder', 'prasek do peciva']],
  [1.08, ['peanut butter', 'arasidove maslo']],
  [1.16, ['soy sauce', 'sojova omacka']],
  [1.01, ['vinegar', 'ocet']],
  // Dried spices and small baking ingredients, usually measured in spoons. Typical
  // weights per level spoon, so treat them as approximate.
  [0.62, ['garlic powder', 'granulated garlic', 'cesnek', 'cesneku', 'cesnekovy prasek', 'cesnekoveho prasku', 'granulovany cesnek']],
  [0.48, ['onion powder', 'cibulovy prasek', 'cibuloveho prasku', 'cibule', 'cibule susena']],
  [0.46, ['paprika', 'smoked paprika', 'sweet paprika', 'papriky', 'paprika sladka', 'sladka paprika', 'uzena paprika', 'sladke papriky']],
  [0.53, ['cinnamon', 'skorice', 'skorici']],
  [0.42, ['cumin', 'kmin', 'kminu', 'rimsky kmin', 'rimskeho kminu']],
  [0.46, ['black pepper', 'pepper', 'cerny pepr', 'pepr', 'pepre', 'cerneho pepre']],
  [0.54, ['chili powder', 'chilli powder', 'chili', 'chilli', 'cayenne', 'cayenne pepper', 'kajensky pepr']],
  [0.36, ['ginger', 'zazvor', 'zazvoru']],
  [0.6, ['turmeric', 'kurkuma', 'kurkumy']],
  [0.44, ['nutmeg', 'muskatovy orisek', 'muskatoveho orisku']],
  [0.42, ['curry powder', 'curry', 'kari']],
  [0.2, ['oregano', 'basil', 'bazalka', 'bazalky', 'parsley flakes']],
  [0.28, ['thyme', 'tymian', 'tymianu', 'rosemary', 'rozmaryn', 'rozmarynu']],
  [0.92, ['baking soda', 'bicarbonate of soda', 'jedla soda', 'jedle sody']],
  [0.6, ['instant yeast', 'dry yeast', 'active dry yeast', 'yeast', 'susene drozdi', 'drozdi']],
]
const BY_NAME = new Map(DENSITIES.flatMap(([d, names]) => names.map((n) => [n, d] as const)))

const DESCRIPTORS =
  /\b(melted|softened|unsalted|salted|cold|warm|hot|boiling|cool|lukewarm|fresh|sifted|packed|firmly|lightly|cooled|chilled|room temperature|unsweetened|uncooked|organic|of|ground|fine|coarse|flaky|dried|freshly|crushed|whole|cerstve|cerstvy|cerstva|cerstveho|mlety|mleta|mlete|mleteho|suseny|susena|susene|suseneho)\b/g

function coreName(name: string): string {
  return normalize(name.replace(/\(.*?\)/g, ' ').split(',')[0] ?? '')
    .replace(DESCRIPTORS, ' ').replace(/\s+/g, ' ').trim()
}

export function densityFor(name: string): number | null {
  return BY_NAME.get(coreName(name)) ?? null
}

const NO_CALORIES = new Set(['water', 'ice', 'salt', 'sea salt', 'kosher salt', 'table salt', 'salt and pepper',
  'voda', 'vody', 'led', 'sul', 'soli', 'sul a pepr', 'morska sul', 'morske soli'])

/**
 * Spices and dried herbs, whose calories aren't counted. Fresh vegetables such as
 * onion or bell pepper aren't listed, and counted pieces are never skipped (see
 * isCalorieFree), so "2 papriky" in pieces still counts as bell peppers.
 */
const SPICES = new Set([
  'garlic powder', 'granulated garlic', 'onion powder', 'paprika', 'smoked paprika', 'sweet paprika', 'hot paprika',
  'cinnamon', 'cumin', 'black pepper', 'white pepper', 'pepper', 'peppercorns', 'chili powder', 'chilli powder',
  'chili flakes', 'chilli flakes', 'red pepper flakes', 'crushed red pepper', 'cayenne', 'cayenne pepper', 'ginger',
  'turmeric', 'nutmeg', 'curry powder', 'curry', 'garam masala', 'oregano', 'basil', 'thyme', 'rosemary', 'marjoram',
  'dill', 'parsley', 'parsley flakes', 'bay leaf', 'bay leaves', 'cloves', 'allspice', 'coriander', 'caraway',
  'caraway seeds', 'fennel seeds', 'cardamom', 'star anise', 'vanilla', 'vanilla extract', 'italian seasoning',
  'herbes de provence', 'spices', 'seasoning',
  'cesnekovy prasek', 'cesnekoveho prasku', 'granulovany cesnek', 'cibulovy prasek', 'cibuloveho prasku',
  'paprika sladka', 'sladka paprika', 'paprika paliva',
  'paliva paprika', 'uzena paprika', 'sladke papriky', 'uzene papriky', 'skorice', 'skorici', 'kmin', 'kminu',
  'rimsky kmin', 'rimskeho kminu', 'pepr', 'pepre', 'cerny pepr', 'cerneho pepre', 'bily pepr', 'chilli', 'chili',
  'chilli vlocky', 'kajensky pepr', 'zazvor', 'zazvoru', 'kurkuma', 'kurkumy', 'muskatovy orisek', 'muskatoveho orisku',
  'kari', 'garam masala', 'oregano', 'bazalka', 'bazalky', 'tymian', 'tymianu', 'rozmaryn', 'rozmarynu', 'majoranka',
  'majoranky', 'kopr', 'kopru', 'petrzelka', 'petrzelky', 'bobkovy list', 'bobkove listy', 'bobkoveho listu',
  'hrebicek', 'hrebicku', 'nove koreni', 'noveho koreni', 'koriandr', 'koriandru', 'fenykl', 'fenyklu', 'kardamom',
  'kardamomu', 'badyan', 'vanilka', 'vanilky', 'vanilkovy extrakt', 'koreni',
  'baking soda', 'bicarbonate of soda', 'jedla soda',
])

/** Whole spices that recipes count in pieces, such as "2 bay leaves". */
const WHOLE_SPICES = new Set([
  'bay leaf', 'bay leaves', 'cloves', 'star anise', 'allspice', 'cardamom', 'cardamom pods',
  'bobkovy list', 'bobkove listy', 'bobkoveho listu', 'hrebicek', 'hrebicky', 'hrebicku', 'badyan', 'badyanu',
  'nove koreni', 'noveho koreni', 'kardamom', 'kardamomu',
])

/**
 * A rough stem, so Czech case endings, plurals and the dropped "e" compare equal:
 * "cibulového prášku" and "cibulový prášek" both become "cibulov prask".
 */
function stem(word: string): string {
  const ending = /(eho|emu|ych|ymi|ami|ech|ach|ou|em|ym|es|a|e|i|o|u|y|s)$/.exec(word)
  const base = ending && word.length - ending[0].length >= 3 ? word.slice(0, -ending[0].length) : word
  return base.replace(/e([kc])$/, '$1')
}
const stems = (name: string) => coreName(name).split(' ').filter(Boolean).map(stem).join(' ')

/** True when `name` is one of `foods` (the user's own list of foods without calories), in any case or number. */
export function inCalorieFreeList(name: string, foods: readonly string[]): boolean {
  if (!foods.length) return false
  const target = stems(name)
  return Boolean(target) && foods.some((food) => stems(food) === target)
}

/**
 * Water, salt and spices, and anything on the user's own list (`extra`, from Settings).
 * Other things counted in pieces are never skipped, so "2 papriky" (bell peppers)
 * and "1 cibule" keep their calories.
 */
export function isCalorieFree(name: string, unit?: string | null, spoon = false, extra: readonly string[] = []): boolean {
  if (inCalorieFreeList(name, extra)) return true
  const core = coreName(name)
  // Any case or number counts, such as "kajenského pepře" for "kajenský pepř".
  const stemmed = stems(core)
  const known = (list: Set<string>, stemList: Set<string>) =>
    list.has(core) || (stemList.has(stemmed) && !stemmed.split(' ').some((w) => AMBIGUOUS.has(w)))
  if (unit === 'pc') return known(WHOLE_SPICES, WHOLE_SPICE_STEMS)
  if (known(NO_CALORIES, NO_CALORIE_STEMS) || known(SPICES, SPICE_STEMS) || known(WHOLE_SPICES, WHOLE_SPICE_STEMS)) return true
  // "papriky" or "česnek" can be a vegetable or a spice. It's a spice when it's
  // ground or dried, or measured with a spoon.
  const dry = spoon || /\b(ground|dried|powdered|mlet[yaeo]\w*|susen[yaeo]\w*)\b/.test(normalize(name))
  return dry && VEGETABLE_SPICES.has(core)
}
const VEGETABLE_SPICES = new Set([
  'papriky', 'paprik', 'cesnek', 'cesneku', 'cibule', 'cibuli', 'zazvor', 'zazvoru', 'garlic', 'onion', 'red pepper',
])
const stemSet = (names: Set<string>) => new Set([...names].map(stems))
const NO_CALORIE_STEMS = stemSet(NO_CALORIES)
const SPICE_STEMS = stemSet(SPICES)
const WHOLE_SPICE_STEMS = stemSet(WHOLE_SPICES)
/** Words that can be a vegetable, such as "papriky", so only the exact names above make them a spice. */
const AMBIGUOUS = new Set([...VEGETABLE_SPICES].flatMap((n) => stems(n).split(' ')))
/** Liquids are measured by volume in metric recipes too, so they stay in ml. */
const LIQUID_WORDS = new Set([
  'water', 'milk', 'buttermilk', 'cream', 'oil', 'vinegar', 'sauce', 'syrup', 'juice', 'stock', 'broth', 'wine', 'extract',
  'voda', 'vody', 'mleko', 'mleka', 'smetana', 'smetany', 'olej', 'oleje', 'ocet', 'octa', 'omacka', 'omacky', 'sirup',
  'sirupu', 'stava', 'stavy', 'vyvar', 'vyvaru', 'vino', 'vina', 'extrakt', 'podmasli',
])
export function isLiquid(name: string): boolean {
  return words(name).some((word) => LIQUID_WORDS.has(word))
}

export function isWater(name: string): boolean {
  return ['water', 'ice', 'voda', 'vody', 'led'].includes(coreName(name))
}
