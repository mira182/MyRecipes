import { describe, expect, it } from 'vitest'
import {
  addDays, autoTags, bySection, categoryFromOpenFoodFacts, categoryFromUsda, convertText, metricText, displayAmount, EMPTY_FILTER, filterRecipes,
  generatePlan, groupShopping, guessFoodCategory, inCalorieFreeList, isValidBarcode, parseIngredient, parseNumber,
  pantryFromScan, rankByPantry, recipeNutrition, sameWord, sauceLinks, scaleAmount, scaleText, sortRecipes, stepIngredients, stepTimers, tagsByLastUse, withAutoTags, type Food, type Ingredient, type Recipe,
} from '../src/index.ts'

const food = (over: Partial<Food> = {}): Food => ({
  id: 'f', name: 'x', basis: 'g', kcal: 100, protein: 10, carbs: 5, fat: 2, density: null, pieceGrams: null,
  source: 'manual', sourceId: null, ...over,
})
const ing = (over: Partial<Ingredient> = {}): Ingredient => ({
  name: 'x', amount: 100, unit: 'g', note: '', foodId: 'f', ignoreCalories: false, section: '', food: food(), ...over,
})
const recipe = (over: Partial<Recipe> = {}): Recipe => ({
  id: 'r', ownerId: 'me', ownerName: 'Me', shared: false, image: null, updatedAt: '', title: 'Test', category: 'other',
  meals: ['lunch'], tags: [], servings: 1, minutes: 20, sourceUrl: null, steps: [], ingredients: [ing()], ...over,
})

