-- The category shown on the Foods page. Null means not chosen yet: the app then
-- guesses from the name, so foods saved before this change still appear in a tile.
-- Keep this list in step with FOOD_CATEGORIES in shared/src/foodCategories.ts.
alter table foods add column category text check (category in (
  'vegetables', 'fruit', 'meat', 'fish', 'dairy', 'eggs', 'grains', 'legumes', 'nuts', 'fats', 'sweets', 'spices',
  'sauces', 'drinks', 'other'
));
