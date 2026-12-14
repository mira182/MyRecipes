import { isCalorieFree } from './density.ts'
import { normalize, sameWord, words } from './text.ts'

/**
 * Food categories, in the order the Foods page shows them. Adding one also needs
 * its name in the locale files (foodCategories.<key>) and a database migration
 * that updates the check on foods.category.
 */
export const FOOD_CATEGORIES = [
  'vegetables', 'fruit', 'meat', 'fish', 'dairy', 'eggs', 'grains', 'legumes', 'nuts', 'fats', 'sweets', 'spices',
  'sauces', 'drinks', 'other',
] as const
export type FoodCategory = (typeof FOOD_CATEGORIES)[number]

export const FOOD_CATEGORY_ICONS: Record<FoodCategory, string> = {
  vegetables: '🥕', fruit: '🍎', meat: '🥩', fish: '🐟', dairy: '🧀', eggs: '🥚', grains: '🌾', legumes: '🫘',
  nuts: '🥜', fats: '🫒', sweets: '🍯', spices: '🌿', sauces: '🥫', drinks: '🥤', other: '📦',
}

/**
 * Words that point to a category, in English and Czech without accents. They're
 * checked in this order, so specific ones win: "peanut butter" is nuts, not dairy,
 * and "chicken stock" is a sauce or stock, not meat.
 */