describe('parseIngredient', () => {
  it.each([
    ['1 1/2 cups all-purpose flour, sifted', 'all-purpose flour', 188, 'g'],
    ['1-1/2 cups milk', 'milk', 355, 'ml'],
    ['1½ cups milk', 'milk', 355, 'ml'],
    ['½ lb ground beef', 'ground beef', 227, 'g'],
    ['8 oz cream cheese', 'cream cheese', 227, 'g'],
    ['8 fl oz water', 'water', 237, 'ml'],
    ['2 large eggs', 'large eggs', 2, 'pc'],
    ['1 (14.5 oz) can diced tomatoes', 'diced tomatoes', 411, 'g'],
    ['2 (8-ounce) packages cream cheese', 'cream cheese', 454, 'g'],
    ['1 stick butter', 'butter', 113, 'g'],
    ['2 T olive oil', 'olive oil', 30, 'ml'],
    ['1 t salt', 'salt', 6, 'g'],
    ['1 cup butter beans', 'butter beans', 237, 'ml'],
    ['200g mouky', 'mouky', 200, 'g'],
    ['1,5 l vody', 'vody', 1500, 'ml'],
    ['0,125 l mléka', 'mléka', 125, 'ml'],
    ['1,000 g potatoes', 'potatoes', 1000, 'g'],
    ['20 dkg šunky', 'šunky', 200, 'g'],
    ['2 lžíce oleje', 'oleje', 30, 'ml'],
    ['1 lžička soli', 'soli', 6, 'g'],
    ['3 garlic cloves', 'garlic cloves', 3, 'pc'],
    ['2 lemons', 'lemons', 2, 'pc'],
    // Spoons and cups of dry foods become grams; liquids and unknown foods stay in ml.
    ['1/4 teaspoon garlic powder', 'garlic powder', 0.78, 'g'],
    ['1 tsp ground cinnamon', 'ground cinnamon', 2.7, 'g'],
    ['½ tsp smoked paprika', 'smoked paprika', 1.2, 'g'],
    ['1 tbsp baking soda', 'baking soda', 14, 'g'],
    ['2 tbsp sugar', 'sugar', 26, 'g'],
    ['1 tsp fine sea salt', 'fine sea salt', 6, 'g'],
    ['2 tbsp lard', 'lard', 28, 'g'],
    ['1 lžíce sádla', 'sádla', 14, 'g'],
    ['2 lžíce hladké mouky', 'hladké mouky', 16, 'g'],
    ['1 lžička mleté skořice', 'mleté skořice', 2.7, 'g'],
    ['1 hrnek cukru', 'cukru', 213, 'g'],
    ['2 tbsp soy sauce', 'soy sauce', 30, 'ml'],
    ['1 tsp vanilla extract', 'vanilla extract', 5, 'ml'],
    ['1 hrnek mléka', 'mléka', 250, 'ml'],
    ['1 tsp za\'atar', 'za\'atar', 5, 'ml'],
    ['100 ml mouky', 'mouky', 100, 'ml'],
  ])('%s', (line, name, amount, unit) => {
    expect(parseIngredient(line)).toMatchObject({ name, amount, unit })
  })
  it('leaves spices, salt and water out of the calories, but never pieces or fresh vegetables', () => {
    const skipped = (line: string) => parseIngredient(line)?.ignoreCalories
    for (const line of ['1/4 teaspoon garlic powder', '1 tsp ground cinnamon', '½ tsp freshly ground black pepper',
      '2 bay leaves', '3 bobkové listy', '4 hřebíčky', '1 lžička mleté papriky', '1 lžička kmínu', '2 g muškátového oříšku', 'Salt to taste', 'pepř',
      '1 tsp vanilla extract', '1 lžička sušené majoránky', '500 ml vody', '1 lžička papriky', '2 g sušeného česneku',
      '1 tsp dried onion', '1 tsp fine sea salt', '1 lžička mořské soli', '1 lžička cibulového prášku',
      '1 lžička česnekového prášku', '1/2 lžičky kajenského pepře', '1 lžička sušeného oregana', '1/2 lžičky jedlé sody',
      '2 lžičky tymiánu', '1/4 lžičky muškátového oříšku', '3 bobkových listů']) {
      expect(skipped(line), line).toBe(true)
    }
    for (const line of ['2 papriky', '1 cibule', '1 paprika', '200 g kuřecích prsou', '1 onion', '3 garlic cloves',
      '2 lžíce mouky', '1 cup sugar', '1 tbsp olive oil', '2 bell peppers', '300 g papriky', '200 g cibule',
      '200 g papriky červené', '2 cibulí', '300 g zázvorového pečiva', '1 lžíce kari pasty', '100 g vanilkového pudinku']) {
      expect(skipped(line), line).toBe(false)
    }
  })
  it('leaves out the user\'s own foods without calories, in any case ending', () => {
    const list = ['Cibulový prášek', 'kostka bujónu', 'Diet cola']
    for (const line of ['1 lžička cibulového prášku', '2 kostky bujónu', '1 kostka bujonu', '330 ml diet cola']) {
      expect(parseIngredient(line, list)?.ignoreCalories, line).toBe(true)
    }
    for (const line of ['2 kostky bujónu', '200 g cibule', '330 ml cola']) {
      expect(parseIngredient(line, line === '2 kostky bujónu' ? [] : list)?.ignoreCalories, line).toBe(false)
    }
    expect(inCalorieFreeList('cibulového prášku', [])).toBe(false)
  })
  it('asks for a check after estimating a weight', () => {
    expect(parseIngredient('1 lžička soli')?.converted).toBe(true)
    expect(parseIngredient('1 tsp vanilla extract')?.converted).toBe(true)
    expect(parseIngredient('200 g mouky')?.converted).toBe(false)
    expect(parseIngredient('1 lžička octa')?.converted).toBe(false)
  })
  it('keeps notes, ranges and unmeasured ingredients', () => {
    expect(parseIngredient('1 onion, finely chopped')).toMatchObject({ name: 'onion', note: 'finely chopped' })
    expect(parseIngredient('1-2 tbsp honey')).toMatchObject({ name: 'honey', amount: 21, unit: 'g', note: '21–43 g' })
    expect(parseIngredient('1-2 tbsp olive oil')).toMatchObject({ name: 'olive oil', amount: 15, unit: 'ml', note: '15–30 ml' })
    expect(parseIngredient('2 až 3 cibule')).toMatchObject({ name: 'cibule', amount: 2, unit: 'pc', note: '2–3' })
    expect(parseIngredient('Salt to taste')).toMatchObject({ name: 'Salt', amount: null, unit: null, ignoreCalories: true })
    expect(parseIngredient('  ')).toBeNull()
  })
})

describe('numbers and text conversion', () => {
  it('parses numbers', () => {
    expect(parseNumber('1 1/2')).toBe(1.5)
    expect(parseNumber('2,5')).toBe(2.5)
    expect(parseNumber('1/0')).toBeNull()
    expect(parseNumber('abc')).toBeNull()
  })
  it.each([
    ['Bake at 350°F for 20 minutes', 'Bake at 175 °C for 20 minutes'],
    ['Heat to 400 degrees F.', 'Heat to 205 °C.'],
    ['350°F (180°C)', '180 °C'],
    ['180°C / 350°F', '180 °C'],
    ['350-375°F', '175–190 °C'],
    ['Use a 9x13-inch pan', 'Use a 23 × 33 cm pan'],
    ['Cut ½-inch cubes', 'Cut 1.5 cm cubes'],
    ['Add 1 1/2 cups water.', 'Add 355 ml water.'],
    ['Add 1-2 tablespoons oil', 'Add 15–30 ml oil'],
    ['Cook for 5 to 10 minutes with 2 eggs', 'Cook for 5 to 10 minutes with 2 eggs'],
  ])('%s', (input, output) => expect(convertText(input)).toBe(output))
  it('shows text without US units exactly as written', () => {
    expect(metricText('Add ½ of the sauce and 200 g flour.')).toBe('Add ½ of the sauce and 200 g flour.')
    expect(metricText('Add ½ cup milk and bake at 350°F.')).toBe('Add 118 ml milk and bake at 175 °C.')
    expect(metricText('Stir in 1 tbsp of the flour and the paprika.')).toBe('Stir in 8 g of the flour and the paprika.')
    expect(metricText('Add 2 cups sugar, then 1 cup water.')).toBe('Add 402 g sugar, then 237 ml water.')
  })
})

describe('scaling and calories', () => {
  it('scales and changes display units', () => {
    expect(scaleAmount(300, 4, 6)).toBe(450)
    expect(displayAmount(1250, 'g')).toEqual({ value: 1.25, unit: 'kg' })
    expect(displayAmount(999.6, 'ml')).toEqual({ value: 1, unit: 'l' })
  })
  it('converts through density and piece weight, in both directions', () => {
    expect(recipeNutrition([ing({ unit: 'ml', food: food({ density: 0.5 }) })]).kcal).toBe(50)
    expect(recipeNutrition([ing({ unit: 'g', food: food({ basis: 'ml', density: 0.5 }) })]).kcal).toBe(200)
    expect(recipeNutrition([ing({ amount: 2, unit: 'pc', food: food({ pieceGrams: 60 }) })]).kcal).toBe(120)
  })
  it('reports anything it cannot calculate instead of guessing', () => {
    const n = recipeNutrition([
      ing(), ing({ name: 'no food', food: null }), ing({ name: 'no density', unit: 'ml' }),
      ing({ name: 'no weight', unit: 'pc' }), ing({ name: 'no amount', amount: null, unit: null }),
      ing({ name: 'salt', food: null, ignoreCalories: true }),
    ])
    expect(n.kcal).toBe(100)
    expect(n.missing).toEqual(['no food', 'no density', 'no weight', 'no amount'])
  })
  it('does not present partial macros as a total', () => {
    expect(recipeNutrition([ing(), ing({ food: food({ fat: null }) })])).toMatchObject({ protein: 20, fat: null })
  })
})

describe('food categories', () => {
  it.each([
    ['Chicken breast', 'meat'], ['Kuřecí prsa', 'meat'], ['Mleté hovězí maso', 'meat'], ['Tvaroh odtučněný (Billa)', 'dairy'],
    ['Eidam 30%', 'dairy'], ['Vejce', 'eggs'], ['Hladká mouka', 'grains'], ['Ovesné vločky', 'grains'], ['Rýže', 'grains'],
    ['Losos', 'fish'], ['Červená čočka', 'legumes'], ['Mandle', 'nuts'], ['Peanut butter', 'nuts'], ['Olive oil', 'fats'],
    ['Cukr krupice', 'sweets'], ['Med', 'sweets'], ['Mletá paprika', 'spices'], ['Garlic powder', 'spices'], ['Sůl', 'spices'],
    ['Kuřecí vývar', 'sauces'], ['Kečup', 'sauces'], ['Rajčata', 'vegetables'], ['Červená řepa', 'vegetables'],
    ['Cibule', 'vegetables'], ['Bell pepper', 'vegetables'], ['Jablka', 'fruit'], ['Banán', 'fruit'], ['Pomerančový džus', 'drinks'],
    ['Voda', 'drinks'], ['Xylitol', 'other'],
  ])('%s is %s', (name, category) => expect(guessFoodCategory(name)).toBe(category))

  it('uses the food databases\' own categories', () => {
    expect(categoryFromUsda('Poultry Products', 'Chicken, breast, raw')).toBe('meat')
    expect(categoryFromUsda('Dairy and Egg Products', 'Egg, whole, raw')).toBe('eggs')
    expect(categoryFromUsda('Dairy and Egg Products', 'Cheese, cheddar')).toBe('dairy')
    expect(categoryFromUsda('Spices and Herbs', 'Spices, cinnamon')).toBe('spices')
    expect(categoryFromUsda(undefined, 'Apples, raw')).toBe('fruit')
    expect(categoryFromOpenFoodFacts(['en:dairies', 'en:fermented-milk-products', 'en:quark'], 'Tvaroh')).toBe('dairy')
    expect(categoryFromOpenFoodFacts(['en:plant-based-foods', 'en:vegetable-oils'], 'Olivový olej')).toBe('fats')
    expect(categoryFromOpenFoodFacts(undefined, 'Kuřecí prsa')).toBe('meat')
  })
})