const KEYWORDS: [FoodCategory, string[]][] = [
  ['sauces', ['sauce', 'ketchup', 'mustard', 'mayonnaise', 'mayo', 'vinegar', 'stock', 'broth', 'bouillon', 'pesto',
    'salsa', 'omacka', 'kecup', 'horcice', 'majoneza', 'ocet', 'vyvar', 'bujon', 'dresink']],
  ['fats', ['oil', 'lard', 'margarine', 'ghee', 'shortening', 'olej', 'sadlo', 'margarin', 'tuk']],
  ['nuts', ['nut', 'nuts', 'almond', 'almonds', 'walnut', 'walnuts', 'peanut', 'peanuts', 'cashew', 'hazelnut', 'pistachio',
    'pecan', 'seed', 'seeds', 'chia', 'sesame', 'flaxseed', 'orechy', 'orisky', 'mandle', 'arasidy', 'kesu', 'pistacie',
    'seminka', 'sezam', 'len', 'slunecnice']],
  ['sweets', ['sugar', 'honey', 'chocolate', 'syrup', 'jam', 'candy', 'cocoa', 'nutella', 'cukr', 'med', 'cokolada',
    'sirup', 'dzem', 'marmelada', 'bonbony', 'kakao', 'susenky', 'cookies', 'biscuits']],
  ['legumes', ['beans', 'bean', 'lentils', 'lentil', 'chickpeas', 'chickpea', 'tofu', 'tempeh', 'soy', 'edamame', 'fazole',
    'cocka', 'cizrna', 'hrach', 'soja', 'sojove']],
  ['fish', ['fish', 'salmon', 'tuna', 'cod', 'shrimp', 'shrimps', 'prawn', 'prawns', 'trout', 'sardine', 'sardines',
    'mackerel', 'herring', 'tilapia', 'seafood', 'mussels', 'squid', 'ryba', 'ryby', 'losos', 'tunak', 'treska', 'krevety',
    'pstruh', 'sardinky', 'makrela', 'sled', 'kapr', 'kalamary']],
  ['meat', ['chicken', 'beef', 'pork', 'turkey', 'ham', 'bacon', 'sausage', 'sausages', 'lamb', 'veal', 'duck', 'salami',
    'mince', 'meat', 'steak', 'kure', 'kureci', 'hovezi', 'veprove', 'veprova', 'kruti', 'kruta', 'sunka', 'slanina',
    'klobasa', 'parky', 'jehneci', 'telecí', 'teleci', 'kachna', 'kachni', 'salam', 'maso', 'masa', 'mlete']],
  ['eggs', ['egg', 'eggs', 'vejce', 'vajicko', 'vajicka', 'zloutek', 'bilek', 'yolk', 'yolks']],
  ['dairy', ['milk', 'cheese', 'yogurt', 'yoghurt', 'cream', 'butter', 'quark', 'mozzarella', 'parmesan', 'cottage',
    'kefir', 'ricotta', 'mascarpone', 'feta', 'gouda', 'cheddar', 'buttermilk', 'mleko', 'syr', 'syry', 'jogurt', 'smetana',
    'maslo', 'tvaroh', 'eidam', 'podmasli', 'zakys', 'cottage']],
  ['grains', ['flour', 'rice', 'pasta', 'spaghetti', 'noodles', 'bread', 'oats', 'oatmeal', 'bulgur', 'couscous', 'quinoa',
    'tortilla', 'tortillas', 'cereal', 'cereals', 'barley', 'buckwheat', 'semolina', 'breadcrumbs', 'mouka', 'ryze',
    'testoviny', 'spagety', 'nudle', 'chleb', 'chleba', 'rohlik', 'rohliky', 'vlocky', 'kuskus', 'kroupy', 'pohanka',
    'krupice', 'strouhanka', 'tortily', 'pecivo']],
  ['vegetables', ['vegetable', 'vegetables', 'carrot', 'carrots', 'potato', 'potatoes', 'tomato', 'tomatoes', 'onion',
    'onions', 'garlic', 'cucumber', 'lettuce', 'spinach', 'broccoli', 'cabbage', 'cauliflower', 'zucchini', 'mushroom',
    'mushrooms', 'celery', 'leek', 'peas', 'corn', 'eggplant', 'aubergine', 'beetroot', 'radish', 'kale', 'asparagus',
    'bell', 'zelenina', 'mrkev', 'brambory', 'brambor', 'rajce', 'rajcata', 'cibule', 'cesnek', 'paprika', 'papriky',
    'okurka', 'salat', 'spenat', 'brokolice', 'zeli', 'kvetak', 'cuketa', 'houby', 'zampiony', 'celer', 'porek', 'hrasek',
    'kukurice', 'lilek', 'repa', 'redkvicky', 'kapusta', 'chrest', 'dyne']],
  ['fruit', ['fruit', 'apple', 'apples', 'banana', 'bananas', 'lemon', 'lime', 'orange', 'oranges', 'strawberries',
    'strawberry', 'berries', 'grapes', 'pear', 'peach', 'plum', 'plums', 'cherries', 'cherry', 'mango', 'pineapple',
    'raspberries', 'blueberries', 'avocado', 'kiwi', 'melon', 'watermelon', 'raisins', 'ovoce', 'jablko', 'jablka', 'banan',
    'banany', 'citron', 'limetka', 'pomeranc', 'jahody', 'hrozny', 'hruska', 'broskev', 'svestky', 'tresne', 'ananas',
    'maliny', 'boruvky', 'avokado', 'meloun', 'rozinky']],
  // After vegetables, so "bell pepper" and "paprika" stay vegetables.
  ['spices', ['salt', 'pepper', 'parsley', 'dill', 'chives', 'basil', 'oregano', 'thyme', 'rosemary', 'marjoram', 'cumin',
    'caraway', 'cinnamon', 'nutmeg', 'bay', 'coriander', 'cilantro', 'mint', 'sage', 'turmeric', 'curry', 'vanilla',
    'sul', 'pepr', 'petrzel', 'petrzelka', 'kopr', 'pazitka', 'bazalka', 'tymian', 'rozmaryn', 'majoranka', 'kmin',
    'skorice', 'muskatovy', 'bobkovy', 'koriandr', 'mata', 'salvej', 'kurkuma', 'vanilka', 'koreni']],
  ['drinks', ['water', 'juice', 'coffee', 'tea', 'wine', 'beer', 'soda', 'cola', 'lemonade', 'voda', 'dzus', 'kava',
    'caj', 'vino', 'pivo', 'limonada', 'mineralka']],
]