describe('barcodes', () => {
  it.each([
    ['8594003963391', true], // EAN-13 from Open Food Facts (tvaroh)
    ['85936126', true], // EAN-8
    ['036000291452', true], // UPC-A
    ['8594003963392', false], // Wrong check digit
    ['859400396339', false], // A digit missing
    ['1234567', false], ['12345678901234567', false], ['85940039633a1', false], ['', false],
  ])('%s', (code, valid) => expect(isValidBarcode(code)).toBe(valid))
})

describe('scaling amounts in notes and steps', () => {
  const scaled = (text: string, factor: number) => scaleText(text, factor).map((p) => (p.scaled ? `[${p.text}]` : p.text)).join('')
  it.each([
    ['Add 237 ml water and 1,5 l stock.', 2, 'Add [474 ml] water and [3 l] stock.'],
    ['1 × 227 g', 1.5, '[1.5 × ]227 g'],
    ['2 × 400 g; 200 g extra', 2, '[4 × ]400 g; [400 g] extra'],
    ['15–30 ml', 2, '[30–60 ml]'],
    ['200g mouky', 0.5, '[100g] mouky'],
    ['0,25 kg masa', 3, '[0,75 kg] masa'],
    ['Bake at 175 °C for 20 minutes in a 23 × 33 cm pan with 2 eggs.', 2, 'Bake at 175 °C for 20 minutes in a 23 × 33 cm pan with 2 eggs.'],
    ['5 large eggs, 3 glasses', 2, '5 large eggs, 3 glasses'],
  ])('%s × %d', (text, factor, result) => expect(scaled(text, factor)).toBe(result))
  it('changes nothing for the original portions', () => {
    expect(scaleText('Add 237 ml water', 1)).toEqual([{ text: 'Add 237 ml water', scaled: false }])
  })
})

describe('search', () => {
  it.each([
    ['egg', 'eggs', true], ['mouka', 'mouky', true], ['kure', 'kureci', true], ['tomato', 'tomatoes', true],
    ['egg', 'eggplant', false], ['pea', 'pear', false], ['beef', 'beer', false], ['chicken', 'chickpea', false],
  ])('%s / %s', (a, b, same) => expect(sameWord(a, b)).toBe(same))

  const soup = recipe({ id: 'soup', title: 'Kuřecí vývar', category: 'soup', tags: ['Rychlé', 'zima'],
    ingredients: [ing({ name: 'kuřecí prsa' }), ing({ name: 'mrkev' })] })
  const cake = recipe({ id: 'cake', title: 'Cake', minutes: null, ownerId: 'other', shared: true,
    ingredients: [ing({ name: 'eggs', amount: 900 }), ing({ name: 'salt', ignoreCalories: true })] })
  const find = (f: object) => filterRecipes([soup, cake], { ...EMPTY_FILTER, ...f }, 'me').map((r) => r.id)

  it('combines filters and ignores accents', () => {
    expect(find({ text: 'kureci mrkev' })).toEqual(['soup'])
    expect(find({ tags: ['rychle'] })).toEqual(['soup'])
    expect(find({ include: ['egg'] })).toEqual(['cake'])
    expect(find({ exclude: ['egg'] })).toEqual(['soup'])
    expect(find({ maxKcal: 500 })).toEqual(['soup'])
    expect(find({ maxMinutes: 30 })).toEqual(['soup'])
    expect(find({ owner: 'household' })).toEqual(['cake'])
    expect(find({ text: 'kureci', category: 'beef' })).toEqual([])
  })
  it('finds recipes suitable for any of the chosen meals', () => {
    const list = [recipe({ id: 'a', meals: ['breakfast'] }), recipe({ id: 'b', meals: ['lunch', 'dinner'] }), recipe({ id: 'c', meals: [] })]
    const ids = (meals: Recipe['meals']) => filterRecipes(list, { ...EMPTY_FILTER, meals }, 'me').map((r) => r.id)
    expect(ids([])).toEqual(['a', 'b', 'c'])
    expect(ids(['dinner'])).toEqual(['b'])
    expect(ids(['breakfast', 'dinner'])).toEqual(['a', 'b'])
    expect(ids(['snack'])).toEqual([])
  })
  it('ranks by what is at home', () => {
    expect(rankByPantry([soup, cake], ['mrkev', 'egg']).map((m) => [m.recipe.id, m.have, m.needed]))
      .toEqual([['cake', 1, 1], ['soup', 1, 2]])
  })
  it('cleans up the names a camera scan found', () => {
    expect(pantryFromScan([' Mrkev ', 'mouky', 'eggs', '', 'Egg', 'máslo', 'kečup'], ['mrkev', 'Egg', 'Máslo', 'mouka']))
      .toEqual(['mrkev', 'mouka', 'Egg', 'Máslo', 'kečup'])
    expect(pantryFromScan(['a', 'b', 'c'], [], 2)).toEqual(['a', 'b'])
  })
})

describe('planner', () => {
  let seed = 1
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  const sized = (id: string, kcal: number, meals: Recipe['meals']) =>
    recipe({ id, meals, ingredients: [ing({ amount: kcal })] })
  const recipes = [
    sized('oats', 350, ['breakfast']), sized('eggs', 420, ['breakfast']), sized('rice', 600, ['lunch', 'dinner']),
    sized('stew', 550, ['lunch', 'dinner']), sized('fish', 480, ['dinner']), sized('nuts', 180, ['snack']),
  ]
  it.each([1500, 2000, 2800])('lands within 10 percent of %i kcal every day', (target) => {
    const plan = generatePlan(recipes, {
      from: '2026-12-28', days: 7, target, meals: ['breakfast', 'lunch', 'dinner', 'snack'], random,
    })
    expect(plan).toHaveLength(28)
    for (let d = 0; d < 7; d++) {
      const total = plan.filter((e) => e.date === addDays('2026-12-28', d))
        .reduce((s, e) => s + e.servings * recipes.find((r) => r.id === e.recipeId)!.ingredients[0]!.amount!, 0)
      expect(Math.abs(total - target) / target).toBeLessThan(0.1)
    }
  })
  it('skips recipes with incomplete calories', () => {
    const bad = recipe({ ingredients: [ing(), ing({ food: null })] })
    expect(generatePlan([bad], { from: '2026-12-01', days: 1, target: 2000, meals: ['lunch'] })).toEqual([])
  })
  it('prefers favourites when the calories allow', () => {
    const pair = [sized('plain', 600, ['lunch']), { ...sized('liked', 600, ['lunch']), favourite: true }]
    const plan = generatePlan(pair, { from: '2026-12-01', days: 14, target: 600, meals: ['lunch'], random })
    const count = (id: string) => plan.filter((e) => e.recipeId === id).length
    expect(count('liked')).toBeGreaterThan(count('plain'))
    expect(count('plain')).toBeGreaterThan(0) // Still some variety.
  })
  it('crosses year boundaries', () => expect(addDays('2026-12-31', 1)).toBe('2027-01-01'))
})

describe('ingredient sections', () => {
  it('groups consecutive ingredients of the same section, keeping their order', () => {
    const items = [{ n: 1, section: '' }, { n: 2, section: 'Sauce' }, { n: 3, section: 'Sauce' }, { n: 4, section: 'Dip' }]
    expect(bySection(items).map((g) => [g.section, g.items.map((i) => i.n)]))
      .toEqual([['', [1]], ['Sauce', [2, 3]], ['Dip', [4]]])
    expect(bySection([])).toEqual([])
  })
})