/** A best guess from the name, for foods entered by hand. "other" when nothing fits. */
export function guessFoodCategory(name: string): FoodCategory {
  if (isCalorieFree(name) && !/\b(water|voda|vody|ice|led)\b/.test(normalize(name))) return 'spices'
  const have = words(name)
  for (const [category, keywords] of KEYWORDS) {
    if (keywords.some((k) => have.some((w) => sameWord(w, normalize(k))))) return category
  }
  return 'other'
}

/** USDA food categories, such as "Poultry Products". Falls back to the name. */
export function categoryFromUsda(usdaCategory: string | undefined, name: string): FoodCategory {
  const c = (usdaCategory ?? '').toLowerCase()
  const rules: [RegExp, FoodCategory][] = [
    [/spices|herbs/, 'spices'], [/fats and oils/, 'fats'], [/nut and seed/, 'nuts'], [/sweets/, 'sweets'],
    [/legume/, 'legumes'], [/finfish|shellfish/, 'fish'], [/poultry|beef|pork|lamb|veal|game|sausages|meat/, 'meat'],
    [/dairy and egg/, guessFoodCategory(name) === 'eggs' ? 'eggs' : 'dairy'],
    [/cereal|grain|pasta|baked/, 'grains'], [/vegetable/, 'vegetables'], [/fruit/, 'fruit'],
    [/soups|sauces|gravies/, 'sauces'], [/beverages/, 'drinks'],
  ]
  return rules.find(([pattern]) => pattern.test(c))?.[1] ?? guessFoodCategory(name)
}

/** Open Food Facts category tags, such as "en:dairies". Falls back to the name. */
export function categoryFromOpenFoodFacts(tags: unknown, name: string): FoodCategory {
  const list = Array.isArray(tags) ? tags.map(String) : []
  const has = (pattern: RegExp) => list.some((t) => pattern.test(t))
  const rules: [RegExp, FoodCategory][] = [
    [/^en:(spices|herbs|condiments-and-spices|salts)$/, 'spices'],
    [/^en:(sauces|condiments|mustards|ketchup|mayonnaises|vinegars|broths|bouillons)$/, 'sauces'],
    [/^en:(fats|vegetable-oils|oils|butters-of-vegetable-origin|margarines|lards)$/, 'fats'],
    [/^en:(nuts|seeds|nut-butters|peanut-butters|nuts-and-their-products)$/, 'nuts'],
    [/^en:(sugary-snacks|sweeteners|sugars|honeys|chocolates|jams|syrups|confectioneries|biscuits)$/, 'sweets'],
    [/^en:(legumes|pulses|beans|lentils|chickpeas|tofu)$/, 'legumes'],
    [/^en:(seafood|fishes|fish-and-meat-and-eggs-fish)$/, 'fish'],
    [/^en:(meats|poultries|hams|sausages|prepared-meats|beef|pork|chicken)$/, 'meat'],
    [/^en:eggs$/, 'eggs'],
    [/^en:(dairies|cheeses|milks|yogurts|creams|butters|fermented-milk-products|quark)$/, 'dairy'],
    [/^en:(cereals-and-potatoes|cereals-and-their-products|breads|pastas|rices|flours|breakfast-cereals)$/, 'grains'],
    [/^en:(vegetables|vegetables-based-foods|fresh-vegetables|frozen-vegetables|canned-vegetables|mushrooms)$/, 'vegetables'],
    [/^en:(fruits|fruits-based-foods|fresh-fruits|dried-fruits|fruit-based-foods)$/, 'fruit'],
    [/^en:(beverages|waters|juices|coffees|teas|wines|beers|sodas)$/, 'drinks'],
  ]
  return rules.find(([pattern]) => has(pattern))?.[1] ?? guessFoodCategory(name)
}