describe('automatic tags', () => {
  // The test food has 5 g of carbs per 100 g.
  const keto = (over: Partial<Recipe>) => autoTags(recipe(over)).includes('keto')
  it('tag recipes with at most 6 g of carbs per portion as keto', () => {
    expect(keto({ ingredients: [ing({ amount: 100 })] })).toBe(true)
    expect(keto({ ingredients: [ing({ amount: 130 })] })).toBe(false)
    expect(keto({ ingredients: [ing({ amount: 400 })], servings: 4 })).toBe(true)
    expect(keto({ ingredients: [ing({ amount: 400, food: food({ carbs: 0 }) })] })).toBe(true)
  })
  it("don't tag recipes whose carbs aren't fully known", () => {
    expect(keto({ ingredients: [ing(), ing({ food: food({ carbs: null }) })] })).toBe(false)
    expect(keto({ ingredients: [ing(), ing({ name: 'lemon', food: null })] })).toBe(false)
    expect(keto({ ingredients: [ing(), ing({ name: 'salt', food: null, ignoreCalories: true })] })).toBe(true)
  })
  it('tag quick, high-protein and low-calorie recipes', () => {
    // The test recipe: 20 minutes, 100 kcal with 10 g of protein (40 % of the calories) and 5 g of carbs.
    const tags = (over: Partial<Recipe> = {}) => autoTags(recipe(over))
    expect(tags()).toEqual(['keto', 'quick', 'highProtein', 'lowCalorie'])
    expect(tags({ minutes: 31, ingredients: [ing({ amount: 1000, food: food({ protein: 4, carbs: 50 }) })] })).toEqual([])
    expect(tags({ minutes: 30 })).toContain('quick')
    expect(tags({ minutes: null })).not.toContain('quick')
    expect(tags({ ingredients: [ing({ food: food({ protein: 5 }) })] })).toContain('highProtein')
    expect(tags({ ingredients: [ing({ food: food({ protein: 4.9 }) })] })).not.toContain('highProtein')
    expect(tags({ ingredients: [ing({ food: food({ protein: null }) })] })).not.toContain('highProtein')
    expect(tags({ ingredients: [ing({ amount: 800 })], servings: 2 })).toContain('lowCalorie')
    expect(tags({ ingredients: [ing({ amount: 801 })], servings: 2 })).not.toContain('lowCalorie')
  })
  it('need some counted calories for the nutrition tags', () => {
    expect(autoTags(recipe({ ingredients: [ing({ name: 'water', food: null, ignoreCalories: true })] }))).toEqual(['quick'])
  })
  it('add their labels before the recipe tags, without repeating one', () => {
    expect(withAutoTags(recipe({ tags: ['quick'] }), (t) => t.toUpperCase()).tags)
      .toEqual(['KETO', 'HIGHPROTEIN', 'LOWCALORIE', 'quick'])
    const light = recipe({ tags: ['Keto'], minutes: null, ingredients: [ing({ food: food({ protein: 1 }) })] })
    expect(withAutoTags(light).tags).toEqual(['lowCalorie', 'Keto'])
    const plain = recipe({ minutes: null, ingredients: [ing({ amount: 1000, food: food({ protein: 1 }) })] })
    expect(withAutoTags(plain)).toBe(plain)
  })
  it('can be searched for like any other tag', () => {
    const list = [recipe({ id: 'low' }), recipe({ id: 'high', ingredients: [ing({ amount: 1000 })] })].map((r) => withAutoTags(r))
    expect(filterRecipes(list, { ...EMPTY_FILTER, tags: ['keto'] }, 'me').map((r) => r.id)).toEqual(['low'])
  })
})

describe('tagsByLastUse', () => {
  const list = [
    recipe({ tags: ['soup', 'Quick'], updatedAt: '2026-01-01T10:00:00Z' }),
    recipe({ tags: ['quick', 'cake'], updatedAt: '2026-03-01T10:00:00Z' }),
    recipe({ tags: ['asian'], updatedAt: '2026-02-01T10:00:00Z' }),
  ]
  it('lists each tag once, newest recipe change first', () => {
    expect(tagsByLastUse(list)).toEqual(['cake', 'quick', 'asian', 'soup'])
  })
  it('puts recently searched tags first, leaving out those no recipe has', () => {
    expect(tagsByLastUse(list, ['Soup', 'gone', 'asian'])).toEqual(['soup', 'asian', 'cake', 'quick'])
  })
})

describe('favourites and cooking', () => {
  const list = [
    recipe({ id: 'b', title: 'Beans', lastCooked: '2026-12-01T18:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }),
    recipe({ id: 'a', title: 'Apples', lastCooked: null, updatedAt: '2026-03-01T00:00:00Z', favourite: true }),
    recipe({ id: 'c', title: 'Curry', lastCooked: '2026-12-10T18:00:00Z', updatedAt: '2026-02-01T00:00:00Z', bookmarked: true }),
    recipe({ id: 'd', title: 'Dal', lastCooked: null, updatedAt: '2026-02-01T00:00:00Z' }),
  ]
  const ids = (sort: Parameters<typeof sortRecipes>[1]) => sortRecipes(list, sort).map((r) => r.id)
  it('sorts by name, by when last cooked and by the latest change', () => {
    expect(ids('name')).toEqual(['a', 'b', 'c', 'd'])
    expect(ids('notCookedLately')).toEqual(['a', 'd', 'b', 'c'])
    expect(ids('recentlyCooked')).toEqual(['c', 'b', 'a', 'd'])
    expect(ids('newest')).toEqual(['a', 'c', 'd', 'b'])
  })
  it('sorts by the average rating, then by how many rated, leaving unrated recipes last', () => {
    const rated = [
      recipe({ id: 'none', title: 'A', rating: null, ratingCount: 0 }),
      recipe({ id: 'few', title: 'B', rating: 4.5, ratingCount: 1 }),
      recipe({ id: 'low', title: 'C', rating: 2, ratingCount: 3 }),
      recipe({ id: 'many', title: 'D', rating: 4.5, ratingCount: 4 }),
    ]
    expect(sortRecipes(rated, 'bestRated').map((r) => r.id)).toEqual(['many', 'few', 'low', 'none'])
  })
  it('filters by favourites', () => {
    expect(filterRecipes(list, { ...EMPTY_FILTER, favourites: true }, 'me').map((r) => r.id)).toEqual(['a'])
  })
  it('filters by bookmarks', () => {
    expect(filterRecipes(list, { ...EMPTY_FILTER, bookmarks: true }, 'me').map((r) => r.id)).toEqual(['c'])
  })
  it('finds the ingredients a step mentions', () => {
    const ingredients = ['kuřecí prsa', 'olivový olej', 'salt and pepper', 'rice'].map((name) => ({ name, section: '' }))
    const names = (step: string) => stepIngredients(step, ingredients).map((i) => i.name)
    expect(names('Prsa osolte a opečte na oleji.')).toEqual(['kuřecí prsa', 'olivový olej'])
    expect(names('Season with pepper and serve with rice.')).toEqual(['salt and pepper', 'rice'])
    expect(names('Stir and cook for 5 minutes.')).toEqual([])
  })
  it('lists an ingredient used in several parts only for the part a step is about', () => {
    const dough = ['kakaa', 'arašídového prášku PB2', 'sladidla', 'kaseinového proteinu', 'syrovátkového proteinu', 'prášku do pečiva']
    const glaze = ['kakaa', 'arašídového prášku PB2', 'kaseinového proteinu']
    const ingredients = [...dough.map((name) => ({ name, section: 'Těsto' })), ...glaze.map((name) => ({ name, section: 'Poleva' }))]
    const used = (step: string, section: string) => stepIngredients(step, ingredients).filter((i) => i.section === section).map((i) => i.name)
    // The sweetener is only in the dough.
    const mix = 'Smíchejte kakao, arašídový prášek PB2, sladidlo, oba proteiny a prášek do pečiva.'
    expect(used(mix, 'Těsto')).toEqual(dough)
    expect(used(mix, 'Poleva')).toEqual([])
    // The step names the part.
    const coat = 'Na polevu smíchejte kakao s arašídovým práškem PB2.'
    expect(used(coat, 'Poleva')).toEqual(['kakaa', 'arašídového prášku PB2'])
    expect(used(coat, 'Těsto')).not.toContain('kakaa')
    // Nothing tells which part it is, so both amounts are listed.
    expect(used('Přidejte kakao.', 'Těsto')).toEqual(['kakaa'])
    expect(used('Přidejte kakao.', 'Poleva')).toEqual(['kakaa'])
  })
})

describe('step timers', () => {
  const times = (text: string) => stepTimers(text).map((t) => [t.text, t.seconds])
  it('finds times in English and Czech', () => {
    expect(times('Simmer for 10 minutes, then bake 1 hour.')).toEqual([['10 minutes', 600], ['1 hour', 3600]])
    expect(times('Dusíme 15 minut a pečeme 1,5 hodiny.')).toEqual([['15 minut', 900], ['1,5 hodiny', 5400]])
    expect(times('Rest 30 sec. Fry 2 min.')).toEqual([['30 sec', 30], ['2 min', 120]])
    expect(times('Necháme odpočinout půl hodiny.')).toEqual([['půl hodiny', 1800]])
  })
  it('uses the shorter end of a range', () => {
    expect(times('Bake 25-30 min until golden.')).toEqual([['25-30 min', 1500]])
    expect(times('Vaříme 10 až 12 minut.')).toEqual([['10 až 12 minut', 600]])
  })
  it('ignores amounts and words that only start like a unit', () => {
    expect(times('Add 2 slices of bread and 200 ml milk at 180 °C.')).toEqual([])
    expect(times('Přidáme 2 hrnky mouky a 3 minuty míchat.')).toEqual([['3 minuty', 180]])
  })
})

describe('shopping groups', () => {
  it('splits the list by food category in the Foods page order', () => {
    const items = [{ name: 'milk' }, { name: 'carrots' }, { name: 'mystery' }, { name: 'cheese' }]
    expect(groupShopping(items, guessFoodCategory)).toEqual([
      { category: 'vegetables', items: [{ name: 'carrots' }] },
      { category: 'dairy', items: [{ name: 'milk' }, { name: 'cheese' }] },
      { category: 'other', items: [{ name: 'mystery' }] },
    ])
  })
  it('puts herbs and salt with the spices, but bell peppers with the vegetables', () => {
    expect(['petržel', 'jemná mořská sůl', 'fresh dill', 'red bell pepper'].map(guessFoodCategory))
      .toEqual(['spices', 'spices', 'spices', 'vegetables'])
  })
})

describe('sauceLinks', () => {
  const part = (section: string, ...names: string[]) => names.map((name) => ({ name, section }))
  const dish = {
    id: 'dish', sourceUrl: 'https://youtu.be/x',
    ingredients: [...part('', 'chicken breast', 'rice'), ...part('Omáčka:', 'cottage', 'gochujang', 'honey', 'garlic'),
      ...part('Dip:', 'yogurt', 'dill')],
  }
  const sauce = (id: string, sourceUrl: string | null, ...names: string[]) =>
    ({ id, category: 'sauce' as const, sourceUrl, ingredients: names.map((name) => ({ name })) })
  it('links the part a sauce from the same link was made from', () => {
    expect(sauceLinks(dish, [sauce('s', 'https://youtu.be/x', 'cottage cheese', 'gochujang', 'honey', 'garlic clove')]))
      .toEqual([null, 's', null])
  })
  it('links other sauces only when they match closely both ways', () => {
    expect(sauceLinks(dish, [sauce('close', null, 'cottage', 'gochujang', 'honey', 'garlic')])).toEqual([null, 'close', null])
    expect(sauceLinks(dish, [sauce('loose', null, 'garlic', 'honey', 'tomatoes', 'basil')])).toEqual([null, null, null])
    expect(sauceLinks(dish, [sauce('bigger', null, 'yogurt', 'dill', 'cucumber', 'garlic', 'lemon')])).toEqual([null, null, null])
  })
  it('never links the dish itself, recipes that aren\'t sauces, or parts without a heading', () => {
    const notSauce = { ...sauce('salad', 'https://youtu.be/x', 'yogurt', 'dill'), category: 'salad' as const }
    expect(sauceLinks(dish, [notSauce, sauce('dish', 'https://youtu.be/x', 'yogurt', 'dill')])).toEqual([null, null, null])
    expect(sauceLinks(dish, [sauce('main', 'https://youtu.be/x', 'chicken breast', 'rice')])).toEqual([null, null, null])
  })
  it('prefers the sauce from the same link', () => {
    const both = [sauce('other', null, 'yogurt', 'dill'), sauce('own', 'https://youtu.be/x', 'yogurt', 'dill', 'salt')]
    expect(sauceLinks(dish, both)).toEqual([null, null, 'own'])
  })
  it('follows links set by hand, to a recipe or to none', () => {
    const own = sauce('own', 'https://youtu.be/x', 'yogurt', 'dill', 'salt')
    const other = { ...sauce('other', null, 'pesto'), category: 'salad' as const }
    const linked = (sauceLinks: { section: string; sauceId: string | null }[]) => sauceLinks.length
      ? { ...dish, sauceLinks } : dish
    expect(sauceLinks(linked([{ section: 'Dip:', sauceId: null }]), [own])).toEqual([null, null, null])
    expect(sauceLinks(linked([{ section: 'Dip:', sauceId: 'other' }]), [own, other])).toEqual([null, null, 'other'])
    // A sauce linked by hand to one part isn't matched to another.
    expect(sauceLinks(linked([{ section: 'Omáčka:', sauceId: 'own' }]), [own])).toEqual([null, 'own', null])
    expect(sauceLinks(linked([{ section: 'Gone:', sauceId: 'other' }]), [own])).toEqual([null, null, 'own'])
  })
})
